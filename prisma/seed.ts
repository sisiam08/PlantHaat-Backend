import "dotenv/config";

import { createPrismaClient } from "../src/prisma/prisma-client";
import { seedAdmin } from "./seed-admin";
import { requireNonProductionSeedTarget } from "./seed-target";
import { seedGlobalCommissionRule, seedReferenceData } from "./seed-reference";

async function main(): Promise<void> {
  requireNonProductionSeedTarget("the development baseline seed");
  const prisma = createPrismaClient();
  try {
    const reference = await seedReferenceData(prisma);
    const adminId = await seedAdmin(prisma);
    const commissionCreated = await seedGlobalCommissionRule(prisma, adminId);

    console.log(
      [
        "Seed complete:",
        `  districts: ${reference.districtCount}`,
        `  steadfast locations: ${reference.steadfastLocationCount}`,
        `  thanas: ${reference.thanaCount}`,
        `  categories: ${reference.categoryCount}`,
        `  settings: ${reference.settingCount}`,
        `  admin: ${adminId}`,
        `  global commission rule: ${commissionCreated ? "created" : "already present"}`,
      ].join("\n"),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("Seed failed", error);
  process.exit(1);
});
