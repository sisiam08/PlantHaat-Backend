#!/usr/bin/env node
/**
 * Shared guard for data-writing package scripts. It reads the target env file
 * directly so a shell DATABASE_URL cannot silently redirect a test-only script
 * at dev or production.
 *
 * Usage:
 *   node scripts/db-write-guard.mjs [--env-file=.env.test] [--test-only]
 *   node scripts/db-write-guard.mjs --production
 *
 * Production writes require both `--production` and the deliberate
 * ALLOW_PRODUCTION_DB_WRITE=YES_I_UNDERSTAND override, and must target the
 * approved production Neon host/database.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const PRODUCTION_HOSTS = new Set([
  "ep-late-sound-b3o84uag-pooler.c-4.ap-southeast-1.aws.neon.tech",
]);
const PRODUCTION_DATABASES = new Set(["neondb"]);

const args = process.argv.slice(2);
const envArg = args.find((arg) => arg.startsWith("--env-file="));
const envFile = envArg ? envArg.slice("--env-file=".length) : ".env";
const testOnly = args.includes("--test-only");
const production = args.includes("--production");

function readEnvFileDatabaseUrl(file, explicit) {
  if (!existsSync(file)) {
    if (explicit) throw new Error(`Env file not found: ${file}`);
    return undefined;
  }
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.startsWith("DATABASE_URL="));
  return line?.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

const fileUrl = readEnvFileDatabaseUrl(resolve(envFile), envArg !== undefined);
const shellUrl = process.env.DATABASE_URL?.trim();
const raw = testOnly ? (fileUrl ?? shellUrl) : (shellUrl ?? fileUrl);
if (!raw) throw new Error(`DATABASE_URL not found in ${envFile} or the shell environment`);
const url = new URL(raw);
const database = url.pathname.replace(/^\//, "");
const hostname = url.hostname.toLowerCase();
const isTest = database.endsWith("_test");
const allowDev =
  args.includes("--allow-dev") &&
  process.env.ALLOW_DEV_DB_WRITE === "YES_I_UNDERSTAND";

console.log(
  `[db-write-guard] host=${hostname} database=${database} testOnly=${testOnly} production=${production}`,
);

if (production) {
  if (testOnly) {
    console.error("REFUSED: --production cannot be combined with --test-only.");
    process.exit(1);
  }
  if (process.env.ALLOW_PRODUCTION_DB_WRITE !== "YES_I_UNDERSTAND") {
    console.error(
      "REFUSED: production writes require ALLOW_PRODUCTION_DB_WRITE=YES_I_UNDERSTAND.",
    );
    process.exit(1);
  }
  if (!PRODUCTION_HOSTS.has(hostname) || !PRODUCTION_DATABASES.has(database)) {
    console.error(
      `REFUSED: ${hostname}/${database} is not the approved production database.`,
    );
    process.exit(1);
  }
  console.log("DB write guard passed for an explicit production override.");
  process.exit(0);
}

if (isTest) process.exit(0);
if (testOnly) {
  console.error(`REFUSED: ${database} is not a test database. This command is test-only.`);
  process.exit(1);
}
if (!allowDev) {
  console.error(
    `REFUSED: ${database} is not a test database. Use a *_test database, or pass ` +
      "--allow-dev and set ALLOW_DEV_DB_WRITE=YES_I_UNDERSTAND deliberately. " +
      "For the approved production bootstrap use --production with " +
      "ALLOW_PRODUCTION_DB_WRITE=YES_I_UNDERSTAND.",
  );
  process.exit(1);
}
console.log("DB write guard passed for an explicit dev override.");
