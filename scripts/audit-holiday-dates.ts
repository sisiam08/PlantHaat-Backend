import { assertDatabaseWriteAllowed } from "./lib/db-write-guard";

assertDatabaseWriteAllowed({ envFile: ".env.test", testOnly: true });

import { PrismaService } from "../src/prisma/prisma.service";

function addDay(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

async function main() {
  const prisma = new PrismaService();
  try {
    const rows = await prisma.holiday.findMany({ orderBy: { date: "asc" } });
    const report = rows.map((row) => {
      const stored = row.date.toISOString().slice(0, 10);
      return {
        id: row.id,
        stored,
        // Old +06 midnight input was stored one calendar day earlier on a UTC
        // session. This is the date the owner may have entered.
        legacyInputDateToReview: addDay(stored),
        name: row.name,
        note: row.note,
        createdAt: row.createdAt.toISOString(),
      };
    });
    console.log(JSON.stringify({ count: report.length, rows: report }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "audit failed");
  process.exitCode = 1;
});
