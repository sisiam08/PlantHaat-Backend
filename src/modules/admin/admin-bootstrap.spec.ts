import { jest } from "@jest/globals";

import type { PrismaClient } from "../../generated/prisma/client";
import { verifyPassword } from "../../common/utils/password";
import {
  AdminBootstrapConflictError,
  ensureAdminAccount,
} from "./admin-bootstrap";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function store() {
  const user = { findUnique: mockFn(), create: mockFn() };
  return {
    prisma: { user } as unknown as Pick<PrismaClient, "user">,
    user,
  };
}

const input = {
  email: "  Admin@Example.COM ",
  password: "Str0ngAdminPass1!",
  name: "Owner",
};

const normalizedEmail = "admin@example.com";

function createdArgs(user: ReturnType<typeof store>["user"]) {
  return user.create.mock.calls[0]?.[0] as {
    data: {
      email: string;
      name: string;
      passwordHash: string;
      role: string;
      status: string;
      emailVerifiedAt: Date;
    };
  };
}

describe("ensureAdminAccount", () => {
  it("creates an ACTIVE admin with a hashed password when the account is missing", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce(null);
    user.create.mockResolvedValueOnce({ id: "admin1" });

    const result = await ensureAdminAccount(prisma, input);

    expect(result).toEqual({ id: "admin1", outcome: "created" });
    expect(user.findUnique).toHaveBeenCalledWith({
      where: { email: normalizedEmail },
      select: { id: true, role: true },
    });
    const { data } = createdArgs(user);
    expect(data.email).toBe(normalizedEmail);
    expect(data.name).toBe("Owner");
    expect(data.role).toBe("ADMIN");
    expect(data.status).toBe("ACTIVE");
    expect(data.emailVerifiedAt).toBeInstanceOf(Date);
    expect(data.passwordHash).not.toBe(input.password);
    await expect(verifyPassword(data.passwordHash, input.password)).resolves.toBe(true);
  });

  it("normalizes the email with trim + lowercase", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce(null);
    user.create.mockResolvedValueOnce({ id: "admin1" });

    await ensureAdminAccount(prisma, { ...input, email: "  OWNER@PLANTHAAT.COM  " });

    expect(user.findUnique).toHaveBeenCalledWith({
      where: { email: "owner@planthaat.com" },
      select: { id: true, role: true },
    });
    expect(createdArgs(user).data.email).toBe("owner@planthaat.com");
  });

  it("leaves an existing ADMIN untouched", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce({ id: "admin1", role: "ADMIN" });

    const result = await ensureAdminAccount(prisma, input);

    expect(result).toEqual({ id: "admin1", outcome: "exists" });
    expect(user.create).not.toHaveBeenCalled();
    expect(user.findUnique).toHaveBeenCalledTimes(1);
  });

  it("refuses to promote a non-admin account with an actionable, secret-free error", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValue({ id: "user1", role: "CUSTOMER" });

    const error = await ensureAdminAccount(prisma, input).catch((caught) => caught);

    expect(error).toBeInstanceOf(AdminBootstrapConflictError);
    const message = (error as Error).message;
    expect(message).toMatch(/non-admin/i);
    expect(message).toMatch(/refusing to promote/i);
    expect(message).not.toContain(input.password);
    expect(message).not.toContain(input.email.trim());
    expect(message).not.toContain(normalizedEmail);
    expect(user.create).not.toHaveBeenCalled();
  });

  it("re-reads after a unique-email race and accepts an existing ADMIN", async () => {
    const { prisma, user } = store();
    user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "admin2", role: "ADMIN" });
    user.create.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));

    const result = await ensureAdminAccount(prisma, input);

    expect(result).toEqual({ id: "admin2", outcome: "exists" });
    expect(user.findUnique).toHaveBeenCalledTimes(2);
  });

  it("fails safely when a unique-email race resolves to a non-admin", async () => {
    const { prisma, user } = store();
    user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "user2", role: "SELLER" });
    user.create.mockRejectedValueOnce({ code: "P2002" });

    await expect(ensureAdminAccount(prisma, input)).rejects.toBeInstanceOf(
      AdminBootstrapConflictError,
    );
  });

  it("fails safely when a race leaves no readable account", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    user.create.mockRejectedValueOnce({ code: "P2002" });

    await expect(ensureAdminAccount(prisma, input)).rejects.toThrow(
      /retry the deployment/i,
    );
  });

  it("propagates non-unique database errors instead of swallowing them", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce(null);
    user.create.mockRejectedValueOnce(new Error("database unavailable"));

    await expect(ensureAdminAccount(prisma, input)).rejects.toThrow(
      "database unavailable",
    );
  });
});
