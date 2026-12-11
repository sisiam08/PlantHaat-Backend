import type { PrismaClient } from "../src/generated/prisma/client";
import { ensureAdminAccount } from "../src/modules/admin/admin-bootstrap";

const WEAK_PASSWORD_MARKERS = ["change-me", "password", "12345678", "admin", "qwerty"];

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value || value.trim().length === 0) {
    throw new Error(`${key} is required to run the seed`);
  }
  return value.trim();
}

function isWeakPassword(password: string): boolean {
  if (password.length < 8) {
    return true;
  }
  const lower = password.toLowerCase();
  return WEAK_PASSWORD_MARKERS.some((marker) => lower.includes(marker));
}

/**
 * Baseline seed admin. Uses the same safe policy as the runtime bootstrap: it
 * only creates a missing account and never promotes or rewrites an existing
 * one. The production write guard still wraps the seed command.
 */
export async function seedAdmin(prisma: PrismaClient): Promise<string> {
  const email = requireEnv("ADMIN_EMAIL");
  const password = requireEnv("ADMIN_PASSWORD");
  const name = process.env.ADMIN_NAME?.trim() || "PlantHaat Admin";

  if (process.env.NODE_ENV === "production" && isWeakPassword(password)) {
    throw new Error(
      "Refusing to seed an admin with a weak ADMIN_PASSWORD when NODE_ENV=production",
    );
  }

  const { id } = await ensureAdminAccount(prisma, { email, password, name });
  return id;
}
