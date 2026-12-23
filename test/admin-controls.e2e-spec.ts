import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { hashPassword } from "../src/common/utils/password";
import { AppConfigService } from "../src/config/app-config.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { resetDatabase } from "./cleanup";
import { clearSettings } from "./settings-test-helper";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";
const PASSWORD = "Str0ngPass1!";

function suffix(): string {
  return `${Date.now()}_${randomUUID().slice(0, 8)}`;
}

describe("Admin canonical stats, audit logs and approval gates (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;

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
    await clearSettings(app, prisma);
  });

  afterEach(async () => {
    await clearSettings(app, prisma);
  });

  async function createAdmin() {
    const email = `admin_${suffix()}@example.com`;
    const user = await prisma.user.create({
      data: {
        email,
        name: "Admin",
        passwordHash: await hashPassword(PASSWORD),
        role: "ADMIN",
        emailVerifiedAt: new Date(),
      },
    });
    const agent = request.agent(server);
    await agent.post(`${API}/auth/login`).set("Origin", ORIGIN).send({ email, password: PASSWORD }).expect(200);
    return { agent, userId: user.id, email };
  }

  async function createDistrict(name = "Sylhet") {
    const district = await prisma.district.create({
      data: { name: `${name} ${suffix()}`, nameBn: name, division: name },
    });
    return district.id;
  }

  async function registerCustomer() {
    const email = `customer_${suffix()}@example.com`;
    const agent = request.agent(server);
    const response = await agent
      .post(`${API}/auth/register`)
      .set("Origin", ORIGIN)
      .send({ email, password: PASSWORD, name: "Applicant Customer" })
      .expect(201);
    const userId = response.body.data.user.id as string;
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    return { agent, userId, email };
  }

  async function uploadDocuments(agent: ReturnType<typeof request.agent>) {
    async function upload() {
      const response = await agent
        .post(`${API}/uploads/documents`)
        .set("Origin", ORIGIN)
        .attach("file", Buffer.from("%PDF-1.4\n% test document\n"), {
          filename: `nid-${suffix()}.pdf`,
          contentType: "application/pdf",
        })
        .expect(201);
      return response.body.data.key as string;
    }
    return { nidFront: await upload(), nidBack: await upload() };
  }

  function applicationPayload(
    docs: { nidFront: string; nidBack: string },
    districtId: number,
    overrides: { fullName?: string; shopName?: string } = {},
  ) {
    return {
      personal: {
        fullName: overrides.fullName ?? "Applicant Customer",
        sellerType: "NURSERY",
        contactPhone: "01712345678",
        businessAddress: "Mirpur, Dhaka",
        tradeLicenseNo: "TRAD-123",
      },
      shop: {
        shopName: overrides.shopName ?? "Green Valley Nursery",
        shopPhone: "01812345678",
        shopDescription: "Seasonal plants grown locally.",
        pickupDistrictId: districtId,
        shopAddress: "Zindabazar, Sylhet",
      },
      documents: [
        { type: "NID_FRONT", fileKey: docs.nidFront },
        { type: "NID_BACK", fileKey: docs.nidBack },
      ],
      payoutAccounts: [],
    };
  }

  function submitApplication(
    agent: ReturnType<typeof request.agent>,
    docs: { nidFront: string; nidBack: string },
    districtId: number,
    overrides: { fullName?: string; shopName?: string } = {},
    userAgent?: string,
  ) {
    let pending = agent
      .post(`${API}/seller/application/submit`)
      .set("Origin", ORIGIN)
      .send(applicationPayload(docs, districtId, overrides));
    if (userAgent) {
      pending = pending.set("User-Agent", userAgent);
    }
    return pending;
  }

  async function pendingApplication(
    overrides: { fullName?: string; shopName?: string; userAgent?: string } = {},
  ) {
    const admin = await createAdmin();
    const districtId = await createDistrict();
    const customer = await registerCustomer();
    const docs = await uploadDocuments(customer.agent);
    const submitted = await submitApplication(
      customer.agent,
      docs,
      districtId,
      overrides,
      overrides.userAgent,
    ).expect(200);
    const profileId = submitted.body.data.id as string;
    const shop = await prisma.shop.findFirstOrThrow({ where: { sellerProfileId: profileId } });
    return { admin, districtId, customer, docs, profileId, shop };
  }

  async function stats(agent: ReturnType<typeof request.agent>) {
    const response = await agent.get(`${API}/admin/users/stats`).expect(200);
    return response.body.data as Record<string, number>;
  }

  it("keeps admin review moderation endpoints accessible to admins and closed to non-admins", async () => {
    const admin = await createAdmin();
    const customer = await registerCustomer();

    await admin.agent.get(`${API}/admin/review-reports`).expect(200);
    const missingReview = randomUUID();
    await admin.agent
      .post(`${API}/admin/reviews/${missingReview}/hide`)
      .set("Origin", ORIGIN)
      .expect(404);
    await customer.agent.get(`${API}/admin/review-reports`).expect(403);
    await customer.agent
      .post(`${API}/admin/reviews/${missingReview}/hide`)
      .set("Origin", ORIGIN)
      .expect(403);
    await request(server).get(`${API}/admin/review-reports`).expect(401);
  });

  it("counts a pending applicant as one customer and upgrades only after approval", async () => {
    const { admin, customer, profileId, shop } = await pendingApplication();

    const applicant = await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } });
    expect(applicant.role).toBe("CUSTOMER");
    expect(
      await prisma.sellerProfile.findUniqueOrThrow({ where: { id: profileId } }),
    ).toMatchObject({ status: "PENDING", userId: customer.userId });
    expect(shop.status).toBe("PENDING");

    expect(await stats(admin.agent)).toEqual({
      allUsers: 2,
      customers: 1,
      sellers: 0,
      approvedSellers: 0,
      admins: 1,
      pendingApplications: 1,
      rejectedApplications: 0,
      suspendedSellers: 0,
    });

    const customers = await admin.agent.get(`${API}/admin/users?role=CUSTOMER`).expect(200);
    expect(customers.body.data.map((row: { id: string }) => row.id)).toContain(customer.userId);
    const sellers = await admin.agent.get(`${API}/admin/users?role=SELLER`).expect(200);
    expect(sellers.body.meta.total).toBe(0);

    const overviewBefore = await admin.agent
      .get(`${API}/admin/analytics/overview`)
      .expect(200);
    expect(overviewBefore.body.data.newSellers).toBe(0);

    const detail = await admin.agent.get(`${API}/admin/sellers/${profileId}`).expect(200);
    expect(detail.body.data.status).toBe("PENDING");
    expect(Array.isArray(detail.body.data.documents)).toBe(true);

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/approve`)
      .set("Origin", ORIGIN)
      .expect(201);

    const approved = await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } });
    expect(approved.role).toBe("SELLER");
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } })).status).toBe(
      "ACTIVE",
    );
    expect(await stats(admin.agent)).toEqual({
      allUsers: 2,
      customers: 0,
      sellers: 1,
      approvedSellers: 1,
      admins: 1,
      pendingApplications: 0,
      rejectedApplications: 0,
      suspendedSellers: 0,
    });

    const overviewAfter = await admin.agent
      .get(`${API}/admin/analytics/overview`)
      .expect(200);
    expect(overviewAfter.body.data.newSellers).toBe(1);

    const duplicateApprove = await admin.agent
      .post(`${API}/admin/sellers/${profileId}/approve`)
      .set("Origin", ORIGIN)
      .expect(409);
    expect(duplicateApprove.body.error.code).toBe("CONFLICT");

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/suspend`)
      .set("Origin", ORIGIN)
      .send({ reason: "Policy review" })
      .expect(201);

    expect(await stats(admin.agent)).toEqual({
      allUsers: 2,
      customers: 0,
      sellers: 1,
      approvedSellers: 0,
      admins: 1,
      pendingApplications: 0,
      rejectedApplications: 0,
      suspendedSellers: 1,
    });
    const suspendedUser = await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } });
    expect(suspendedUser.role).toBe("SELLER");
    const suspendedCustomers = await admin.agent
      .get(`${API}/admin/users?role=CUSTOMER`)
      .expect(200);
    expect(suspendedCustomers.body.meta.total).toBe(0);
    const suspendedQueue = await admin.agent
      .get(`${API}/admin/sellers?status=SUSPENDED`)
      .expect(200);
    expect(
      suspendedQueue.body.data.some((row: { id: string }) => row.id === profileId),
    ).toBe(true);

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/reactivate`)
      .set("Origin", ORIGIN)
      .expect(201);
    expect(await stats(admin.agent)).toMatchObject({
      approvedSellers: 1,
      suspendedSellers: 0,
      customers: 0,
      allUsers: 2,
    });
  });

  it("keeps rejected applications separate from approved sellers and customers", async () => {
    const { admin, customer, profileId, shop } = await pendingApplication();

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Trade license unreadable" })
      .expect(201);

    expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } })).role).toBe(
      "CUSTOMER",
    );
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } })).status).toBe(
      "REJECTED",
    );
    expect(await stats(admin.agent)).toEqual({
      allUsers: 2,
      customers: 1,
      sellers: 0,
      approvedSellers: 0,
      admins: 1,
      pendingApplications: 0,
      rejectedApplications: 1,
      suspendedSellers: 0,
    });

    const rejected = await admin.agent.get(`${API}/admin/sellers?status=REJECTED`).expect(200);
    expect(rejected.body.data.some((row: { id: string }) => row.id === profileId)).toBe(true);

    const rejectAgain = await admin.agent
      .post(`${API}/admin/sellers/${profileId}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Already rejected" })
      .expect(409);
    expect(rejectAgain.body.error.code).toBe("CONFLICT");

    const approveRejected = await admin.agent
      .post(`${API}/admin/sellers/${profileId}/approve`)
      .set("Origin", ORIGIN)
      .expect(409);
    expect(approveRejected.body.error.code).toBe("CONFLICT");
  });

  it("records one submission audit and lists logs newest-first with optional filters and pagination", async () => {
    const { admin, customer, profileId } = await pendingApplication({
      userAgent: "planthaat-e2e-agent",
    });

    const submissionLogs = await prisma.auditLog.findMany({
      where: { action: "seller.application.submit" },
    });
    expect(submissionLogs).toHaveLength(1);
    expect(submissionLogs[0]).toMatchObject({
      actorId: customer.userId,
      actorRole: "CUSTOMER",
      action: "seller.application.submit",
      entityType: "SellerProfile",
      entityId: profileId,
      before: null,
      after: {
        status: "PENDING",
        businessName: "Green Valley Nursery",
        resubmission: false,
      },
      userAgent: "planthaat-e2e-agent",
    });
    expect(submissionLogs[0].ipAddress).toBeTruthy();

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/approve`)
      .set("Origin", ORIGIN)
      .expect(201);
    expect(await prisma.auditLog.count({ where: { action: "seller.approve" } })).toBe(1);

    const base = new Date("2000-01-01T00:00:00.000Z").getTime();
    for (const [index, action] of ["fixture.oldest", "fixture.middle", "fixture.newest"].entries()) {
      await prisma.auditLog.create({
        data: {
          actorId: "fixture-actor",
          actorRole: "ADMIN",
          action,
          entityType: "Fixture",
          entityId: `fixture-${index}`,
          createdAt: new Date(base + index * 60_000),
        },
      });
    }

    const all = await admin.agent.get(`${API}/admin/audit-logs`).expect(200);
    expect(all.body.meta.total).toBe(5);
    expect(all.body.data).toHaveLength(5);
    const timestamps = all.body.data.map((log: { createdAt: string }) => Date.parse(log.createdAt));
    expect(timestamps).toEqual([...timestamps].sort((a, b) => b - a));
    expect(
      all.body.data[all.body.data.length - 1],
    ).toMatchObject({ action: "fixture.oldest", entityType: "Fixture" });
    expect(all.body.data.some((log: { action: string }) => log.action === "seller.approve")).toBe(
      true,
    );
    expect(
      all.body.data.some((log: { action: string }) => log.action === "seller.application.submit"),
    ).toBe(true);

    const byAction = await admin.agent
      .get(`${API}/admin/audit-logs?action=seller.application.submit`)
      .expect(200);
    expect(byAction.body.meta.total).toBe(1);
    expect(byAction.body.data[0].entityId).toBe(profileId);

    const byEntity = await admin.agent
      .get(`${API}/admin/audit-logs?entityType=Fixture`)
      .expect(200);
    expect(byEntity.body.meta.total).toBe(3);
    expect(
      byEntity.body.data.every((log: { entityType: string }) => log.entityType === "Fixture"),
    ).toBe(true);

    const byActor = await admin.agent
      .get(`${API}/admin/audit-logs?actorId=${encodeURIComponent(customer.userId)}`)
      .expect(200);
    expect(byActor.body.meta.total).toBe(1);
    expect(byActor.body.data[0].actorId).toBe(customer.userId);

    const pageOne = await admin.agent
      .get(`${API}/admin/audit-logs?limit=2&page=1`)
      .expect(200);
    expect(pageOne.body.meta).toMatchObject({ page: 1, limit: 2, total: 5, totalPages: 3 });
    expect(pageOne.body.data).toHaveLength(2);
    const pageTwo = await admin.agent
      .get(`${API}/admin/audit-logs?limit=2&page=2`)
      .expect(200);
    expect(pageTwo.body.data).toHaveLength(2);
    const pageThree = await admin.agent
      .get(`${API}/admin/audit-logs?limit=2&page=3`)
      .expect(200);
    expect(pageThree.body.data).toHaveLength(1);
    const ids = new Set([
      ...pageOne.body.data.map((log: { id: string }) => log.id),
      ...pageTwo.body.data.map((log: { id: string }) => log.id),
      ...pageThree.body.data.map((log: { id: string }) => log.id),
    ]);
    expect(ids.size).toBe(5);

    const filteredPageTwo = await admin.agent
      .get(`${API}/admin/audit-logs?entityType=Fixture&limit=2&page=2`)
      .expect(200);
    expect(filteredPageTwo.body.meta).toMatchObject({ total: 3, totalPages: 2 });
    expect(filteredPageTwo.body.data).toHaveLength(1);
    expect(filteredPageTwo.body.data[0].action).toBe("fixture.oldest");

    await customer.agent.get(`${API}/admin/audit-logs`).expect(403);
    await request(server).get(`${API}/admin/audit-logs`).expect(401);
  });

  it("records a new submission audit on rejected resubmission without activating the shop", async () => {
    const { admin, districtId, customer, docs, profileId, shop } = await pendingApplication({
      shopName: "First Submission Shop",
    });

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Documents unclear" })
      .expect(201);

    await submitApplication(
      customer.agent,
      docs,
      districtId,
      { shopName: "Resubmitted Shop" },
      "planthaat-resubmit-agent",
    ).expect(200);

    const profile = await prisma.sellerProfile.findUniqueOrThrow({ where: { id: profileId } });
    expect(profile).toMatchObject({
      status: "PENDING",
      businessName: "Resubmitted Shop",
      rejectionReason: null,
    });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } })).role).toBe(
      "CUSTOMER",
    );
    const resubmittedShop = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
    expect(resubmittedShop.status).toBe("PENDING");
    expect(resubmittedShop.approvedAt).toBeNull();

    const logs = await prisma.auditLog.findMany({
      where: { action: "seller.application.submit", entityId: profileId },
      orderBy: { createdAt: "asc" },
    });
    expect(logs).toHaveLength(2);
    expect(logs[1]).toMatchObject({
      actorId: customer.userId,
      actorRole: "CUSTOMER",
      before: { status: "REJECTED" },
      after: {
        status: "PENDING",
        businessName: "Resubmitted Shop",
        resubmission: true,
      },
      userAgent: "planthaat-resubmit-agent",
    });
  });

  it("blocks operational shop, seller and payout actions for pending and rejected applicants", async () => {
    const admin = await createAdmin();
    for (const targetStatus of ["PENDING", "REJECTED"] as const) {
      const districtId = await createDistrict();
      const customer = await registerCustomer();
      const docs = await uploadDocuments(customer.agent);
      const submitted = await submitApplication(customer.agent, docs, districtId).expect(200);
      const profileId = submitted.body.data.id as string;
      const shop = await prisma.shop.findFirstOrThrow({ where: { sellerProfileId: profileId } });

      if (targetStatus === "REJECTED") {
        await admin.agent
          .post(`${API}/admin/sellers/${profileId}/reject`)
          .set("Origin", ORIGIN)
          .send({ reason: "Not eligible" })
          .expect(201);
      }

      // Review actions remain available.
      await admin.agent.get(`${API}/admin/sellers/${profileId}`).expect(200);
      await admin.agent.get(`${API}/admin/sellers?status=${targetStatus}`).expect(200);

      const attempts: (() => request.Test)[] = [
        () =>
          admin.agent
            .post(`${API}/admin/shops/${shop.id}/dues-grace`)
            .set("Origin", ORIGIN)
            .send({ days: 3, reason: "Trying to grant grace" }),
        () =>
          admin.agent
            .delete(`${API}/admin/shops/${shop.id}/dues-grace`)
            .set("Origin", ORIGIN),
        () =>
          admin.agent
            .post(`${API}/admin/shops/${shop.id}/suspend`)
            .set("Origin", ORIGIN)
            .send({ reason: "Trying to suspend shop" }),
        () =>
          admin.agent
            .post(`${API}/admin/shops/${shop.id}/reactivate`)
            .set("Origin", ORIGIN),
        () =>
          admin.agent
            .post(`${API}/admin/sellers/${profileId}/suspend`)
            .set("Origin", ORIGIN)
            .send({ reason: "Trying to suspend seller" }),
        () =>
          admin.agent
            .post(`${API}/admin/sellers/${profileId}/reactivate`)
            .set("Origin", ORIGIN),
        () =>
          admin.agent
            .post(`${API}/admin/sellers/${profileId}/bulk-cancel-orders`)
            .set("Origin", ORIGIN)
            .send({ reason: "Trying to cancel orders" }),
        () =>
          admin.agent
            .post(`${API}/admin/sellers/${profileId}/dues-payments`)
            .set("Origin", ORIGIN)
            .send({ amount: 50, method: "BKASH", reference: "BLOCKED-1" }),
        () =>
          admin.agent
            .post(`${API}/admin/sellers/${profileId}/adjustments`)
            .set("Origin", ORIGIN)
            .send({ amount: 100, note: "Trying to credit" }),
        () =>
          admin.agent
            .post(`${API}/admin/payouts`)
            .set("Origin", ORIGIN)
            .send({ sellerProfileId: profileId, amount: 100, method: "BKASH" }),
      ];

      for (const attempt of attempts) {
        const response = await attempt();
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe("SELLER_NOT_APPROVED");
      }

      const unchangedProfile = await prisma.sellerProfile.findUniqueOrThrow({
        where: { id: profileId },
      });
      expect(unchangedProfile.status).toBe(targetStatus);
      const unchangedShop = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
      expect(unchangedShop.status).toBe(targetStatus === "PENDING" ? "PENDING" : "REJECTED");
      expect(
        await prisma.auditLog.count({
          where: {
            entityId: { in: [profileId, shop.id] },
            action: {
              in: [
                "shop.suspend",
                "shop.reactivate",
                "shop.dues_grace",
                "shop.dues_grace_clear",
                "seller.suspend",
                "seller.reactivate",
                "seller.bulk_cancel_orders",
                "seller.dues_payment",
                "seller.adjustment",
              ],
            },
          },
        }),
      ).toBe(0);
    }
  });

  it("allows operational actions after approval and blocks finance and shop controls while suspended", async () => {
    const { admin, customer, profileId, shop } = await pendingApplication();
    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/approve`)
      .set("Origin", ORIGIN)
      .expect(201);

    const grace = await admin.agent
      .post(`${API}/admin/shops/${shop.id}/dues-grace`)
      .set("Origin", ORIGIN)
      .send({ days: 3, reason: "Seasonal grace period" })
      .expect(200);
    expect(grace.body.data.reason).toBe("Seasonal grace period");
    await admin.agent
      .delete(`${API}/admin/shops/${shop.id}/dues-grace`)
      .set("Origin", ORIGIN)
      .expect(200);

    const shopSuspend = await admin.agent
      .post(`${API}/admin/shops/${shop.id}/suspend`)
      .set("Origin", ORIGIN)
      .send({ reason: "Temporary shop issue" })
      .expect(200);
    expect(shopSuspend.body.data).toEqual({ suspended: true });
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } })).status).toBe(
      "SUSPENDED",
    );
    const shopReactivate = await admin.agent
      .post(`${API}/admin/shops/${shop.id}/reactivate`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(shopReactivate.body.data).toEqual({ reactivated: true });

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/adjustments`)
      .set("Origin", ORIGIN)
      .send({ amount: 1000, note: "Opening adjustment" })
      .expect(200);
    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/dues-payments`)
      .set("Origin", ORIGIN)
      .send({ amount: 50, method: "BKASH", reference: "DUES-1" })
      .expect(200);
    const payout = await admin.agent
      .post(`${API}/admin/payouts`)
      .set("Origin", ORIGIN)
      .send({
        sellerProfileId: profileId,
        amount: 100,
        method: "BKASH",
        reference: "PAY-1",
      })
      .expect(201);
    const payoutId = payout.body.data.id as string;
    const updatedPayout = await admin.agent
      .patch(`${API}/admin/payouts/${payoutId}`)
      .set("Origin", ORIGIN)
      .send({ status: "PAID" })
      .expect(200);
    expect(updatedPayout.body.data.status).toBe("PAID");

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/suspend`)
      .set("Origin", ORIGIN)
      .send({ reason: "Policy suspension", cancelOpenOrders: false })
      .expect(201);

    const blockedWhileSuspended: (() => request.Test)[] = [
      () =>
        admin.agent
          .post(`${API}/admin/shops/${shop.id}/dues-grace`)
          .set("Origin", ORIGIN)
          .send({ days: 3, reason: "Should stay blocked" }),
      () =>
        admin.agent
          .post(`${API}/admin/shops/${shop.id}/suspend`)
          .set("Origin", ORIGIN)
          .send({ reason: "Should stay blocked" }),
      () =>
        admin.agent
          .post(`${API}/admin/shops/${shop.id}/reactivate`)
          .set("Origin", ORIGIN),
      () =>
        admin.agent
          .post(`${API}/admin/sellers/${profileId}/dues-payments`)
          .set("Origin", ORIGIN)
          .send({ amount: 50, method: "BKASH", reference: "DUES-2" }),
      () =>
        admin.agent
          .post(`${API}/admin/sellers/${profileId}/adjustments`)
          .set("Origin", ORIGIN)
          .send({ amount: 10, note: "Should stay blocked" }),
      () =>
        admin.agent
          .post(`${API}/admin/payouts`)
          .set("Origin", ORIGIN)
          .send({ sellerProfileId: profileId, amount: 50, method: "BKASH" }),
      () =>
        admin.agent
          .patch(`${API}/admin/payouts/${payoutId}`)
          .set("Origin", ORIGIN)
          .send({ note: "Should stay blocked" }),
    ];
    for (const attempt of blockedWhileSuspended) {
      const response = await attempt();
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("SELLER_NOT_APPROVED");
    }

    // Suspended sellers remain distinct from customers and cannot be rejected.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.userId } })).role).toBe(
      "SELLER",
    );
    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/reject`)
      .set("Origin", ORIGIN)
      .send({ reason: "Not a pending application" })
      .expect(409);

    await admin.agent
      .post(`${API}/admin/sellers/${profileId}/reactivate`)
      .set("Origin", ORIGIN)
      .expect(201);
    await admin.agent
      .post(`${API}/admin/shops/${shop.id}/dues-grace`)
      .set("Origin", ORIGIN)
      .send({ days: 3, reason: "Restored after reactivation" })
      .expect(200);
  });
});
