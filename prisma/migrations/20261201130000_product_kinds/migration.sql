-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('PLANT', 'SEED', 'CONTAINER', 'SOIL', 'FERTILIZER', 'TOOL', 'GENERIC');

-- AlterTable (additive; defaults keep every existing row readable)
ALTER TABLE "Category" ADD COLUMN "productKind" "ProductKind" NOT NULL DEFAULT 'GENERIC';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN "kind" "ProductKind" NOT NULL DEFAULT 'GENERIC';
ALTER TABLE "Product" ADD COLUMN "attributes" JSONB;

-- AlterTable
ALTER TABLE "ProductVariant" ADD COLUMN "attributes" JSONB;

-- Backfill existing products from their category so the first save keeps the
-- same kind. Categories stay GENERIC until an admin chooses a real kind.
UPDATE "Product" AS p
SET "kind" = c."productKind"
FROM "Category" AS c
WHERE p."categoryId" = c."id";
