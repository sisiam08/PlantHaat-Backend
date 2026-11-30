#!/usr/bin/env node
/**
 * Shared guard for data-writing package scripts. It reads the target env file
 * directly so a shell DATABASE_URL cannot silently redirect a test-only script
 * at dev or production.
 *
 * Usage: node scripts/db-write-guard.mjs [--env-file=.env.test] [--test-only]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const envArg = args.find((arg) => arg.startsWith("--env-file="));
const envFile = envArg ? envArg.slice("--env-file=".length) : ".env";
const testOnly = args.includes("--test-only");
const line = readFileSync(resolve(envFile), "utf8")
  .split(/\r?\n/)
  .find((entry) => entry.startsWith("DATABASE_URL="));
const fileUrl = line?.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
const shellUrl = process.env.DATABASE_URL?.trim();
const raw = testOnly ? (fileUrl ?? shellUrl) : (shellUrl ?? fileUrl);
if (!raw) throw new Error(`DATABASE_URL not found in ${envFile}`);
const url = new URL(raw);
const database = url.pathname.replace(/^\//, "");
const isTest = database.endsWith("_test");
const allowDev =
  args.includes("--allow-dev") &&
  process.env.ALLOW_DEV_DB_WRITE === "YES_I_UNDERSTAND";

console.log(
  `[db-write-guard] host=${url.hostname} database=${database} testOnly=${testOnly}`,
);
if (isTest) process.exit(0);
if (testOnly) {
  console.error(`REFUSED: ${database} is not a test database. This command is test-only.`);
  process.exit(1);
}
if (!allowDev) {
  console.error(
    `REFUSED: ${database} is not a test database. Use a *_test database, or pass ` +
      "--allow-dev and set ALLOW_DEV_DB_WRITE=YES_I_UNDERSTAND deliberately.",
  );
  process.exit(1);
}
console.log("DB write guard passed for an explicit dev override.");
