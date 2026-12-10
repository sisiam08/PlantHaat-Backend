import { jest } from "@jest/globals";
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
import { clearSettings } from "./settings-test-helper";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";

jest.setTimeout(120_000);

function suffix(): string {
  return `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

describe("Admin bulk-cancel refunds (e2e)", () => {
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

  async function adminAgent() {
    const email = `admin_${suffix()}@example.com`;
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
    await agent.post(`${API}/auth/login`).send({ email, password: "AdminStr0ng1!" }).expect(200);
    return agent;
  }

  async function seedPaidOrder(items: { name: string; lineTotal: string }[]) {
    const stamp = suffix();
    const district = await prisma.district.create({
      data: { name: `District ${stamp}`, nameBn: "জেলা", division: "Dhaka" },
    });
    const sellerUser = await prisma.user.create({
      data: {
        email: `seller_${stamp}@example.com`,
        name: "Seller",
        passwordHash: await hashPassword("SellerPass1!"),
        role: "SELLER",
        emailVerifiedAt: new Date(),
      },
    });
    const profile = await prisma.sellerProfile.create({
      data: {
        userId: sellerUser.id,
        businessName: "Bulk Cancel Nursery",
        contactPhone: "01712345678",
        businessAddress: "Dhaka",
        status: "APPROVED",
      },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: "Bulk Cancel Nursery",
        slug: `bulk-cancel-${stamp}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    const customer = await prisma.user.create({
      data: {
        email: `customer_${stamp}@example.com`,
        name: "Customer",
        passwordHash: await hashPassword("Customer1!"),
        role: "CUSTOMER",
        emailVerifiedAt: new Date(),
      },
    });
    const subtotal = items.reduce((sum, item) => sum + Number(item.lineTotal), 0);
    const delivery = 60;
    const total = subtotal + delivery;
    const order = await prisma.order.create({
      data: {
        orderNumber: `PH-${stamp}`,
        customerId: customer.id,
        contactName: "Customer",
        contactPhone: "01712345678",
        shippingDistrictId: district.id,
        shippingDistrictName: district.name,
        shippingArea: "Mirpur",
        shippingAddressLine: "House 1",
        paymentMethod: "BKASH",
        paymentStatus: "PAID",
        subtotal: subtotal.toFixed(2),
        deliveryTotal: delivery.toFixed(2),
        grandTotal: total.toFixed(2),
      },
    });
    const shopOrder = await prisma.shopOrder.create({
      data: {
        shopOrderNumber: `PH-${stamp}-1`,
        orderId: order.id,
        shopId: shop.id,
        status: "PENDING",
        subtotal: subtotal.toFixed(2),
        deliveryCharge: delivery.toFixed(2),
        total: total.toFixed(2),
        commissionAmount: (subtotal * 0.1).toFixed(2),
        sellerNetAmount: (total - subtotal * 0.1).toFixed(2),
      },
    });
    const createdItems = [];
    for (const item of items) {
      createdItems.push(
        await prisma.orderItem.create({
          data: {
            shopOrderId: shopOrder.id,
            productName: item.name,
            variantName: "Standard",
            unitPrice: item.lineTotal,
            quantity: 1,
            lineTotal: item.lineTotal,
            commissionRate: "10.00",
            commissionAmount: (Number(item.lineTotal) * 0.1).toFixed(2),
          },
        }),
      );
    }
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        shopOrderId: shopOrder.id,
        method: "BKASH",
        status: "PAID",
        amount: total.toFixed(2),
        paidAt: new Date(),
      },
    });
    return { profile, shop, customer, order, shopOrder, items: createdItems, payment };
  }

  it("creates one item refund per line and is idempotent", async () => {
    const admin = await adminAgent();
    const seeded = await seedPaidOrder([
      { name: "Monstera", lineTotal: "1200.00" },
      { name: "Peace Lily", lineTotal: "650.00" },
    ]);

    const first = await admin
      .post(`${API}/admin/sellers/${seeded.profile.id}/bulk-cancel-orders`)
      .set("Origin", ORIGIN)
      .send({ reason: "Seller suspended", restock: true })
      .expect(200);
    expect(first.body.data.cancelledCount).toBe(1);

    const refunds = await prisma.refund.findMany({
      where: { shopOrderId: seeded.shopOrder.id, status: "REQUESTED" },
      orderBy: { amount: "asc" },
    });
    expect(refunds).toHaveLength(2);
    expect(
      refunds.map((row) => ({
        orderItemId: row.orderItemId,
        amount: row.amount.toFixed(2),
      })),
    ).toEqual([
      { orderItemId: seeded.items[1].id, amount: "650.00" },
      { orderItemId: seeded.items[0].id, amount: "1200.00" },
    ]);

    const second = await admin
      .post(`${API}/admin/sellers/${seeded.profile.id}/bulk-cancel-orders`)
      .set("Origin", ORIGIN)
      .send({ reason: "Seller suspended", restock: true })
      .expect(200);
    expect(second.body.data.cancelledCount).toBe(0);
    expect(await prisma.refund.count({ where: { shopOrderId: seeded.shopOrder.id } })).toBe(2);
  });

  it("skips completed and active item refunds while refunding other lines", async () => {
    const admin = await adminAgent();
    const seeded = await seedPaidOrder([
      { name: "Completed", lineTotal: "500.00" },
      { name: "Active", lineTotal: "600.00" },
      { name: "Eligible", lineTotal: "700.00" },
    ]);
    const [completedItem, activeItem, eligibleItem] = seeded.items;
    await prisma.refundCase.create({
      data: {
        shopOrderId: seeded.shopOrder.id,
        orderItemId: completedItem.id,
        source: "ADMIN",
        status: "PAID",
        stage: "PRE_BOOKING",
        cause: "CUSTOMER",
        reasonCode: "TEST",
        reasonText: "Already completed",
        customerRefund: "500.00",
        productRefund: "500.00",
      },
    });
    await prisma.refundCase.create({
      data: {
        shopOrderId: seeded.shopOrder.id,
        orderItemId: activeItem.id,
        source: "ADMIN",
        status: "CALL_PENDING",
        stage: "PRE_BOOKING",
        cause: "UNCLASSIFIED",
        reasonCode: "TEST",
        reasonText: "Active case",
      },
    });

    await admin
      .post(`${API}/admin/sellers/${seeded.profile.id}/bulk-cancel-orders`)
      .set("Origin", ORIGIN)
      .send({ reason: "Seller suspended", restock: true })
      .expect(200);

    const refunds = await prisma.refund.findMany({
      where: { shopOrderId: seeded.shopOrder.id },
    });
    expect(refunds).toHaveLength(1);
    expect(refunds[0].orderItemId).toBe(eligibleItem.id);
    expect(refunds[0].amount.toFixed(2)).toBe("700.00");
    expect(
      await prisma.refundCase.count({
        where: {
          orderItemId: { in: [completedItem.id, activeItem.id] },
        },
      }),
    ).toBe(2);
  });

  it("uses the legacy shop-order fallback only when no item rows exist", async () => {
    const admin = await adminAgent();
    const seeded = await seedPaidOrder([]);
    await prisma.shopOrder.update({
      where: { id: seeded.shopOrder.id },
      data: { subtotal: "500.00", deliveryCharge: "0.00", total: "500.00" },
    });
    await prisma.order.update({
      where: { id: seeded.order.id },
      data: { subtotal: "500.00", deliveryTotal: "0.00", grandTotal: "500.00" },
    });

    await admin
      .post(`${API}/admin/sellers/${seeded.profile.id}/bulk-cancel-orders`)
      .set("Origin", ORIGIN)
      .send({ reason: "Seller suspended", restock: true })
      .expect(200);

    const refunds = await prisma.refund.findMany({
      where: { shopOrderId: seeded.shopOrder.id },
    });
    expect(refunds).toHaveLength(1);
    expect(refunds[0].orderItemId).toBeNull();
    expect(refunds[0].amount.toFixed(2)).toBe("500.00");
  });
});
