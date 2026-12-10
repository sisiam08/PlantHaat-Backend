import type { Prisma } from "../../../generated/prisma/client";

/**
 * Cross-table completed-refund check. A completed RefundCase or legacy Refund
 * for the same order item permanently closes item refund eligibility.
 */
export async function hasCompletedItemRefund(
  tx: Prisma.TransactionClient,
  orderItemId: string,
  exclude?: { refundCaseId?: string | null; refundId?: string | null },
): Promise<boolean> {
  const completedCase = await tx.refundCase.findFirst({
    where: {
      orderItemId,
      status: "PAID",
      ...(exclude?.refundCaseId ? { id: { not: exclude.refundCaseId } } : {}),
    },
    select: { id: true },
  });
  if (completedCase) return true;

  const completedRefund = await tx.refund.findFirst({
    where: {
      orderItemId,
      status: "PROCESSED",
      ...(exclude?.refundId ? { id: { not: exclude.refundId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(completedRefund);
}
