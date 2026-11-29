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

describe("Seller approved guard (e2e)", () => {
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

  async function sellerWithStatus(status: "PENDING" | "REJECTED" | "APPROVED") {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const email = `seller_${suffix}@example.com`;
    const user = await prisma.user.create({
      data: {
        email,
        name: "Seller",
        passwordHash: await hashPassword("SellerPass1!"),
        role: "SELLER",
        emailVerifiedAt: new Date(),
      },
    });
    const profile = await prisma.sellerProfile.create({
      data: {
        userId: user.id,
        businessName: `Guard shop ${suffix}`,
        contactPhone: "01712345678",
        businessAddress: "Dhaka",
        status,
      },
    });
    if (status === "APPROVED") {
      await prisma.shop.create({
        data: {
          sellerProfileId: profile.id,
          name: `Guard shop ${suffix}`,
          slug: `guard-shop-${suffix}`,
          status: "ACTIVE",
          approvedAt: new Date(),
        },
      });
    }
    const agent = request.agent(server);
    await agent
      .post(`${API}/auth/login`)
      .set("Origin", ORIGIN)
      .send({ email, password: "SellerPass1!" })
      .expect(200);
    return agent;
  }

  for (const status of ["PENDING", "REJECTED"] as const) {
    it(`returns 403 for a ${status.toLowerCase()} seller on courier and earnings`, async () => {
      const seller = await sellerWithStatus(status);
      for (const path of ["/seller/courier", "/seller/earnings-report"]) {
        const response = await seller.get(`${API}${path}`).set("Origin", ORIGIN);
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe("SELLER_NOT_APPROVED");
      }
    });
  }

  it("allows an approved seller with an active shop to use both routes", async () => {
    const seller = await sellerWithStatus("APPROVED");
    await seller
      .get(`${API}/seller/courier`)
      .set("Origin", ORIGIN)
      .expect(200);
    await seller
      .get(`${API}/seller/earnings-report`)
      .set("Origin", ORIGIN)
      .expect(200);
  });
});
