-- Additive: store an encrypted successor refresh token for the bounded
-- parallel-refresh grace window. Existing sessions remain valid and will
-- populate these fields on their next successful refresh.
ALTER TABLE "RefreshSession"
ADD COLUMN IF NOT EXISTS "successorTokenEncrypted" TEXT;

ALTER TABLE "RefreshSession"
ADD COLUMN IF NOT EXISTS "successorGraceExpiresAt" TIMESTAMP(3);
