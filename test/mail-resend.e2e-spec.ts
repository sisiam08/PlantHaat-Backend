import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Server } from "node:http";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { hashPassword } from "../src/common/utils/password";
import { AppConfigService } from "../src/config/app-config.service";
import { MailService } from "../src/modules/mail/mail.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { resetDatabase } from "./cleanup";
import { startFakeResend, type FakeResendServer } from "./resend-fake-server";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";
const SUPPORT_FROM = "PlantHaat <support@planthaat.app>";
const SELLERS_FROM = "PlantHaat <sellers@planthaat.app>";
const SUPPORT_REPLY_TO = "support@planthaat.app";
const SELLERS_REPLY_TO = "sellers@planthaat.app";

describe("Resend sender selection and failure behaviour (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let fake: FakeResendServer;
  let sequence = 0;

  beforeAll(async () => {
    fake = await startFakeResend();
    // Replace only the mail provider so the rest of the app keeps its normal
    // test configuration; the real Resend API is never reachable.
    const mail = new MailService({
      values: {
        MAIL_PROVIDER: "resend",
        RESEND_API_KEY: "re_test_key",
        RESEND_API_BASE_URL: fake.url,
        MAIL_FROM_SUPPORT: SUPPORT_FROM,
        MAIL_FROM_SELLERS: SELLERS_FROM,
        MAIL_REPLY_TO_SUPPORT: SUPPORT_REPLY_TO,
        MAIL_REPLY_TO_SELLERS: SELLERS_REPLY_TO,
      },
    } as unknown as AppConfigService);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(AppConfigService), { swagger: false, helmet: false });
    await app.init();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
    await fake.close();
  });

  beforeEach(async () => {
    fake.state.messages.length = 0;
    fake.state.status = 200;
    fake.state.delayMs = 0;
    await resetDatabase(prisma);
  });

  function email(prefix: string) {
    sequence += 1;
    return `${prefix}_${Date.now()}_${sequence}@example.com`;
  }

  async function ageVerificationToken(userId: string) {
    await prisma.authToken.updateMany({
      where: { userId, type: "EMAIL_VERIFICATION" },
      data: { createdAt: new Date(Date.now() - 61_000) },
    });
  }

  async function waitForMessages(count: number) {
    await new Promise<void>((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (fake.state.messages.length >= count) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() - started > 10_000) {
          clearInterval(timer);
          reject(new Error(`Expected ${count} mail messages, saw ${fake.state.messages.length}`));
        }
      }, 25);
    });
  }

  it("customer verification uses the support sender even after a failed delivery", async () => {
    fake.state.status = 503;
    const agent = request.agent(server);
    const payload = {
      email: email("customer"),
      password: "Str0ngPass1!",
      name: "Resend User",
    };

    const registered = await agent.post(`${API}/auth/register`).send(payload).expect(201);
    expect(registered.body.data.verificationEmailSent).toBe(false);
    const userId = registered.body.data.user.id as string;

    expect(fake.state.messages).toHaveLength(1);
    const sent = fake.state.messages[0];
    expect(sent.authorization).toBe("Bearer re_test_key");
    expect(sent.body.from).toBe(SUPPORT_FROM);
    expect(sent.body.reply_to).toBe(SUPPORT_REPLY_TO);
    expect(sent.body.to).toEqual([payload.email]);
    expect(String(sent.body.text)).toMatch(/\/verify-email\?token=/);

    const cooldown = await agent
      .post(`${API}/auth/resend-verification`)
      .set("Origin", ORIGIN)
      .expect(429);
    expect(cooldown.body.error.code).toBe("TOO_MANY_REQUESTS");

    fake.state.status = 200;
    await ageVerificationToken(userId);
    const resent = await agent
      .post(`${API}/auth/resend-verification`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(resent.body.data).toEqual({ sent: true, alreadyVerified: false });
    expect(fake.state.messages).toHaveLength(2);
    expect(fake.state.messages[1]?.body.from).toBe(SUPPORT_FROM);
    expect(fake.state.messages[1]?.body.reply_to).toBe(SUPPORT_REPLY_TO);
  });

  it("seller verification uses the seller sender", async () => {
    const agent = request.agent(server);
    const payload = {
      email: email("seller"),
      password: "Str0ngPass1!",
      name: "Seller User",
    };
    const registered = await agent.post(`${API}/auth/register`).send(payload).expect(201);
    const userId = registered.body.data.user.id as string;
    await prisma.user.update({ where: { id: userId }, data: { role: "SELLER" } });
    await ageVerificationToken(userId);
    fake.state.messages.length = 0;

    await agent
      .post(`${API}/auth/resend-verification`)
      .set("Origin", ORIGIN)
      .expect(200);
    await waitForMessages(1);
    expect(fake.state.messages).toHaveLength(1);
    const sent = fake.state.messages[0];
    expect(sent.body.from).toBe(SELLERS_FROM);
    expect(sent.body.reply_to).toBe(SELLERS_REPLY_TO);
    expect(String(sent.body.text)).toMatch(/\/verify-email\?token=/);
  });

  it("password reset follows the account type", async () => {
    const customer = {
      email: email("reset_customer"),
      password: "Str0ngPass1!",
      name: "Reset Customer",
    };
    const seller = {
      email: email("reset_seller"),
      password: "Str0ngPass1!",
      name: "Reset Seller",
    };
    await request(server).post(`${API}/auth/register`).send(customer).expect(201);
    const registeredSeller = await request(server)
      .post(`${API}/auth/register`)
      .send(seller)
      .expect(201);
    await prisma.user.update({
      where: { id: registeredSeller.body.data.user.id as string },
      data: { role: "SELLER" },
    });
    fake.state.messages.length = 0;

    await request(server)
      .post(`${API}/auth/forgot-password`)
      .send({ email: customer.email })
      .expect(200);
    await request(server)
      .post(`${API}/auth/forgot-password`)
      .send({ email: seller.email })
      .expect(200);
    await waitForMessages(2);

    const byTo = new Map(
      fake.state.messages.map((entry) => [String(entry.body.to), entry.body]),
    );
    expect(byTo.get(customer.email)).toMatchObject({
      from: SUPPORT_FROM,
      reply_to: SUPPORT_REPLY_TO,
    });
    expect(byTo.get(seller.email)).toMatchObject({
      from: SELLERS_FROM,
      reply_to: SELLERS_REPLY_TO,
    });
  });

  it("seller approval notification uses the seller sender", async () => {
    const seller = {
      email: email("approve_seller"),
      password: "Str0ngPass1!",
      name: "Approve Seller",
    };
    const registered = await request(server)
      .post(`${API}/auth/register`)
      .send(seller)
      .expect(201);
    const userId = registered.body.data.user.id as string;
    await prisma.user.update({ where: { id: userId }, data: { role: "SELLER" } });
    const profile = await prisma.sellerProfile.create({
      data: {
        userId,
        businessName: "Approve Seller Nursery",
        contactPhone: "01712345678",
        businessAddress: "Mirpur, Dhaka",
        status: "PENDING",
        submittedAt: new Date(),
      },
    });
    fake.state.messages.length = 0;

    const adminEmail = email("admin");
    await prisma.user.create({
      data: {
        email: adminEmail,
        name: "Admin",
        passwordHash: await hashPassword("AdminStr0ng1!"),
        role: "ADMIN",
        emailVerifiedAt: new Date(),
      },
    });
    const admin = request.agent(server);
    await admin
      .post(`${API}/auth/login`)
      .send({ email: adminEmail, password: "AdminStr0ng1!" })
      .expect(200);
    await admin
      .post(`${API}/admin/sellers/${profile.id}/approve`)
      .set("Origin", ORIGIN)
      .expect(201);

    await waitForMessages(1);
    expect(fake.state.messages[0]?.body).toMatchObject({
      from: SELLERS_FROM,
      reply_to: SELLERS_REPLY_TO,
      to: [seller.email],
    });
  });
});
