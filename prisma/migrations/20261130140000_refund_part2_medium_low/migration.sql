ALTER TYPE "CourierIssueType" ADD VALUE 'REFUND_CALL_OVERDUE';
ALTER TYPE "CourierIssueType" ADD VALUE 'REFUND_PAYMENT_OVERDUE';

ALTER TABLE "CourierIssue" ADD COLUMN "dedupeKey" TEXT;
CREATE UNIQUE INDEX "CourierIssue_dedupeKey_key" ON "CourierIssue"("dedupeKey");

ALTER TABLE "RefundCase"
ADD COLUMN "paidTrxId" TEXT,
ADD COLUMN "paidTrxKey" TEXT,
ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelledBy" TEXT,
ADD COLUMN "cancelReason" TEXT;
CREATE UNIQUE INDEX "RefundCase_paidTrxKey_key" ON "RefundCase"("paidTrxKey");
