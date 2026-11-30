import type { Prisma } from "../../../generated/prisma/client";

export const ACTIVE_REFUND_CASE_STATUSES = [
  "REQUESTED",
  "CALL_PENDING",
  "CONFIRMED",
  "PAYABLE",
] as const;

/**
 * Serialize every refund-state transition for one shop order. The lock is
 * transaction-scoped and released automatically by PostgreSQL on commit or
 * rollback. Hashing keeps the key stable without storing a second identifier.
 */
export async function lockRefundShopOrder(
  tx: Prisma.TransactionClient,
  shopOrderId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${shopOrderId}, 0))`;
}
