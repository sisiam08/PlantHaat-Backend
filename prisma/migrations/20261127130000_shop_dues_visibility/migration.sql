ALTER TABLE "Shop" ADD COLUMN "duesHidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "duesWarningState" TEXT,
ADD COLUMN "duesStateUpdatedAt" TIMESTAMP(3),
ADD COLUMN "duesGraceUntil" TIMESTAMP(3),
ADD COLUMN "duesGraceReason" TEXT,
ADD COLUMN "duesGraceById" TEXT;

CREATE INDEX "Shop_duesHidden_idx" ON "Shop"("duesHidden");
