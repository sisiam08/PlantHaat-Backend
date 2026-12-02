import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Server } from "node:http";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { AppConfigService } from "../src/config/app-config.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { resetDatabase } from "./cleanup";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";

function sellerPayload() {
  return {
    email: `seller_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`,
    password: "Str0ngPass1!",
    name: "Seller",
    businessName: "Green Valley Nursery",
    contactPhone: "01712345678",
  };
}

describe("Product aggregate editor (e2e)", () => {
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
  });

  async function approvedSeller() {
    const agent = request.agent(server);
    const reg = await agent.post(`${API}/auth/register/seller`).send(sellerPayload()).expect(201);
    const userId = reg.body.data.user.id as string;
    const profile = await prisma.sellerProfile.findUniqueOrThrow({ where: { userId } });
    await prisma.sellerProfile.update({
      where: { id: profile.id },
      data: { status: "APPROVED", businessAddress: "Mirpur" },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: "Green Valley Nursery",
        slug: `green-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    return { agent, userId, shop };
  }

  async function category(kind: "GENERIC" | "PLANT" = "GENERIC") {
    return prisma.category.create({
      data: {
        name: `Cats ${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        slug: `cats-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        isActive: true,
        productKind: kind,
      },
    });
  }

  function aggregateBody(categoryId: string, extra: Record<string, unknown> = {}) {
    return {
      categoryId,
      name: "Monstera Deliciosa",
      description: "A popular tropical houseplant.",
      tags: ["monstera"],
      attributes: {},
      variants: [
        { name: "Standard", price: 850, stockQty: 10, lowStockThreshold: 3 },
      ],
      images: [{ url: "https://cdn.test/monstera.webp", isPrimary: true }],
      ...extra,
    };
  }

  it("creates a product with variants and images in one request and publishes it", async () => {
    const { agent } = await approvedSeller();
    const cat = await category();
    const res = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send(aggregateBody(cat.id))
      .expect(201);

    expect(res.body.data.status).toBe("ACTIVE");
    expect(res.body.data.variants).toHaveLength(1);
    expect(res.body.data.variants[0].hasOrders).toBe(false);
    expect(res.body.data.images).toHaveLength(1);
    expect(res.body.data.images[0].isPrimary).toBe(true);
    expect(typeof res.body.data.updatedAt).toBe("string");
  });

  it("creates a simple product with only price and stock", async () => {
    const { agent } = await approvedSeller();
    const cat = await category();
    const res = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: cat.id,
        name: "Snake Plant",
        description: "Easy care",
        attributes: {},
        variants: [{ name: "Standard", price: 450, stockQty: 4 }],
        images: [{ url: "https://cdn.test/snake.webp" }],
      })
      .expect(201);

    expect(res.body.data.variants).toHaveLength(1);
    expect(res.body.data.variants[0].price).toBe("450");
    expect(res.body.data.variants[0].stockQty).toBe(4);
  });

  it("rolls the whole create back when a variant is invalid", async () => {
    const { agent } = await approvedSeller();
    const cat = await category();
    const before = await prisma.product.count();

    const res = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send(
        aggregateBody(cat.id, {
          variants: [
            { name: "Small", price: 100 },
            { name: "Large" },
          ],
        }),
      )
      .expect(400);

    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(res.body.error.details[0].path).toBe("variants[1].price");
    expect(await prisma.product.count()).toBe(before);
  });

  it("edits with a diff: updates, adds and removes variants and images", async () => {
    const { agent } = await approvedSeller();
    const cat = await category();
    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send(
        aggregateBody(cat.id, {
          variants: [
            { name: "Small", price: 100, stockQty: 5 },
            { name: "Large", price: 200, stockQty: 2 },
          ],
        }),
      )
      .expect(201);
    const product = created.body.data;
    const small = product.variants.find((variant: { name: string }) => variant.name === "Small");
    const large = product.variants.find((variant: { name: string }) => variant.name === "Large");

    const res = await agent
      .patch(`${API}/seller/products/${product.id}`)
      .set("Origin", ORIGIN)
      .send({
        expectedUpdatedAt: product.updatedAt,
        variants: [
          {
            id: small.id,
            name: "Small",
            price: 120,
            stockQty: 9,
            lowStockThreshold: 3,
            attributes: {},
            isActive: true,
          },
          {
            name: "Medium",
            price: 160,
            stockQty: 3,
            lowStockThreshold: 2,
            attributes: {},
            isActive: true,
          },
        ],
        images: [{ id: product.images[0].id, url: product.images[0].url, isPrimary: true }],
      })
      .expect(200);

    const names = res.body.data.variants.map((variant: { name: string }) => variant.name).sort();
    expect(names).toEqual(["Medium", "Small"]);
    expect(res.body.data.variants.find((variant: { id: string }) => variant.id === small.id).stockQty).toBe(9);
    expect(await prisma.productVariant.count({ where: { id: large.id } })).toBe(0);

    const audit = await prisma.inventoryLog.findFirst({
      where: { variantId: small.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.reason).toBe("ADJUSTMENT");
    expect(audit?.referenceType).toBe("PRODUCT_EDIT");
    expect(audit?.delta).toBe(4);
    expect(audit?.createdById).toBeTruthy();
  });

  it("deactivates instead of deleting a variant that has an order", async () => {
    const { agent, shop } = await approvedSeller();
    const cat = await category();
    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send(
        aggregateBody(cat.id, {
          variants: [
            { name: "Small", price: 100, stockQty: 5 },
            { name: "Large", price: 200, stockQty: 2 },
          ],
        }),
      )
      .expect(201);
    const product = created.body.data;
    const large = product.variants.find((variant: { name: string }) => variant.name === "Large");

    const customer = await prisma.user.create({
      data: {
        email: `buyer_${Date.now()}@example.com`,
        name: "Buyer",
        passwordHash: "not-used",
        role: "CUSTOMER",
        emailVerifiedAt: new Date(),
      },
    });
    const district = await prisma.district.create({
      data: { name: `District ${Date.now()}`, nameBn: "District", division: "Dhaka" },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `ORD-${Date.now()}`,
        customerId: customer.id,
        contactName: "Buyer",
        contactPhone: "01712345678",
        shippingDistrictId: district.id,
        shippingDistrictName: district.name,
        shippingArea: "Mirpur",
        shippingAddressLine: "Road 1",
        paymentMethod: "COD",
        subtotal: 200,
        deliveryTotal: 60,
        grandTotal: 260,
      },
    });
    const shopOrder = await prisma.shopOrder.create({
      data: {
        shopOrderNumber: `SHOP-${Date.now()}`,
        orderId: order.id,
        shopId: shop.id,
        subtotal: 200,
        deliveryCharge: 60,
        total: 260,
        commissionAmount: 0,
        sellerNetAmount: 200,
      },
    });
    await prisma.orderItem.create({
      data: {
        shopOrderId: shopOrder.id,
        productId: product.id,
        variantId: large.id,
        productName: product.name,
        variantName: large.name,
        unitPrice: 200,
        quantity: 1,
        lineTotal: 200,
        commissionRate: 0,
        commissionAmount: 0,
      },
    });

    const res = await agent
      .patch(`${API}/seller/products/${product.id}`)
      .set("Origin", ORIGIN)
      .send({
        expectedUpdatedAt: product.updatedAt,
        variants: [
          {
            id: product.variants[0].id,
            name: "Small",
            price: 100,
            stockQty: 5,
            attributes: {},
            isActive: true,
          },
        ],
        images: [{ id: product.images[0].id, url: product.images[0].url, isPrimary: true }],
      })
      .expect(200);

    expect(res.body.data.variants.find((variant: { id: string }) => variant.id === large.id)?.isActive).toBe(false);
    expect(await prisma.productVariant.count({ where: { id: large.id } })).toBe(1);
  });

  it("returns PRODUCT_CHANGED for a stale edit", async () => {
    const { agent } = await approvedSeller();
    const cat = await category();
    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send(aggregateBody(cat.id))
      .expect(201);
    const product = created.body.data;

    const res = await agent
      .patch(`${API}/seller/products/${product.id}`)
      .set("Origin", ORIGIN)
      .send({
        expectedUpdatedAt: new Date(0).toISOString(),
        name: "Stale edit",
        variants: product.variants.map(
          (variant: { id: string; name: string; price: string; stockQty: number }) => ({
            id: variant.id,
            name: variant.name,
            price: Number(variant.price),
            stockQty: variant.stockQty,
          }),
        ),
        images: product.images.map((image: { id: string; url: string }) => ({ id: image.id, url: image.url })),
      })
      .expect(409);
    expect(res.body.error.code).toBe("PRODUCT_CHANGED");
  });

  it("returns specific image and variant codes with field paths", async () => {
    const { agent } = await approvedSeller();
    const cat = await category();

    const noImage = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({ ...aggregateBody(cat.id), images: [] })
      .expect(400);
    expect(noImage.body.error.code).toBe("PRODUCT_IMAGE_REQUIRED");
    expect(noImage.body.error.details[0].path).toBe("images");

    const noVariant = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({ ...aggregateBody(cat.id), variants: [] })
      .expect(400);
    expect(noVariant.body.error.code).toBe("PRODUCT_VARIANT_REQUIRED");
    expect(noVariant.body.error.details[0].path).toBe("variants");
  });

  it("enforces kind validation with field paths", async () => {
    const { agent } = await approvedSeller();
    const cat = await category("PLANT");
    const res = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send(aggregateBody(cat.id))
      .expect(400);

    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    const paths = res.body.error.details.map((detail: { path: string }) => detail.path);
    expect(paths).toEqual(expect.arrayContaining(["plantType", "light", "watering"]));
  });

  it("is idempotent on create with the same Idempotency-Key", async () => {
    const { agent } = await approvedSeller();
    const cat = await category();
    const key = "create-key-1";
    const body = aggregateBody(cat.id, { name: "Idempotent Monstera" });

    const first = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const second = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);

    expect(second.body.data.id).toBe(first.body.data.id);
    expect(await prisma.product.count({ where: { name: "Idempotent Monstera" } })).toBe(1);
  });

  it("discards draft uploads but leaves attached assets alone", async () => {
    const { agent, userId } = await approvedSeller();
    const draft = await prisma.uploadedAsset.create({
      data: {
        publicId: `products/${userId}/draft.webp`,
        resourceType: "image",
        url: "https://cdn.test/draft.webp",
        purpose: "PRODUCT",
        ownerId: userId,
        status: "PENDING",
      },
    });
    await prisma.uploadedAsset.create({
      data: {
        publicId: `products/${userId}/saved.webp`,
        resourceType: "image",
        url: "https://cdn.test/saved.webp",
        purpose: "PRODUCT",
        ownerId: userId,
        status: "ATTACHED",
      },
    });

    const res = await agent
      .post(`${API}/uploads/drafts/discard`)
      .set("Origin", ORIGIN)
      .send({ urls: [draft.url, "https://cdn.test/saved.webp"] })
      .expect(200);
    expect(res.body.data.deleted).toBe(1);
    expect(await prisma.uploadedAsset.count({ where: { id: draft.id } })).toBe(0);
    expect(
      await prisma.uploadedAsset.count({ where: { url: "https://cdn.test/saved.webp" } }),
    ).toBe(1);
  });

  it("reports a request id on errors for support", async () => {
    const { agent } = await approvedSeller();
    const res = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .set("X-Request-Id", "support-ref-123")
      .send({})
      .expect(400);
    expect(res.body.requestId).toBe("support-ref-123");
    expect(res.headers["x-request-id"]).toBe("support-ref-123");
  });
});

