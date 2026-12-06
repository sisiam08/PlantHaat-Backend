import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Server } from "node:http";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { AppConfigService } from "../src/config/app-config.service";
import { MailService } from "../src/modules/mail/mail.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { resetDatabase } from "./cleanup";
import { startFakeResend, type FakeResendServer } from "./resend-fake-server";

const API = "/api/v1";

describe("Registration with a failing Resend provider (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let fake: FakeResendServer;

  beforeAll(async () => {
    fake = await startFakeResend();
    // Replace only the mail provider so the rest of the app keeps its normal
    // test configuration; the real Resend API is never reachable.
    const mail = new MailService({
      values: {
        MAIL_PROVIDER: "resend",
        RESEND_API_KEY: "re_test_key",
        RESEND_API_BASE_URL: fake.url,
        MAIL_FROM: "PlantHaat <no-reply@planthaat.test>",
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

  async function ageVerificationToken(userId: string) {
    await prisma.authToken.updateMany({
      where: { userId, type: "EMAIL_VERIFICATION" },
      data: { createdAt: new Date(Date.now() - 61_000) },
    });
  }

  it("registers even when Resend fails, enforces the cooldown and then allows a successful resend", async () => {
    fake.state.status = 503;
    const agent = request.agent(server);
    const payload = {
      email: `resend_${Date.now()}@example.com`,
      password: "Str0ngPass1!",
      name: "Resend User",
    };

    const registered = await agent.post(`${API}/auth/register`).send(payload).expect(201);
    expect(registered.body.data.verificationEmailSent).toBe(false);
    expect(registered.body.data.user.email).toBe(payload.email);
    const userId = registered.body.data.user.id as string;

    expect(fake.state.messages).toHaveLength(1);
    const sent = fake.state.messages[0];
    expect(sent.authorization).toBe("Bearer re_test_key");
    expect(sent.body.from).toBe("PlantHaat <no-reply@planthaat.test>");
    expect(sent.body.to).toEqual([payload.email]);
    expect(String(sent.body.text)).toMatch(/\/verify-email\?token=/);

    const cooldown = await agent
      .post(`${API}/auth/resend-verification`)
      .set("Origin", "http://localhost:3000")
      .expect(429);
    expect(cooldown.body.error.code).toBe("TOO_MANY_REQUESTS");

    fake.state.status = 200;
    await ageVerificationToken(userId);
    const resent = await agent
      .post(`${API}/auth/resend-verification`)
      .set("Origin", "http://localhost:3000")
      .expect(200);
    expect(resent.body.data).toEqual({ sent: true, alreadyVerified: false });
    expect(fake.state.messages).toHaveLength(2);
  });
});
