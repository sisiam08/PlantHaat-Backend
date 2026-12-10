-- Preserve historical reviews after a product is permanently deleted.
ALTER TABLE "Review" ALTER COLUMN "productId" DROP NOT NULL;
ALTER TABLE "Review" DROP CONSTRAINT "Review_productId_fkey";
ALTER TABLE "Review"
  ADD CONSTRAINT "Review_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Completed full-refund reviews remain stored but are hidden from public use.
ALTER TABLE "Review" ADD COLUMN "refundHiddenAt" TIMESTAMP(3);

DROP INDEX "Review_productId_status_createdAt_idx";
DROP INDEX "Review_shopId_status_idx";
CREATE INDEX "Review_productId_status_refundHiddenAt_createdAt_idx"
  ON "Review"("productId", "status", "refundHiddenAt", "createdAt");
CREATE INDEX "Review_shopId_status_refundHiddenAt_idx"
  ON "Review"("shopId", "status", "refundHiddenAt");

-- Backfill existing completed full refunds. A full refund means the completed
-- product refund covers the shop-order subtotal; delivery-only or partial
-- refunds do not qualify.
UPDATE "Review" r
SET "refundHiddenAt" = NOW()
FROM "OrderItem" oi
JOIN "ShopOrder" so ON so."id" = oi."shopOrderId"
WHERE r."orderItemId" = oi."id"
  AND r."refundHiddenAt" IS NULL
  AND so."subtotal" > 0
  AND (
    EXISTS (
      SELECT 1 FROM "RefundCase" rc
      WHERE rc."shopOrderId" = so."id"
        AND rc."status" = 'PAID'
        AND rc."customerRefund" >= so."subtotal"
    )
    OR EXISTS (
      SELECT 1 FROM "Refund" rf
      WHERE rf."shopOrderId" = so."id"
        AND rf."status" = 'PROCESSED'
        AND rf."amount" >= so."subtotal"
    )
  );

-- Recompute aggregates only for products/shops affected by the backfill.
UPDATE "Product" p
SET "ratingAvg" = COALESCE((
      SELECT ROUND(AVG(r."rating")::numeric, 2)
      FROM "Review" r
      WHERE r."productId" = p."id"
        AND r."status" = 'VISIBLE'
        AND r."refundHiddenAt" IS NULL
    ), 0),
    "ratingCount" = (
      SELECT COUNT(*)::int
      FROM "Review" r
      WHERE r."productId" = p."id"
        AND r."status" = 'VISIBLE'
        AND r."refundHiddenAt" IS NULL
    )
WHERE p."id" IN (
  SELECT DISTINCT r."productId"
  FROM "Review" r
  WHERE r."refundHiddenAt" IS NOT NULL
    AND r."productId" IS NOT NULL
);

UPDATE "Shop" s
SET "ratingAvg" = COALESCE((
      SELECT ROUND(AVG(r."rating")::numeric, 2)
      FROM "Review" r
      WHERE r."shopId" = s."id"
        AND r."status" = 'VISIBLE'
        AND r."refundHiddenAt" IS NULL
    ), 0),
    "ratingCount" = (
      SELECT COUNT(*)::int
      FROM "Review" r
      WHERE r."shopId" = s."id"
        AND r."status" = 'VISIBLE'
        AND r."refundHiddenAt" IS NULL
    )
WHERE s."id" IN (
  SELECT DISTINCT r."shopId"
  FROM "Review" r
  WHERE r."refundHiddenAt" IS NOT NULL
);
