import { jest } from "@jest/globals";

import type { PrismaClient } from "../src/generated/prisma/client";
import { seedAdmin } from "./seed-admin";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function store() {
  const user = { findUnique: mockFn(), create: mockFn() };
  return { prisma: { user } as unknown as PrismaClient, user };
}

const originalEnv = {
  ADMIN_EMAIL: process.env.ADMIN_EMAIL,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ADMIN_NAME: process.env.ADMIN_NAME,
  NODE_ENV: process.env.NODE_ENV,
};

beforeEach(() => {
  process.env.ADMIN_EMAIL = "  Admin@Example.COM ";
  process.env["ADMIN_PASSWORD"] = "Str0ngAdminPass1!";
  process.env.ADMIN_NAME = "Owner";
  delete process.env.NODE_ENV;
});

afterEach(() => {
  for (const key of Object.keys(originalEnv) as (keyof typeof originalEnv)[]) {
    if (originalEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
});

describe("seedAdmin", () => {
  it("creates a missing admin with the normalized email", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce(null);
    user.create.mockResolvedValueOnce({ id: "admin1" });

    await expect(seedAdmin(prisma)).resolves.toBe("admin1");

    expect(user.findUnique).toHaveBeenCalledWith({
      where: { email: "admin@example.com" },
      select: { id: true, role: true },
    });
  });

  it("does not modify or duplicate an existing admin", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce({ id: "admin1", role: "ADMIN" });

    await expect(seedAdmin(prisma)).resolves.toBe("admin1");

    expect(user.create).not.toHaveBeenCalled();
  });

  it("refuses to promote a non-admin account without leaking secrets", async () => {
    const { prisma, user } = store();
    user.findUnique.mockResolvedValueOnce({ id: "user1", role: "CUSTOMER" });

    const error = await seedAdmin(prisma).catch((caught) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/non-admin/i);
    expect((error as Error).message).not.toContain(process.env.ADMIN_PASSWORD);
    expect((error as Error).message).not.toContain("admin@example.com");
    expect(user.create).not.toHaveBeenCalled();
  });

  it("refuses a weak production password without echoing it", async () => {
    process.env.NODE_ENV = "production";
    process.env["ADMIN_PASSWORD"] = "password12345";
    const { prisma, user } = store();

    const error = await seedAdmin(prisma).catch((caught) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/weak ADMIN_PASSWORD/i);
    expect((error as Error).message).not.toContain("password12345");
    expect(user.findUnique).not.toHaveBeenCalled();
    expect(user.create).not.toHaveBeenCalled();
  });

  it("reports a missing environment key by name only", async () => {
    delete process.env.ADMIN_EMAIL;
    const { prisma, user } = store();

    await expect(seedAdmin(prisma)).rejects.toThrow(/ADMIN_EMAIL is required/);
    expect(user.findUnique).not.toHaveBeenCalled();
  });
});
