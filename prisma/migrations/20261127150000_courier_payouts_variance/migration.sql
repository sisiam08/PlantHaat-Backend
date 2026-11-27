ALTER TYPE "CourierIssueType" ADD VALUE IF NOT EXISTS 'COD_AMOUNT_MISMATCH';
ALTER TYPE "CourierIssueType" ADD VALUE IF NOT EXISTS 'PAID_NOT_DELIVERED';
ALTER TYPE "CourierIssueType" ADD VALUE IF NOT EXISTS 'DELIVERED_NOT_PAID';
ALTER TYPE "CourierIssueType" ADD VALUE IF NOT EXISTS 'PAYOUT_LINE_UNMATCHED';
ALTER TYPE "CourierJobType" ADD VALUE IF NOT EXISTS 'PAYOUT_SYNC';

ALTER TABLE "ShopOrder" ADD COLUMN "courierPayoutCharge" DECIMAL(12,2),
ADD COLUMN "courierPayoutMatchedAt" TIMESTAMP(3),
ADD COLUMN "courierChargeConflict" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "CourierPayout" (
  "id" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "amount" DECIMAL(12,2),
  "method" TEXT,
  "dueBills" INTEGER,
  "paidBills" INTEGER,
  "charges" DECIMAL(12,2),
  "total" DECIMAL(12,2),
  "statusLabel" TEXT,
  "rawCreatedAt" TEXT,
  "rawReadyAt" TEXT,
  "rawPaidAt" TEXT,
  "raw" JSONB NOT NULL,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CourierPayout_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CourierPayoutLine" (
  "id" TEXT NOT NULL,
  "payoutId" TEXT NOT NULL,
  "invoice" TEXT NOT NULL,
  "shopOrderId" TEXT,
  "codAmount" DECIMAL(12,2),
  "deliveryCharge" DECIMAL(12,2),
  "matchState" TEXT NOT NULL DEFAULT 'UNMATCHED',
  "raw" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CourierPayoutLine_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeliveryVarianceAlert" (
  "id" TEXT NOT NULL,
  "lane" TEXT NOT NULL,
  "lastNotifiedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryVarianceAlert_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CourierPayout_connectionId_externalId_key" ON "CourierPayout"("connectionId", "externalId");
CREATE INDEX "CourierPayout_connectionId_firstSeenAt_idx" ON "CourierPayout"("connectionId", "firstSeenAt");
CREATE UNIQUE INDEX "CourierPayoutLine_payoutId_invoice_key" ON "CourierPayoutLine"("payoutId", "invoice");
CREATE INDEX "CourierPayoutLine_shopOrderId_idx" ON "CourierPayoutLine"("shopOrderId");
CREATE UNIQUE INDEX "DeliveryVarianceAlert_lane_key" ON "DeliveryVarianceAlert"("lane");

ALTER TABLE "CourierPayout" ADD CONSTRAINT "CourierPayout_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "CourierConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourierPayoutLine" ADD CONSTRAINT "CourierPayoutLine_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "CourierPayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourierPayoutLine" ADD CONSTRAINT "CourierPayoutLine_shopOrderId_fkey" FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
