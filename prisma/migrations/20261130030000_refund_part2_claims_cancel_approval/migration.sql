-- Add enum values used by the customer request and cancellation-approval flows.
ALTER TYPE "RefundCaseSource" ADD VALUE 'CUSTOMER_REQUEST';
ALTER TYPE "CourierIssueType" ADD VALUE 'COURIER_CANCEL_APPROVAL_PENDING';

-- Add claim enums.
CREATE TYPE "CourierClaimType" AS ENUM ('LOST', 'DAMAGED', 'OTHER');
CREATE TYPE "CourierClaimStatus" AS ENUM ('OPEN', 'SUBMITTED', 'SETTLED', 'REJECTED');

-- Track Steadfast cancellation requests that await merchant approval.
ALTER TABLE "ShopOrder"
ADD COLUMN "courierCancelApprovalPendingAt" TIMESTAMP(3),
ADD COLUMN "courierCancelApprovalNotifiedAt" TIMESTAMP(3);

-- Admin-led courier claim, optionally linked to the refund case that created it.
CREATE TABLE "CourierClaim" (
  "id" TEXT NOT NULL,
  "shopOrderId" TEXT NOT NULL,
  "refundCaseId" TEXT,
  "type" "CourierClaimType" NOT NULL DEFAULT 'OTHER',
  "status" "CourierClaimStatus" NOT NULL DEFAULT 'OPEN',
  "claimedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "recoveredAmount" DECIMAL(12,2),
  "adminNote" TEXT,
  "sellerNote" TEXT,
  "submittedAt" TIMESTAMP(3),
  "settledAt" TIMESTAMP(3),
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CourierClaim_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CourierClaim_refundCaseId_key" ON "CourierClaim"("refundCaseId");
CREATE INDEX "CourierClaim_shopOrderId_status_idx" ON "CourierClaim"("shopOrderId", "status");
CREATE INDEX "CourierClaim_status_createdAt_idx" ON "CourierClaim"("status", "createdAt");

ALTER TABLE "CourierClaim"
ADD CONSTRAINT "CourierClaim_shopOrderId_fkey"
FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CourierClaim"
ADD CONSTRAINT "CourierClaim_refundCaseId_fkey"
FOREIGN KEY ("refundCaseId") REFERENCES "RefundCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;
