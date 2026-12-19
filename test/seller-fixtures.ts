import type { Server } from "node:http";
import request from "supertest";

import type { PrismaService } from "../src/prisma/prisma.service";

export const API = "/api/v1";
export const ORIGIN = "http://localhost:3000";

export function uniqueEmail(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}@example.com`;
}

export interface RegisteredCustomer {
  agent: ReturnType<typeof request.agent>;
  userId: string;
  email: string;
  password: string;
  name: string;
}

export async function registerCustomer(
  server: Server,
  prisma: PrismaService,
  options: {
    email?: string;
    password?: string;
    name?: string;
    verified?: boolean;
  } = {},
): Promise<RegisteredCustomer> {
  const agent = request.agent(server);
  const email = options.email ?? uniqueEmail("customer");
  const password = options.password ?? "Str0ngPass1!";
  const name = options.name ?? "Seller User";
  const response = await agent
    .post(`${API}/auth/register`)
    .set("Origin", ORIGIN)
    .send({ email, password, name })
    .expect(201);
  const userId = response.body.data.user.id as string;
  if (options.verified !== false) {
    await prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
  }
  return { agent, userId, email, password, name };
}

export async function createApprovedSeller(
  server: Server,
  prisma: PrismaService,
  options: {
    shopName?: string;
    slug?: string;
    name?: string;
    businessAddress?: string;
  } = {},
) {
  const registered = await registerCustomer(server, prisma, {
    name: options.name ?? "Seller User",
  });
  await prisma.user.update({
    where: { id: registered.userId },
    data: { role: "SELLER" },
  });
  const now = new Date();
  const profile = await prisma.sellerProfile.create({
    data: {
      userId: registered.userId,
      sellerType: "NURSERY",
      businessName: options.shopName ?? "Green Valley Nursery",
      contactPhone: "01712345678",
      businessAddress: options.businessAddress ?? "Mirpur, Dhaka",
      status: "APPROVED",
      submittedAt: now,
      reviewedAt: now,
      verifiedAt: now,
    },
  });
  const shop = await prisma.shop.create({
    data: {
      sellerProfileId: profile.id,
      name: options.shopName ?? "Green Valley Nursery",
      slug:
        options.slug ??
        `green-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      status: "ACTIVE",
      approvedAt: now,
    },
  });
  return { ...registered, profile, shop };
}
