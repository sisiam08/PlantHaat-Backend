-- Optional payout step: the seller explicitly continued or skipped it.
ALTER TABLE "SellerProfile"
ADD COLUMN IF NOT EXISTS "payoutAcknowledgedAt" TIMESTAMP(3);
