-- Payout providers are bKash, Nagad, Rocket and Upay. BANK stays in the enum
-- for historical accounts/withdrawals only.
ALTER TYPE "PayoutMethod" ADD VALUE IF NOT EXISTS 'UPAY';
