import {
  isProductionDatabaseTarget,
  readDatabaseTarget,
} from "./seed-target";

const WEAK_ADMIN_EMAILS = new Set([
  "admin@teststack.local",
  "admin@planthaat.local",
  "admin@example.com",
  "admin@planthaat.test",
]);
const WEAK_ADMIN_PASSWORDS = new Set([
  "TestAdmin123!",
  "Admin123!",
  "password",
  "changeme",
  "admin",
]);
const MIN_ADMIN_PASSWORD_LENGTH = 12;
const ADMIN_EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface ProductionBootstrapConfig {
  admin: {
    email: string;
    password: string;
    name: string;
  };
}

/**
 * Validates the configured production admin using the same rules as the
 * runtime production environment schema. Error messages never contain the
 * password or email value.
 */
export function readProductionBootstrapConfig(
  env: NodeJS.ProcessEnv = process.env,
): ProductionBootstrapConfig {
  const email = env.ADMIN_EMAIL?.trim() ?? "";
  if (!email || WEAK_ADMIN_EMAILS.has(email.toLowerCase()) || !ADMIN_EMAIL_PATTERN.test(email)) {
    throw new Error("ADMIN_EMAIL must be a real production admin address");
  }
  const password = env.ADMIN_PASSWORD;
  if (
    !password ||
    password.length < MIN_ADMIN_PASSWORD_LENGTH ||
    WEAK_ADMIN_PASSWORDS.has(password)
  ) {
    throw new Error(
      "ADMIN_PASSWORD must be at least 12 chars and not a default/test value",
    );
  }
  const name = env.ADMIN_NAME?.trim() || "PlantHaat Admin";
  return { admin: { email, password, name } };
}

/**
 * Defense-in-depth target check for the production bootstrap, in addition to
 * the `--production` db-write-guard wrapper. Even a direct `tsx` invocation
 * must carry the explicit production override and target the approved DB.
 */
export function assertProductionBootstrapTarget(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.ALLOW_PRODUCTION_DB_WRITE !== "YES_I_UNDERSTAND") {
    throw new Error(
      "Refusing production bootstrap without ALLOW_PRODUCTION_DB_WRITE=YES_I_UNDERSTAND",
    );
  }
  const target = readDatabaseTarget(env.DATABASE_URL);
  if (!isProductionDatabaseTarget(target)) {
    throw new Error(
      "Refusing production bootstrap: DATABASE_URL is not the approved production database",
    );
  }
}
