/**
 * Safety checks for the optional demo-review scripts.
 *
 * The npm scripts also run `scripts/db-guard.mjs` before this file; these
 * checks keep a direct `tsx` invocation from touching a non-dev target.
 */

import {
  APPROVED_PRODUCTION_HOST,
  PRODUCTION_DATABASE,
} from "../seed-target";

export function requireNonProduction(subject: string): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error(`Refusing to run ${subject} with NODE_ENV=production`);
  }
}

export function requireDevDatabase(subject: string): void {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) {
    throw new Error(`Refusing to run ${subject}: DATABASE_URL is not set`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Refusing to run ${subject}: DATABASE_URL is not a valid URL`);
  }
  const database = url.pathname.replace(/^\//, "");
  const hostname = url.hostname.toLowerCase();
  if (hostname === APPROVED_PRODUCTION_HOST && database === PRODUCTION_DATABASE) {
    throw new Error(
      `Refusing to run ${subject}: the target is the production database. ` +
        "Demo-review scripts are local/test only.",
    );
  }
  if (hostname.includes("prod") || (database !== "neondb" && !database.endsWith("_test"))) {
    throw new Error(
      `Refusing to run ${subject}: target database "${database}" is not an approved dev/test database`,
    );
  }
}
