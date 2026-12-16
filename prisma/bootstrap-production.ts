import "dotenv/config";

import { ensureAdminAccount } from "../src/modules/admin/admin-bootstrap";
import { createPrismaClient } from "../src/prisma/prisma-client";
import {
  assertProductionBootstrapTarget,
  readProductionBootstrapConfig,
} from "./production-seed-config";
import { seedReferenceData, seedGlobalCommissionRule } from "./seed-reference";

/**
 * Production-only bootstrap. Creates/keeps only the required reference/config
 * rows, the single configured admin (create-only Argon2id policy) and the
 * global commission rule. Never seeds demo customers, sellers, shops,
 * products, orders, reviews, complaints or notifications.
 */
async function main(): Promise<void> {
  assertProductionBootstrapTarget();
  const config = readProductionBootstrapConfig();

  const prisma = createPrismaClient();
  try {
    const reference = await seedReferenceData(prisma);
    const { id: adminId, outcome } = await ensureAdminAccount(prisma, config.admin);
    const commissionCreated = await seedGlobalCommissionRule(prisma, adminId);

    console.log(
      [
        "Production bootstrap complete:",
        `  districts: ${reference.districtCount}`,
        `  steadfast locations: ${reference.steadfastLocationCount}`,
        `  thanas: ${reference.thanaCount}`,
        `  categories: ${reference.categoryCount}`,
        `  settings: ${reference.settingCount}`,
        `  admin: ${outcome === "created" ? "created" : "already present"}`,
        `  global commission rule: ${commissionCreated ? "created" : "already present"}`,
      ].join("\n"),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("Production bootstrap failed", error);
  process.exit(1);
});
