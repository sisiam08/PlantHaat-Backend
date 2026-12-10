import { assertDatabaseWriteAllowed } from "./lib/db-write-guard";
assertDatabaseWriteAllowed({ envFile: ".env.test", testOnly: true });

/**
 * Seeds live-fetched cache rows for the delivery-rates browser test only.
 * Test DB guard; never touches production. Does not call Steadfast.
 */
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";

import { createPrismaClient } from "../src/prisma/prisma-client";

loadEnv({ path: resolve(".env.test"), override: true });

const DATABASE_URL = process.env.DATABASE_URL ?? "";
if (!/test/i.test(DATABASE_URL)) {
  throw new Error("Refusing to seed delivery cache: DATABASE_URL does not contain 'test'");
}

export async function seedDeliveryCache(): Promise<void> {
  const prisma = createPrismaClient();
  try {
    const old = new Date(Date.now() - 40 * 86_400_000);
    const fresh = new Date();
    const rows = [
      { fromSteadfastId: 1, toSteadfastId: 2, weightStep: 0.5, charge: 65, lane: "inside_dhaka", base: 50, weightExtra: 15, fetchedAt: old },
      { fromSteadfastId: 1, toSteadfastId: 18, weightStep: 0.5, charge: 95, lane: "outside_dhaka", base: 70, weightExtra: 25, fetchedAt: old },
      { fromSteadfastId: 1, toSteadfastId: 2, weightStep: 1, charge: 80, lane: "inside_dhaka", base: 60, weightExtra: 20, fetchedAt: fresh },
    ];
    for (const row of rows) {
      await prisma.courierQuoteCache.upsert({
        where: {
          fromSteadfastId_toSteadfastId_weightStep: {
            fromSteadfastId: row.fromSteadfastId,
            toSteadfastId: row.toSteadfastId,
            weightStep: row.weightStep,
          },
        },
        update: {
          charge: row.charge,
          available: true,
          lane: row.lane,
          base: row.base,
          weightExtra: row.weightExtra,
          fetchedAt: row.fetchedAt,
          source: "LIVE",
          isOverride: false,
        },
        create: {
          fromSteadfastId: row.fromSteadfastId,
          toSteadfastId: row.toSteadfastId,
          weightStep: row.weightStep,
          charge: row.charge,
          available: true,
          lane: row.lane,
          base: row.base,
          weightExtra: row.weightExtra,
          fetchedAt: row.fetchedAt,
          source: "LIVE",
          isOverride: false,
        },
      });
    }
    console.log("Delivery cache fixtures seeded: 3 live rows.");
  } finally {
    await prisma.$disconnect();
  }
}
