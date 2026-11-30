-- C1: customer-request idempotency and a customer-safe reason copy.
ALTER TABLE "RefundCase"
ADD COLUMN "requestIdempotencyKey" TEXT,
ADD COLUMN "customerReasonCode" TEXT,
ADD COLUMN "customerReasonText" TEXT;

CREATE UNIQUE INDEX "RefundCase_requestIdempotencyKey_key"
ON "RefundCase"("requestIdempotencyKey");

-- C1: only active cases block another case for the same shop order.
CREATE UNIQUE INDEX "RefundCase_active_shopOrder_key"
ON "RefundCase"("shopOrderId")
WHERE "status" IN ('REQUESTED', 'CALL_PENDING', 'CONFIRMED', 'PAYABLE');
