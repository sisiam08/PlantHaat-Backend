import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { config as loadEnv } from "dotenv";

function readDatabaseUrl(path: string): string | undefined {
  if (!existsSync(path)) {
    return undefined;
  }
  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("DATABASE_URL=")) {
      return line.slice("DATABASE_URL=".length).replace(/^["']|["']$/g, "");
    }
  }
  return undefined;
}

const cwd = process.cwd();
const testEnvPath = resolve(cwd, ".env.test");

if (!existsSync(testEnvPath)) {
  throw new Error(
    "Missing backend/.env.test — copy .env.test.example and point DATABASE_URL at a separate test database.",
  );
}

loadEnv({ path: testEnvPath, override: true });

// Tests must never talk to a real mail provider. dotenv later loads `.env`
// (development) without overriding defined keys, so pin these here even when a
// developer has MAIL_PROVIDER=resend and a real key in `.env`.
process.env.MAIL_PROVIDER = "log";
process.env.RESEND_API_KEY = "";
process.env.RESEND_API_BASE_URL = "";
process.env.MAIL_FROM_SUPPORT = "PlantHaat <support@planthaat.test>";
process.env.MAIL_FROM_SELLERS = "PlantHaat <sellers@planthaat.test>";
process.env.MAIL_REPLY_TO_SUPPORT = "support@planthaat.test";
process.env.MAIL_REPLY_TO_SELLERS = "sellers@planthaat.test";

// `.env.test` may carry short session TTLs for browser session specs. Those
// values make long backend e2e suites fail with 401s after ten seconds, so
// only keep them when a run explicitly opts in.
if (process.env.E2E_SHORT_SESSION_TTL !== "1") {
  delete process.env.AUTH_TEST_ACCESS_TTL_SECONDS;
  delete process.env.AUTH_TEST_REFRESH_TTL_SECONDS;
  delete process.env.AUTH_TEST_REFRESH_ABSOLUTE_SECONDS;
}

const testUrl = readDatabaseUrl(testEnvPath);
if (!testUrl) {
  throw new Error("DATABASE_URL is not set in .env.test");
}

const developmentUrl = readDatabaseUrl(resolve(cwd, ".env"));
if (developmentUrl && developmentUrl === testUrl) {
  throw new Error(
    "Refusing to run tests against the development database (DATABASE_URL matches .env)",
  );
}
if (!/test/i.test(testUrl)) {
  throw new Error("DATABASE_URL in .env.test must point at a separate test database");
}
