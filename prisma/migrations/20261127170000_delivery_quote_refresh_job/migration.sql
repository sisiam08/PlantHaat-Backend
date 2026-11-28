CREATE TYPE "DeliveryQuoteRefreshStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED');

CREATE TABLE "DeliveryQuoteRefreshJob" (
  "id" TEXT NOT NULL,
  "status" "DeliveryQuoteRefreshStatus" NOT NULL DEFAULT 'PENDING',
  "requestedById" TEXT,
  "fetched" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "skipped" INTEGER NOT NULL DEFAULT 0,
  "total" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryQuoteRefreshJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DeliveryQuoteRefreshJob_status_createdAt_idx" ON "DeliveryQuoteRefreshJob"("status", "createdAt");
