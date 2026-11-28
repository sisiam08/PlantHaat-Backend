-- Additive: courier security hardening (webhook hints, atomic processing, invoice stability, refund SLA).
ALTER TABLE "CourierBookingAttempt" ADD COLUMN "invoice" TEXT;
ALTER TABLE "CourierWebhookEvent" ADD COLUMN "processingClaimedAt" TIMESTAMP(3);
ALTER TABLE "RefundObligation" ADD COLUMN "idempotencyKey" TEXT;
ALTER TABLE "RefundObligation" ADD COLUMN "courierFailed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrderStatusHistory" ADD COLUMN "transitionKey" TEXT;
ALTER TYPE "CourierIssueType" ADD VALUE 'COURIER_REFUND_OVERDUE';
CREATE INDEX "CourierBookingAttempt_shopOrderId_invoice_idx" ON "CourierBookingAttempt"("shopOrderId", "invoice");
CREATE UNIQUE INDEX "RefundObligation_idempotencyKey_key" ON "RefundObligation"("idempotencyKey");
CREATE UNIQUE INDEX "OrderStatusHistory_transitionKey_key" ON "OrderStatusHistory"("transitionKey");
CREATE INDEX "RefundObligation_courierFailed_status_createdAt_idx" ON "RefundObligation"("courierFailed", "status", "createdAt");
