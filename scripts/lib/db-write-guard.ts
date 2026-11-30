import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface DatabaseWriteGuardOptions {
  /**
   * Read the target from this env file. Test-only scripts must pass
   * `.env.test`; dev-capable scripts normally use `.env`.
   */
  envFile?: string;
  /**
   * Hard-fail unless the database name ends with `_test`. Use this for every
   * seed, cleanup, destructive test helper and courier test hook.
   */
  testOnly?: boolean;
}

function databaseFromUrl(raw: string): { host: string; database: string } {
  const url = new URL(raw.replace(/^"|"$/g, ""));
  return { host: url.hostname, database: url.pathname.replace(/^\//, "") };
}

function readEnvFile(file: string): string | null {
  const line = readFileSync(resolve(file), "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.startsWith("DATABASE_URL="));
  return line ? line.slice("DATABASE_URL=".length).trim() : null;
}

/**
 * One guard for every script that can write application data. It intentionally
 * does not trust a shell DATABASE_URL for test-only scripts: the test env file is
 * read directly. Dev writes require both --allow-dev and the confirmation env.
 */
export function assertDatabaseWriteAllowed(
  options: DatabaseWriteGuardOptions = {},
): { host: string; database: string } {
  const envFile = options.envFile ?? ".env";
  const shellUrl = process.env.DATABASE_URL?.trim();
  const raw = options.testOnly
    ? (readEnvFile(envFile) ?? shellUrl)
    : (shellUrl ?? readEnvFile(envFile));
  if (!raw) {
    throw new Error(`Refusing database write: DATABASE_URL missing in ${envFile}`);
  }
  const target = databaseFromUrl(raw);
  const isTest = target.database.endsWith("_test");
  const allowDev =
    process.argv.includes("--allow-dev") &&
    process.env.ALLOW_DEV_DB_WRITE === "YES_I_UNDERSTAND";
  console.log(
    `[db-write-guard] host=${target.host} database=${target.database} testOnly=${Boolean(options.testOnly)}`,
  );
  if (isTest) return target;
  if (options.testOnly) {
    throw new Error(
      `Refused: ${target.database} is not a test database. This script is test-only.`,
    );
  }
  if (!allowDev) {
    throw new Error(
      `Refused: ${target.database} is not a test database. ` +
        "Use a *_test database, or pass --allow-dev and set " +
        "ALLOW_DEV_DB_WRITE=YES_I_UNDERSTAND deliberately.",
    );
  }
  return target;
}
