-- Additive: courier follow-up hardening (alerts, auth cooldown, webhook rate lookups).
ALTER TABLE "Shop" ADD COLUMN "courierAuthFailures" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Shop" ADD COLUMN "courierAuthWindowStart" TIMESTAMP(3);
ALTER TABLE "Shop" ADD COLUMN "courierAuthCooldownUntil" TIMESTAMP(3);
ALTER TYPE "CourierIssueType" ADD VALUE 'COURIER_JOB_EXHAUSTED';
ALTER TYPE "CourierIssueType" ADD VALUE 'WEBHOOK_PROCESSING_FAILED';
CREATE INDEX "CourierWebhookEvent_connectionId_receivedAt_idx" ON "CourierWebhookEvent"("connectionId", "receivedAt");
