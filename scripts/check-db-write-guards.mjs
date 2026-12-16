#!/usr/bin/env node
/**
 * Static guard check. Every script that imports Prisma must load the shared
 * write guard, and every known data-writing package command must include the
 * guard wrapper (or be the guarded multi-database migration script).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const failures = [];

const files = [];
for (const dir of ["scripts", "scripts/lib"]) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && /\.(ts|mjs)$/.test(entry.name)) {
      files.push(join(dir, entry.name));
    }
  }
}
for (const file of files) {
  const text = readFileSync(file, "utf8");
  if (
    /\b(PrismaClient|PrismaService|createPrismaClient)\b/.test(text) &&
    !text.includes("db-write-guard")
  ) {
    failures.push(`${file}: imports/creates Prisma without db-write-guard`);
  }
}

const writeCommands = [
  "db:push",
  "db:migrate",
  "db:deploy",
  "db:seed",
  "db:bootstrap",
  "db:seed:demo",
  "db:fetch:thanas",
  "db:seed:test-fixtures",
  "db:seed:demo:reviews",
  "db:seed:demo:reviews:cleanup",
  "db:seed:test-stack",
  "db:set-category-kinds",
  "db:seed:delivery-test-stack",
  "db:seed:dashboard-kit",
  "db:seed:dashboard-kit:cleanup",
  "db:seed:e2e-demo",
  "db:seed:e2e-demo:cleanup",
  "home:highlights:import",
  "home:highlights:import:remove",
  "uploads:smoke",
  "uploads:migrate",
  "uploads:backfill",
  "uploads:orphans",
];
for (const name of writeCommands) {
  const command = pkg.scripts[name];
  if (!command) continue;
  if (!command.includes("db-write-guard.mjs")) {
    failures.push(`package.json ${name}: missing db-write-guard wrapper`);
  }
}

const migrateAll = pkg.scripts["db:migrate:all"];
if (migrateAll && !migrateAll.includes("db-migrate-all.mjs")) {
  failures.push("package.json db:migrate:all: expected guarded db-migrate-all.mjs");
}

if (failures.length) {
  console.error("DB write guard check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`DB write guard check passed (${files.length} scripts, ${writeCommands.length} commands).`);
