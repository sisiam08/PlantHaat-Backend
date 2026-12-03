/**
 * Seeds the isolated Part 3 test stack database (planthaat_test only).
 *
 * Creates fake admin/buyers/sellers/shops/products and TEST-ONLY payment
 * settings (Advance ON, bKash/Nagad ON with fake numbers). Never run against
 * the dev database; refuses unless DATABASE_URL contains "test".
 */
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";

import { hashPassword } from "../src/common/utils/password";
import { Prisma, PrismaClient } from "../src/generated/prisma/client";
import { createPrismaClient } from "../src/prisma/prisma-client";

loadEnv({ path: resolve(".env.test"), override: true });

const DATABASE_URL = process.env.DATABASE_URL ?? "";
if (!/test/i.test(DATABASE_URL)) {
  throw new Error("Refusing to seed the test stack: DATABASE_URL does not contain 'test'");
}

const ADMIN = { email: "admin@teststack.local", password: "TestAdmin123!", name: "Test Admin" };
const BUYERS = [
  { email: "buyer1@teststack.local", password: "TestBuyer123!", name: "Test Buyer One" },
  { email: "buyer2@teststack.local", password: "TestBuyer123!", name: "Test Buyer Two" },
];
const SELLERS = [
  { email: "seller1@teststack.local", password: "TestSeller123!", name: "Test Seller One", shop: "Test Fern House" },
  { email: "seller2@teststack.local", password: "TestSeller123!", name: "Test Seller Two", shop: "Test Cactus Corner" },
  { email: "seller3@teststack.local", password: "TestSeller123!", name: "Test Seller Three", shop: "Test Herb Garden" },
];
const PRODUCTS = [
  { shop: 0, name: "Test Monstera", price: 1200 },
  { shop: 0, name: "Test Peace Lily", price: 650 },
  { shop: 1, name: "Test Golden Barrel", price: 900 },
  { shop: 1, name: "Test Echeveria", price: 350 },
  { shop: 2, name: "Test Basil Pot", price: 250 },
  { shop: 2, name: "Test Mint Pot", price: 220 },
];

const SETTINGS: Array<[string, Prisma.InputJsonValue]> = [
  ["payment.cod.enabled", true],
  ["payment.advance.enabled", true],
  ["payment.bkash.enabled", true],
  ["payment.bkash.number", "01700000000"],
  ["payment.nagad.enabled", true],
  ["payment.nagad.number", "01800000000"],
  ["payment.accountNote", "Personal account"],
  ["payment.instructions", "Send Money only; do not use Cash Out."],
  ["payment.warningText", "Send Money - not Cash Out. If you cash out, the money will not reach us."],
  ["payment.verificationText", "Verification usually takes a few hours."],
  ["payment.expiryHours", 12],
  ["payment.slaHours", 24],
  ["payment.lateGraceHours", 48],
  ["support.whatsapp", "01700000001"],
];

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

async function upsertUser(prisma: PrismaClient, email: string, name: string, role: "ADMIN" | "CUSTOMER" | "SELLER", password: string) {
  const passwordHash = await hashPassword(password);
  return prisma.user.upsert({
    where: { email },
    update: { name, role, passwordHash, emailVerifiedAt: new Date() },
    create: { email, name, passwordHash, role, emailVerifiedAt: new Date() },
  });
}

async function main(): Promise<void> {
  const prisma = createPrismaClient();
  try {
    const district = await prisma.district.upsert({
      where: { name: "Dhaka" },
      update: { insideDhaka: true, nameBn: "ঢাকা" },
      create: { name: "Dhaka", nameBn: "ঢাকা", division: "Dhaka" },
    });
    const thana =
      (await prisma.thana.findFirst({
        where: { districtId: district.id, name: "Test Thana" },
      })) ??
      (await prisma.thana.create({
        data: {
          districtId: district.id,
          name: "Test Thana",
          nameBn: "টেস্ট থানা",
          dhakaZone: "CITY",
          selectableByCustomer: true,
        },
      }));
    const category = await prisma.category.upsert({
      where: { slug: "test-plants" },
      update: { productKind: "PLANT" },
      create: {
        name: "Test Plants",
        nameBn: "টেস্ট গাছ",
        slug: "test-plants",
        isActive: true,
        productKind: "PLANT",
      },
    });
    const kindCategories: Record<string, string> = {};
    for (const [slug, name, nameBn, productKind] of [
      ["test-seeds", "Test Seeds", "টেস্ট বীজ", "SEED"],
      ["test-pots", "Test Pots", "টেস্ট টব", "CONTAINER"],
      ["test-soil", "Test Soil & Growing Media", "টেস্ট মাটি ও গ্রোয়িং মিডিয়া", "SOIL"],
      ["test-fertilizer", "Test Fertilizers", "টেস্ট সার", "FERTILIZER"],
      ["test-tools", "Test Tools", "টেস্ট সরঞ্জাম", "TOOL"],
      ["test-generic", "Test Generic", "টেস্ট সাধারণ", "GENERIC"],
    ] as const) {
      const row = await prisma.category.upsert({
        where: { slug },
        update: { name, nameBn, productKind },
        create: { name, nameBn, slug, isActive: true, productKind },
      });
      kindCategories[slug] = row.id;
    }

    await upsertUser(prisma, ADMIN.email, ADMIN.name, "ADMIN", ADMIN.password);
    for (const buyer of BUYERS) {
      const user = await upsertUser(prisma, buyer.email, buyer.name, "CUSTOMER", buyer.password);
      const address = await prisma.address.findFirst({ where: { userId: user.id } });
      if (address) {
        if (address.thanaId !== thana.id) {
          await prisma.address.update({
            where: { id: address.id },
            data: { districtId: district.id, thanaId: thana.id, cityScope: "CITY" },
          });
        }
      } else {
        await prisma.address.create({
          data: {
            userId: user.id,
            recipientName: buyer.name,
            phone: "01711111111",
            districtId: district.id,
            thanaId: thana.id,
            cityScope: "CITY",
            area: "Test Area",
            addressLine: "House 1, Test Road",
            isDefault: true,
          },
        });
      }
    }

    // Remove variants from an earlier seed that used non-UUID ids.
    await prisma.productVariant.deleteMany({ where: { id: { startsWith: "teststack-" } } });

    const shops: string[] = [];
    for (const [index, seller] of SELLERS.entries()) {
      const user = await upsertUser(prisma, seller.email, seller.name, "SELLER", seller.password);
      const profile = await prisma.sellerProfile.upsert({
        where: { userId: user.id },
        update: { status: "APPROVED", businessName: seller.shop },
        create: {
          userId: user.id,
          businessName: seller.shop,
          contactPhone: "01722222222",
          businessAddress: "Test Road",
          status: "APPROVED",
          verifiedAt: new Date(),
        },
      });
      const shopSlug = slugify(seller.shop);
      const shop = await prisma.shop.upsert({
        where: { slug: shopSlug },
        update: { status: "ACTIVE" },
        create: {
          sellerProfileId: profile.id,
          name: seller.shop,
          slug: shopSlug,
          status: "ACTIVE",
          approvedAt: new Date(),
          district: district.name,
        },
      });
      shops[index] = shop.id;
      const zone = await prisma.shopDeliveryZone.findFirst({ where: { shopId: shop.id } });
      if (!zone) {
        await prisma.shopDeliveryZone.create({
          data: {
            shopId: shop.id,
            name: "Nationwide test",
            charge: 60,
            districts: { create: [{ districtId: district.id }] },
          },
        });
      }
      for (const [productIndex, product] of PRODUCTS.filter((entry) => entry.shop === index).entries()) {
        const productSlug = slugify(product.name);
        const attributes = {
          plantType: "FOLIAGE",
          light: "BRIGHT_INDIRECT",
          watering: "WEEKLY",
          difficulty: "EASY",
          careInstructions: "Water when the top soil is dry.",
          petSafe: "YES",
          soldWithPot: false,
          variety: product.name,
        };
        const row = await prisma.product.upsert({
          where: { slug: productSlug },
          update: {
            status: "ACTIVE",
            inStock: true,
            minPrice: product.price,
            maxPrice: product.price,
            kind: "PLANT",
            attributes,
          },
          create: {
            shopId: shop.id,
            categoryId: category.id,
            kind: "PLANT",
            attributes,
            name: product.name,
            slug: productSlug,
            description: "Test product for the isolated payment stack.",
            status: "ACTIVE",
            publishedAt: new Date(),
            inStock: true,
            minPrice: product.price,
            maxPrice: product.price,
            lightRequirement: "BRIGHT_INDIRECT",
            wateringFrequency: "WEEKLY",
            careDifficulty: "EASY",
            careInstructions: "Water when the top soil is dry.",
            isPetSafe: true,
          },
        });
        const variantId = `00000000-0000-4000-8000-0000000000${String(index * 10 + productIndex).padStart(2, "0")}`;
        const compareAtPrice =
          product.name === "Test Monstera" ? Math.round(product.price * 1.25) : null;
        await prisma.productVariant.upsert({
          where: { id: variantId },
          update: { price: product.price, compareAtPrice, stockQty: 25, isActive: true },
          create: {
            id: variantId,
            productId: row.id,
            name: "Standard",
            sku: `TESTSTACK-${index}-${productIndex}`,
            attributes: { sizeLabel: "MEDIUM", height: 40, heightUnit: "cm", heightCm: 40 },
            price: product.price,
            compareAtPrice,
            stockQty: 25,
            isActive: true,
          },
        });
      }
    }
    void shops;

    // One product per non-plant kind so browser checks can open each PDP and
    // seller form without touching the dev database.
    const kindProducts = [
      {
        slug: "test-seed-product",
        name: "Test Basil Seed",
        categorySlug: "test-seeds",
        kind: "SEED",
        attributes: {
          variety: "Basil",
          seedType: "HERB",
          type: "OPEN_POLLINATED",
          sowingSeason: "Spring",
          daysToGerminate: "7-14",
          sunlight: "FULL_SUN",
          sowingInstructions: "Sow shallowly in a moist tray.",
          petSafe: "UNKNOWN",
        },
        variantAttributes: { packSize: 50, packSizeUnit: "SEEDS" },
      },
      {
        slug: "test-pot-product",
        name: "Test Terracotta Pot",
        categorySlug: "test-pots",
        kind: "CONTAINER",
        attributes: {
          containerType: "POT",
          shape: "ROUND",
          drainageHoles: true,
          saucerIncluded: false,
        },
        variantAttributes: {
          material: "CLAY_TERRACOTTA",
          colour: "Terracotta",
          height: 20,
          heightUnit: "cm",
          heightCm: 20,
          topDiameter: 20,
          topDiameterUnit: "cm",
          topDiameterCm: 20,
        },
      },
      {
        slug: "test-soil-product",
        name: "Test Potting Mix",
        categorySlug: "test-soil",
        kind: "SOIL",
        attributes: {
          mediaType: "POTTING_MIX",
          suitableFor: ["GENERAL"],
          organic: true,
          usageInstructions: "Use as a potting medium.",
        },
        variantAttributes: { netWeight: 2, netWeightUnit: "kg", netWeightGrams: 2000 },
      },
      {
        slug: "test-fertilizer-product",
        name: "Test NPK Fertilizer",
        categorySlug: "test-fertilizer",
        kind: "FERTILIZER",
        attributes: {
          type: "CHEMICAL",
          form: "POWDER",
          suitableFor: ["ALL"],
          applicationMethod: "SOIL",
          frequencyDosage: "A small handful monthly.",
          petSafe: "NO",
        },
        variantAttributes: { netWeight: 500, netWeightUnit: "g", netWeightGrams: 500 },
      },
      {
        slug: "test-tool-product",
        name: "Test Hand Trowel",
        categorySlug: "test-tools",
        kind: "TOOL",
        attributes: { toolType: "TROWEL", usageNotes: "Rinse after use." },
        variantAttributes: { colour: "Black" },
      },
      {
        slug: "test-generic-product",
        name: "Test Plant Label",
        categorySlug: "test-generic",
        kind: "GENERIC",
        attributes: { material: "Plastic", usageNotes: "Write the plant name." },
        variantAttributes: {},
      },
    ] as const;
    const firstShopId = shops[0];
    for (const item of kindProducts) {
      const row = await prisma.product.upsert({
        where: { slug: item.slug },
        update: {
          status: "ACTIVE",
          inStock: true,
          kind: item.kind,
          attributes: item.attributes,
        },
        create: {
          shopId: firstShopId,
          categoryId: kindCategories[item.categorySlug],
          kind: item.kind,
          attributes: item.attributes,
          name: item.name,
          slug: item.slug,
          description: `Test ${item.kind.toLowerCase()} product for the isolated stack.`,
          status: "ACTIVE",
          publishedAt: new Date(),
          inStock: true,
          minPrice: 100,
          maxPrice: 100,
        },
      });
      const existingVariant = await prisma.productVariant.findFirst({
        where: { productId: row.id },
      });
      if (!existingVariant) {
        await prisma.productVariant.create({
          data: {
            productId: row.id,
            name: "Standard",
            attributes: item.variantAttributes,
            price: 100,
            stockQty: 25,
            isActive: true,
          },
        });
      }
    }

    // Remove variants from an earlier seed that used non-UUID ids.
    await prisma.productVariant.deleteMany({ where: { id: { startsWith: "teststack-" } } });

    for (const [key, value] of SETTINGS) {
      await prisma.systemSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
    }
    console.log("Test stack seeded: admin, 2 buyers, 3 shops, 6 products, payment settings.");
    console.log("Advance ON; bKash 01700000000; Nagad 01800000000 (test-only).");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
