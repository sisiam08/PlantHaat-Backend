-- Prompt 2: per-seller Steadfast connection, booking, pickup and status sync.
-- Additive only. Existing manual orders keep NULL/ NOT_BOOKED.

CREATE TYPE "CourierProvider" AS ENUM ('STEADFAST');
CREATE TYPE "CourierConnectionOwnerType" AS ENUM ('SELLER', 'PLATFORM');
CREATE TYPE "CourierConnectionStatus" AS ENUM ('PENDING', 'ACTIVE', 'INVALID', 'DISABLED_BY_ADMIN');
CREATE TYPE "CourierBookingStatus" AS ENUM ('NOT_BOOKED', 'BOOKING', 'BOOKED', 'FAILED');
CREATE TYPE "CourierPickupStatus" AS ENUM ('NONE', 'REQUESTED', 'FAILED');
CREATE TYPE "CourierDeliverySource" AS ENUM ('COURIER', 'SELLER');
CREATE TYPE "CourierBookingAttemptState" AS ENUM ('BOOKING', 'SUCCESS', 'FAILED', 'UNKNOWN');
CREATE TYPE "CourierTrackingSource" AS ENUM ('WEBHOOK', 'POLL', 'BOOKING');
CREATE TYPE "CourierIssueType" AS ENUM (
  'HOLD', 'EXCEPTIONAL', 'UNKNOWN_STATUS', 'PARTIAL_DELIVERY',
  'CONSIGNMENT_CHANGED', 'RETURN_REQUESTED_BY_HUB', 'PICKUP_FAILED',
  'BOOKING_REPEATEDLY_FAILED', 'CONNECTION_INVALID', 'WEBHOOK_SIGNATURE_FAILURES'
);
CREATE TYPE "CourierIssueStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');
CREATE TYPE "CourierJobType" AS ENUM ('PICKUP_REQUEST', 'POLL_ORDER', 'WEBHOOK_PROCESS', 'RETURN_FOLLOW_UP');

ALTER TABLE "Order" ADD COLUMN "shippingThanaName" TEXT;

ALTER TABLE "ShopOrder" ADD COLUMN "courierProvider" "CourierProvider";
ALTER TABLE "ShopOrder" ADD COLUMN "courierBookingStatus" "CourierBookingStatus" NOT NULL DEFAULT 'NOT_BOOKED';
ALTER TABLE "ShopOrder" ADD COLUMN "courierInvoice" TEXT;
ALTER TABLE "ShopOrder" ADD COLUMN "courierConsignmentId" TEXT;
ALTER TABLE "ShopOrder" ADD COLUMN "courierTrackingCode" TEXT;
ALTER TABLE "ShopOrder" ADD COLUMN "courierTrackingLink" TEXT;
ALTER TABLE "ShopOrder" ADD COLUMN "courierStatus" TEXT;
ALTER TABLE "ShopOrder" ADD COLUMN "courierStatusAt" TIMESTAMP(3);
ALTER TABLE "ShopOrder" ADD COLUMN "courierLastPolledAt" TIMESTAMP(3);
ALTER TABLE "ShopOrder" ADD COLUMN "courierBookedAt" TIMESTAMP(3);
ALTER TABLE "ShopOrder" ADD COLUMN "courierBookedCodAmount" DECIMAL(12,2);
ALTER TABLE "ShopOrder" ADD COLUMN "courierPickupStatus" "CourierPickupStatus" NOT NULL DEFAULT 'NONE';
ALTER TABLE "ShopOrder" ADD COLUMN "courierReturnStatus" TEXT;
ALTER TABLE "ShopOrder" ADD COLUMN "courierReturnReceivedAt" TIMESTAMP(3);
ALTER TABLE "ShopOrder" ADD COLUMN "courierDeliveryCharge" DECIMAL(12,2);
ALTER TABLE "ShopOrder" ADD COLUMN "courierReportedCodAmount" DECIMAL(12,2);
ALTER TABLE "ShopOrder" ADD COLUMN "deliveredAtSource" "CourierDeliverySource";

CREATE TABLE "CourierConnection" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "provider" "CourierProvider" NOT NULL DEFAULT 'STEADFAST',
  "ownerType" "CourierConnectionOwnerType" NOT NULL DEFAULT 'SELLER',
  "status" "CourierConnectionStatus" NOT NULL DEFAULT 'PENDING',
  "apiKeyEnc" TEXT,
  "secretKeyEnc" TEXT,
  "keyId" TEXT,
  "webhookPublicId" TEXT NOT NULL,
  "webhookTokenEnc" TEXT,
  "pickupAddressId" TEXT,
  "pickupContactNumber" TEXT,
  "pickupAddressText" TEXT,
  "defaultNote" TEXT,
  "lastVerifiedAt" TIMESTAMP(3),
  "lastBalance" DECIMAL(12,2),
  "lastBalanceAt" TIMESTAMP(3),
  "lastWebhookAt" TIMESTAMP(3),
  "lastErrorCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CourierConnection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CourierBookingAttempt" (
  "id" TEXT NOT NULL,
  "shopOrderId" TEXT NOT NULL,
  "state" "CourierBookingAttemptState" NOT NULL DEFAULT 'BOOKING',
  "requestHash" TEXT NOT NULL,
  "outcomeCode" TEXT,
  "responseRedacted" JSONB,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "CourierBookingAttempt_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CourierWebhookEvent" (
  "id" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "notificationType" TEXT,
  "rawBody" JSONB NOT NULL,
  "signatureValid" BOOLEAN NOT NULL DEFAULT false,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "processingError" TEXT,
  CONSTRAINT "CourierWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CourierTrackingEvent" (
  "id" TEXT NOT NULL,
  "shopOrderId" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "courierCreatedAt" TIMESTAMP(3),
  "source" "CourierTrackingSource" NOT NULL,
  "dedupeHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CourierTrackingEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CourierIssue" (
  "id" TEXT NOT NULL,
  "shopOrderId" TEXT,
  "connectionId" TEXT,
  "type" "CourierIssueType" NOT NULL,
  "status" "CourierIssueStatus" NOT NULL DEFAULT 'OPEN',
  "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "resolutionNote" TEXT,
  CONSTRAINT "CourierIssue_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CourierJob" (
  "id" TEXT NOT NULL,
  "type" "CourierJobType" NOT NULL,
  "payload" JSONB NOT NULL,
  "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lockedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CourierJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CourierConnection_shopId_provider_key" ON "CourierConnection"("shopId", "provider");
CREATE UNIQUE INDEX "CourierConnection_webhookPublicId_key" ON "CourierConnection"("webhookPublicId");
CREATE INDEX "CourierConnection_status_idx" ON "CourierConnection"("status");
CREATE INDEX "CourierConnection_provider_idx" ON "CourierConnection"("provider");
CREATE INDEX "CourierBookingAttempt_shopOrderId_state_idx" ON "CourierBookingAttempt"("shopOrderId", "state");
CREATE INDEX "CourierBookingAttempt_startedAt_idx" ON "CourierBookingAttempt"("startedAt");
CREATE UNIQUE INDEX "CourierWebhookEvent_connectionId_idempotencyKey_key" ON "CourierWebhookEvent"("connectionId", "idempotencyKey");
CREATE INDEX "CourierWebhookEvent_receivedAt_idx" ON "CourierWebhookEvent"("receivedAt");
CREATE INDEX "CourierWebhookEvent_processedAt_idx" ON "CourierWebhookEvent"("processedAt");
CREATE UNIQUE INDEX "CourierTrackingEvent_shopOrderId_dedupeHash_key" ON "CourierTrackingEvent"("shopOrderId", "dedupeHash");
CREATE INDEX "CourierTrackingEvent_shopOrderId_courierCreatedAt_idx" ON "CourierTrackingEvent"("shopOrderId", "courierCreatedAt");
CREATE INDEX "CourierIssue_type_status_idx" ON "CourierIssue"("type", "status");
CREATE INDEX "CourierIssue_connectionId_status_idx" ON "CourierIssue"("connectionId", "status");
CREATE INDEX "CourierIssue_shopOrderId_status_idx" ON "CourierIssue"("shopOrderId", "status");
CREATE INDEX "CourierJob_runAt_lockedAt_idx" ON "CourierJob"("runAt", "lockedAt");
CREATE INDEX "CourierJob_type_idx" ON "CourierJob"("type");
CREATE INDEX "ShopOrder_courierBookingStatus_courierLastPolledAt_idx" ON "ShopOrder"("courierBookingStatus", "courierLastPolledAt");
CREATE INDEX "ShopOrder_courierConsignmentId_idx" ON "ShopOrder"("courierConsignmentId");
CREATE INDEX "ShopOrder_courierInvoice_idx" ON "ShopOrder"("courierInvoice");

ALTER TABLE "CourierConnection" ADD CONSTRAINT "CourierConnection_shopId_fkey"
  FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourierBookingAttempt" ADD CONSTRAINT "CourierBookingAttempt_shopOrderId_fkey"
  FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourierWebhookEvent" ADD CONSTRAINT "CourierWebhookEvent_connectionId_fkey"
  FOREIGN KEY ("connectionId") REFERENCES "CourierConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourierTrackingEvent" ADD CONSTRAINT "CourierTrackingEvent_shopOrderId_fkey"
  FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourierIssue" ADD CONSTRAINT "CourierIssue_shopOrderId_fkey"
  FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourierIssue" ADD CONSTRAINT "CourierIssue_connectionId_fkey"
  FOREIGN KEY ("connectionId") REFERENCES "CourierConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
