import { hashPassword } from "../../common/utils/password";
import type { PrismaClient } from "../../generated/prisma/client";

/** The Prisma subset used by the policy; works with PrismaService and PrismaClient. */
type AdminUserStore = Pick<PrismaClient, "user">;

export interface EnsureAdminInput {
  email: string;
  password: string;
  name: string;
}

export interface EnsureAdminResult {
  id: string;
  outcome: "created" | "exists";
}

/**
 * Raised when the configured admin email cannot be bootstrapped safely (for
 * example it already belongs to a non-admin account). The message never
 * contains the configured email, password or hash.
 */
export class AdminBootstrapConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminBootstrapConflictError";
  }
}

const DEFAULT_ADMIN_NAME = "PlantHaat Admin";
const NON_ADMIN_MESSAGE =
  "ADMIN_EMAIL is already registered to a non-admin account; refusing to promote it. " +
  "Use a different ADMIN_EMAIL or resolve the existing account before deploying.";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  );
}

function findAccount(store: AdminUserStore, email: string) {
  return store.user.findUnique({
    where: { email },
    select: { id: true, role: true },
  });
}

/**
 * Safe, idempotent admin bootstrap policy shared by the runtime bootstrap and
 * the baseline seed: create a missing account, never promote, reactivate or
 * rewrite an existing one.
 */
export async function ensureAdminAccount(
  store: AdminUserStore,
  input: EnsureAdminInput,
): Promise<EnsureAdminResult> {
  const email = input.email.trim().toLowerCase();
  if (!email) {
    throw new AdminBootstrapConflictError(
      "ADMIN_EMAIL is empty; cannot bootstrap an admin account.",
    );
  }
  const name = input.name.trim() || DEFAULT_ADMIN_NAME;

  const existing = await findAccount(store, email);
  if (existing) {
    if (existing.role === "ADMIN") {
      return { id: existing.id, outcome: "exists" };
    }
    throw new AdminBootstrapConflictError(NON_ADMIN_MESSAGE);
  }

  const passwordHash = await hashPassword(input.password);
  try {
    const created = await store.user.create({
      data: {
        email,
        name,
        passwordHash,
        role: "ADMIN",
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
      },
      select: { id: true },
    });
    return { id: created.id, outcome: "created" };
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
  }

  // A concurrent instance won the unique-email race. Accept it only when the
  // resulting account is an admin; never promote a non-admin.
  const raced = await findAccount(store, email);
  if (raced?.role === "ADMIN") {
    return { id: raced.id, outcome: "exists" };
  }
  if (raced) {
    throw new AdminBootstrapConflictError(NON_ADMIN_MESSAGE);
  }
  throw new AdminBootstrapConflictError(
    "Admin bootstrap could not verify the account after a concurrent create; retry the deployment.",
  );
}
