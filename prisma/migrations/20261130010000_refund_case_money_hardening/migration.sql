-- CreateEnum
CREATE TYPE "PickedUpSource" AS ENUM ('COURIER_VERIFIED', 'SELLER_DECLARED');

-- AlterTable
ALTER TABLE "ShopOrder" ADD COLUMN "pickedUpSource" "PickedUpSource";

-- AlterTable
ALTER TABLE "LedgerEntry" ADD COLUMN "reasonCode" TEXT,
ADD COLUMN "reasonText" TEXT;
