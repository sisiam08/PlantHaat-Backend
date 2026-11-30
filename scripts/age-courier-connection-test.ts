import { assertDatabaseWriteAllowed } from "./lib/db-write-guard";
assertDatabaseWriteAllowed({ envFile: ".env.test", testOnly: true });

import { config } from "dotenv";
import { resolve } from "node:path";

import { createPrismaClient } from "../src/prisma/prisma-client";

config({ path: resolve(".env.test"), override: true });
if (!/test/i.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Refusing to age a connection outside the test database");
}

async function main() {
  const email = process.argv[2];
  const hours = Number(process.argv[3] ?? 25);
  if (!email || !Number.isFinite(hours)) throw new Error("email and hours required");
  const prisma = createPrismaClient();
  try {
    const profile = await prisma.sellerProfile.findFirst({
      where: { user: { email } },
      select: { shops: { select: { id: true }, take: 1 } },
    });
    const shopId = profile?.shops[0]?.id;
    if (!shopId) throw new Error("seller shop not found");
    await prisma.$executeRaw`
      UPDATE "CourierConnection"
      SET "status" = 'INVALID', "updatedAt" = NOW() - (${hours} * INTERVAL '1 hour')
      WHERE "shopId" = ${shopId}
    `;
    console.log(`aged ${email}`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
