import "dotenv/config";

import { Prisma, PrismaClient } from "../src/generated/prisma/client";
import { createPrismaClient } from "../src/prisma/prisma-client";
import { DISTRICTS } from "./data/bd-districts";
import { DEFAULT_CATEGORIES } from "./data/categories";
import { DEFAULT_SETTINGS } from "./data/settings";
import { seedAdmin } from "./seed-admin";
import { seedSteadfastLocations, seedThanas } from "./seed-thanas";

const GLOBAL_COMMISSION_RATE_PERCENT = 10;

async function seedDistricts(prisma: PrismaClient): Promise<number> {
  for (const district of DISTRICTS) {
    await prisma.district.upsert({
      where: { name: district.name },
      update: { nameBn: district.nameBn, division: district.division },
      create: district,
    });
  }
  return DISTRICTS.length;
}

async function seedCategories(prisma: PrismaClient): Promise<number> {
  for (const [index, category] of DEFAULT_CATEGORIES.entries()) {
    await prisma.category.upsert({
      where: { slug: category.slug },
      update: { name: category.name, nameBn: category.nameBn, sortOrder: index },
      create: { ...category, sortOrder: index },
    });
  }
  return DEFAULT_CATEGORIES.length;
}

async function seedSettings(prisma: PrismaClient): Promise<number> {
  for (const setting of DEFAULT_SETTINGS) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: { key: setting.key, value: setting.value as Prisma.InputJsonValue },
    });
  }
  return DEFAULT_SETTINGS.length;
}

async function seedGlobalCommissionRule(
  prisma: PrismaClient,
  createdById: string,
): Promise<boolean> {
  const existing = await prisma.commissionRule.findFirst({
    where: { scope: "GLOBAL", categoryId: null, sellerProfileId: null },
  });
  if (existing) {
    return false;
  }
  await prisma.commissionRule.create({
    data: {
      scope: "GLOBAL",
      ratePercent: GLOBAL_COMMISSION_RATE_PERCENT,
      isActive: true,
      createdById,
    },
  });
  return true;
}

async function main(): Promise<void> {
  const prisma = createPrismaClient();
  try {
    const districtCount = await seedDistricts(prisma);
    const steadfastLocationCount = await seedSteadfastLocations(prisma);
    const thanaCount = await seedThanas(prisma);
    const categoryCount = await seedCategories(prisma);
    const settingCount = await seedSettings(prisma);
    const adminId = await seedAdmin(prisma);
    const commissionCreated = await seedGlobalCommissionRule(prisma, adminId);

    console.log(
      [
        "Seed complete:",
        `  districts: ${districtCount}`,
        `  steadfast locations: ${steadfastLocationCount}`,
        `  thanas: ${thanaCount}`,
        `  categories: ${categoryCount}`,
        `  settings: ${settingCount}`,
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
