import { Prisma } from "../../generated/prisma/client";
import { recomputeReviewRatings } from "./review-ratings";

export async function isFullRefundCompleted(
  tx: Prisma.TransactionClient,
  shopOrderId: string,
  orderItemId?: string | null,
  refundableAmount?: Prisma.Decimal | null,
): Promise<boolean> {
  if (orderItemId && refundableAmount && refundableAmount.gt(0)) {
    const paidCase = await tx.refundCase.findFirst({
      where: {
        orderItemId,
        status: "PAID",
        OR: [
          { productRefund: { gte: refundableAmount } },
          { productRefund: 0, customerRefund: { gte: refundableAmount } },
        ],
      },
      select: { id: true },
    });
    if (paidCase) return true;

    const processedRefund = await tx.refund.findFirst({
      where: {
        orderItemId,
        status: "PROCESSED",
        amount: { gte: refundableAmount },
      },
      select: { id: true },
    });
    if (processedRefund) return true;
  }

  // Legacy records have no order-item assignment. Preserve their historical
  // shop-order-level meaning; never reinterpret them as per-item refunds.
  const shopOrder = await tx.shopOrder.findUnique({
    where: { id: shopOrderId },
    select: { subtotal: true },
  });
  if (!shopOrder || shopOrder.subtotal.lte(0)) return false;

  const legacyCase = await tx.refundCase.findFirst({
    where: {
      shopOrderId,
      orderItemId: null,
      status: "PAID",
      customerRefund: { gte: shopOrder.subtotal },
    },
    select: { id: true },
  });
  if (legacyCase) return true;

  const legacyRefund = await tx.refund.findFirst({
    where: {
      shopOrderId,
      orderItemId: null,
      status: "PROCESSED",
      amount: { gte: shopOrder.subtotal },
    },
    select: { id: true },
  });
  return Boolean(legacyRefund);
}

export async function applyFullRefundReviewPolicy(
  tx: Prisma.TransactionClient,
  shopOrderId: string,
  orderItemId?: string | null,
): Promise<number> {
  let refundableAmount: Prisma.Decimal | null = null;
  if (orderItemId) {
    const item = await tx.orderItem.findUnique({
      where: { id: orderItemId },
      select: { lineTotal: true },
    });
    refundableAmount = item?.lineTotal ?? null;
  }

  if (
    !(await isFullRefundCompleted(tx, shopOrderId, orderItemId, refundableAmount))
  ) {
    return 0;
  }

  const where = orderItemId
    ? { orderItemId, refundHiddenAt: null }
    : { orderItem: { shopOrderId }, refundHiddenAt: null };
  const reviews = await tx.review.findMany({
    where,
    select: { productId: true, shopId: true },
  });
  if (reviews.length === 0) return 0;

  await tx.review.updateMany({ where, data: { refundHiddenAt: new Date() } });

  const scopes = new Map<string, { productId: string | null; shopId: string }>();
  for (const review of reviews) {
    scopes.set(`${review.productId ?? "null"}:${review.shopId}`, review);
  }
  for (const scope of scopes.values()) {
    await recomputeReviewRatings(tx, scope.productId, scope.shopId);
  }
  return reviews.length;
}
