import { assertDatabaseWriteAllowed } from "./lib/db-write-guard";
assertDatabaseWriteAllowed({ envFile: ".env.test", testOnly: true });

/**
 * Test-stack helper: create one durable refund deadline issue for a case.
 * Refuses to run unless DATABASE_URL points at the test database.
 *
 * Usage: node --import tsx scripts/test-create-refund-deadline-issue.ts <caseId> <type>
 */
import { config } from "dotenv";
import { resolve } from "node:path";

import { createPrismaClient } from "../src/prisma/prisma-client";

config({ path: resolve(".env.test"), override: true });
if (!/test/i.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Refusing: this helper only runs against the test database");
}

const caseId = process.argv[2];
const type = process.argv[3];
if (!caseId || !["REFUND_CALL_OVERDUE", "REFUND_PAYMENT_OVERDUE"].includes(type)) {
  throw new Error("Usage: test-create-refund-deadline-issue.ts <caseId> <type>");
}

const prisma = createPrismaClient();
try {
  const refundCase = await prisma.refundCase.findUnique({
    where: { id: caseId },
    select: { shopOrderId: true },
  });
  if (!refundCase) throw new Error("refund case not found");
  await prisma.courierIssue.upsert({
    where: { dedupeKey: `refund_case:${caseId}:${type}` },
    update: { status: "OPEN", resolvedAt: null, resolvedById: null },
    create: {
      shopOrderId: refundCase.shopOrderId,
      type: type as "REFUND_CALL_OVERDUE" | "REFUND_PAYMENT_OVERDUE",
      dedupeKey: `refund_case:${caseId}:${type}`,
      details: { refundCaseId: caseId, seededBy: "test-create-refund-deadline-issue" },
    },
  });
  console.log(JSON.stringify({ caseId, type }));
} finally {
  await prisma.$disconnect();
}
