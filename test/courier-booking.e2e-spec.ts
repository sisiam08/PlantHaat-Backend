import { createHmac } from "node:crypto";
import { randomUUID } from "node:crypto";

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Server } from "node:http";
import { jest } from "@jest/globals";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { hashPassword } from "../src/common/utils/password";
import { AppConfigService } from "../src/config/app-config.service";
import { CourierCryptoService } from "../src/modules/courier/courier-crypto.service";
import { CourierJobsService } from "../src/modules/courier/courier-jobs.service";
import { CourierRetentionService } from "../src/modules/courier/courier-retention.service";
import { CourierSyncService } from "../src/modules/courier/courier-sync.service";
import { OrdersService } from "../src/modules/orders/orders.service";
import { PaymentsService } from "../src/modules/payments/payments.service";
import { ReconciliationService } from "../src/modules/reconciliation/reconciliation.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { resetDatabase } from "./cleanup";
import { useTestDeliveryRates, mapDistrictToSteadfast } from "./delivery-fixtures";
import { clearSettings, setSettings } from "./settings-test-helper";
import {
  setParcelStatus,
  startFakeSteadfast,
  type FakeSteadfastServer,
} from "./steadfast-fake-server";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";

jest.setTimeout(120_000);

describe("Courier connection and booking (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let fake: FakeSteadfastServer;
  let categoryId: string;
  let districtId: number;
  let thanaId: string;

  beforeAll(async () => {
    fake = await startFakeSteadfast();
    process.env.STEADFAST_BASE_URL = fake.url;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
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
    await fake.close();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await prisma.phoneRiskProfile.deleteMany();
    await clearSettings(app, prisma);
    await useTestDeliveryRates(app, prisma);
    const category = await prisma.category.create({
      data: { name: "Plants", slug: `plants-${randomUUID()}`, isActive: true },
    });
    categoryId = category.id;
    const district = await prisma.district.create({
      data: {
        name: "Dhaka",
        nameBn: "à¦¢à¦¾à¦•à¦¾",
        division: "Dhaka",
        insideDhaka: true,
      },
    });
    districtId = district.id;
    const thana = await prisma.thana.create({
      data: {
        name: "Mirpur",
        districtId,
        dhakaZone: "CITY",
        steadfastPoliceStationId: 910001,
      },
    });
    thanaId = thana.id;
    await mapDistrictToSteadfast(prisma, districtId, 1);
    fake.state.parcels.clear();
    fake.state.pickups.clear();
    fake.state.pickupCalls = 0;
    fake.state.statusCalls = 0;
    fake.state.failBooking = null;
    fake.state.payments.clear();
  });

  async function createShop() {
    const id = randomUUID();
    const user = await prisma.user.create({
      data: {
        email: `seller_${id}@example.com`,
        name: "Seller",
        passwordHash: await hashPassword("SellerPass1!"),
        role: "SELLER",
        emailVerifiedAt: new Date(),
      },
    });
    const profile = await prisma.sellerProfile.create({
      data: {
        userId: user.id,
        businessName: `Shop ${id}`,
        contactPhone: "01712345678",
        businessAddress: "addr",
        status: "APPROVED",
        verifiedAt: new Date(),
      },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: `Shop ${id}`,
        slug: `shop-${id}`,
        status: "ACTIVE",
        approvedAt: new Date(),
        district: "Dhaka",
        pickupDistrictId: districtId,
        pickupThanaId: thanaId,
      },
    });
    await prisma.shopDeliveryZone.create({
      data: {
        shopId: shop.id,
        name: "Zone",
        charge: 60,
        districts: { create: [{ districtId }] },
      },
    });
    const product = await prisma.product.create({
      data: {
        shopId: shop.id,
        categoryId,
        name: "Test Plant",
        slug: `plant-${id}`,
        description: "desc",
        status: "ACTIVE",
        publishedAt: new Date(),
        minPrice: 500,
        maxPrice: 500,
        inStock: true,
      },
    });
    const variant = await prisma.productVariant.create({
      data: { productId: product.id, name: "Standard", price: 500, stockQty: 10 },
    });
    const agent = request.agent(server);
    const login = await agent
      .post(`${API}/auth/login`)
      .set("Origin", ORIGIN)
      .send({ email: user.email, password: "SellerPass1!" })
      .expect(200);
    void login;
    return { shop, product, variant, agent };
  }

  async function createOrder(shop: Awaited<ReturnType<typeof createShop>>) {
    const email = `customer_${randomUUID()}@example.com`;
    const buyer = request.agent(server);
    const reg = await buyer
      .post(`${API}/auth/register`)
      .send({ email, password: "Str0ngPass1!", name: "Customer" })
      .expect(201);
    const userId = reg.body.data.user.id as string;
    await prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
    const address = await prisma.address.create({
      data: {
        userId,
        recipientName: "Customer",
        phone: "01712345678",
        districtId,
        thanaId,
        area: "Mirpur",
        addressLine: "House 1",
        isDefault: true,
      },
    });
    await buyer
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: shop.variant.id, quantity: 1 })
      .expect(200);
    const order = await buyer
      .post(`${API}/checkout`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ addressId: address.id, paymentMethod: "COD" })
      .expect(200);
    return {
      orderId: order.body.data.id as string,
      shopOrderId: order.body.data.shopOrders[0].id as string,
      buyer,
    };
  }

  async function connect(agent: ReturnType<typeof request.agent>, key = "good-key") {
    return agent
      .put(`${API}/seller/courier/connection`)
      .set("Origin", ORIGIN)
      .send({ apiKey: key, secretKey: "good-secret" });
  }

  async function adminAgent() {
    const email = `admin_${randomUUID().slice(0, 8)}@example.com`;
    await prisma.user.create({
      data: {
        email,
        name: "Admin",
        passwordHash: await hashPassword("AdminStr0ng1!"),
        role: "ADMIN",
        emailVerifiedAt: new Date(),
      },
    });
    const agent = request.agent(server);
    await agent
      .post(`${API}/auth/login`)
      .send({ email, password: "AdminStr0ng1!" })
      .expect(200);
    return agent;
  }

  async function processScheduledPolls() {
    await prisma.courierJob.updateMany({
      where: { type: "POLL_ORDER" },
      data: { runAt: new Date(Date.now() - 1_000) },
    });
    await app.get(CourierJobsService).processDue();
  }

  async function makeAdvancePaid(shopOrderId: string) {
    const shopOrder = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
      select: { orderId: true, total: true },
    });
    await prisma.order.update({
      where: { id: shopOrder.orderId },
      data: { paymentMethod: "ADVANCE", paymentStatus: "PAID" },
    });
    const intent = await prisma.paymentIntent.create({
      data: {
        orderId: shopOrder.orderId,
        amountDue: shopOrder.total,
        status: "PAID",
        providerSnapshot: {},
        expiresAt: new Date(Date.now() + 86_400_000),
        paidAt: new Date(),
      },
    });
    await prisma.paymentIntentAllocation.create({
      data: {
        intentId: intent.id,
        shopOrderId,
        amount: shopOrder.total,
      },
    });
    return { intentId: intent.id, amount: shopOrder.total };
  }

  it("stores nothing for a bad key and does not retry", async () => {
    const shop = await createShop();
    const response = await connect(shop.agent, "bad");
    expect(response.status).toBe(401);
    expect(await prisma.courierConnection.count()).toBe(0);
  });

  it("books on PACKED without pickup calls and keeps CONFIRMED on a courier validation error", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    expect(connected.status).toBe(200);
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    const { shopOrderId } = await createOrder(shop);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "CONFIRMED" })
      .expect(200);

    const packed = await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" })
      .expect(200);
    expect(packed.body.data.status).toBe("PACKED");
    expect(packed.body.data.courierBookingStatus).toBe("BOOKED");
    expect(packed.body.data.courierInvoice).toBeTruthy();
    expect(fake.state.parcels.size).toBe(1);

    await app.get(CourierJobsService).processDue();
    const bookedAfterPack = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
    });
    expect(bookedAfterPack.courierPickupStatus).toBe("NONE");
    expect(fake.state.pickupCalls).toBe(0);

    const second = await createOrder(shop);
    await shop.agent
      .post(`${API}/seller/orders/${second.shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "CONFIRMED" })
      .expect(200);
    fake.state.failBooking = { error: ["INVALID_RECIPIENT_PHONE"] };
    const failed = await shop.agent
      .post(`${API}/seller/orders/${second.shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" });
    expect(failed.status).toBe(400);
    expect(failed.body.error.code).toBe("COURIER_BOOKING_REFUSED");
    const unchanged = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: second.shopOrderId },
    });
    expect(unchanged.status).toBe("CONFIRMED");
    expect(unchanged.courierBookingStatus).toBe("NOT_BOOKED");
  });

  it("treats a signed webhook as a hint and only applies a verified delivered poll", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    const token = connected.body.data.webhookToken as string;
    const publicId = connected.body.data.webhookPublicId as string;
    const { shopOrderId } = await createOrder(shop);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "CONFIRMED" })
      .expect(200);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" })
      .expect(200);
    const order = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
    });
    const invoice = order.courierInvoice!;
    const body = {
      notification_type: "delivery_status",
      consignment_id: Number(order.courierConsignmentId),
      invoice,
      cod_amount: 999,
      status: "delivered",
      delivery_charge: 999,
      tracking_message: "Webhook claimed delivered",
      updated_at: new Date().toISOString(),
    };
    const raw = JSON.stringify(body);
    const signature = createHmac("sha256", token).update(raw).digest("hex");
    const webhook = await request(server)
      .post(`${API}/webhooks/steadfast/${publicId}`)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Signature", signature)
      .set("Idempotency-Key", randomUUID())
      .set("Content-Type", "application/json")
      .send(raw);
    expect(webhook.status).toBe(200);
    await app.get(CourierJobsService).processDue();
    const hinted = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
    });
    expect(hinted.status).toBe("PACKED");
    expect(hinted.courierDeliveryCharge).toBeNull();
    expect(
      await prisma.courierTrackingEvent.count({ where: { shopOrderId } }),
    ).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { shopOrderId } })).toBe(0);

    await processScheduledPolls();
    const afterUnverifiedPoll = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
    });
    expect(afterUnverifiedPoll.status).toBe("PACKED");

    setParcelStatus(fake.state, invoice, "delivered", { deliveryCharge: 65 });
    await prisma.shopOrder.update({
      where: { id: shopOrderId },
      data: { courierLastPolledAt: new Date(0) },
    });
    await app.get(CourierSyncService).pollOrder(shopOrderId);
    const delivered = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
    });
    expect(delivered.status).toBe("DELIVERED");
    expect(delivered.deliveredAtSource).toBe("COURIER");
    expect(delivered.pickedUpSource).toBe("COURIER_VERIFIED");
    expect(delivered.courierDeliveryCharge?.toString()).toBe("65");
    const history = await prisma.orderStatusHistory.findMany({
      where: { shopOrderId },
      orderBy: { createdAt: "asc" },
    });
    expect(history.map((row) => row.toStatus)).toContain("SHIPPED");
    expect(history.map((row) => row.toStatus)).toContain("DELIVERED");
    const customer = await prisma.order.findUniqueOrThrow({
      where: { id: order.orderId },
      select: { customerId: true },
    });
    let deliveredNotices = 0;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      deliveredNotices = await prisma.notification.count({
        where: { userId: customer.customerId, title: "Order delivered" },
      });
      if (deliveredNotices > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(deliveredNotices).toBe(1);
  });

  it("never applies cancelled or tracking webhook hints without a verified poll", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    const token = connected.body.data.webhookToken as string;
    const publicId = connected.body.data.webhookPublicId as string;
    for (const [notification_type, status] of [
      ["delivery_status", "cancelled"],
      ["tracking_update", "cancelled"],
      ["delivery_status", "delivered"],
    ]) {
      const body = {
        notification_type,
        consignment_id: Number(order.courierConsignmentId),
        invoice: order.courierInvoice,
        status,
        tracking_message: "Seller-forged tracking",
        updated_at: new Date().toISOString(),
      };
      const raw = JSON.stringify(body);
      const signature = createHmac("sha256", token).update(raw).digest("hex");
      await request(server)
        .post(`${API}/webhooks/steadfast/${publicId}`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Signature", signature)
        .set("Idempotency-Key", randomUUID())
        .set("Content-Type", "application/json")
        .send(raw)
        .expect(200);
    }
    await app.get(CourierJobsService).processDue();
    const hinted = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(hinted.status).toBe("PACKED");
    expect(await prisma.courierTrackingEvent.count({ where: { shopOrderId } })).toBe(0);
    expect(
      await prisma.orderStatusHistory.count({
        where: { shopOrderId, toStatus: { in: ["SHIPPED", "DELIVERED", "FAILED_DELIVERY"] } },
      }),
    ).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { shopOrderId } })).toBe(0);

    await processScheduledPolls();
    expect(
      (await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } })).status,
    ).toBe("PACKED");
    expect(fake.state.statusCalls).toBe(1);
  });

  it("does not adopt a pre-created guessable invoice", async () => {
    const shop = await createShop();
    const { shopOrderId } = await createOrder(shop);
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    const guessable = `PH-${order.shopOrderNumber}`;
    const precreated = await request(fake.url)
      .post("/create_order/bulk-order/extended")
      .send({
        data: [
          {
            invoice: guessable,
            recipient_name: "Attacker",
            recipient_phone: "01712345678",
            recipient_address: "Attacker address",
            cod_amount: 1,
          },
        ],
      })
      .expect(200);
    expect(precreated.body.data[0].status).toBe("success");

    await connect(shop.agent);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "CONFIRMED" })
      .expect(200);
    const packed = await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" })
      .expect(200);
    expect(packed.body.data.courierBookingStatus).toBe("BOOKED");
    const booked = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(booked.courierInvoice).not.toBe(guessable);
    expect(booked.courierInvoice).toMatch(/^PH-.*-[A-Z0-9]{8}$/);
    const attempt = await prisma.courierBookingAttempt.findFirstOrThrow({
      where: { shopOrderId, invoice: { not: null } },
      orderBy: { startedAt: "desc" },
    });
    expect(attempt.invoice).toBe(booked.courierInvoice);
    expect(fake.state.parcels.get(guessable)?.trackingCode).toBeTruthy();
  });

  it("makes admin-disabled connections sticky and re-verifies on admin enable", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    const connection = await prisma.courierConnection.findFirstOrThrow({
      where: { shopId: shop.shop.id },
    });
    const token = connected.body.data.webhookToken as string;
    const publicId = connected.body.data.webhookPublicId as string;
    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/courier/connections/${connection.id}/disable`)
      .set("Origin", ORIGIN)
      .expect(200);

    const body = JSON.stringify({ notification_type: "delivery_status", status: "delivered" });
    const signature = createHmac("sha256", token).update(body).digest("hex");
    await request(server)
      .post(`${API}/webhooks/steadfast/${publicId}`)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Signature", signature)
      .set("Content-Type", "application/json")
      .send(body)
      .expect(404);
    expect(
      await prisma.courierWebhookEvent.count({ where: { connectionId: connection.id } }),
    ).toBe(0);

    for (const action of ["save", "test", "rotate", "disconnect"] as const) {
      const response =
        action === "save"
          ? await connect(shop.agent)
          : action === "test"
            ? await shop.agent.post(`${API}/seller/courier/test`).set("Origin", ORIGIN)
            : action === "rotate"
              ? await shop.agent
                  .post(`${API}/seller/courier/webhook/rotate-token`)
                  .set("Origin", ORIGIN)
              : await shop.agent.delete(`${API}/seller/courier/connection`).set("Origin", ORIGIN);
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("COURIER_DISABLED");
    }

    await admin
      .post(`${API}/admin/courier/connections/${connection.id}/enable`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(
      (await prisma.courierConnection.findUniqueOrThrow({ where: { id: connection.id } })).status,
    ).toBe("ACTIVE");

    const crypto = app.get(CourierCryptoService);
    await prisma.courierConnection.update({
      where: { id: connection.id },
      data: { apiKeyEnc: crypto.encrypt("bad") },
    });
    await admin
      .post(`${API}/admin/courier/connections/${connection.id}/disable`)
      .set("Origin", ORIGIN)
      .expect(200);
    const failed = await admin
      .post(`${API}/admin/courier/connections/${connection.id}/enable`)
      .set("Origin", ORIGIN);
    expect(failed.status).toBe(401);
    expect(
      (await prisma.courierConnection.findUniqueOrThrow({ where: { id: connection.id } })).status,
    ).not.toBe("ACTIVE");
  });

  it("claims a poll job once across two workers", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    await prisma.courierJob.create({
      data: { type: "POLL_ORDER", payload: { shopOrderId }, runAt: new Date(Date.now() - 1000) },
    });
    fake.state.statusCalls = 0;
    const sync = app.get(CourierSyncService);
    const workerA = new CourierJobsService(prisma, sync);
    const workerB = new CourierJobsService(prisma, sync);
    await Promise.all([workerA.processDue(), workerB.processDue()]);
    expect(fake.state.statusCalls).toBe(1);
  });

  it("serializes concurrent terminal courier transitions with one side-effect set", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const orders = app.get(OrdersService);
    await Promise.allSettled([
      orders.applyCourierTransition(shopOrderId, "DELIVERED", {
        skipDeliveryProof: true,
        courier: { rawStatus: "delivered", statusAt: new Date() },
      }),
      orders.applyCourierTransition(shopOrderId, "FAILED_DELIVERY", {
        courier: { rawStatus: "cancelled", statusAt: new Date() },
      }),
    ]);
    const final = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(["DELIVERED", "FAILED_DELIVERY"]).toContain(final.status);
    const terminalHistory = await prisma.orderStatusHistory.findMany({
      where: { shopOrderId, toStatus: { in: ["DELIVERED", "FAILED_DELIVERY"] } },
    });
    expect(terminalHistory).toHaveLength(1);
    expect(terminalHistory[0]?.transitionKey).toBeTruthy();
  });

  it("keeps one delivery ledger set for concurrent duplicate delivered signals", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const order = await createOrder(shop);
    await makeAdvancePaid(order.shopOrderId);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${order.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const orders = app.get(OrdersService);
    const delivered = () =>
      orders.applyCourierTransition(order.shopOrderId, "DELIVERED", {
        skipDeliveryProof: true,
        courier: { rawStatus: "delivered", statusAt: new Date() },
      });
    await Promise.allSettled([delivered(), delivered()]);
    expect(
      await prisma.ledgerEntry.count({
        where: { shopOrderId: order.shopOrderId, account: "PLATFORM_HOLDINGS" },
      }),
    ).toBe(1);
    expect(
      await prisma.orderStatusHistory.count({
        where: { shopOrderId: order.shopOrderId, toStatus: "DELIVERED" },
      }),
    ).toBe(1);
  });

  it("serializes a seller delivery racing a courier failed transition", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const order = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${order.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    await setSettings(app, prisma, {
      "order.deliveryProofRequired": false,
      "courier.lostFallbackHours": 1,
    });
    await prisma.$executeRaw`
      UPDATE "CourierConnection"
      SET "status" = 'INVALID', "updatedAt" = NOW() - INTERVAL '2 hours'
      WHERE "shopId" = ${shop.shop.id}
    `;
    const orders = app.get(OrdersService);
    await Promise.allSettled([
      orders.transitionBySeller(
        (await prisma.shop.findUniqueOrThrow({
          where: { id: shop.shop.id },
          select: { sellerProfile: { select: { userId: true } } },
        })).sellerProfile.userId,
        order.shopOrderId,
        { status: "DELIVERED", deliveryProofUrls: [] },
      ),
      orders.applyCourierTransition(order.shopOrderId, "FAILED_DELIVERY", {
        courier: { rawStatus: "cancelled", statusAt: new Date() },
      }),
    ]);
    const final = await prisma.shopOrder.findUniqueOrThrow({ where: { id: order.shopOrderId } });
    expect(["DELIVERED", "FAILED_DELIVERY"]).toContain(final.status);
    expect(
      await prisma.orderStatusHistory.count({
        where: {
          shopOrderId: order.shopOrderId,
          toStatus: { in: ["DELIVERED", "FAILED_DELIVERY"] },
        },
      }),
    ).toBe(1);
  });

  it("creates one courier-failed advance refund obligation and one SLA issue", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const advance = await createOrder(shop);
    const paid = await makeAdvancePaid(advance.shopOrderId);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${advance.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const order = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: advance.shopOrderId },
    });
    setParcelStatus(fake.state, order.courierInvoice!, "cancelled");
    await app.get(CourierSyncService).pollOrder(advance.shopOrderId);
    expect(
      (await prisma.shopOrder.findUniqueOrThrow({ where: { id: advance.shopOrderId } })).status,
    ).toBe("FAILED_DELIVERY");
    const obligations = await prisma.refundObligation.findMany({
      where: { shopOrderId: advance.shopOrderId },
    });
    expect(obligations).toHaveLength(1);
    expect(obligations[0]?.courierFailed).toBe(true);
    expect(obligations[0]?.idempotencyKey).toBe(`courier_refund:${advance.shopOrderId}`);
    expect(obligations[0]?.amount.toString()).toBe(paid.amount.toString());
    const reconciliation = await app.get(ReconciliationService).run({
      from: new Date(Date.now() - 86_400_000).toISOString(),
      to: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(
      reconciliation.violations.filter(
        (row) =>
          row.entityId === advance.shopOrderId &&
          (row.code === "PAID_ADVANCE_WITHOUT_REFUND" ||
            row.code === "PAID_ADVANCE_WITHOUT_DELIVERY"),
      ),
    ).toEqual([]);

    await app.get(OrdersService).transitionByAdmin(advance.shopOrderId, {
      status: "CANCELLED",
      note: "Admin cancellation after courier failure",
    });
    expect(
      await prisma.refundObligation.count({ where: { shopOrderId: advance.shopOrderId } }),
    ).toBe(1);

    await prisma.refundObligation.update({
      where: { id: obligations[0]!.id },
      data: { createdAt: new Date(Date.now() - 2 * 86_400_000) },
    });
    await setSettings(app, prisma, { "courier.refundSlaDays": 1 });
    expect(await app.get(PaymentsService).alertCourierRefundSla()).toBe(1);
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId: advance.shopOrderId, type: "COURIER_REFUND_OVERDUE" },
      }),
    ).toBe(1);

    const codShop = await createShop();
    await connect(codShop.agent);
    const cod = await createOrder(codShop);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await codShop.agent
        .post(`${API}/seller/orders/${cod.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const codOrder = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: cod.shopOrderId },
    });
    setParcelStatus(fake.state, codOrder.courierInvoice!, "cancelled");
    await app.get(CourierSyncService).pollOrder(cod.shopOrderId);
    expect(
      await prisma.refundObligation.count({ where: { shopOrderId: cod.shopOrderId } }),
    ).toBe(0);
  });

  it("notifies once for a cancellation approval request and opens one delayed issue", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const order = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${order.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const before = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: order.shopOrderId },
    });
    setParcelStatus(fake.state, before.courierInvoice!, "cancelled_approval_pending");
    await app.get(CourierSyncService).pollOrder(order.shopOrderId);
    const pending = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: order.shopOrderId },
    });
    expect(pending.status).toBe("PACKED");
    expect(pending.courierCancelApprovalPendingAt).not.toBeNull();
    const profile = await prisma.sellerProfile.findUniqueOrThrow({
      where: { id: shop.shop.sellerProfileId },
    });
    expect(
      await prisma.notification.count({
        where: {
          userId: profile.userId,
          title: "Steadfast cancellation needs approval",
        },
      }),
    ).toBe(1);

    await prisma.shopOrder.update({
      where: { id: order.shopOrderId },
      data: { courierCancelApprovalPendingAt: new Date(Date.now() - 7 * 3_600_000) },
    });
    await setSettings(app, prisma, { "courier.cancelApprovalPendingHours": 6 });
    await app.get(CourierSyncService).alertCancelApprovalPending();
    await app.get(CourierSyncService).alertCancelApprovalPending();
    expect(
      await prisma.courierIssue.count({
        where: {
          shopOrderId: order.shopOrderId,
          type: "COURIER_CANCEL_APPROVAL_PENDING",
        },
      }),
    ).toBe(1);
  });

  it("resolves a partial-delivery issue once and posts COD dues once", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    void connected;
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const issue = await prisma.courierIssue.create({
      data: {
        shopOrderId,
        type: "PARTIAL_DELIVERY",
        status: "OPEN",
        details: { rawStatus: "partial_delivered" },
      },
    });
    const admin = await adminAgent();
    const reauth = await admin
      .post(`${API}/admin/settings/reauth`)
      .set("Origin", ORIGIN)
      .send({ keys: [`courier.partial:${issue.id}`], password: "AdminStr0ng1!" })
      .expect(200);
    const resolved = await admin
      .post(`${API}/admin/courier/issues/${issue.id}/resolve-partial`)
      .set("Origin", ORIGIN)
      .set("x-settings-reauth", reauth.body.data.token as string)
      .send({ outcome: "DELIVERED", note: "Rider delivered one of two bags" })
      .expect(200);
    expect(resolved.body.data.status).toBe("RESOLVED");
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(order.status).toBe("DELIVERED");
    expect(order.deliveredAtSource).toBe("COURIER");
    expect(
      await prisma.ledgerEntry.count({
        where: { account: "COD_DUES", shopOrderId },
      }),
    ).toBe(1);
    const secondReauth = await admin
      .post(`${API}/admin/settings/reauth`)
      .set("Origin", ORIGIN)
      .send({ keys: [`courier.partial:${issue.id}`], password: "AdminStr0ng1!" })
      .expect(200);
    await admin
      .post(`${API}/admin/courier/issues/${issue.id}/resolve-partial`)
      .set("Origin", ORIGIN)
      .set("x-settings-reauth", secondReauth.body.data.token as string)
      .send({ outcome: "DELIVERED", note: "Rider delivered one of two bags" })
      .expect(400);
    expect(
      await prisma.ledgerEntry.count({
        where: { account: "COD_DUES", shopOrderId },
      }),
    ).toBe(1);
  });

  it("syncs Steadfast payouts, flags mismatches and stores unmatched lines", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    const { shopOrderId } = await createOrder(shop);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "CONFIRMED" })
      .expect(200);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" })
      .expect(200);
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    const invoice = order.courierInvoice!;
    fake.state.payments.set(7001, {
      payment_id: 7001,
      amount: Number(order.total) + 10,
      method: "BKASH",
      due_bills: 1,
      paid_bills: 1,
      charges: 10,
      total: Number(order.total),
      status_label: "paid",
      created_at: "2026-11-20T11:64:22",
      ready_at: "not-a-time",
      paid_at: null,
      bills: [
        {
          invoice,
          cod_amount: Number(order.total) + 5,
          delivery_charge: 75,
        },
      ],
    });
    const admin = await adminAgent();
    await admin.post(`${API}/admin/courier/payouts/sync`).set("Origin", ORIGIN).expect(200);
    await app.get(CourierJobsService).processDue();

    const payout = await prisma.courierPayout.findFirstOrThrow({
      where: { externalId: "7001" },
      include: { lines: true },
    });
    expect(payout.rawCreatedAt).toBe("2026-11-20T11:64:22");
    expect(payout.lines).toHaveLength(1);
    expect(payout.lines[0].matchState).toBe("MATCHED");
    const synced = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(synced.courierPayoutCharge?.toString()).toBe("75");
    expect(synced.courierDeliveryCharge?.toString()).toBe("75");
    expect(synced.courierChargeConflict).toBe(false);
    const issueTypes = (
      await prisma.courierIssue.findMany({
        where: { shopOrderId, status: "OPEN" },
        select: { type: true },
      })
    ).map((row) => row.type);
    expect(issueTypes).toContain("COD_AMOUNT_MISMATCH");
    expect(issueTypes).toContain("PAID_NOT_DELIVERED");

    fake.state.payments.set(7002, {
      payment_id: 7002,
      amount: 100,
      method: "BKASH",
      bills: [{ invoice: "PH-FOREIGN-1", cod_amount: 90, delivery_charge: 60 }],
    });
    await admin.post(`${API}/admin/courier/payouts/sync`).set("Origin", ORIGIN).expect(200);
    await app.get(CourierJobsService).processDue();
    expect(
      await prisma.courierIssue.count({
        where: { type: "PAYOUT_LINE_UNMATCHED", status: "OPEN" },
      }),
    ).toBe(1);
    const list = await admin.get(`${API}/admin/courier/payouts?limit=10`).expect(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(2);
  });

  it("reprocesses an incomplete payout without duplicate issues", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    const connection = await prisma.courierConnection.findFirstOrThrow({
      where: { shopId: shop.shop.id },
    });
    const incomplete = await prisma.courierPayout.create({
      data: {
        connectionId: connection.id,
        externalId: "7003",
        raw: { partial: true },
        syncComplete: false,
      },
    });
    fake.state.payments.set(7003, {
      payment_id: 7003,
      amount: Number(order.total),
      method: "BKASH",
      bills: [
        {
          invoice: order.courierInvoice!,
          cod_amount: Number(order.total) + 7,
          delivery_charge: 80,
        },
      ],
    });
    const admin = await adminAgent();
    await admin.post(`${API}/admin/courier/payouts/sync`).set("Origin", ORIGIN).expect(200);
    await app.get(CourierJobsService).processDue();
    const completed = await prisma.courierPayout.findUniqueOrThrow({
      where: { id: incomplete.id },
      include: { lines: true },
    });
    expect(completed.syncComplete).toBe(true);
    expect(completed.lines).toHaveLength(1);
    const issueCount = await prisma.courierIssue.count({
      where: { shopOrderId, status: "OPEN" },
    });
    expect(issueCount).toBe(2);
    await admin.post(`${API}/admin/courier/payouts/sync`).set("Origin", ORIGIN).expect(200);
    await app.get(CourierJobsService).processDue();
    expect(
      await prisma.courierPayoutLine.count({ where: { payoutId: incomplete.id } }),
    ).toBe(1);
    expect(
      await prisma.courierIssue.count({ where: { shopOrderId, status: "OPEN" } }),
    ).toBe(issueCount);
  });

  it("flags a delivered COD order that Steadfast never paid", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const bookedRow = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
      select: { courierInvoice: true },
    });
    const parcel = fake.state.parcels.get(bookedRow.courierInvoice!);
    expect(parcel).toBeTruthy();
    parcel!.status = "delivered";
    parcel!.tracking.push({
      consignment_id: parcel!.consignmentId,
      tracking_type: "delivered",
      text: "Courier delivered this parcel.",
      created_at: new Date().toISOString(),
    });
    await app.get(CourierSyncService).pollOrder(shopOrderId);
    await prisma.shopOrder.update({
      where: { id: shopOrderId },
      data: { deliveredAt: new Date(Date.now() - 20 * 86_400_000) },
    });
    const admin = await adminAgent();
    await admin.post(`${API}/admin/courier/payouts/sync`).set("Origin", ORIGIN).expect(200);
    await app.get(CourierJobsService).processDue();
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId, type: "DELIVERED_NOT_PAID", status: "OPEN" },
      }),
    ).toBe(1);
  });

  it("serves customer-safe tracking with a shared refresh floor", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    const { orderId, shopOrderId, buyer } = await createOrder(shop);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "CONFIRMED" })
      .expect(200);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" })
      .expect(200);

    const first = await buyer
      .get(`${API}/orders/${orderId}/shop-orders/${shopOrderId}/tracking`)
      .expect(200);
    const payload = JSON.stringify(first.body);
    expect(payload).not.toContain("good-secret");
    expect(payload).not.toContain("webhookToken");
    expect(payload).not.toContain("recipient_phone");
    expect(first.body.data.courier.name).toBe("Steadfast");
    expect(first.body.data.courier.connected).toBe(true);

    const other = request.agent(server);
    await other
      .post(`${API}/auth/register`)
      .send({
        email: `other_${randomUUID()}@example.com`,
        password: "Str0ngPass1!",
        name: "Other",
      })
      .expect(201);
    await other
      .get(`${API}/orders/${orderId}/shop-orders/${shopOrderId}/tracking`)
      .expect(404);

    const booked = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
      select: { courierInvoice: true },
    });
    const parcel = fake.state.parcels.get(booked.courierInvoice!);
    expect(parcel).toBeTruthy();
    parcel!.status = "delivered";
    parcel!.tracking.push({
      consignment_id: parcel!.consignmentId,
      tracking_type: "delivered",
      text: "<b>Parcel delivered safely.</b>",
      created_at: new Date().toISOString(),
    });
    const floored = await buyer
      .get(`${API}/orders/${orderId}/shop-orders/${shopOrderId}/tracking`)
      .expect(200);
    expect(JSON.stringify(floored.body)).not.toContain("Parcel delivered safely");
    expect(floored.body.data.nextRefreshAt).toBeTruthy();

    await prisma.shopOrder.update({
      where: { id: shopOrderId },
      data: { courierLastPolledAt: new Date(Date.now() - 61_000) },
    });
    const refreshed = await buyer
      .get(`${API}/orders/${orderId}/shop-orders/${shopOrderId}/tracking`)
      .expect(200);
    expect(refreshed.body.data.events[0].text).toBe("Parcel delivered safely.");
    expect(JSON.stringify(refreshed.body)).not.toContain("<b>");

    const list = await buyer.get(`${API}/orders`).expect(200);
    expect(list.body.data[0].shopOrders[0].latestCourierEventAt).toBeTruthy();
  });

  it("validates and audits manual courier details while SHIPPED", async () => {
    const shop = await createShop();
    const { orderId, shopOrderId, buyer } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const future = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({
        status: "SHIPPED",
        courierName: "Pathao",
        trackingCode: "PATH-123",
        trackingUrl: "https://pathao.example/t/PATH-123",
        expectedDeliveryDate: future,
      })
      .expect(200);

    const manual = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: shopOrderId },
      select: { pickedUpAt: true, pickedUpSource: true },
    });
    expect(manual.pickedUpAt).toBeTruthy();
    expect(manual.pickedUpSource).toBe("SELLER_DECLARED");

    const tracking = await buyer
      .get(`${API}/orders/${orderId}/shop-orders/${shopOrderId}/tracking`)
      .expect(200);
    expect(tracking.body.data.courier.connected).toBe(false);
    expect(tracking.body.data.courier.name).toBe("Pathao");
    expect(tracking.body.data.courier.trackingUrl).toBe("https://pathao.example/t/PATH-123");
    expect(tracking.body.data.expectedDeliveryTo).toBeTruthy();

    await shop.agent
      .patch(`${API}/seller/orders/${shopOrderId}/manual-courier`)
      .set("Origin", ORIGIN)
      .send({ trackingUrl: "javascript:alert(1)" })
      .expect(400);
    await shop.agent
      .patch(`${API}/seller/orders/${shopOrderId}/manual-courier`)
      .set("Origin", ORIGIN)
      .send({ expectedDeliveryDate: new Date(Date.now() - 86_400_000).toISOString() })
      .expect(400);

    const edited = await shop.agent
      .patch(`${API}/seller/orders/${shopOrderId}/manual-courier`)
      .set("Origin", ORIGIN)
      .send({
        trackingCode: "PATH-456",
        trackingUrl: "https://pathao.example/t/PATH-456",
      })
      .expect(200);
    expect(edited.body.data.trackingCode).toBe("PATH-456");
    expect(
      await prisma.auditLog.count({
        where: { entityId: shopOrderId, action: "order.manual_courier_updated" },
      }),
    ).toBe(1);
    expect(
      await prisma.orderStatusHistory.count({
        where: { shopOrderId, fromStatus: "SHIPPED", toStatus: "SHIPPED" },
      }),
    ).toBe(1);
  });


  it("keeps earnings report totals equal to its rows and exports CSV", async () => {
    const shop = await createShop();
    const { orderId, shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED", "DELIVERED"]) {
      const response = await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status });
      expect(response.status).toBe(200);
    }
    void orderId;
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Dhaka",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const report = await shop.agent
      .get(`${API}/seller/earnings-report?from=${today}&to=${today}`)
      .expect(200);
    expect(report.body.data.rows).toHaveLength(1);
    const row = report.body.data.rows[0];
    expect(report.body.data.summary.grossProductSales).toBe(row.grossProductSales);
    expect(report.body.data.summary.walletNet).toBe(row.walletNet);
    expect(report.body.data.summary.netAfterCourier).toBe(row.netAfterCourier);
    expect(report.body.data.series).toHaveLength(1);
    if (row.paymentMethod === "COD") {
      expect(row.codFee).toBe((Number(row.grossProductSales) * 0.01).toFixed(2));
    }
    const csv = await shop.agent
      .get(`${API}/seller/earnings-report/export?from=${today}&to=${today}`)
      .expect(200);
    expect(csv.text).toContain("grossProductSales");
    expect(csv.text).toContain(row.shopOrderNumber);
  });

  it("shows return loss for a picked-up failed parcel without a ledger entry", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const order = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${order.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const shipped = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: order.shopOrderId },
    });
    setParcelStatus(fake.state, shipped.courierInvoice!, "cancelled");
    await app.get(CourierSyncService).pollOrder(order.shopOrderId);
    const failed = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: order.shopOrderId },
    });
    expect(failed.status).toBe("FAILED_DELIVERY");
    expect(failed.pickedUpAt).not.toBeNull();
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Dhaka",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const report = await shop.agent
      .get(`${API}/seller/earnings-report?from=${today}&to=${today}`)
      .expect(200);
    expect(report.body.data.rows).toHaveLength(0);
    expect(report.body.data.returnLosses).toHaveLength(1);
    expect(report.body.data.returnLosses[0].shopOrderId).toBe(order.shopOrderId);
    expect(report.body.data.returnLosses[0].courierCharge).toBeDefined();
    expect(report.body.data.summary.returnLossTotal).toBe(
      report.body.data.returnLosses[0].courierCharge,
    );
    expect(
      await prisma.ledgerEntry.count({
        where: {
          shopOrderId: order.shopOrderId,
          type: { in: ["ADJUSTMENT_DEBIT", "ADJUSTMENT_CREDIT"] },
        },
      }),
    ).toBe(0);
  });

  it("caches Steadfast stats without blocking the page", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const first = await shop.agent.get(`${API}/seller/courier/stats`).expect(200);
    expect(first.body.data.available).toBe(false);
    let available = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const response = await shop.agent.get(`${API}/seller/courier/stats`);
      available = Boolean(response.body.data.available);
      if (available) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(available).toBe(true);
    const cached = await shop.agent.get(`${API}/seller/courier/stats`).expect(200);
    expect(cached.body.data.stats.successRate).toBe(83);
    expect(cached.body.data.stats.cancelRate).toBe(8);
    const admin = await adminAgent();
    const connections = await admin.get(`${API}/admin/courier/connections`).expect(200);
    const row = (connections.body.data as { shopId: string; stats: { stats: { successRate: number } | null } }[]).find(
      (item) => item.shopId === shop.shop.id,
    );
    expect(row?.stats.stats?.successRate).toBe(83);
  });

  it("allows fallback completion after inactivity and flags conflicts", async () => {
    const shop = await createShop();
    const connectionResponse = await connect(shop.agent);
    const connected = connectionResponse.body.data as {
      webhookToken: string;
      webhookPublicId: string;
    };
    await shop.agent
      .put(`${API}/seller/courier/pickup`)
      .set("Origin", ORIGIN)
      .send({ pickupThanaId: thanaId })
      .expect(200);
    const fallbackOrder = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${fallbackOrder.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    await shop.agent
      .post(`${API}/seller/orders/${fallbackOrder.shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "DELIVERED", deliveryProofUrls: [] })
      .expect(400);

    await setSettings(app, prisma, {
      "courier.lostFallbackHours": 1,
      "order.deliveryProofRequired": false,
    });
    await prisma.$executeRaw`
      UPDATE "CourierConnection"
      SET "status" = 'INVALID', "updatedAt" = NOW() - INTERVAL '2 hours'
      WHERE "shopId" = ${shop.shop.id}
    `;
    const before = await shop.agent
      .get(`${API}/seller/orders/${fallbackOrder.shopOrderId}`)
      .expect(200);
    expect(before.body.data.courierFallbackEligible).toBe(true);
    await shop.agent
      .post(`${API}/seller/orders/${fallbackOrder.shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "DELIVERED", deliveryProofUrls: [] })
      .expect(200);
    const delivered = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: fallbackOrder.shopOrderId },
    });
    expect(delivered.deliveredAtSource).toBe("SELLER_FALLBACK");
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId: fallbackOrder.shopOrderId, type: "COURIER_FALLBACK_USED" },
      }),
    ).toBe(1);

    await prisma.courierConnection.updateMany({
      where: { shopId: shop.shop.id },
      data: { status: "ACTIVE" },
    });
    const order = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: fallbackOrder.shopOrderId },
      select: { courierInvoice: true, courierConsignmentId: true },
    });
    setParcelStatus(fake.state, order.courierInvoice!, "cancelled");
    const body = {
      notification_type: "delivery_status",
      consignment_id: Number(order.courierConsignmentId),
      invoice: order.courierInvoice,
      status: "cancelled",
      updated_at: new Date().toISOString(),
    };
    const raw = JSON.stringify(body);
    const signature = createHmac("sha256", connected.webhookToken).update(raw).digest("hex");
    await request(server)
      .post(`${API}/webhooks/steadfast/${connected.webhookPublicId}`)
      .set("Authorization", `Bearer ${connected.webhookToken}`)
      .set("X-Signature", signature)
      .set("Idempotency-Key", randomUUID())
      .set("Content-Type", "application/json")
      .send(raw)
      .expect(200);
    await app.get(CourierJobsService).processDue();
    await processScheduledPolls();
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId: fallbackOrder.shopOrderId, type: "COURIER_CONFLICT" },
      }),
    ).toBe(1);
  });

  it("activates with key and secret only and books without a pickup setup", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    const { shopOrderId } = await createOrder(shop);
    await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "CONFIRMED" })
      .expect(200);
    const packed = await shop.agent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" })
      .expect(200);
    expect(packed.body.data.courierBookingStatus).toBe("BOOKED");
    expect(fake.state.pickupCalls).toBe(0);
  });

  it("opens PICKUP_DELAYED once after the configured hours and never with real tracking", async () => {
    const shop = await createShop();
    await connect(shop.agent);
    await setSettings(app, prisma, { "courier.pickupDelayHours": 6 });
    const delayed = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${delayed.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    await prisma.shopOrder.update({
      where: { id: delayed.shopOrderId },
      data: { courierBookedAt: new Date(Date.now() - 7 * 3_600_000) },
    });
    await prisma.courierJob.updateMany({
      where: { type: "PICKUP_DELAY_CHECK" },
      data: { runAt: new Date(Date.now() - 1_000) },
    });
    await app.get(CourierJobsService).processDue();
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId: delayed.shopOrderId, type: "PICKUP_DELAYED" },
      }),
    ).toBe(1);
    await app.get(CourierJobsService).processDue();
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId: delayed.shopOrderId, type: "PICKUP_DELAYED" },
      }),
    ).toBe(1);

    const tracked = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${tracked.shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const row = await prisma.shopOrder.findUniqueOrThrow({
      where: { id: tracked.shopOrderId },
      select: { courierInvoice: true, courierBookedAt: true },
    });
    const parcel = fake.state.parcels.get(row.courierInvoice!);
    expect(parcel).toBeTruthy();
    parcel!.tracking.push({
      consignment_id: parcel!.consignmentId,
      tracking_type: "shipped",
      text: "Parcel received at the hub.",
      created_at: new Date((row.courierBookedAt?.getTime() ?? Date.now()) + 1_000).toISOString(),
    });
    await prisma.shopOrder.update({
      where: { id: tracked.shopOrderId },
      data: { courierBookedAt: new Date(Date.now() - 7 * 3_600_000) },
    });
    await prisma.courierTrackingEvent.create({
      data: {
        shopOrderId: tracked.shopOrderId,
        text: "Parcel received at the hub.",
        courierCreatedAt: new Date(Date.now() - 6 * 3_600_000),
        source: "POLL",
        dedupeHash: `delay-track-${tracked.shopOrderId}`,
      },
    });
    await prisma.courierJob.updateMany({
      where: { type: "PICKUP_DELAY_CHECK" },
      data: { runAt: new Date(Date.now() - 1_000) },
    });
    await app.get(CourierJobsService).processDue();
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId: tracked.shopOrderId, type: "PICKUP_DELAYED" },
      }),
    ).toBe(0);
  });
  it("hides dues and blocks cart immediately when concurrent deliveries cross the limit", async () => {
    const shop = await createShop();
    await setSettings(app, prisma, {
      "dues.hideProductsAtLimit": true,
      "wallet.codDuesLimit": 1,
      "dues.warnAtPercent": 80,
      "order.deliveryProofRequired": false,
    });
    const first = await createOrder(shop);
    const second = await createOrder(shop);
    for (const order of [first, second]) {
      for (const status of ["CONFIRMED", "PACKED", "SHIPPED"]) {
        await shop.agent
          .post(`${API}/seller/orders/${order.shopOrderId}/status`)
          .set("Origin", ORIGIN)
          .send({ status })
          .expect(200);
      }
    }
    await Promise.all(
      [first, second].map((order) =>
        shop.agent
          .post(`${API}/seller/orders/${order.shopOrderId}/status`)
          .set("Origin", ORIGIN)
          .send({ status: "DELIVERED", deliveryProofUrls: [] })
          .expect(200),
      ),
    );
    const hidden = await prisma.shop.findUniqueOrThrow({ where: { id: shop.shop.id } });
    expect(hidden.duesHidden).toBe(true);
    const blocked = await first.buyer
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: shop.variant.id, quantity: 1 });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe("SHOP_UNAVAILABLE");
  });

  it("collapses same-body webhook replays and rejects stale hints", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    const token = connected.body.data.webhookToken as string;
    const publicId = connected.body.data.webhookPublicId as string;
    const body = JSON.stringify({
      notification_type: "delivery_status",
      consignment_id: Number(order.courierConsignmentId),
      invoice: order.courierInvoice,
      status: "in_review",
      updated_at: new Date().toISOString(),
    });
    const signature = createHmac("sha256", token).update(body).digest("hex");
    for (const key of ["one", "two"]) {
      await request(server)
        .post(`${API}/webhooks/steadfast/${publicId}`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Signature", signature)
        .set("Idempotency-Key", key)
        .set("Content-Type", "application/json")
        .send(body)
        .expect(200);
    }
    expect(await prisma.courierWebhookEvent.count()).toBe(1);

    const stale = JSON.stringify({
      notification_type: "delivery_status",
      consignment_id: Number(order.courierConsignmentId),
      invoice: order.courierInvoice,
      status: "delivered",
      updated_at: new Date(Date.now() - 48 * 3_600_000).toISOString(),
    });
    const staleSignature = createHmac("sha256", token).update(stale).digest("hex");
    const staleResponse = await request(server)
      .post(`${API}/webhooks/steadfast/${publicId}`)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Signature", staleSignature)
      .set("Content-Type", "application/json")
      .send(stale)
      .expect(200);
    expect(staleResponse.body.data.stale).toBe(true);
    expect(await prisma.courierWebhookEvent.count()).toBe(1);
  });

  it("masks admin payloads until an audited reveal and purges by retention", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    const attempt = await prisma.courierBookingAttempt.findFirstOrThrow({
      where: { shopOrderId, invoice: { not: null } },
    });
    expect(attempt.requestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(attempt.requestHash).not.toContain("01712345678");
    expect(attempt.requestHash).not.toContain("House 1");

    const token = connected.body.data.webhookToken as string;
    const publicId = connected.body.data.webhookPublicId as string;
    const raw = JSON.stringify({
      notification_type: "delivery_status",
      consignment_id: Number(order.courierConsignmentId),
      invoice: order.courierInvoice,
      recipient_phone: "01712345678",
      recipient_address: "House 1, Mirpur",
      note: "call rider",
      updated_at: new Date().toISOString(),
    });
    const signature = createHmac("sha256", token).update(raw).digest("hex");
    await request(server)
      .post(`${API}/webhooks/steadfast/${publicId}`)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Signature", signature)
      .set("Content-Type", "application/json")
      .send(raw)
      .expect(200);
    const admin = await adminAgent();
    const list = await admin.get(`${API}/admin/courier/webhooks?limit=5`).expect(200);
    const row = list.body.data[0] as { id: string; rawBody: Record<string, unknown> };
    expect(row.rawBody.recipient_phone).toBe("[hidden]");
    expect(row.rawBody.recipient_address).toBe("[hidden]");
    const revealed = await admin
      .post(`${API}/admin/courier/webhooks/${row.id}/reveal`)
      .set("Origin", ORIGIN)
      .expect(200);
    expect(revealed.body.data.rawBody.recipient_phone).toBe("01712345678");
    expect(
      await prisma.auditLog.count({
        where: { action: "courier.webhook.reveal", entityId: row.id },
      }),
    ).toBe(1);

    const oldEvent = await prisma.courierWebhookEvent.create({
      data: {
        connectionId: (await prisma.courierConnection.findFirstOrThrow({
          where: { shopId: shop.shop.id },
        })).id,
        idempotencyKey: `old:${randomUUID()}`,
        rawBody: {},
        signatureValid: true,
        receivedAt: new Date(Date.now() - 200 * 86_400_000),
        processedAt: new Date(Date.now() - 200 * 86_400_000),
      },
    });
    const oldAttempt = await prisma.courierBookingAttempt.create({
      data: {
        shopOrderId,
        state: "FAILED",
        requestHash: "old",
        startedAt: new Date(Date.now() - 200 * 86_400_000),
      },
    });
    const retention = app.get(CourierRetentionService);
    await retention.purge();
    expect(await prisma.courierWebhookEvent.findUnique({ where: { id: oldEvent.id } })).toBeNull();
    expect(
      await prisma.courierBookingAttempt.findUnique({ where: { id: oldAttempt.id } }),
    ).toBeNull();
  });

  it("alerts on exhausted jobs and exposes courier health counters", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    const token = connected.body.data.webhookToken as string;
    const publicId = connected.body.data.webhookPublicId as string;
    const raw = JSON.stringify({ notification_type: "delivery_status", updated_at: new Date() });
    await request(server)
      .post(`${API}/webhooks/steadfast/${publicId}`)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Signature", "00")
      .set("Content-Type", "application/json")
      .send(raw)
      .expect(401);
    expect(
      await prisma.courierIssue.count({
        where: { type: "WEBHOOK_SIGNATURE_FAILURES", status: "OPEN" },
      }),
    ).toBe(1);

    const admin = await adminAgent();
    const health = await admin.get(`${API}/admin/courier/health`).expect(200);
    expect(health.body.data).toEqual(
      expect.objectContaining({
        unprocessedWebhooks: expect.any(Number),
        failedWebhooks: expect.any(Number),
        retryingJobs: expect.any(Number),
        oldestQueueAgeSeconds: expect.any(Number),
        openSignatureFailures: 1,
      }),
    );

    const order = await createOrder(shop);
    const job = await prisma.courierJob.create({
      data: { type: "PICKUP_DELAY_CHECK", payload: { shopOrderId: order.shopOrderId } },
    });
    await app.get(CourierSyncService).handleExhaustedJob(
      { ...job, attempts: 5 },
      "terminal failure",
    );
    expect(
      await prisma.courierIssue.count({
        where: { shopOrderId: order.shopOrderId, type: "COURIER_JOB_EXHAUSTED" },
      }),
    ).toBe(1);
  });

  it("enforces a per-shop failed-auth cooldown without affecting other shops", async () => {
    const shop = await createShop();
    const other = await createShop();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await connect(shop.agent, "bad");
      expect(response.status).toBe(401);
    }
    const blocked = await connect(shop.agent, "bad");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("COURIER_AUTH_COOLDOWN");
    const unaffected = await connect(other.agent);
    expect(unaffected.status).toBe(200);
  });

  it("stores a pickup_request webhook as an unverified hint with no timeline or state effect", async () => {
    const shop = await createShop();
    const connected = await connect(shop.agent);
    const { shopOrderId } = await createOrder(shop);
    for (const status of ["CONFIRMED", "PACKED"]) {
      await shop.agent
        .post(`${API}/seller/orders/${shopOrderId}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const order = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    const token = connected.body.data.webhookToken as string;
    const publicId = connected.body.data.webhookPublicId as string;
    const body = {
      notification_type: "pickup_request",
      invoice: order.courierInvoice,
      status: "pickup_requested",
      updated_at: new Date().toISOString(),
    };
    const raw = JSON.stringify(body);
    const signature = createHmac("sha256", token).update(raw).digest("hex");
    await request(server)
      .post(`/api/v1/webhooks/steadfast/${publicId}`)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Signature", signature)
      .set("Idempotency-Key", randomUUID())
      .set("Content-Type", "application/json")
      .send(raw)
      .expect(200);
    await app.get(CourierJobsService).processDue();
    expect((await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } })).status).toBe("PACKED");
    expect(
      await prisma.orderStatusHistory.count({
        where: { shopOrderId, note: "Steadfast pickup requested automatically." },
      }),
    ).toBe(0);
    expect(
      await prisma.courierWebhookEvent.count({
        where: { notificationType: "pickup_request", processedAt: { not: null } },
      }),
    ).toBe(1);
  });

});
