-- Shop-level delivery/payment settings replace the seller-visible zone
-- conditions. The old ShopDeliveryZone rows stay for history.
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "acceptsCod" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "acceptsAdvance" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "freeDeliveryEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "freeDeliveryAbove" DECIMAL(12,2);

-- Backfill from the two condition rows only:
--  * free delivery on when any row had it on and carried a threshold; the
--    higher threshold wins (a missing threshold cannot grant free delivery).
--  * accepted methods are the intersection: COD is kept only when every row
--    allowed it, Advance only when every row allowed it.
WITH agg AS (
  SELECT
    "shopId",
    bool_or("freeDeliveryEnabled") AS free_enabled,
    max("freeDeliveryAbove") AS max_above,
    bool_and("paymentMode" <> 'ADVANCE_ONLY') AS cod_allowed,
    bool_and("paymentMode" <> 'COD_ONLY') AS advance_allowed
  FROM "ShopDeliveryZone"
  WHERE "condition" IS NOT NULL
  GROUP BY "shopId"
)
UPDATE "Shop" AS s
SET
  "freeDeliveryEnabled" = COALESCE(agg.free_enabled AND agg.max_above IS NOT NULL, false),
  "freeDeliveryAbove" = CASE
    WHEN agg.free_enabled AND agg.max_above IS NOT NULL THEN agg.max_above
    ELSE NULL
  END,
  "acceptsCod" = COALESCE(agg.cod_allowed, true),
  "acceptsAdvance" = COALESCE(agg.advance_allowed, true)
FROM agg
WHERE s."id" = agg."shopId";

-- The shop name is now the single application name. Keep the old column for
-- history and backfill it for existing applications.
UPDATE "SellerProfile" AS sp
SET "businessName" = s."name"
FROM "Shop" AS s
WHERE s."sellerProfileId" = sp."id"
  AND (sp."businessName" IS NULL OR btrim(sp."businessName") = '');
