-- CreateEnum
CREATE TYPE "RefundCause" AS ENUM ('UNCLASSIFIED', 'CUSTOMER', 'SELLER', 'COURIER');

-- CreateEnum
CREATE TYPE "RefundStage" AS ENUM ('PRE_BOOKING', 'BOOKED_NOT_PICKED', 'PICKED_NOT_DELIVERED', 'DELIVERED');

-- CreateEnum
CREATE TYPE "RefundCaseStatus" AS ENUM ('REQUESTED', 'CALL_PENDING', 'CONFIRMED', 'PAYABLE', 'PAID', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RefundCaseSource" AS ENUM ('CANCELLATION', 'COURIER_FAILED', 'COMPLAINT', 'LEGACY_REFUND', 'ADMIN');

-- CreateEnum
CREATE TYPE "RefundCallOutcome" AS ENUM ('CONFIRMED', 'NO_ANSWER', 'WRONG_NUMBER', 'REJECTED', 'NOT_REACHED');

-- AlterTable
ALTER TABLE "ShopOrder" ADD COLUMN "pickedUpAt" TIMESTAMP(3);

-- Backfill historical shipped/booked orders from the existing shipping timestamp.
UPDATE "ShopOrder"
SET "pickedUpAt" = "shippedAt"
WHERE "pickedUpAt" IS NULL
  AND "shippedAt" IS NOT NULL
  AND "courierBookingStatus" = 'BOOKED';

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundCase" (
    "id" TEXT NOT NULL,
    "shopOrderId" TEXT NOT NULL,
    "refundObligationId" TEXT,
    "refundId" TEXT,
    "source" "RefundCaseSource" NOT NULL,
    "status" "RefundCaseStatus" NOT NULL DEFAULT 'CALL_PENDING',
    "cause" "RefundCause" NOT NULL DEFAULT 'UNCLASSIFIED',
    "reasonCode" TEXT,
    "reasonText" TEXT,
    "stage" "RefundStage" NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "callDueBy" TIMESTAMP(3),
    "callAttempts" INTEGER NOT NULL DEFAULT 0,
    "confirmedAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "confirmationNote" TEXT,
    "payDueBy" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paidBy" TEXT,
    "customerRefund" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "productRefund" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "deliveryRefunded" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "deliveryKeptForSeller" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sellerDueAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sellerCreditAdjustment" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "feeReversal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "returnLossInfo" JSONB,
    "riskMark" BOOLEAN NOT NULL DEFAULT false,
    "claimEligible" BOOLEAN NOT NULL DEFAULT false,
    "policySnapshot" JSONB,
    "callReminderSentAt" TIMESTAMP(3),
    "callOverdueAlertedAt" TIMESTAMP(3),
    "payReminderSentAt" TIMESTAMP(3),
    "payOverdueAlertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefundCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundCallAttempt" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "outcome" "RefundCallOutcome" NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefundCallAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Holiday_date_key" ON "Holiday"("date");

-- CreateIndex
CREATE INDEX "Holiday_date_idx" ON "Holiday"("date");

-- CreateIndex
CREATE UNIQUE INDEX "RefundCase_refundObligationId_key" ON "RefundCase"("refundObligationId");

-- CreateIndex
CREATE UNIQUE INDEX "RefundCase_refundId_key" ON "RefundCase"("refundId");

-- CreateIndex
CREATE INDEX "RefundCase_status_callDueBy_idx" ON "RefundCase"("status", "callDueBy");

-- CreateIndex
CREATE INDEX "RefundCase_status_payDueBy_idx" ON "RefundCase"("status", "payDueBy");

-- CreateIndex
CREATE INDEX "RefundCase_shopOrderId_idx" ON "RefundCase"("shopOrderId");

-- CreateIndex
CREATE INDEX "RefundCase_cause_status_idx" ON "RefundCase"("cause", "status");

-- CreateIndex
CREATE INDEX "RefundCallAttempt_caseId_createdAt_idx" ON "RefundCallAttempt"("caseId", "createdAt");

-- AddForeignKey
ALTER TABLE "RefundCase" ADD CONSTRAINT "RefundCase_shopOrderId_fkey" FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundCase" ADD CONSTRAINT "RefundCase_refundObligationId_fkey" FOREIGN KEY ("refundObligationId") REFERENCES "RefundObligation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundCase" ADD CONSTRAINT "RefundCase_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundCallAttempt" ADD CONSTRAINT "RefundCallAttempt_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "RefundCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
