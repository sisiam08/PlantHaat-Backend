// Guarded by scripts/db-write-guard.mjs (the npm script runs it first).
/**
 * Applies the owner-approved category-kind mapping by slug.
 *
 * Test DB by default (the npm script runs the shared write guard with
 * --env-file=.env.test --test-only first). Dev is possible only with the
 * deliberate override pair; the exact commands are documented in the report.
 *
 * Idempotent: it only changes categories whose kind differs, and only promotes
 * products that still carry the old default GENERIC kind.
 */
import { config as loadEnv } from "dotenv";

import { PrismaClient } from "../src/generated/prisma/client";
import type { ProductKind } from "../src/generated/prisma/enums";
import { createPrismaClient } from "../src/prisma/prisma-client";

// `prisma-client` imports dotenv/config (which loads .env). Override it with
// the test env unless the owner deliberately selected another env file.
if (process.env.CATEGORY_KINDS_ENV || process.env.ALLOW_DEV_DB_WRITE !== "YES_I_UNDERSTAND") {
  loadEnv({ path: process.env.CATEGORY_KINDS_ENV ?? ".env.test", override: true });
}

const raw = process.env.DATABASE_URL ?? "";
const database = (() => {
  try {
    return new URL(raw).pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
const isTest = database.endsWith("_test");
if (!isTest && process.env.ALLOW_DEV_DB_WRITE !== "YES_I_UNDERSTAND") {
  throw new Error(
    `Refusing to write ${database || "an unknown database"}: use a *_test database ` +
      "or the explicit ALLOW_DEV_DB_WRITE=YES_I_UNDERSTAND override.",
  );
}

const MAPPING: Record<string, ProductKind> = {
  "indoor-plants": "PLANT",
  "outdoor-plants": "PLANT",
  "flowering-plants": "PLANT",
  "fruit-plants": "PLANT",
  "herbs-medicinal": "PLANT",
  "succulents-cactus": "PLANT",
  bonsai: "PLANT",
  seeds: "SEED",
  "pots-planters": "CONTAINER",
  "soil-growing-media": "SOIL",
  fertilizers: "FERTILIZER",
  "gardening-tools": "TOOL",
  "test-plants": "PLANT",
  "test-seeds": "SEED",
  "test-pots": "CONTAINER",
  "test-soil": "SOIL",
  "test-fertilizer": "FERTILIZER",
  "test-tools": "TOOL",
  "test-generic": "GENERIC",
};

async function main(): Promise<void> {
  const prisma: PrismaClient = createPrismaClient();
  try {
    for (const [slug, productKind] of Object.entries(MAPPING)) {
      const category = await prisma.category.findUnique({
        where: { slug },
        select: { id: true, productKind: true },
      });
      if (!category) {
        console.log(`skip ${slug}: category not found`);
        continue;
      }
      if (category.productKind === productKind) {
        console.log(`ok   ${slug}: already ${productKind}`);
        continue;
      }
      await prisma.$transaction(async (tx) => {
        await tx.category.update({
          where: { id: category.id },
          data: { productKind },
        });
        const moved = await tx.product.updateMany({
          where: { categoryId: category.id, kind: "GENERIC" },
          data: { kind: productKind },
        });
        console.log(
          `set  ${slug}: ${category.productKind ?? "unset"} -> ${productKind}; ` +
            `${moved.count} generic product(s) updated`,
        );
      });
    }
    console.log("Category kinds are up to date.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
