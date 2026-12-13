import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Server } from "node:http";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { hashPassword } from "../src/common/utils/password";
import { AppConfigService } from "../src/config/app-config.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { resetDatabase } from "./cleanup";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";

function extractCookie(response: request.Response, name: string): string | undefined {
  const header: string | string[] | undefined = response.headers["set-cookie"];
  const cookies = Array.isArray(header) ? header : header ? [header] : [];
  for (const cookie of cookies) {
    if (cookie.startsWith(`${name}=`)) {
      return cookie.split(";")[0].slice(name.length + 1);
    }
  }
  return undefined;
}

function accessTokenRole(token: string | undefined): string | undefined {
  if (!token) return undefined;
  const payload = token.split(".")[1];
  if (!payload) return undefined;
  return (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    role?: string;
  }).role;
}

function sellerPayload() {
  return {
    email: `seller_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`,
    password: "Str0ngPass1!",
    name: "Seller User",
    contactPhone: "01712345678",
  };
}

describe("Seller onboarding (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let adminEmail: string;
  let districtId: number;
  const adminPassword = "AdminStr0ng1!";

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(AppConfigService), {
      swagger: false,
      helmet: false,
      staticFiles: false,
    });
    await app.init();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);

    adminEmail = `admin_${Date.now()}@example.com`;
    await prisma.user.create({
      data: {
        email: adminEmail,
        name: "Admin",
        passwordHash: await hashPassword(adminPassword),
        role: "ADMIN",
        emailVerifiedAt: new Date(),
      },
    });
    const district = await prisma.district.create({
      data: {
        name: `Sylhet ${Date.now()}`,
        nameBn: "সিলেট",
        division: "Sylhet",
      },
    });
    districtId = district.id;
  });

  async function registerSeller(verified = true) {
    const agent = request.agent(server);
    const payload = sellerPayload();
    const res = await agent.post(`${API}/auth/register/seller`).send(payload).expect(201);
    const userId = res.body.data.user.id as string;
    if (verified) {
      await prisma.user.update({
        where: { id: userId },
        data: { emailVerifiedAt: new Date() },
      });
    }
    return { agent, userId, payload };
  }

  function savePersonal(agent: ReturnType<typeof request.agent>) {
    return agent
      .patch(`${API}/seller/application/personal`)
      .set("Origin", ORIGIN)
      .send({
        fullName: "Seller User",
        contactPhone: "01712345678",
        businessAddress: "Mirpur, Dhaka",
      });
  }

  function saveShop(agent: ReturnType<typeof request.agent>, name = "Green Valley Nursery") {
    return agent
      .patch(`${API}/seller/application/shop`)
      .set("Origin", ORIGIN)
      .send({
        shopName: name,
        shopPhone: "01812345678",
        shopDescription: "Seasonal plants grown locally.",
        pickupDistrictId: districtId,
        shopAddress: "Zindabazar, Sylhet",
      });
  }

  async function uploadDocument(
    agent: ReturnType<typeof request.agent>,
    type: "NID_FRONT" | "NID_BACK" | "TRADE_LICENSE",
  ) {
    const uploaded = await agent
      .post(`${API}/uploads/documents`)
      .set("Origin", ORIGIN)
      .attach("file", Buffer.from("%PDF-1.4\n% test document\n"), {
        filename: `${type}.pdf`,
        contentType: "application/pdf",
      })
      .expect(201);
    return agent
      .post(`${API}/seller/application/documents`)
      .set("Origin", ORIGIN)
      .send({ type, fileKey: uploaded.body.data.key })
      .expect(201);
  }

  async function completeSteps(agent: ReturnType<typeof request.agent>) {
    await savePersonal(agent).expect(200);
    await saveShop(agent).expect(200);
    await uploadDocument(agent, "NID_FRONT");
    await uploadDocument(agent, "NID_BACK");
    await agent.post(`${API}/seller/application/payout/acknowledge`).set("Origin", ORIGIN).expect(200);
  }

  async function adminAgent() {
    const agent = request.agent(server);
    await agent
      .post(`${API}/auth/login`)
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);
    return agent;
  }

  it("blocks every wizard write until the email is verified", async () => {
    const { agent } = await registerSeller(false);
    const calls = [
      () => agent.patch(`${API}/seller/application/personal`).send({ contactPhone: "01712345678" }),
      () => agent.patch(`${API}/seller/application/shop`).send({ shopName: "Blocked Shop" }),
      () =>
        agent
          .post(`${API}/seller/application/documents`)
          .send({ type: "NID_FRONT", fileKey: "documents/test.pdf" }),
      () => agent.post(`${API}/seller/application/payout/acknowledge`).send({}),
      () => agent.post(`${API}/seller/application/submit`).send({}),
    ];
    for (const call of calls) {
      const response = await call().set("Origin", ORIGIN).expect(403);
      expect(response.body.error.code).toBe("EMAIL_NOT_VERIFIED");
    }
  });

  it("unlocks step 1 after the email is verified", async () => {
    const { agent, userId } = await registerSeller(false);
    const application = await agent.get(`${API}/seller/application`).expect(200);
    expect(application.body.data.emailVerified).toBe(false);
    expect(application.body.data.currentStep).toBe("email");

    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    const unlocked = await agent.get(`${API}/seller/application`).expect(200);
    expect(unlocked.body.data.emailVerified).toBe(true);
    expect(unlocked.body.data.currentStep).toBe("personal");
    const saved = await savePersonal(agent).expect(200);
    expect(saved.body.data.steps.personal).toBe(true);
    expect(saved.body.data.currentStep).toBe("shop");
  });

  it("rejects out-of-order saves with the previous step name", async () => {
    const { agent } = await registerSeller();
    const shopFirst = await saveShop(agent).expect(422);
    expect(shopFirst.body.error.code).toBe("PREVIOUS_STEP_INCOMPLETE");
    expect(shopFirst.body.error.details.step).toBe("personal");

    await savePersonal(agent).expect(200);
    const payoutFirst = await agent
      .post(`${API}/seller/application/payout/acknowledge`)
      .set("Origin", ORIGIN)
      .expect(422);
    expect(payoutFirst.body.error.details.step).toBe("shop");

    await saveShop(agent).expect(200);
    const oneNid = await uploadDocument(agent, "NID_FRONT");
    expect(oneNid.body.data.type).toBe("NID_FRONT");
    const payoutBeforeDocs = await agent
      .post(`${API}/seller/application/payout/acknowledge`)
      .set("Origin", ORIGIN)
      .expect(422);
    expect(payoutBeforeDocs.body.error.details.step).toBe("documents");
  });

  it("saves each step and keeps shop description with its 500 character limit", async () => {
    const { agent } = await registerSeller();
    await savePersonal(agent).expect(200);
    const saved = await saveShop(agent).expect(200);
    expect(saved.body.data.shop.name).toBe("Green Valley Nursery");
    expect(saved.body.data.shop.phone).toBe("01812345678");
    expect(saved.body.data.steps.shop).toBe(true);
    expect(saved.body.data.currentStep).toBe("documents");

    const tooLong = await agent
      .patch(`${API}/seller/application/shop`)
      .set("Origin", ORIGIN)
      .send({ shopDescription: "x".repeat(501) })
      .expect(400);
    expect(tooLong.body.error.code).toBe("VALIDATION_FAILED");
  });

  it("treats the optional payout step as complete after an explicit skip", async () => {
    const { agent } = await registerSeller();
    await savePersonal(agent).expect(200);
    await saveShop(agent).expect(200);
    await uploadDocument(agent, "NID_FRONT");
    await uploadDocument(agent, "NID_BACK");

    const acknowledged = await agent
      .post(`${API}/seller/application/payout/acknowledge`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(acknowledged.body.data.steps.payout).toBe(true);
    expect(acknowledged.body.data.currentStep).toBe("review");

    const submitted = await agent
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(submitted.body.data.status).toBe("PENDING");
  });

  it("rejects submission before earlier steps are complete", async () => {
    const { agent } = await registerSeller();
    const res = await agent
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .expect(422);
    expect(res.body.error.code).toBe("PREVIOUS_STEP_INCOMPLETE");
    expect(res.body.error.details.step).toBe("personal");
  });

  it("keeps all steps unlocked after a rejection and allows resubmission", async () => {
    const { agent, userId } = await registerSeller();
    await completeSteps(agent);
    await agent.post(`${API}/seller/application/submit`).set("Origin", ORIGIN).expect(200);

    const admin = await adminAgent();
    const queue = await admin.get(`${API}/admin/sellers?status=PENDING`).expect(200);
    const profile = queue.body.data.find((p: { userId: string }) => p.userId === userId) as {
      id: string;
    };
    await admin
      .post(`${API}/admin/sellers/${profile.id}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Trade license unreadable" })
      .expect(201);

    const rejected = await agent.get(`${API}/seller/application`).expect(200);
    expect(rejected.body.data.status).toBe("REJECTED");
    expect(rejected.body.data.steps).toEqual({
      personal: true,
      shop: true,
      documents: true,
      payout: true,
    });

    await saveShop(agent, "Green Valley Nursery 2").expect(200);
    const resubmitted = await agent
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(resubmitted.body.data.status).toBe("PENDING");
  });

  it("keeps the old combined endpoint working for compatibility", async () => {
    const { agent } = await registerSeller();
    const saved = await agent
      .patch(`${API}/seller/application/you`)
      .set("Origin", ORIGIN)
      .send({
        sellerType: "NURSERY",
        contactPhone: "01712345678",
        businessAddress: "Mirpur, Dhaka",
        shopName: "Atomic Shop",
        shopPhone: "01812345678",
        shopDistrict: "Sylhet",
        shopAddress: "Zindabazar",
      })
      .expect(200);
    expect(saved.body.data.personalPhone).toBe("+8801712345678");
    expect(saved.body.data.shop.name).toBe("Atomic Shop");
  });

  it("keeps shop-level payment methods and free delivery in one shop update", async () => {
    const { agent } = await registerSeller();
    const saved = await agent
      .patch(`${API}/seller/shop`)
      .set("Origin", ORIGIN)
      .send({
        name: "Payment Test Shop",
        acceptsCod: true,
        acceptsAdvance: false,
        freeDeliveryEnabled: true,
        freeDeliveryAbove: 1000,
      })
      .expect(200);
    expect(saved.body.data.acceptsCod).toBe(true);
    expect(saved.body.data.acceptsAdvance).toBe(false);
    expect(Number(saved.body.data.freeDeliveryAbove)).toBe(1000);

    const invalid = await agent
      .patch(`${API}/seller/shop`)
      .set("Origin", ORIGIN)
      .send({ acceptsCod: false, acceptsAdvance: false })
      .expect(400);
    expect(invalid.body.error.code).toBe("VALIDATION_FAILED");
  });

  it("lets an existing customer start once for the same account", async () => {
    const agent = request.agent(server);
    const email = `customer_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`;
    const registered = await agent
      .post(`${API}/auth/register`)
      .set("Origin", ORIGIN)
      .send({ email, password: "CustomerPass1!", name: "Existing Customer" })
      .expect(201);
    const userId = registered.body.data.user.id as string;
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });

    const started = await agent
      .post(`${API}/seller/application/start`)
      .set("Origin", ORIGIN)
      .expect(200);
    const profileId = started.body.data.id as string;
    expect(started.body.data.email).toBe(email);
    expect(started.body.data.status).toBe("DRAFT");

    const repeated = await agent
      .post(`${API}/seller/application/start`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(repeated.body.data.id).toBe(profileId);
    expect(await prisma.sellerProfile.count({ where: { userId } })).toBe(1);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.role).toBe("CUSTOMER");
  });

  it("upgrades the same account on approval and keeps customer shopping access", async () => {
    const agent = request.agent(server);
    const email = `customer_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`;
    const registered = await agent
      .post(`${API}/auth/register`)
      .set("Origin", ORIGIN)
      .send({ email, password: "CustomerPass1!", name: "Shopping Seller" })
      .expect(201);
    const userId = registered.body.data.user.id as string;
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });

    // Capture the session created while the account was still a customer.
    const staleAccessToken = extractCookie(registered, "ph_at");
    const staleRefreshToken = extractCookie(registered, "ph_rt");
    expect(accessTokenRole(staleAccessToken)).toBe("CUSTOMER");

    const otherAgent = request.agent(server);
    const otherEmail = `other_customer_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`;
    const otherRegistered = await otherAgent
      .post(`${API}/auth/register`)
      .set("Origin", ORIGIN)
      .send({ email: otherEmail, password: "CustomerPass1!", name: "Other Customer" })
      .expect(201);
    const otherAccessToken = extractCookie(otherRegistered, "ph_at");
    expect(accessTokenRole(otherAccessToken)).toBe("CUSTOMER");

    const started = await agent
      .post(`${API}/seller/application/start`)
      .set("Origin", ORIGIN)
      .expect(200);
    const profileId = started.body.data.id as string;

    await completeSteps(agent);
    await agent.post(`${API}/seller/application/submit`).set("Origin", ORIGIN).expect(200);

    // A customer awaiting approval cannot reach seller-only operations.
    await agent.get(`${API}/seller/orders`).set("Origin", ORIGIN).expect(403);

    // A pending application is under review: payout details are locked.
    const pendingPayout = await agent
      .post(`${API}/seller/payout-accounts`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", accountName: "Shopping Seller", accountNumber: "01712345678" });
    expect(pendingPayout.status).toBe(409);
    expect(pendingPayout.body.error.code).toBe("CONFLICT");

    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/sellers/${profileId}/approve`)
      .set("Origin", ORIGIN)
      .expect(201);

    const approved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(approved.role).toBe("SELLER");

    // The access token still carries CUSTOMER, but the backend re-reads the
    // database role on every request, so it must not block the approved seller.
    const staleMe = await request(server)
      .get(`${API}/auth/me`)
      .set("Cookie", `ph_at=${staleAccessToken}`)
      .expect(200);
    expect(staleMe.body.data.role).toBe("SELLER");
    await request(server)
      .get(`${API}/seller/orders`)
      .set("Cookie", `ph_at=${staleAccessToken}`)
      .set("Origin", ORIGIN)
      .expect(200);

    // Refresh rotation must reissue an access token with the current role.
    const refreshed = await request(server)
      .post(`${API}/auth/refresh`)
      .set("Cookie", `ph_rt=${staleRefreshToken}`)
      .expect(200);
    const refreshedAccess = extractCookie(refreshed, "ph_at");
    const refreshedRefresh = extractCookie(refreshed, "ph_rt");
    expect(accessTokenRole(refreshedAccess)).toBe("SELLER");
    expect(refreshedRefresh).toBeDefined();
    const refreshedMe = await request(server)
      .get(`${API}/auth/me`)
      .set("Cookie", `ph_at=${refreshedAccess}`)
      .expect(200);
    expect(refreshedMe.body.data.role).toBe("SELLER");
    const rotatedAgain = await request(server)
      .post(`${API}/auth/refresh`)
      .set("Cookie", `ph_rt=${refreshedRefresh}`)
      .expect(200);
    expect(accessTokenRole(extractCookie(rotatedAgain, "ph_at"))).toBe("SELLER");

    // The approved account can now use seller-only operations.
    await agent.get(`${API}/seller/orders`).set("Origin", ORIGIN).expect(200);

    // A different customer's session is untouched.
    await request(server)
      .get(`${API}/seller/orders`)
      .set("Cookie", `ph_at=${otherAccessToken}`)
      .set("Origin", ORIGIN)
      .expect(403);
    const otherMe = await request(server)
      .get(`${API}/auth/me`)
      .set("Cookie", `ph_at=${otherAccessToken}`)
      .expect(200);
    expect(otherMe.body.data.role).toBe("CUSTOMER");

    // The upgraded account must keep the customer-facing routes it had before.
    const cart = await agent.get(`${API}/cart`).set("Origin", ORIGIN).expect(200);
    expect(cart.body.data).toBeDefined();
    const orders = await agent.get(`${API}/orders`).set("Origin", ORIGIN).expect(200);
    expect(Array.isArray(orders.body.data)).toBe(true);
    const wishlist = await agent.get(`${API}/wishlist`).set("Origin", ORIGIN).expect(200);
    expect(wishlist.body.data).toBeDefined();

    // Approved sellers manage payout accounts normally again.
    const created = await agent
      .post(`${API}/seller/payout-accounts`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", accountName: "Shopping Seller", accountNumber: "01712345678" })
      .expect(201);
    expect(created.body.data.method).toBe("BKASH");
    expect(created.body.data.accountMasked).toBe("****5678");
    await agent
      .delete(`${API}/seller/payout-accounts/${created.body.data.id}`)
      .set("Origin", ORIGIN)
      .expect(204);
  });

  it("streams application documents to admins only and keeps them ownership-scoped", async () => {
    const { agent } = await registerSeller();
    await savePersonal(agent).expect(200);
    await saveShop(agent).expect(200);
    const uploaded = await uploadDocument(agent, "NID_FRONT");
    const documentId = uploaded.body.data.id as string;
    const application = await agent.get(`${API}/seller/application`).expect(200);
    const profileId = application.body.data.id as string;

    const admin = await adminAgent();
    const document = await admin
      .get(`${API}/admin/sellers/${profileId}/documents/${documentId}`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(String(document.headers["content-type"])).toContain("pdf");
    expect(Number(document.headers["content-length"])).toBeGreaterThan(0);

    await agent
      .get(`${API}/admin/sellers/${profileId}/documents/${documentId}`)
      .set("Origin", ORIGIN)
      .expect(403);

    const customer = request.agent(server);
    await customer
      .post(`${API}/auth/register`)
      .set("Origin", ORIGIN)
      .send({
        email: `doc_customer_${Date.now()}@example.com`,
        password: "CustomerPass1!",
        name: "Document Customer",
      })
      .expect(201);
    await customer
      .get(`${API}/admin/sellers/${profileId}/documents/${documentId}`)
      .set("Origin", ORIGIN)
      .expect(403);

    await admin
      .get(
        `${API}/admin/sellers/00000000-0000-0000-0000-000000000000/documents/${documentId}`,
      )
      .set("Origin", ORIGIN)
      .expect(404);
    await admin
      .get(
        `${API}/admin/sellers/${profileId}/documents/00000000-0000-0000-0000-000000000000`,
      )
      .set("Origin", ORIGIN)
      .expect(404);
  });
});
