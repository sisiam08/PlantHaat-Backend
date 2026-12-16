/**
 * Database-target helpers shared by seed scripts.
 *
 * The approved Neon host serves both the production `neondb` database and the
 * isolated `planthaat_test` database, so the database name is part of the
 * production check. Development/demo seeds must never target production.
 */

export const APPROVED_PRODUCTION_HOST =
  "ep-late-sound-b3o84uag-pooler.c-4.ap-southeast-1.aws.neon.tech";
export const PRODUCTION_DATABASE = "neondb";

export interface SeedDatabaseTarget {
  hostname: string;
  database: string;
}

export function readDatabaseTarget(rawUrl = process.env.DATABASE_URL): SeedDatabaseTarget {
  const raw = rawUrl?.trim();
  if (!raw) {
    throw new Error("DATABASE_URL is not set; refusing to run a seed/data script");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL; refusing to run a seed/data script");
  }
  return {
    hostname: url.hostname.toLowerCase(),
    database: url.pathname.replace(/^\//, ""),
  };
}

export function isProductionDatabaseTarget(target: SeedDatabaseTarget): boolean {
  return (
    target.hostname.toLowerCase() === APPROVED_PRODUCTION_HOST &&
    target.database === PRODUCTION_DATABASE
  );
}

/**
 * Blocks development/demo seed scripts from production. Call this before
 * connecting to the database or writing any rows.
 */
export function requireNonProductionSeedTarget(subject: string): SeedDatabaseTarget {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      `Refusing to run ${subject} with NODE_ENV=production. ` +
        "Use `npm run db:bootstrap` for production reference/admin data.",
    );
  }
  const target = readDatabaseTarget();
  if (isProductionDatabaseTarget(target)) {
    throw new Error(
      `Refusing to run ${subject}: ${target.hostname}/${target.database} is the production database. ` +
        "Demo/development seeds are local/test only; use `npm run db:bootstrap` for production.",
    );
  }
  return target;
}
