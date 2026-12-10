-- Per-order-item refunds. Existing records remain shop-order-level (NULL item).
ALTER TABLE "Refund" ADD COLUMN "orderItemId" TEXT;
ALTER TABLE "RefundCase" ADD COLUMN "orderItemId" TEXT;

CREATE INDEX "Refund_orderItemId_idx" ON "Refund"("orderItemId");
CREATE INDEX "RefundCase_orderItemId_idx" ON "RefundCase"("orderItemId");

ALTER TABLE "Refund"
  ADD CONSTRAINT "Refund_orderItemId_fkey"
  FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RefundCase"
  ADD CONSTRAINT "RefundCase_orderItemId_fkey"
  FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Replace the old one-active-case-per-shop-order rule. New item cases can run
-- independently; legacy NULL-item cases keep the old shop-order restriction.
DROP INDEX "RefundCase_active_shopOrder_key";
CREATE UNIQUE INDEX "RefundCase_active_orderItem_key"
  ON "RefundCase"("orderItemId")
  WHERE "status" IN ('REQUESTED', 'CALL_PENDING', 'CONFIRMED', 'PAYABLE')
    AND "orderItemId" IS NOT NULL;
CREATE UNIQUE INDEX "RefundCase_active_shopOrder_legacy_key"
  ON "RefundCase"("shopOrderId")
  WHERE "status" IN ('REQUESTED', 'CALL_PENDING', 'CONFIRMED', 'PAYABLE')
    AND "orderItemId" IS NULL;

CREATE UNIQUE INDEX "RefundCase_completed_orderItem_key"
  ON "RefundCase"("orderItemId")
  WHERE "status" = 'PAID' AND "orderItemId" IS NOT NULL;
CREATE UNIQUE INDEX "Refund_completed_orderItem_key"
  ON "Refund"("orderItemId")
  WHERE "status" = 'PROCESSED' AND "orderItemId" IS NOT NULL;

-- Correct review visibility after the superseded cumulative experiment.
-- Existing unassigned refund records retain their previous shop-order meaning;
-- only one completed record can hide a legacy review set.
UPDATE "Review" SET "refundHiddenAt" = NULL;

UPDATE "Review" r
SET "refundHiddenAt" = NOW()
FROM "OrderItem" oi
JOIN "ShopOrder" so ON so."id" = oi."shopOrderId"
WHERE r."orderItemId" = oi."id"
  AND (
    EXISTS (
      SELECT 1 FROM "RefundCase" rc
      WHERE rc."orderItemId" = oi."id"
        AND rc."status" = 'PAID'
        AND COALESCE(NULLIF(rc."productRefund", 0), rc."customerRefund") >= oi."lineTotal"
    )
    OR EXISTS (
      SELECT 1 FROM "Refund" rf
      WHERE rf."orderItemId" = oi."id"
        AND rf."status" = 'PROCESSED'
        AND rf."amount" >= oi."lineTotal"
    )
    OR (
      so."subtotal" > 0
      AND (
        EXISTS (
          SELECT 1 FROM "RefundCase" rc
          WHERE rc."shopOrderId" = so."id"
            AND rc."orderItemId" IS NULL
            AND rc."status" = 'PAID'
            AND rc."customerRefund" >= so."subtotal"
        )
        OR EXISTS (
          SELECT 1 FROM "Refund" rf
          WHERE rf."shopOrderId" = so."id"
            AND rf."orderItemId" IS NULL
            AND rf."status" = 'PROCESSED'
            AND rf."amount" >= so."subtotal"
        )
      )
    )
  );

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
    );
