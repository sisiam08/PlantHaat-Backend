import { randomUUID } from "node:crypto";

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
import {
  mapDistrictToSteadfast,
  useTestDeliveryRates,
} from "./delivery-fixtures";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;

jest.setTimeout(120_000);

function suffix(): string {
  return `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

describe("Wishlist, reviews & complaints (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let categoryId: string;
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
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    const category = await prisma.category.create({
      data: { name: "Plants", slug: `plants-${suffix()}`, isActive: true },
    });
    categoryId = category.id;
    const district = await prisma.district.create({
      data: { name: `Dhaka-${suffix()}`, nameBn: "ঢাকা", division: "Dhaka" },
    });
    districtId = district.id;
    await useTestDeliveryRates(app, prisma);
    await mapDistrictToSteadfast(prisma, districtId);
  });

  async function setupSeller(price = 1000) {
    const id = suffix();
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
      },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: `Shop ${id}`,
        slug: `shop-${id}`,
        status: "ACTIVE",
        approvedAt: new Date(),
        pickupDistrictId: districtId,
      },
    });
    await prisma.shopDeliveryZone.create({
      data: { shopId: shop.id, name: "Zone", charge: 60, districts: { create: [{ districtId }] } },
    });
    const product = await prisma.product.create({
      data: {
        shopId: shop.id,
        categoryId,
        name: `Plant ${id}`,
        slug: `plant-${id}`,
        description: "desc",
        status: "ACTIVE",
        publishedAt: new Date(),
        minPrice: price,
        maxPrice: price,
        inStock: true,
      },
    });
    const variant = await prisma.productVariant.create({
      data: { productId: product.id, name: "Standard", price, stockQty: 5 },
    });
    const agent = request.agent(server);
    await agent
      .post(`${API}/auth/login`)
      .send({ email: user.email, password: "SellerPass1!" })
      .expect(200);
    return { user, profile, shop, product, variant, agent };
  }

  async function createCustomer() {
    const agent = request.agent(server);
    const email = `cust_${suffix()}@example.com`;
    const reg = await agent
      .post(`${API}/auth/register`)
      .send({ email, password: "Str0ngPass1!", name: "Customer" })
      .expect(201);
    const userId = reg.body.data.user.id as string;
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    const address = await prisma.address.create({
      data: {
        userId,
        recipientName: "Customer",
        phone: "01712345678",
        districtId,
        area: "Mirpur",
        addressLine: "House 1",
        isDefault: true,
      },
    });
    return { agent, userId, addressId: address.id };
  }

  async function deliveredOrder(seller: Awaited<ReturnType<typeof setupSeller>>) {
    const customer = await createCustomer();
    await customer.agent
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: seller.variant.id, quantity: 1 })
      .expect(200);
    const order = await customer.agent
      .post(`${API}/checkout`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ addressId: customer.addressId })
      .expect(200);
    const shopOrder = order.body.data.shopOrders[0];
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED", "DELIVERED"]) {
      await seller.agent
        .post(`${API}/seller/orders/${shopOrder.id}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    return {
      customer,
      shopOrderId: shopOrder.id as string,
      orderItemId: shopOrder.items[0].id as string,
    };
  }

  async function pendingOrder(seller: Awaited<ReturnType<typeof setupSeller>>) {
    const customer = await createCustomer();
    await customer.agent
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: seller.variant.id, quantity: 1 })
      .expect(200);
    const order = await customer.agent
      .post(`${API}/checkout`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ addressId: customer.addressId })
      .expect(200);
    const shopOrder = order.body.data.shopOrders[0];
    return {
      customer,
      shopOrderId: shopOrder.id as string,
      orderItemId: shopOrder.items[0].id as string,
    };
  }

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

  async function payRefundCase(
    admin: ReturnType<typeof request.agent>,
    id: string,
  ): Promise<void> {
    const reauth = await admin
      .post(`${API}/admin/settings/reauth`)
      .set("Origin", ORIGIN)
      .send({ keys: [`refund.pay:${id}`], password: "AdminStr0ng1!" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${id}/pay`)
      .set("Origin", ORIGIN)
      .send({ trxId: `REVIEW-${randomUUID()}`, reauthToken: reauth.body.data.token })
      .expect(200);
  }

  async function createRefundCase(
    shopOrderId: string,
    status: "CALL_PENDING" | "CONFIRMED" | "PAYABLE" | "PAID",
    amount: string,
    orderItemId?: string,
  ) {
    return prisma.refundCase.create({
      data: {
        shopOrderId,
        orderItemId: orderItemId ?? null,
        source: "ADMIN",
        status,
        stage: "DELIVERED",
        cause: "CUSTOMER",
        reasonCode: "REVIEW_POLICY_TEST",
        reasonText: "Review policy test refund",
        customerRefund: amount,
        productRefund: amount,
        deliveryRefunded: "0.00",
        deliveryKeptForSeller: "60.00",
      },
    });
  }

  it("manages the wishlist", async () => {
    const seller = await setupSeller();
    const { agent } = await createCustomer();

    await agent.post(`${API}/wishlist/${seller.product.id}`).set("Origin", ORIGIN).expect(200);
    await agent.post(`${API}/wishlist/${seller.product.id}`).set("Origin", ORIGIN).expect(200);

    const list = await agent.get(`${API}/wishlist`).expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].available).toBe(true);

    await agent.delete(`${API}/wishlist/${seller.product.id}`).set("Origin", ORIGIN).expect(204);
    const after = await agent.get(`${API}/wishlist`).expect(200);
    expect(after.body.data).toHaveLength(0);
  });

  it("reviews a delivered item once and updates product ratings", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);

    await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 4, comment: "Healthy plant!" })
      .expect(201);

    await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(409);

    const product = await prisma.product.findUniqueOrThrow({ where: { id: seller.product.id } });
    expect(Number(product.ratingAvg)).toBe(4);
    expect(product.ratingCount).toBe(1);

    const publicReviews = await request(server)
      .get(`${API}/products/${seller.product.slug}/reviews`)
      .expect(200);
    expect(publicReviews.body.data).toHaveLength(1);

    // The wishlist list item carries the denormalized rating fields so cards
    // can render the rating row without a second request.
    await customer.agent
      .post(`${API}/wishlist/${seller.product.id}`)
      .set("Origin", ORIGIN)
      .expect(200);
    const wishlist = await customer.agent.get(`${API}/wishlist`).expect(200);
    const wishlisted = wishlist.body.data.find(
      (item: { product: { id: string } }) => item.product.id === seller.product.id,
    );
    expect(wishlisted).toBeDefined();
    expect(Number(wishlisted.product.ratingAvg)).toBe(4);
    expect(wishlisted.product.ratingCount).toBe(1);

    // A different customer cannot review this order item.
    const other = await createCustomer();
    await other.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(404);
  });

  it("allows reviews at any time after delivery", async () => {
    const seller = await setupSeller();
    for (const ageDays of [14, 30, 60, 365]) {
      const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
      await prisma.shopOrder.update({
        where: { id: shopOrderId },
        data: { deliveredAt: new Date(Date.now() - ageDays * DAY) },
      });
      await customer.agent
        .post(`${API}/orders/items/${orderItemId}/review`)
        .set("Origin", ORIGIN)
        .send({ rating: 5, comment: `Delivered ${ageDays} days ago` })
        .expect(201);
    }
  });

  it("rejects reviews for undelivered, cancelled and failed deliveries", async () => {
    const seller = await setupSeller();

    const pending = await pendingOrder(seller);
    const pendingRes = await pending.customer.agent
      .post(`${API}/orders/items/${pending.orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(400);
    expect(pendingRes.body.error.code).toBe("REVIEW_NOT_ALLOWED");

    const cancelled = await deliveredOrder(seller);
    await prisma.shopOrder.update({
      where: { id: cancelled.shopOrderId },
      data: { status: "CANCELLED" },
    });
    const cancelledRes = await cancelled.customer.agent
      .post(`${API}/orders/items/${cancelled.orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(400);
    expect(cancelledRes.body.error.code).toBe("REVIEW_NOT_ALLOWED");

    const failed = await deliveredOrder(seller);
    await prisma.shopOrder.update({
      where: { id: failed.shopOrderId },
      data: { status: "FAILED_DELIVERY" },
    });
    const failedRes = await failed.customer.agent
      .post(`${API}/orders/items/${failed.orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(400);
    expect(failedRes.body.error.code).toBe("REVIEW_NOT_ALLOWED");
  });

  it("allows one review for each eligible item in the same order", async () => {
    const seller = await setupSeller();
    const secondVariant = await prisma.productVariant.create({
      data: { productId: seller.product.id, name: "Large", price: 1200, stockQty: 5 },
    });
    const customer = await createCustomer();
    await customer.agent
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: seller.variant.id, quantity: 1 })
      .expect(200);
    await customer.agent
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: secondVariant.id, quantity: 1 })
      .expect(200);
    const order = await customer.agent
      .post(`${API}/checkout`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ addressId: customer.addressId })
      .expect(200);
    const shopOrder = order.body.data.shopOrders[0];
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED", "DELIVERED"]) {
      await seller.agent
        .post(`${API}/seller/orders/${shopOrder.id}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    expect(shopOrder.items).toHaveLength(2);
    for (const item of shopOrder.items as { id: string }[]) {
      await customer.agent
        .post(`${API}/orders/items/${item.id}/review`)
        .set("Origin", ORIGIN)
        .send({ rating: 5 })
        .expect(201);
    }
  });

  it("edits within seven days and returns the fixed deadline", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);
    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 4 })
      .expect(201);
    const reviewId = created.body.data.id as string;
    expect(created.body.data.editableUntil).toBeTruthy();
    expect(created.body.data.canEdit).toBe(true);

    const updated = await customer.agent
      .patch(`${API}/reviews/${reviewId}`)
      .set("Origin", ORIGIN)
      .send({ rating: 5, comment: "Updated within the window" })
      .expect(200);
    expect(updated.body.data.rating).toBe(5);
    expect(updated.body.data.editableUntil).toBe(created.body.data.editableUntil);
  });

  it("uses the original creation time for the seven-day edit lock", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);
    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);
    const reviewId = created.body.data.id as string;

    await customer.agent
      .patch(`${API}/reviews/${reviewId}`)
      .set("Origin", ORIGIN)
      .send({ comment: "First edit" })
      .expect(200);

    await prisma.review.update({
      where: { id: reviewId },
      data: { createdAt: new Date(Date.now() - 8 * DAY) },
    });

    const publicList = await request(server)
      .get(`${API}/products/${seller.product.slug}/reviews`)
      .expect(200);
    const listed = (publicList.body.data as { id: string; canEdit: boolean }[]).find(
      (row) => row.id === reviewId,
    );
    expect(listed?.canEdit).toBe(false);

    const locked = await customer.agent
      .patch(`${API}/reviews/${reviewId}`)
      .set("Origin", ORIGIN)
      .send({ comment: "Should be locked" })
      .expect(400);
    expect(locked.body.error.code).toBe("REVIEW_WINDOW_CLOSED");
  });

  it("prevents another customer from editing a review", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);
    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);

    const other = await createCustomer();
    await other.agent
      .patch(`${API}/reviews/${created.body.data.id}`)
      .set("Origin", ORIGIN)
      .send({ comment: "Not mine" })
      .expect(404);
  });

  it("keeps admin moderation available after the customer edit window", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);
    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);
    const reviewId = created.body.data.id as string;
    await prisma.review.update({
      where: { id: reviewId },
      data: { createdAt: new Date(Date.now() - 8 * DAY) },
    });

    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/reviews/${reviewId}/hide`)
      .set("Origin", ORIGIN)
      .expect(200);
    await admin
      .post(`${API}/admin/reviews/${reviewId}/unhide`)
      .set("Origin", ORIGIN)
      .expect(200);
  });

  it("keeps historical reviews with the original seller after a product moves shop", async () => {
    const original = await setupSeller();
    const other = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(original);
    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);

    await prisma.product.update({
      where: { id: original.product.id },
      data: { shopId: other.shop.id },
    });

    const review = await prisma.review.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(review.shopId).toBe(original.shop.id);

    const originalList = await original.agent.get(`${API}/seller/reviews`).expect(200);
    expect(originalList.body.data.some((row: { id: string }) => row.id === review.id)).toBe(true);
    const otherList = await other.agent.get(`${API}/seller/reviews`).expect(200);
    expect(otherList.body.data.some((row: { id: string }) => row.id === review.id)).toBe(false);
  });

  it("rejects customer review deletion and does not release the order-item slot", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);
    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);

    await customer.agent
      .delete(`${API}/reviews/${created.body.data.id}`)
      .set("Origin", ORIGIN)
      .expect(404);
    await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(409);
  });

  it("keeps reviews visible for pending or approved full refunds", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 4 })
      .expect(201);

    const refundCase = await createRefundCase(shopOrderId, "CALL_PENDING", "1000.00", orderItemId);
    let publicList = await request(server)
      .get(`${API}/products/${seller.product.slug}/reviews`)
      .expect(200);
    expect(publicList.body.data).toHaveLength(1);

    await prisma.refundCase.update({
      where: { id: refundCase.id },
      data: { status: "CONFIRMED" },
    });
    publicList = await request(server)
      .get(`${API}/products/${seller.product.slug}/reviews`)
      .expect(200);
    expect(publicList.body.data).toHaveLength(1);
  });

  it("preserves reviews after a partial completed refund", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const refundCase = await createRefundCase(
      shopOrderId,
      "PAYABLE",
      "500.00",
      orderItemId,
    );
    const admin = await adminAgent();
    await payRefundCase(admin, refundCase.id);

    await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);
    const publicList = await request(server)
      .get(`${API}/products/${seller.product.slug}/reviews`)
      .expect(200);
    expect(publicList.body.data).toHaveLength(1);
  });

  it("hides and deactivates reviews after a completed full refund", async () => {
    const seller = await setupSeller();
    const secondVariant = await prisma.productVariant.create({
      data: { productId: seller.product.id, name: "Large", price: 1200, stockQty: 5 },
    });
    const customer = await createCustomer();
    await customer.agent
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: seller.variant.id, quantity: 1 })
      .expect(200);
    await customer.agent
      .put(`${API}/cart/items`)
      .set("Origin", ORIGIN)
      .send({ variantId: secondVariant.id, quantity: 1 })
      .expect(200);
    const order = await customer.agent
      .post(`${API}/checkout`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ addressId: customer.addressId })
      .expect(200);
    const shopOrder = order.body.data.shopOrders[0];
    for (const status of ["CONFIRMED", "PACKED", "SHIPPED", "DELIVERED"]) {
      await seller.agent
        .post(`${API}/seller/orders/${shopOrder.id}/status`)
        .set("Origin", ORIGIN)
        .send({ status })
        .expect(200);
    }
    const [firstItem, secondItem] = shopOrder.items as {
      id: string;
      lineTotal: string;
    }[];
    const review = await customer.agent
      .post(`${API}/orders/items/${firstItem.id}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);

    const refundCase = await createRefundCase(
      shopOrder.id,
      "PAYABLE",
      Number(firstItem.lineTotal).toFixed(2),
      firstItem.id,
    );
    const admin = await adminAgent();
    await payRefundCase(admin, refundCase.id);

    const stored = await prisma.review.findUniqueOrThrow({ where: { id: review.body.data.id } });
    expect(stored.status).toBe("VISIBLE");
    expect(stored.refundHiddenAt).not.toBeNull();

    const publicList = await request(server)
      .get(`${API}/products/${seller.product.slug}/reviews`)
      .expect(200);
    expect(publicList.body.data).toHaveLength(0);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: seller.product.id } });
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: seller.shop.id } });
    expect(product.ratingCount).toBe(0);
    expect(Number(product.ratingAvg)).toBe(0);
    expect(shop.ratingCount).toBe(0);
    expect(Number(shop.ratingAvg)).toBe(0);

    const secondRefund = await customer.agent
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({
        shopOrderId: shopOrder.id,
        orderItemId: firstItem.id,
        reasonCode: "DAMAGED",
        reasonText: "Second refund attempt",
      })
      .expect(400);
    expect(secondRefund.body.error.code).toBe("REFUND_REQUEST_NOT_ALLOWED");

    await customer.agent
      .post(`${API}/orders/items/${secondItem.id}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 4 })
      .expect(201);

    const secondRefundCase = await createRefundCase(
      shopOrder.id,
      "PAYABLE",
      Number(secondItem.lineTotal).toFixed(2),
      secondItem.id,
    );
    await payRefundCase(admin, secondRefundCase.id);
    expect(
      await prisma.review.count({
        where: {
          orderItemId: { in: [firstItem.id, secondItem.id] },
          refundHiddenAt: { not: null },
        },
      }),
    ).toBe(2);
  });

  it("blocks a new review for an item with a completed full refund", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
    const refundCase = await createRefundCase(
      shopOrderId,
      "PAYABLE",
      item.lineTotal.toFixed(2),
      orderItemId,
    );
    const admin = await adminAgent();
    await payRefundCase(admin, refundCase.id);

    const blocked = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(400);
    expect(blocked.body.error.code).toBe("REVIEW_NOT_ALLOWED");
  });

  it("rejects a second refund after a completed partial refund", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
    const refundCase = await createRefundCase(
      shopOrderId,
      "PAYABLE",
      (Number(item.lineTotal) / 2).toFixed(2),
      orderItemId,
    );
    const admin = await adminAgent();
    await payRefundCase(admin, refundCase.id);

    const second = await customer.agent
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ shopOrderId, orderItemId, reasonCode: "DAMAGED", reasonText: "Second attempt" })
      .expect(400);
    expect(second.body.error.code).toBe("REFUND_REQUEST_NOT_ALLOWED");
  });

  it("allows a rejected or cancelled refund attempt to be retried", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const first = await customer.agent
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ shopOrderId, orderItemId, reasonCode: "DAMAGED", reasonText: "First attempt" })
      .expect(201);
    await prisma.refundCase.update({
      where: { id: first.body.data.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "Retry test" },
    });

    await customer.agent
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({ shopOrderId, orderItemId, reasonCode: "DAMAGED", reasonText: "Retry attempt" })
      .expect(201);
  });

  it("rejects an item refund above its refundable amount", async () => {
    const seller = await setupSeller();
    const { orderItemId, shopOrderId } = await deliveredOrder(seller);
    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
    const refundCase = await createRefundCase(
      shopOrderId,
      "PAYABLE",
      (Number(item.lineTotal) + 1).toFixed(2),
      orderItemId,
    );
    const admin = await adminAgent();
    const reauth = await admin
      .post(`${API}/admin/settings/reauth`)
      .set("Origin", ORIGIN)
      .send({ keys: [`refund.pay:${refundCase.id}`], password: "AdminStr0ng1!" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${refundCase.id}/pay`)
      .set("Origin", ORIGIN)
      .send({ trxId: `OVER-${randomUUID()}`, reauthToken: reauth.body.data.token })
      .expect(400);
  });

  it("keeps one active refund case per item under concurrent requests", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const payload = {
      shopOrderId,
      orderItemId,
      reasonCode: "DAMAGED",
      reasonText: "Concurrent refund attempt",
    };
    const [first, second] = await Promise.all([
      customer.agent
        .post(`${API}/refunds/cases`)
        .set("Origin", ORIGIN)
        .set("Idempotency-Key", randomUUID())
        .send(payload),
      customer.agent
        .post(`${API}/refunds/cases`)
        .set("Origin", ORIGIN)
        .set("Idempotency-Key", randomUUID())
        .send(payload),
    ]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(
      await prisma.refundCase.count({
        where: {
          orderItemId,
          status: { in: ["REQUESTED", "CALL_PENDING", "CONFIRMED", "PAYABLE"] },
        },
      }),
    ).toBe(1);
  });

  it("applies full-refund hiding through the legacy refund completion path", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const review = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);
    const refund = await prisma.refund.create({
      data: {
        shopOrderId,
        amount: "1000.00",
        reason: "Legacy full refund",
        requestedById: customer.userId,
      },
    });
    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/refunds/${refund.id}/process`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", reference: "LEGACY-REVIEW" })
      .expect(200);

    const stored = await prisma.review.findUniqueOrThrow({ where: { id: review.body.data.id } });
    expect(stored.refundHiddenAt).not.toBeNull();
  });

  it("rejects an item refund case after a completed legacy refund", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
    await prisma.refund.create({
      data: {
        shopOrderId,
        orderItemId,
        amount: item.lineTotal,
        reason: "Completed legacy refund",
        status: "PROCESSED",
        requestedById: customer.userId,
        processedById: customer.userId,
        processedAt: new Date(),
      },
    });

    const response = await customer.agent
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({
        shopOrderId,
        orderItemId,
        reasonCode: "DAMAGED",
        reasonText: "Duplicate after legacy refund",
      })
      .expect(400);
    expect(response.body.error.code).toBe("REFUND_REQUEST_NOT_ALLOWED");
  });

  it("rejects a legacy refund after an item refund case is completed", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
    await createRefundCase(
      shopOrderId,
      "PAID",
      Number(item.lineTotal).toFixed(2),
      orderItemId,
    );
    const refund = await prisma.refund.create({
      data: {
        shopOrderId,
        orderItemId,
        amount: item.lineTotal,
        reason: "Second refund after completed case",
        status: "REQUESTED",
        requestedById: customer.userId,
      },
    });
    const admin = await adminAgent();
    const processed = await admin
      .post(`${API}/admin/refunds/${refund.id}/process`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", reference: `DUP-${randomUUID()}` })
      .expect(409);
    expect(processed.body.error.code).toBe("REFUND_INVALID_STATUS");
  });

  it("serializes concurrent refunds from different entry points for one item", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
    const refundCase = await createRefundCase(
      shopOrderId,
      "PAYABLE",
      Number(item.lineTotal).toFixed(2),
      orderItemId,
    );
    const refund = await prisma.refund.create({
      data: {
        shopOrderId,
        orderItemId,
        amount: item.lineTotal,
        reason: "Concurrent legacy refund",
        status: "REQUESTED",
        requestedById: customer.userId,
      },
    });
    const admin = await adminAgent();
    const reauth = await admin
      .post(`${API}/admin/settings/reauth`)
      .set("Origin", ORIGIN)
      .send({ keys: [`refund.pay:${refundCase.id}`], password: "AdminStr0ng1!" })
      .expect(200);
    const [caseResult, legacyResult] = await Promise.all([
      admin
        .post(`${API}/admin/refund-cases/${refundCase.id}/pay`)
        .set("Origin", ORIGIN)
        .send({ trxId: `CASE-${randomUUID()}`, reauthToken: reauth.body.data.token }),
      admin
        .post(`${API}/admin/refunds/${refund.id}/process`)
        .set("Origin", ORIGIN)
        .send({ method: "BKASH", reference: `LEGACY-${randomUUID()}` }),
    ]);
    expect([caseResult.status, legacyResult.status].sort()).toEqual([200, 409]);
    const completedCases = await prisma.refundCase.count({
      where: { orderItemId, status: "PAID" },
    });
    const completedRefunds = await prisma.refund.count({
      where: { orderItemId, status: "PROCESSED" },
    });
    expect(completedCases + completedRefunds).toBe(1);
  });

  it("keeps historical reviews readable and attributable after product deletion", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);
    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(201);

    await prisma.product.delete({ where: { id: seller.product.id } });
    const stored = await prisma.review.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(stored.productId).toBeNull();
    expect(stored.shopId).toBe(seller.shop.id);

    const sellerList = await seller.agent.get(`${API}/seller/reviews`).expect(200);
    const listed = sellerList.body.data.find(
      (row: { id: string }) => row.id === stored.id,
    ) as { product: { name: string; slug: string } };
    expect(listed.product.name).toBe(seller.product.name);
    expect(listed.product.slug).toBe("");
  });

  it("allows a delivered historical purchase to be reviewed after product deletion", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId, shopOrderId } = await deliveredOrder(seller);
    await prisma.product.delete({ where: { id: seller.product.id } });

    const created = await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5, comment: "Historical purchase" })
      .expect(201);
    const stored = await prisma.review.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(stored.productId).toBeNull();
    expect(stored.shopId).toBe(seller.shop.id);
    expect(stored.orderItemId).toBe(orderItemId);
    const shopOrder = await prisma.shopOrder.findUniqueOrThrow({ where: { id: shopOrderId } });
    expect(shopOrder.status).toBe("DELIVERED");
  });

  it("rejects review creation when the historical purchase snapshot is insufficient", async () => {
    const seller = await setupSeller();
    const { customer, orderItemId } = await deliveredOrder(seller);
    await prisma.orderItem.update({
      where: { id: orderItemId },
      data: { productName: " " },
    });
    await customer.agent
      .post(`${API}/orders/items/${orderItemId}/review`)
      .set("Origin", ORIGIN)
      .send({ rating: 5 })
      .expect(404);
  });

  it("opens a complaint, replies and resolves it with a refund", async () => {
    const seller = await setupSeller();
    const { customer, shopOrderId } = await deliveredOrder(seller);

    await customer.agent
      .post(`${API}/complaints`)
      .set("Origin", ORIGIN)
      .send({ shopOrderId, type: "DAMAGED_PLANT", description: "The plant arrived broken." })
      .expect(400);

    const complaint = await customer.agent
      .post(`${API}/complaints`)
      .set("Origin", ORIGIN)
      .send({
        shopOrderId,
        type: "DAMAGED_PLANT",
        description: "The plant arrived broken.",
        attachments: ["https://cdn.test/damage.webp"],
      })
      .expect(201);
    const complaintId = complaint.body.data.id as string;

    // Another customer cannot read it.
    const other = await createCustomer();
    await other.agent.get(`${API}/complaints/${complaintId}`).expect(404);

    await seller.agent
      .post(`${API}/seller/complaints/${complaintId}/comments`)
      .set("Origin", ORIGIN)
      .send({ body: "Sorry, we will refund you." })
      .expect(201);

    const admin = await adminAgent();
    await admin
      .post(`${API}/admin/complaints/${complaintId}/resolve`)
      .set("Origin", ORIGIN)
      .send({ status: "RESOLVED_REFUND", resolutionNote: "Refund issued", refundAmount: 500 })
      .expect(200);

    const refund = await prisma.refund.findFirst({ where: { complaintId } });
    expect(refund).not.toBeNull();
    expect(refund?.status).toBe("REQUESTED");
    expect(Number(refund?.amount)).toBe(500);
  });
});

