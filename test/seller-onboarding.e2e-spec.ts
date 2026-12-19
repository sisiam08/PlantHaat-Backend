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
const PASSWORD = "Str0ngPass1!";

let sequence = 0;

function uniqueEmail(prefix: string): string {
  sequence += 1;
  return `${prefix}_${Date.now()}_${sequence}_${Math.random().toString(16).slice(2, 8)}@example.com`;
}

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

describe("Seller onboarding (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let adminId: string;
  let adminEmail: string;
  let districtId: number;
  let dhakaDistrictId: number;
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
    adminEmail = uniqueEmail("admin");
    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        name: "Admin",
        passwordHash: await hashPassword(adminPassword),
        role: "ADMIN",
        emailVerifiedAt: new Date(),
      },
    });
    adminId = admin.id;
    const district = await prisma.district.create({
      data: {
        name: `Sylhet ${Date.now()}_${sequence}`,
        nameBn: "সিলেট",
        division: "Sylhet",
      },
    });
    districtId = district.id;
    const dhaka = await prisma.district.create({
      data: {
        name: "Dhaka",
        nameBn: "ঢাকা",
        division: "Dhaka",
      },
    });
    dhakaDistrictId = dhaka.id;
  });

  async function registerCustomer(options: { verified?: boolean; name?: string } = {}) {
    const agent = request.agent(server);
    const email = uniqueEmail("customer");
    const name = options.name ?? "Seller User";
    const response = await agent
      .post(`${API}/auth/register`)
      .set("Origin", ORIGIN)
      .send({ email, password: PASSWORD, name })
      .expect(201);
    const userId = response.body.data.user.id as string;
    expect(response.body.data.user.role).toBe("CUSTOMER");
    if (options.verified !== false) {
      await prisma.user.update({
        where: { id: userId },
        data: { emailVerifiedAt: new Date() },
      });
    }
    return { agent, userId, email, name, registerResponse: response };
  }

  async function adminAgent() {
    const agent = request.agent(server);
    await agent
      .post(`${API}/auth/login`)
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);
    return agent;
  }

  async function uploadDocument(agent: ReturnType<typeof request.agent>) {
    const uploaded = await agent
      .post(`${API}/uploads/documents`)
      .set("Origin", ORIGIN)
      .attach("file", Buffer.from("%PDF-1.4\n% test document\n"), {
        filename: `nid-${sequence}-${Math.random().toString(16).slice(2, 8)}.pdf`,
        contentType: "application/pdf",
      })
      .expect(201);
    return uploaded.body.data.key as string;
  }

  async function uploadDocumentPair(agent: ReturnType<typeof request.agent>) {
    return {
      nidFront: await uploadDocument(agent),
      nidBack: await uploadDocument(agent),
    };
  }

  function payload(
    docs: { nidFront: string; nidBack: string },
    overrides: {
      fullName?: string;
      shopName?: string;
      shopPhone?: string;
      pickupDistrictId?: number;
      pickupThanaId?: string;
      documents?: { type: string; fileKey: string }[];
      payoutAccounts?: {
        method: string;
        accountName: string;
        accountNumber: string;
        isDefault?: boolean;
      }[];
      includePayoutAccounts?: boolean;
    } = {},
  ) {
    const body: Record<string, unknown> = {
      personal: {
        fullName: overrides.fullName ?? "Seller User",
        sellerType: "NURSERY",
        contactPhone: "01712345678",
        businessAddress: "Mirpur, Dhaka",
        tradeLicenseNo: "TRAD-123",
      },
      shop: {
        shopName: overrides.shopName ?? "Green Valley Nursery",
        shopPhone: overrides.shopPhone ?? "01812345678",
        shopDescription: "Seasonal plants grown locally.",
        pickupDistrictId: overrides.pickupDistrictId ?? districtId,
        pickupThanaId: overrides.pickupThanaId,
        shopAddress: "Zindabazar, Sylhet",
      },
      documents: overrides.documents ?? [
        { type: "NID_FRONT", fileKey: docs.nidFront },
        { type: "NID_BACK", fileKey: docs.nidBack },
      ],
    };
    if (overrides.includePayoutAccounts !== false) {
      body.payoutAccounts = overrides.payoutAccounts ?? [];
    }
    return body;
  }

  function submitApplication(
    agent: ReturnType<typeof request.agent>,
    docs: { nidFront: string; nidBack: string },
    overrides: Parameters<typeof payload>[1] = {},
  ) {
    return agent
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .send(payload(docs, overrides));
  }

  async function submitCompleteApplication(
    options: { name?: string; shopName?: string; payoutAccounts?: never[] } = {},
  ) {
    const customer = await registerCustomer({ name: options.name });
    const docs = await uploadDocumentPair(customer.agent);
    const response = await submitApplication(customer.agent, docs, {
      fullName: options.name ?? "Seller User",
      shopName: options.shopName ?? "Green Valley Nursery",
      payoutAccounts: options.payoutAccounts ?? [],
    }).expect(200);
    return { ...customer, docs, response };
  }

  it("guest registers as a customer and submits a complete application atomically", async () => {
    const customer = await registerCustomer();
    expect(
      await prisma.notification.count({
        where: { userId: adminId, title: "New seller application" },
      }),
    ).toBe(0);
    const unstarted = await customer.agent
      .get(`${API}/seller/application`)
      .set("Origin", ORIGIN)
      .expect(403);
    expect(unstarted.body.error.code).toBe("SELLER_PROFILE_MISSING");

    const docs = await uploadDocumentPair(customer.agent);
    const submitted = await submitApplication(customer.agent, docs).expect(200);
    expect(submitted.body.data).toMatchObject({
      status: "PENDING",
      email: customer.email,
      emailVerified: true,
      businessName: "Green Valley Nursery",
      contactPhone: "+8801712345678",
      businessAddress: "Mirpur, Dhaka",
      steps: { personal: true, shop: true, documents: true, payout: false },
      currentStep: "payout",
      shop: {
        name: "Green Valley Nursery",
        phone: "01812345678",
        district: expect.stringContaining("Sylhet"),
        status: "PENDING",
      },
    });
    expect(submitted.body.data.submittedAt).toBeTruthy();
    expect(submitted.body.data.rejectionReason).toBeNull();

    const user = await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } });
    expect(user.role).toBe("CUSTOMER");
    expect(user.name).toBe("Seller User");
    const profiles = await prisma.sellerProfile.findMany({
      where: { userId: customer.userId },
      include: { shops: true, documents: true },
    });
    expect(profiles).toHaveLength(1);
    expect(profiles[0].status).toBe("PENDING");
    expect(profiles[0].shops).toHaveLength(1);
    expect(profiles[0].shops[0].status).toBe("PENDING");
    expect(profiles[0].documents).toHaveLength(2);
    expect(profiles[0].shops[0].slug).toMatch(/^green-valley-nursery-/);
    expect(
      await prisma.notification.count({
        where: { userId: adminId, title: "New seller application" },
      }),
    ).toBe(1);

    const assets = await prisma.uploadedAsset.findMany({
      where: { ownerId: customer.userId, purpose: "seller-document" },
    });
    expect(assets).toHaveLength(2);
    expect(assets.every((asset) => asset.status === "ATTACHED" && asset.url === null)).toBe(
      true,
    );

    // The pending shop is not public and the customer still has no seller role.
    const slug = profiles[0].shops[0].slug;
    const publicShops = await request(server).get(`${API}/shops`).expect(200);
    expect(
      publicShops.body.data.some((shop: { slug: string }) => shop.slug === slug),
    ).toBe(false);
    await request(server).get(`${API}/shops/${slug}`).expect(404);
    await customer.agent.get(`${API}/seller/orders`).set("Origin", ORIGIN).expect(403);

    const admin = await adminAgent();
    const queue = await admin.get(`${API}/admin/sellers?status=PENDING`).expect(200);
    expect(
      queue.body.data.some((profile: { id: string }) => profile.id === profiles[0].id),
    ).toBe(true);
  });

  it("existing customer authenticates and continues without a duplicate account", async () => {
    const customer = await registerCustomer({ name: "Existing Customer" });
    const loginAgent = request.agent(server);
    await loginAgent
      .post(`${API}/auth/login`)
      .set("Origin", ORIGIN)
      .send({ email: customer.email, password: PASSWORD })
      .expect(200);
    const docs = await uploadDocumentPair(loginAgent);
    const submitted = await submitApplication(loginAgent, docs, {
      fullName: "Existing Customer",
      shopName: "Existing Customer Plants",
    }).expect(200);
    expect(submitted.body.data.status).toBe("PENDING");
    expect(await prisma.user.count({ where: { email: customer.email } })).toBe(1);
    expect(await prisma.sellerProfile.count({ where: { userId: customer.userId } })).toBe(1);
    expect(await prisma.sellerProfile.findFirstOrThrow({ where: { userId: customer.userId } }))
      .toMatchObject({ businessName: "Existing Customer Plants", status: "PENDING" });
  });

  it("upgrades the same account on approval and keeps customer and session behavior", async () => {
    const customer = await registerCustomer({ name: "Shopping Seller" });
    const staleAccessToken = extractCookie(customer.registerResponse, "ph_at");
    const staleRefreshToken = extractCookie(customer.registerResponse, "ph_rt");
    expect(accessTokenRole(staleAccessToken)).toBe("CUSTOMER");

    const other = await registerCustomer({ name: "Other Customer" });
    const otherAccessToken = extractCookie(other.registerResponse, "ph_at");

    const docs = await uploadDocumentPair(customer.agent);
    await submitApplication(customer.agent, docs, { fullName: "Shopping Seller" }).expect(200);
    const profile = await prisma.sellerProfile.findUniqueOrThrow({
      where: { userId: customer.userId },
      include: { shops: true },
    });
    await customer.agent.get(`${API}/seller/orders`).set("Origin", ORIGIN).expect(403);

    const pendingPayout = await customer.agent
      .post(`${API}/seller/payout-accounts`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", accountName: "Shopping Seller", accountNumber: "01712345678" });
    expect(pendingPayout.status).toBe(409);
    expect(pendingPayout.body.error.code).toBe("CONFLICT");

    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/sellers/${profile.id}/approve`)
      .set("Origin", ORIGIN)
      .expect(201);

    expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } })).role).toBe(
      "SELLER",
    );
    const publicShop = await request(server)
      .get(`${API}/shops/${profile.shops[0].slug}`)
      .expect(200);
    expect(publicShop.body.data.id).toBe(profile.shops[0].id);

    // The access token still carries CUSTOMER, but protected routes re-read the DB role.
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

    const refreshed = await request(server)
      .post(`${API}/auth/refresh`)
      .set("Cookie", `ph_rt=${staleRefreshToken}`)
      .expect(200);
    expect(accessTokenRole(extractCookie(refreshed, "ph_at"))).toBe("SELLER");

    // A different customer's session and role stay untouched.
    await request(server)
      .get(`${API}/seller/orders`)
      .set("Cookie", `ph_at=${otherAccessToken}`)
      .set("Origin", ORIGIN)
      .expect(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.userId } })).role).toBe(
      "CUSTOMER",
    );

    // The upgraded account keeps customer shopping routes.
    await customer.agent.get(`${API}/cart`).set("Origin", ORIGIN).expect(200);
    await customer.agent.get(`${API}/orders`).set("Origin", ORIGIN).expect(200);
    await customer.agent.get(`${API}/wishlist`).set("Origin", ORIGIN).expect(200);
  });

  it("blocks unverified accounts from submitting and creates no server progress", async () => {
    const customer = await registerCustomer({ verified: false });
    const docs = await uploadDocumentPair(customer.agent);
    const blocked = await submitApplication(customer.agent, docs).expect(403);
    expect(blocked.body.error.code).toBe("EMAIL_NOT_VERIFIED");
    expect(await prisma.sellerProfile.count()).toBe(0);
    expect(await prisma.shop.count()).toBe(0);
    expect(await prisma.notification.count({ where: { title: "New seller application" } })).toBe(
      0,
    );
    expect(
      (
        await prisma.uploadedAsset.findMany({
          where: { ownerId: customer.userId, purpose: "seller-document" },
        })
      ).every((asset) => asset.status === "PENDING"),
    ).toBe(true);

    await prisma.user.update({
      where: { id: customer.userId },
      data: { emailVerifiedAt: new Date() },
    });
    const submitted = await submitApplication(customer.agent, docs).expect(200);
    expect(submitted.body.data.status).toBe("PENDING");
  });

  it("keeps normal customer registration and permanently disables legacy seller signup", async () => {
    const before = await prisma.user.count();
    const legacy = await request(server)
      .post(`${API}/auth/register/seller`)
      .set("Origin", ORIGIN)
      .send({
        email: uniqueEmail("legacy_seller"),
        password: PASSWORD,
        name: "Legacy Seller",
        contactPhone: "01712345678",
      })
      .expect(409);
    expect(legacy.body.error.code).toBe("CONFLICT");
    expect(await prisma.user.count()).toBe(before);
    expect(await prisma.sellerProfile.count()).toBe(0);

    const customer = await registerCustomer();
    expect(customer.registerResponse.body.data.user.role).toBe("CUSTOMER");
  });

  it("neutralizes every legacy draft write endpoint without persisting progress", async () => {
    const customer = await registerCustomer();
    const calls = [
      () => customer.agent.post(`${API}/seller/application/start`).send({}),
      () =>
        customer.agent
          .patch(`${API}/seller/application`)
          .send({ contactPhone: "01712345678" }),
      () =>
        customer.agent
          .patch(`${API}/seller/application/personal`)
          .send({ fullName: "Draft", contactPhone: "01712345678", businessAddress: "Dhaka" }),
      () =>
        customer.agent
          .patch(`${API}/seller/application/shop`)
          .send({ shopName: "Draft Shop", shopPhone: "01812345678" }),
      () =>
        customer.agent
          .patch(`${API}/seller/application/you`)
          .send({ contactPhone: "01712345678", shopName: "Draft Shop" }),
      () => customer.agent.post(`${API}/seller/application/payout/acknowledge`).send({}),
      () =>
        customer.agent
          .post(`${API}/seller/application/documents`)
          .send({ type: "NID_FRONT", fileKey: "documents/draft.pdf" }),
      () =>
        customer.agent.delete(`${API}/seller/application/documents/00000000-0000-0000-0000-000000000000`),
    ];
    for (const call of calls) {
      const response = await call().set("Origin", ORIGIN).expect(409);
      expect(response.body.error.code).toBe("CONFLICT");
    }
    expect(await prisma.sellerProfile.count()).toBe(0);
    expect(await prisma.shop.count()).toBe(0);
    expect(await prisma.sellerDocument.count()).toBe(0);
    expect(await prisma.notification.count({ where: { title: "New seller application" } })).toBe(
      0,
    );
  });

  it("rejects incomplete or invalid final payloads atomically", async () => {
    const customer = await registerCustomer();
    const docs = await uploadDocumentPair(customer.agent);

    await customer.agent
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .send({})
      .expect(400);

    const singleDocument = await submitApplication(customer.agent, docs, {
      documents: [{ type: "NID_FRONT", fileKey: docs.nidFront }],
    }).expect(400);
    expect(singleDocument.body.error.code).toBe("VALIDATION_FAILED");

    const missingBack = await submitApplication(customer.agent, docs, {
      documents: [
        { type: "NID_FRONT", fileKey: docs.nidFront },
        { type: "OTHER", fileKey: docs.nidBack },
      ],
    }).expect(422);
    expect(missingBack.body.error.code).toBe("SELLER_APPLICATION_INCOMPLETE");

    const unknownDistrict = await submitApplication(customer.agent, docs, {
      pickupDistrictId: 999999,
    }).expect(400);
    expect(unknownDistrict.body.error.code).toBe("VALIDATION_FAILED");

    const dhakaWithoutThana = await submitApplication(customer.agent, docs, {
      pickupDistrictId: dhakaDistrictId,
    }).expect(400);
    expect(dhakaWithoutThana.body.error.code).toBe("ADDRESS_THANA_REQUIRED");

    const invalidPayout = await submitApplication(customer.agent, docs, {
      payoutAccounts: [
        { method: "BKASH", accountName: "Seller", accountNumber: "12345" },
      ],
    }).expect(400);
    expect(invalidPayout.body.error.code).toBe("VALIDATION_FAILED");

    const tooLongDescription = await customer.agent
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .send({
        ...payload(docs),
        shop: { ...(payload(docs).shop as Record<string, unknown>), shopDescription: "x".repeat(501) },
      })
      .expect(400);
    expect(tooLongDescription.body.error.code).toBe("VALIDATION_FAILED");

    expect(await prisma.sellerProfile.count()).toBe(0);
    expect(await prisma.shop.count()).toBe(0);
    expect(await prisma.sellerPayoutAccount.count()).toBe(0);
    expect(await prisma.notification.count({ where: { title: "New seller application" } })).toBe(
      0,
    );

    const submitted = await submitApplication(customer.agent, docs).expect(200);
    expect(submitted.body.data.status).toBe("PENDING");
    expect(await prisma.sellerProfile.count()).toBe(1);
  });

  it("only accepts document keys uploaded by the same applicant", async () => {
    const owner = await registerCustomer();
    const ownerDocs = await uploadDocumentPair(owner.agent);
    const attacker = await registerCustomer();
    const attackerDocs = await uploadDocumentPair(attacker.agent);

    const victim = await registerCustomer();
    const victimFront = await uploadDocument(victim.agent);
    const stolen = await submitApplication(victim.agent, {
      nidFront: victimFront,
      nidBack: ownerDocs.nidBack,
    }).expect(400);
    expect(stolen.body.error.code).toBe("VALIDATION_FAILED");

    const forged = await submitApplication(victim.agent, {
      nidFront: victimFront,
      nidBack: "00000000-0000-0000-0000-000000000000.pdf",
    }).expect(400);
    expect(forged.body.error.code).toBe("VALIDATION_FAILED");

    expect(await prisma.sellerProfile.count()).toBe(0);
    expect(
      (
        await prisma.uploadedAsset.findMany({
          where: { publicId: { in: [ownerDocs.nidBack, attackerDocs.nidFront] } },
        })
      ).every((asset) => asset.status === "PENDING"),
    ).toBe(true);
  });

  it("blocks admins, unauthenticated requests and suspended accounts from submitting", async () => {
    const docs = await uploadDocumentPair(
      (await registerCustomer()).agent,
    );
    const admin = await adminAgent();
    const adminSubmit = await admin
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .send(payload(docs))
      .expect(403);
    expect(adminSubmit.body.error.code).toBe("ADMIN_CANNOT_PURCHASE");
    expect(await prisma.sellerProfile.count()).toBe(0);

    await request(server)
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .send(payload(docs))
      .expect(401);

    const suspended = await registerCustomer();
    await prisma.user.update({
      where: { id: suspended.userId },
      data: { status: "SUSPENDED" },
    });
    const suspendedResponse = await submitApplication(suspended.agent, docs);
    expect(suspendedResponse.status).toBe(403);
    expect(["ACCOUNT_SUSPENDED", "FORBIDDEN_ROLE"]).toContain(
      suspendedResponse.body.error?.code,
    );
    expect(await prisma.sellerProfile.count()).toBe(0);
  });

  it("prevents duplicate or escalating submissions for existing seller states", async () => {
    const { agent, userId, docs } = await submitCompleteApplication();
    const duplicate = await submitApplication(agent, docs, {
      shopName: "Second Shop Attempt",
    }).expect(409);
    expect(duplicate.body.error.code).toBe("SELLER_APPLICATION_ALREADY_SUBMITTED");
    const profiles = await prisma.sellerProfile.findMany({
      where: { userId },
      include: { shops: true },
    });
    expect(profiles).toHaveLength(1);
    expect(profiles[0].shops).toHaveLength(1);
    expect(profiles[0].shops[0].name).toBe("Green Valley Nursery");
    expect(await prisma.notification.count({ where: { title: "New seller application" } })).toBe(
      1,
    );

    const admin = await adminAgent();
    await admin.post(`${API}/admin/sellers/${profiles[0].id}/approve`).set("Origin", ORIGIN).expect(201);
    const approvedRetry = await submitApplication(agent, docs).expect(409);
    expect(approvedRetry.body.error.code).toBe("CONFLICT");
    expect((await prisma.sellerProfile.findUniqueOrThrow({ where: { id: profiles[0].id } })).status)
      .toBe("APPROVED");

    const sellerWithoutProfile = await registerCustomer();
    await prisma.user.update({
      where: { id: sellerWithoutProfile.userId },
      data: { role: "SELLER" },
    });
    const sellerDocs = await uploadDocumentPair(sellerWithoutProfile.agent);
    const sellerSubmit = await submitApplication(sellerWithoutProfile.agent, sellerDocs).expect(
      403,
    );
    expect(sellerSubmit.body.error.code).toBe("FORBIDDEN_ROLE");
    expect(
      await prisma.sellerProfile.count({ where: { userId: sellerWithoutProfile.userId } }),
    ).toBe(0);

    const suspendedProfile = await prisma.sellerProfile.create({
      data: {
        userId: sellerWithoutProfile.userId,
        sellerType: "NURSERY",
        businessName: "Suspended Shop",
        contactPhone: "+8801712345678",
        businessAddress: "Mirpur, Dhaka",
        status: "SUSPENDED",
        submittedAt: new Date(),
      },
    });
    const suspendedSubmit = await submitApplication(sellerWithoutProfile.agent, sellerDocs).expect(
      409,
    );
    expect(suspendedSubmit.body.error.code).toBe("CONFLICT");
    expect(
      (await prisma.sellerProfile.findUniqueOrThrow({ where: { id: suspendedProfile.id } })).status,
    ).toBe("SUSPENDED");
  });

  it("reuses a rejected profile and shop on atomic resubmission and clears rejection state", async () => {
    const { agent, userId, docs } = await submitCompleteApplication();
    const profile = await prisma.sellerProfile.findUniqueOrThrow({
      where: { userId },
      include: { shops: true },
    });
    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/sellers/${profile.id}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Trade license unreadable" })
      .expect(201);

    const rejected = await agent.get(`${API}/seller/application`).set("Origin", ORIGIN).expect(200);
    expect(rejected.body.data.status).toBe("REJECTED");
    expect(rejected.body.data.rejectionReason).toBe("Trade license unreadable");

    const replacementDocs = await uploadDocumentPair(agent);
    const resubmitted = await submitApplication(agent, replacementDocs, {
      shopName: "Green Valley Nursery 2",
      fullName: "Seller User Updated",
    }).expect(200);
    expect(resubmitted.body.data).toMatchObject({
      status: "PENDING",
      businessName: "Green Valley Nursery 2",
      rejectionReason: null,
      shop: { id: profile.shops[0].id, name: "Green Valley Nursery 2", status: "PENDING" },
    });

    const profiles = await prisma.sellerProfile.findMany({
      where: { userId },
      include: { shops: true, documents: true },
    });
    expect(profiles).toHaveLength(1);
    expect(profiles[0].id).toBe(profile.id);
    expect(profiles[0].shops).toHaveLength(1);
    expect(profiles[0].shops[0].id).toBe(profile.shops[0].id);
    expect(profiles[0].documents.map((document) => document.fileKey).sort()).toEqual(
      [replacementDocs.nidFront, replacementDocs.nidBack].sort(),
    );

    const oldAssets = await prisma.uploadedAsset.findMany({
      where: { publicId: { in: [docs.nidFront, docs.nidBack] } },
      select: { status: true },
    });
    expect(oldAssets.every((asset) => asset.status === "ATTACHED")).toBe(true);
  });

  it("hides DRAFT and unsubmitted profiles from admin lists, actions and documents", async () => {
    const draftUser = await registerCustomer({ name: "Draft User" });
    const draft = await prisma.sellerProfile.create({
      data: {
        userId: draftUser.userId,
        sellerType: "NURSERY",
        businessName: "Draft Shop",
        contactPhone: "+8801712345678",
        businessAddress: "Mirpur, Dhaka",
        status: "DRAFT",
      },
    });
    const draftShop = await prisma.shop.create({
      data: {
        sellerProfileId: draft.id,
        name: "Draft Shop",
        slug: `draft-shop-${Date.now()}`,
        status: "PENDING",
      },
    });
    const draftDocument = await prisma.sellerDocument.create({
      data: {
        sellerProfileId: draft.id,
        type: "NID_FRONT",
        fileKey: "draft.pdf",
      },
    });

    const pendingUnsubmitted = await prisma.sellerProfile.create({
      data: {
        userId: (await registerCustomer()).userId,
        sellerType: "NURSERY",
        businessName: "Unsubmitted Legacy",
        contactPhone: "+8801712345678",
        businessAddress: "Mirpur, Dhaka",
        status: "PENDING",
        submittedAt: null,
      },
    });

    const admin = await adminAgent();
    const list = await admin.get(`${API}/admin/sellers?limit=50`).expect(200);
    const listedIds = list.body.data.map((profile: { id: string }) => profile.id);
    expect(listedIds).not.toContain(draft.id);
    expect(listedIds).not.toContain(pendingUnsubmitted.id);

    await admin.get(`${API}/admin/sellers/${draft.id}`).set("Origin", ORIGIN).expect(404);
    await admin
      .post(`${API}/admin/sellers/${draft.id}/approve`)
      .set("Origin", ORIGIN)
      .expect(404);
    await admin
      .post(`${API}/admin/sellers/${draft.id}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Should not be visible" })
      .expect(404);
    await admin
      .get(`${API}/admin/sellers/${draft.id}/documents/${draftDocument.id}`)
      .set("Origin", ORIGIN)
      .expect(404);
    expect(
      (await prisma.sellerProfile.findUniqueOrThrow({ where: { id: draft.id } })).status,
    ).toBe("DRAFT");
    expect(
      (await prisma.shop.findUniqueOrThrow({ where: { id: draftShop.id } })).status,
    ).toBe("PENDING");

    // Submitted applications become visible immediately.
    const { response } = await submitCompleteApplication();
    const submittedId = response.body.data.id as string;
    const afterSubmit = await admin.get(`${API}/admin/sellers/${submittedId}`).expect(200);
    expect(afterSubmit.body.data.status).toBe("PENDING");
    const pendingQueue = await admin.get(`${API}/admin/sellers?status=PENDING`).expect(200);
    expect(
      pendingQueue.body.data.some((profile: { id: string }) => profile.id === submittedId),
    ).toBe(true);
  });

  it("treats a skipped optional payout step as pending without blocking submission", async () => {
    const customer = await registerCustomer();
    const docs = await uploadDocumentPair(customer.agent);
    const submitted = await submitApplication(customer.agent, docs, {
      includePayoutAccounts: false,
    }).expect(200);
    expect(submitted.body.data.status).toBe("PENDING");
    expect(submitted.body.data.steps.payout).toBe(false);
    expect(submitted.body.data.currentStep).toBe("payout");
    expect(submitted.body.data.payoutAcknowledgedAt).toBeNull();
    expect(await prisma.sellerPayoutAccount.count()).toBe(0);
    expect(
      await prisma.notification.count({
        where: { userId: adminId, title: "New seller application" },
      }),
    ).toBe(1);

    const admin = await adminAgent();
    const detail = await admin.get(`${API}/admin/sellers/${submitted.body.data.id}`).expect(200);
    expect(detail.body.data.payoutAccounts).toEqual([]);
    expect(detail.body.data.status).toBe("PENDING");
  });

  it("stores saved payout accounts encrypted and marks the payout step complete", async () => {
    const customer = await registerCustomer();
    const docs = await uploadDocumentPair(customer.agent);
    const submitted = await submitApplication(customer.agent, docs, {
      payoutAccounts: [
        {
          method: "BKASH",
          accountName: "Green Valley Nursery",
          accountNumber: "01712345678",
          isDefault: true,
        },
        {
          method: "NAGAD",
          accountName: "Green Valley Backup",
          accountNumber: "01812345678",
          isDefault: true,
        },
      ],
    }).expect(200);
    expect(submitted.body.data.steps.payout).toBe(true);
    expect(submitted.body.data.currentStep).toBe("review");

    const rows = await prisma.sellerPayoutAccount.findMany({
      where: { sellerProfileId: submitted.body.data.id },
      orderBy: { method: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.isDefault)).toHaveLength(1);
    for (const row of rows) {
      expect(row.accountNumberEnc).not.toContain("01712345678");
      expect(row.accountNumberEnc).not.toContain("01812345678");
      expect(row.accountMasked).toBe("****5678");
    }
    const list = await customer.agent
      .get(`${API}/seller/payout-accounts`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data[0]).toMatchObject({ accountMasked: "****5678", isDefault: true });
    expect(JSON.stringify(list.body.data)).not.toContain("01712345678");
    expect(JSON.stringify(list.body.data)).not.toContain("01812345678");
  });

  it("updates saved payout data on rejected resubmission and derives Complete from saved rows", async () => {
    const customer = await registerCustomer();
    const docs = await uploadDocumentPair(customer.agent);
    const submitted = await submitApplication(customer.agent, docs, {
      payoutAccounts: [
        {
          method: "BKASH",
          accountName: "Old Account",
          accountNumber: "01712345678",
          isDefault: true,
        },
      ],
    }).expect(200);
    expect(submitted.body.data.steps.payout).toBe(true);

    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/sellers/${submitted.body.data.id}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Update payout data" })
      .expect(201);

    const resubmitted = await submitApplication(customer.agent, docs, {
      payoutAccounts: [
        {
          method: "NAGAD",
          accountName: "Updated Account",
          accountNumber: "01912345678",
          isDefault: true,
        },
      ],
    }).expect(200);
    expect(resubmitted.body.data.status).toBe("PENDING");
    expect(resubmitted.body.data.steps.payout).toBe(true);
    expect(resubmitted.body.data.currentStep).toBe("review");

    const rows = await prisma.sellerPayoutAccount.findMany({
      where: { sellerProfileId: submitted.body.data.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      method: "NAGAD",
      accountName: "Updated Account",
      accountMasked: "****5678",
      isDefault: true,
    });
    expect(rows[0].accountNumberEnc).not.toContain("01912345678");
  });

  it("returns payout status to Pending when resubmission removes saved payout data", async () => {
    const customer = await registerCustomer();
    const docs = await uploadDocumentPair(customer.agent);
    const submitted = await submitApplication(customer.agent, docs, {
      payoutAccounts: [
        {
          method: "BKASH",
          accountName: "Old Account",
          accountNumber: "01712345678",
          isDefault: true,
        },
      ],
    }).expect(200);
    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/sellers/${submitted.body.data.id}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Remove payout" })
      .expect(201);

    const resubmitted = await submitApplication(customer.agent, docs, {
      payoutAccounts: [],
    }).expect(200);
    expect(resubmitted.body.data.status).toBe("PENDING");
    expect(resubmitted.body.data.steps.payout).toBe(false);
    expect(resubmitted.body.data.currentStep).toBe("payout");
    expect(
      await prisma.sellerPayoutAccount.count({
        where: { sellerProfileId: submitted.body.data.id },
      }),
    ).toBe(0);
  });

  it("keeps payout account wallet changes locked until approval and ownership-scoped afterwards", async () => {
    const customer = await registerCustomer();
    const docs = await uploadDocumentPair(customer.agent);
    const submitted = await submitApplication(customer.agent, docs).expect(200);
    const profileId = submitted.body.data.id as string;

    const pendingCreate = await customer.agent
      .post(`${API}/seller/payout-accounts`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", accountName: "Seller", accountNumber: "01712345678" });
    expect(pendingCreate.status).toBe(409);
    expect(pendingCreate.body.error.code).toBe("CONFLICT");
    const pendingRemove = await customer.agent
      .delete(`${API}/seller/payout-accounts/00000000-0000-0000-0000-000000000000`)
      .set("Origin", ORIGIN);
    expect(pendingRemove.status).toBe(409);

    const admin = await adminAgent();
    await admin.post(`${API}/admin/sellers/${profileId}/approve`).set("Origin", ORIGIN).expect(201);

    const created = await customer.agent
      .post(`${API}/seller/payout-accounts`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", accountName: "Seller", accountNumber: "01712345678" })
      .expect(201);
    expect(created.body.data.accountMasked).toBe("****5678");
    expect(JSON.stringify(created.body.data)).not.toContain("01712345678");

    const other = await registerCustomer();
    await other.agent
      .delete(`${API}/seller/payout-accounts/${created.body.data.id}`)
      .set("Origin", ORIGIN)
      .expect(403);

    await customer.agent
      .delete(`${API}/seller/payout-accounts/${created.body.data.id}`)
      .set("Origin", ORIGIN)
      .expect(204);
    const remaining = await prisma.sellerPayoutAccount.count({ where: { sellerProfileId: profileId } });
    expect(remaining).toBe(0);
  });

  it("streams submitted application documents to admins only and expires rejected documents", async () => {
    const { agent, userId, docs, response } = await submitCompleteApplication();
    const profileId = response.body.data.id as string;
    const documents = await prisma.sellerDocument.findMany({
      where: { sellerProfileId: profileId },
      orderBy: { type: "asc" },
    });
    expect(documents).toHaveLength(2);
    const firstDocument = documents[0];

    const admin = await adminAgent();
    const streamed = await admin
      .get(`${API}/admin/sellers/${profileId}/documents/${firstDocument.id}`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(String(streamed.headers["content-type"])).toContain("pdf");
    expect(Number(streamed.headers["content-length"])).toBeGreaterThan(0);

    await agent
      .get(`${API}/admin/sellers/${profileId}/documents/${firstDocument.id}`)
      .set("Origin", ORIGIN)
      .expect(403);
    const other = await registerCustomer();
    await other.agent
      .get(`${API}/admin/sellers/${profileId}/documents/${firstDocument.id}`)
      .set("Origin", ORIGIN)
      .expect(403);
    await admin
      .get(
        `${API}/admin/sellers/00000000-0000-0000-0000-000000000000/documents/${firstDocument.id}`,
      )
      .set("Origin", ORIGIN)
      .expect(404);
    await admin
      .get(
        `${API}/admin/sellers/${profileId}/documents/00000000-0000-0000-0000-000000000000`,
      )
      .set("Origin", ORIGIN)
      .expect(404);

    await admin
      .post(`${API}/admin/sellers/${profileId}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Replace documents" })
      .expect(201);
    const replacement = await uploadDocumentPair(agent);
    await submitApplication(agent, replacement).expect(200);

    const replaced = await prisma.sellerDocument.findMany({
      where: { sellerProfileId: profileId },
      orderBy: { type: "asc" },
    });
    expect(replaced).toHaveLength(2);
    expect(replaced.some((document) => document.id === firstDocument.id)).toBe(false);
    await admin
      .get(`${API}/admin/sellers/${profileId}/documents/${firstDocument.id}`)
      .set("Origin", ORIGIN)
      .expect(404);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).role,
    ).toBe("CUSTOMER");
    expect(replacement.nidFront).not.toBe(docs.nidFront);
  });
});
