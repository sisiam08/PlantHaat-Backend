ALTER TABLE "Payout" ADD COLUMN "dueBy" TIMESTAMP(3),
ADD COLUMN "paidLate" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "dueReminderSentAt" TIMESTAMP(3),
ADD COLUMN "overdueNotifiedAt" TIMESTAMP(3);

CREATE INDEX "Payout_status_dueBy_idx" ON "Payout"("status", "dueBy");
