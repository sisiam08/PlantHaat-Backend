import { assertDatabaseWriteAllowed } from "./lib/db-write-guard";
assertDatabaseWriteAllowed({ envFile: ".env.test", testOnly: true });

import { config } from "dotenv";
import { resolve } from "node:path";

import { createPrismaClient } from "../src/prisma/prisma-client";

config({ path: resolve(".env.test"), override: true });
if (!/test/i.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Refusing to force a courier poll outside the test database");
}

async function main() {
  const invoice = process.argv[2];
  if (!invoice) throw new Error("invoice required");
  const prisma = createPrismaClient();
  try {
    const shopOrder = await prisma.shopOrder.findFirst({
      where: { courierInvoice: invoice },
      select: { id: true },
    });
    if (!shopOrder) throw new Error("shop order not found");
    await prisma.shopOrder.update({
      where: { id: shopOrder.id },
      data: { courierLastPolledAt: null },
    });
    await prisma.courierJob.create({
      data: {
        type: "POLL_ORDER",
        payload: { shopOrderId: shopOrder.id },
        runAt: new Date(),
      },
    });
    console.log(JSON.stringify({ queued: true, shopOrderId: shopOrder.id }));
  } finally {
    await prisma.$disconnect();
  }
}

void main();
