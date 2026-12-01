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

const plantAttributes = {
  plantType: "FOLIAGE",
  light: "BRIGHT_INDIRECT",
  watering: "WEEKLY",
  difficulty: "EASY",
  careInstructions: "Water when the top soil is dry.",
  petSafe: "YES",
  soldWithPot: false,
};

describe("Product display (e2e)", () => {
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
    const reg = await agent
      .post(`${API}/auth/register/seller`)
      .send({
        email: `seller_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`,
        password: "Str0ngPass1!",
        name: "Seller",
        businessName: "Display Nursery",
        contactPhone: "01712345678",
      })
      .expect(201);
    const userId = reg.body.data.user.id as string;
    const profile = await prisma.sellerProfile.findUniqueOrThrow({ where: { userId } });
    await prisma.sellerProfile.update({
      where: { id: profile.id },
      data: { status: "APPROVED", businessAddress: "Mirpur" },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: "Display Nursery",
        slug: `display-${Date.now()}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    const category = await prisma.category.create({
      data: {
        name: "Display Plants",
        slug: `display-plants-${Date.now()}`,
        isActive: true,
        productKind: "PLANT",
      },
    });
    return { agent, shop, category };
  }

  async function createProduct(
    agent: ReturnType<typeof request.agent>,
    categoryId: string,
    name: string,
  ) {
    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId,
        name,
        description: "Display test product.",
        attributes: plantAttributes,
      })
      .expect(201);
    return created.body.data.id as string;
  }

  async function activate(
    agent: ReturnType<typeof request.agent>,
    productId: string,
    imageUrl = `https://cdn.test/${productId}.webp`,
  ) {
    await agent
      .post(`${API}/seller/products/${productId}/images`)
      .set("Origin", ORIGIN)
      .send({ url: imageUrl, isPrimary: true })
      .expect(201);
    return agent
      .post(`${API}/seller/products/${productId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "ACTIVE" })
      .expect(200);
  }

  it("shows a struck-through price only when compare-at is greater", async () => {
    const { agent, category } = await approvedSeller();
    const productId = await createProduct(agent, category.id, "Discounted Plant");
    await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Standard", price: 800, compareAtPrice: 1000, stockQty: 5 })
      .expect(201);
    const activated = await activate(agent, productId);
    const slug = activated.body.data.slug as string;

    const detail = await request(server).get(`${API}/products/${slug}`).expect(200);
    expect(detail.body.data.variants[0].compareAtPrice).toBe("1000");
    expect(detail.body.data.hasDiscount).toBe(true);

    const list = await request(server)
      .get(`${API}/products?category=${encodeURIComponent(category.slug)}`)
      .expect(200);
    const item = list.body.data.find((entry: { id: string }) => entry.id === productId);
    expect(item.compareAtPrice).toBe("1000");
  });

  it("rejects equal or lower compare-at prices", async () => {
    const { agent, category } = await approvedSeller();
    const productId = await createProduct(agent, category.id, "Invalid Discount Plant");
    const equal = await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Equal", price: 800, compareAtPrice: 800, stockQty: 5 })
      .expect(400);
    expect(String(equal.body.error.message)).toContain("greater than the selling price");

    const lower = await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Lower", price: 800, compareAtPrice: 700, stockQty: 5 })
      .expect(400);
    expect(String(lower.body.error.message)).toContain("greater than the selling price");
  });

  it("treats zero/empty compare-at as no discount", async () => {
    const { agent, category } = await approvedSeller();
    const productId = await createProduct(agent, category.id, "Plain Plant");
    const added = await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Standard", price: 500, compareAtPrice: 0, stockQty: 5 })
      .expect(201);
    expect(added.body.data.variants[0].compareAtPrice).toBeNull();

    const activated = await activate(agent, productId);
    const slug = activated.body.data.slug as string;
    const list = await request(server)
      .get(`${API}/products?category=${encodeURIComponent(category.slug)}`)
      .expect(200);
    const item = list.body.data.find((entry: { id: string }) => entry.id === productId);
    expect(item.compareAtPrice).toBeNull();
    const detail = await request(server).get(`${API}/products/${slug}`).expect(200);
    expect(detail.body.data.variants[0].compareAtPrice).toBeNull();
    expect(detail.body.data.hasDiscount).toBe(false);
  });

  it("rejects a price update that would equal or pass the existing compare-at", async () => {
    const { agent, category } = await approvedSeller();
    const productId = await createProduct(agent, category.id, "Moving Price Plant");
    const added = await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Standard", price: 800, compareAtPrice: 1000, stockQty: 5 })
      .expect(201);
    const variantId = added.body.data.variants[0].id as string;

    const blocked = await agent
      .patch(`${API}/seller/products/${productId}/variants/${variantId}`)
      .set("Origin", ORIGIN)
      .send({ price: 1000 })
      .expect(400);
    expect(String(blocked.body.error.message)).toContain("greater than the selling price");
  });

  it("clears an existing compare-at price when the seller sends null", async () => {
    const { agent, category } = await approvedSeller();
    const productId = await createProduct(agent, category.id, "Clearable Discount Plant");
    const added = await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Standard", price: 800, compareAtPrice: 1000, stockQty: 5 })
      .expect(201);
    const variantId = added.body.data.variants[0].id as string;

    const cleared = await agent
      .patch(`${API}/seller/products/${productId}/variants/${variantId}`)
      .set("Origin", ORIGIN)
      .send({ compareAtPrice: null })
      .expect(200);
    expect(cleared.body.data.variants[0].compareAtPrice).toBeNull();
  });

  it("returns no image URL for demo placeholder images", async () => {
    const { agent, category } = await approvedSeller();
    const productId = await createProduct(agent, category.id, "Placeholder Plant");
    await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Standard", price: 300, stockQty: 5 })
      .expect(201);
    const activated = await activate(
      agent,
      productId,
      "https://res.cloudinary.com/demo/image/upload/images/product/demo.webp",
    );
    const slug = activated.body.data.slug as string;

    const list = await request(server)
      .get(`${API}/products?category=${encodeURIComponent(category.slug)}`)
      .expect(200);
    const item = list.body.data.find((entry: { id: string }) => entry.id === productId);
    expect(item.image).toBeNull();

    const detail = await request(server).get(`${API}/products/${slug}`).expect(200);
    expect(detail.body.data.images).toEqual([]);

    const sellerView = await agent.get(`${API}/seller/products/${productId}`).expect(200);
    expect(sellerView.body.data.images).toEqual([]);
  });
});
