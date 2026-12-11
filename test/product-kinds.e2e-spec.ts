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

const plantAttributes = {
  plantType: "FOLIAGE",
  light: "BRIGHT_INDIRECT",
  watering: "WEEKLY",
  difficulty: "EASY",
  careInstructions: "Water when the top soil is dry.",
  petSafe: "YES",
  soldWithPot: false,
  variety: "Monstera",
};

const containerAttributes = {
  containerType: "POT",
  shape: "ROUND",
  drainageHoles: true,
  saucerIncluded: false,
};

describe("Product kinds (e2e)", () => {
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
        name: "Green Valley Nursery",
        slug: `green-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    return { agent, shop };
  }

  async function category(kind: string, slug = `cat-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`) {
    return prisma.category.create({
      data: { name: `Test ${kind}`, slug, isActive: true, productKind: kind as never },
    });
  }

  async function addImageAndActivate(
    agent: ReturnType<typeof request.agent>,
    productId: string,
  ) {
    await agent
      .post(`${API}/seller/products/${productId}/images`)
      .set("Origin", ORIGIN)
      .send({ url: `https://cdn.test/${productId}.webp`, isPrimary: true })
      .expect(201);
    return agent
      .post(`${API}/seller/products/${productId}/status`)
      .set("Origin", ORIGIN)
      .send({ status: "ACTIVE" });
  }

  it("serves the kind registry", async () => {
    const response = await request(server).get(`${API}/product-kinds`).expect(200);
    const kinds = response.body.data.kinds as { kind: string }[];
    expect(kinds.map((entry) => entry.kind)).toEqual([
      "PLANT",
      "SEED",
      "CONTAINER",
      "SOIL",
      "FERTILIZER",
      "TOOL",
      "GENERIC",
    ]);
  });

  it("creates and activates a plant with kind attributes", async () => {
    const { agent } = await approvedSeller();
    const plant = await category("PLANT");

    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: plant.id,
        name: "Monstera Deliciosa",
        description: "A popular tropical houseplant.",
        attributes: plantAttributes,
      })
      .expect(201);
    expect(created.body.data.kind).toBe("PLANT");
    expect(created.body.data.attributes).toMatchObject({ plantType: "FOLIAGE" });
    expect(created.body.data.lightRequirement).toBe("BRIGHT_INDIRECT");

    const productId = created.body.data.id as string;
    await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({
        name: "Medium",
        price: 850,
        stockQty: 5,
        attributes: { sizeLabel: "MEDIUM", height: 45, heightUnit: "cm" },
      })
      .expect(201);

    const activated = await addImageAndActivate(agent, productId);
    expect(activated.status).toBe(200);
    expect(activated.body.data.status).toBe("ACTIVE");
  });

  it("activates without any kind-specific product details", async () => {
    const { agent } = await approvedSeller();
    const plant = await category("PLANT");
    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({ categoryId: plant.id, name: "Minimal Plant" })
      .expect(201);
    const productId = created.body.data.id as string;
    await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Standard", price: 100, stockQty: 1 })
      .expect(201);

    const activated = await addImageAndActivate(agent, productId);
    expect(activated.status).toBe(200);
    expect(activated.body.data.status).toBe("ACTIVE");
    expect(activated.body.data.attributes).toEqual({});
    expect(activated.body.data.description).toBe("");
  });

  it("rejects a field from another kind", async () => {
    const { agent } = await approvedSeller();
    const pots = await category("CONTAINER");
    const response = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: pots.id,
        name: "Terracotta Pot",
        description: "Classic pot.",
        attributes: { ...containerAttributes, light: "FULL_SUN" },
      })
      .expect(400);
    expect(String(response.body.error.message)).toContain("light");
  });

  it("rejects pot variant fields when a plant is not sold with a pot", async () => {
    const { agent } = await approvedSeller();
    const plant = await category("PLANT");
    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: plant.id,
        name: "Bare Plant",
        description: "Sold without a pot.",
        attributes: { ...plantAttributes, soldWithPot: false },
      })
      .expect(201);
    const response = await agent
      .post(`${API}/seller/products/${created.body.data.id}/variants`)
      .set("Origin", ORIGIN)
      .send({
        name: "Standard",
        price: 100,
        stockQty: 1,
        attributes: { potMaterial: "CLAY_TERRACOTTA" },
      })
      .expect(400);
    expect(String(response.body.error.message)).toContain("potMaterial");
  });

  it("clears old-kind attributes when the category kind changes", async () => {
    const { agent } = await approvedSeller();
    const plant = await category("PLANT");
    const pots = await category("CONTAINER");

    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: plant.id,
        name: "Switchable Product",
        description: "Changes kind.",
        attributes: { ...plantAttributes, additionalInfo: "Common note survives the switch." },
      })
      .expect(201);
    const productId = created.body.data.id as string;

    const changed = await agent
      .patch(`${API}/seller/products/${productId}`)
      .set("Origin", ORIGIN)
      .send({ categoryId: pots.id })
      .expect(200);
    expect(changed.body.data.kind).toBe("CONTAINER");
    expect(changed.body.data.attributes).toEqual({
      additionalInfo: "Common note survives the switch.",
    });
    expect(changed.body.data.lightRequirement).toBeNull();

    const updated = await agent
      .patch(`${API}/seller/products/${productId}`)
      .set("Origin", ORIGIN)
      .send({
        attributes: {
          ...containerAttributes,
          additionalInfo: "Common note survives the switch.",
        },
      })
      .expect(200);
    expect(updated.body.data.attributes).toMatchObject({
      containerType: "POT",
      additionalInfo: "Common note survives the switch.",
    });
  });

  it("publishes the kind and attributes on the public product", async () => {
    const { agent } = await approvedSeller();
    const pots = await category("CONTAINER");
    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: pots.id,
        name: "Public Pot",
        description: "A pot with dimensions.",
        attributes: containerAttributes,
      })
      .expect(201);
    const productId = created.body.data.id as string;
    await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({
        name: "Terracotta · Round",
        price: 320,
        stockQty: 4,
        attributes: {
          material: "CLAY_TERRACOTTA",
          colour: "Terracotta",
          height: 20,
          heightUnit: "cm",
          topDiameter: 20,
          topDiameterUnit: "cm",
        },
      })
      .expect(201);
    const activated = await addImageAndActivate(agent, productId);
    const slug = activated.body.data.slug as string;

    const detail = await request(server).get(`${API}/products/${slug}`).expect(200);
    expect(detail.body.data.kind).toBe("CONTAINER");
    expect(detail.body.data.attributes).toMatchObject({ containerType: "POT", shape: "ROUND" });
    expect(detail.body.data.variants[0].attributes).toMatchObject({
      material: "CLAY_TERRACOTTA",
      colour: "Terracotta",
      heightCm: 20,
    });
  });

  async function adminAgent() {
    const email = `admin_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`;
    await prisma.user.create({
      data: {
        email,
        name: "Admin",
        passwordHash: await hashPassword("AdminPass1!"),
        role: "ADMIN",
        emailVerifiedAt: new Date(),
      },
    });
    const agent = request.agent(server);
    await agent.post(`${API}/auth/login`).send({ email, password: "AdminPass1!" }).expect(200);
    return agent;
  }

  it("treats a null category kind as unset and propagates an admin kind to products", async () => {
    const { agent } = await approvedSeller();
    const category = await prisma.category.create({
      data: { name: "Unset Category", slug: `unset-${Date.now()}`, isActive: true },
    });
    expect(category.productKind).toBeNull();

    const rejected = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: category.id,
        name: "Minimal Product",
        description: "No kind-specific fields yet.",
        attributes: { material: "Plastic" },
      })
      .expect(400);
    expect(String(rejected.body.error.message)).toContain("no product type");

    const created = await agent
      .post(`${API}/seller/products`)
      .set("Origin", ORIGIN)
      .send({
        categoryId: category.id,
        name: "Minimal Product",
        description: "No kind-specific fields yet.",
      })
      .expect(201);
    const productId = created.body.data.id as string;
    expect(created.body.data.kind).toBe("GENERIC");
    await agent
      .post(`${API}/seller/products/${productId}/variants`)
      .set("Origin", ORIGIN)
      .send({ name: "Standard", price: 100, stockQty: 1, lowStockThreshold: 3, isActive: true })
      .expect(201);

    const admin = await adminAgent();
    const updated = await admin
      .patch(`${API}/admin/categories/${category.id}`)
      .set("Origin", ORIGIN)
      .send({ productKind: "PLANT" })
      .expect(200);
    expect(updated.body.data.productKind).toBe("PLANT");
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { kind: true } }))
        .kind,
    ).toBe("PLANT");

    const tree = await request(server).get(`${API}/categories`).expect(200);
    const node = (tree.body.data as { slug: string; productKind: string | null }[]).find(
      (entry) => entry.slug === category.slug,
    );
    expect(node?.productKind).toBe("PLANT");

    const cleared = await admin
      .patch(`${API}/admin/categories/${category.id}`)
      .set("Origin", ORIGIN)
      .send({ productKind: null })
      .expect(200);
    expect(cleared.body.data.productKind).toBeNull();
    // Clearing the category does not rewrite the product's explicit kind.
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { kind: true } }))
        .kind,
    ).toBe("PLANT");
  });
});
