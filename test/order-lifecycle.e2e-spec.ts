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
const HOUR = 60 * 60 * 1000;

function suffix(): string {
  return `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

describe("Order lifecycle policy (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let customerId: string;
  let customerEmail: string;
  let sellerEmail: string;
  let shopId: string;
  let districtId: number;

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
    await resetDatabase(prisma);

    const category = await prisma.category.create({
      data: { name: "Plants", slug: `plants-${suffix()}`, isActive: true },
    });
    const district = await prisma.district.create({
      data: { name: `Dhaka-${suffix()}`, nameBn: "ঢাকা", division: "Dhaka" },
    });
    districtId = district.id;

    const customer = await prisma.user.create({
      data: {
        email: `life_customer_${suffix()}@example.com`,
        name: "Lifecycle Customer",
        passwordHash: await hashPassword(PASSWORD),
        role: "CUSTOMER",
        emailVerifiedAt: new Date(),
      },
    });
    customerId = customer.id;
    customerEmail = customer.email;

    const seller = await prisma.user.create({
      data: {
        email: `life_seller_${suffix()}@example.com`,
        name: "Lifecycle Seller",
        passwordHash: await hashPassword(PASSWORD),
        role: "SELLER",
        emailVerifiedAt: new Date(),
      },
    });
    sellerEmail = seller.email;
    const profile = await prisma.sellerProfile.create({
      data: {
        userId: seller.id,
        businessName: "Lifecycle Nursery",
        contactPhone: "01712345678",
        businessAddress: "x",
        status: "APPROVED",
        verifiedAt: new Date(),
      },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: "Lifecycle Nursery",
        slug: `life-${suffix()}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    shopId = shop.id;
    await prisma.product.create({
      data: {
        shopId,
        categoryId: category.id,
        name: "Lifecycle Plant",
        slug: `life-product-${suffix()}`,
        description: "x",
        status: "ACTIVE",
        publishedAt: new Date(),
        minPrice: "500",
        maxPrice: "500",
        inStock: true,
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(email: string) {
    const agent = request.agent(server);
    await agent
      .post(`${API}/auth/login`)
      .send({ email, password: PASSWORD })
      .set("Origin", ORIGIN)
      .expect(200);
    return agent;
  }

  async function placeOrder(
    status: "PENDING" | "CONFIRMED" | "PACKED" | "SHIPPED" | "DELIVERED",
    placedAtMs?: number,
  ) {
    const placedAt = placedAtMs !== undefined ? new Date(placedAtMs) : undefined;
    const order = await prisma.order.create({
      data: {
        orderNumber: `ORD-${suffix()}`,
        customerId,
        contactName: "Lifecycle Customer",
        contactPhone: "01712345678",
        shippingDistrictId: districtId,
        shippingDistrictName: "Dhaka",
        shippingArea: "Mirpur",
        shippingAddressLine: "House 1",
        paymentMethod: "COD",
        subtotal: "1000",
        deliveryTotal: "60",
        grandTotal: "1060",
        ...(placedAt ? { createdAt: placedAt } : {}),
      },
    });
    const shopOrder = await prisma.shopOrder.create({
      data: {
        shopOrderNumber: `SO-${suffix()}`,
        orderId: order.id,
        shopId,
        status,
        subtotal: "1000",
        deliveryCharge: "60",
        total: "1060",
        commissionAmount: "100",
        sellerNetAmount: "900",
        ...(status === "SHIPPED" ? { pickedUpAt: new Date() } : {}),
        ...(status === "DELIVERED" ? { deliveredAt: new Date() } : {}),
        ...(placedAt ? { createdAt: placedAt } : {}),
      },
    });
    return shopOrder.id;
  }

  it("cancels a recently placed PENDING order", async () => {
    const agent = await login(customerEmail);
    const shopOrderId = await placeOrder("PENDING");
    await agent
      .post(`${API}/orders/shop-orders/${shopOrderId}/cancel`)
      .set("Origin", ORIGIN)
      .send({ reason: "changed my mind" })
      .expect(200);
    const updated = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(updated.status).toBe("CANCELLED");
  });

  it("cancels a CONFIRMED order inside the 2-hour window", async () => {
    const agent = await login(customerEmail);
    const shopOrderId = await placeOrder("CONFIRMED");
    await agent
      .post(`${API}/orders/shop-orders/${shopOrderId}/cancel`)
      .set("Origin", ORIGIN)
      .send({})
      .expect(200);
    const updated = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(updated.status).toBe("CANCELLED");
  });

  it("rejects cancellation after two hours even while PENDING", async () => {
    const agent = await login(customerEmail);
    const shopOrderId = await placeOrder("PENDING", Date.now() - 2 * HOUR - 60_000);
    const response = await agent
      .post(`${API}/orders/shop-orders/${shopOrderId}/cancel`)
      .set("Origin", ORIGIN)
      .send({})
      .expect(409);
    expect(response.body.error.code).toBe("CANCELLATION_NOT_ALLOWED");
    const unchanged = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(unchanged.status).toBe("PENDING");
  });

  it("rejects cancellation exactly at the two-hour boundary", async () => {
    const agent = await login(customerEmail);
    const shopOrderId = await placeOrder("CONFIRMED", Date.now() - 2 * HOUR);
    const response = await agent
      .post(`${API}/orders/shop-orders/${shopOrderId}/cancel`)
      .set("Origin", ORIGIN)
      .send({})
      .expect(409);
    expect(response.body.error.code).toBe("CANCELLATION_NOT_ALLOWED");
  });

  it("rejects cancellation once PACKED", async () => {
    const agent = await login(customerEmail);
    const shopOrderId = await placeOrder("PACKED");
    const response = await agent
      .post(`${API}/orders/shop-orders/${shopOrderId}/cancel`)
      .set("Origin", ORIGIN)
      .send({})
      .expect(409);
    expect(response.body.error.code).toBe("CANCELLATION_NOT_ALLOWED");
  });

  it("rejects cancellation when SHIPPED or DELIVERED", async () => {
    const agent = await login(customerEmail);
    for (const status of ["SHIPPED", "DELIVERED"] as const) {
      const shopOrderId = await placeOrder(status);
      const response = await agent
        .post(`${API}/orders/shop-orders/${shopOrderId}/cancel`)
        .set("Origin", ORIGIN)
        .send({})
        .expect(409);
      expect(response.body.error.code).toBe("CANCELLATION_NOT_ALLOWED");
    }
  });

  it("cancellation wins: a later packing attempt is rejected and only one CANCELLED history row exists", async () => {
    const customerAgent = await login(customerEmail);
    const sellerAgent = await login(sellerEmail);
    const shopOrderId = await placeOrder("CONFIRMED");

    await customerAgent
      .post(`${API}/orders/shop-orders/${shopOrderId}/cancel`)
      .set("Origin", ORIGIN)
      .send({})
      .expect(200);

    const packed = await sellerAgent
      .post(`${API}/seller/orders/${shopOrderId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "PACKED" })
      .expect(400);
    expect(packed.body.error.code).toBe("INVALID_STATUS_TRANSITION");

    const finalOrder = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(finalOrder.status).toBe("CANCELLED");
    expect(
      await prisma.orderStatusHistory.count({ where: { shopOrderId, toStatus: "CANCELLED" } }),
    ).toBe(1);
    expect(
      await prisma.orderStatusHistory.count({ where: { shopOrderId, toStatus: "PACKED" } }),
    ).toBe(0);
  });

  it("rejects a delivery complaint before DELIVERED", async () => {
    const agent = await login(customerEmail);
    for (const status of ["PENDING", "CONFIRMED", "PACKED", "SHIPPED"] as const) {
      const shopOrderId = await placeOrder(status);
      const response = await agent
        .post(`${API}/complaints`)
        .set("Origin", ORIGIN)
        .send({
          shopOrderId,
          type: "NOT_DELIVERED",
          description: "The parcel has not reached me yet",
        })
        .expect(400);
      expect(response.body.error.code).toBe("COMPLAINT_NOT_ALLOWED");
    }
  });

  it("accepts the same complaint after DELIVERED", async () => {
    const agent = await login(customerEmail);
    const shopOrderId = await placeOrder("DELIVERED");
    const response = await agent
      .post(`${API}/complaints`)
      .set("Origin", ORIGIN)
      .send({
        shopOrderId,
        type: "NOT_DELIVERED",
        description: "The parcel was marked delivered but never arrived",
        attachments: ["https://res.cloudinary.com/demo/image/upload/proof.png"],
      })
      .expect(201);
    expect(response.body.data.shopOrderId).toBe(shopOrderId);
  });
});
