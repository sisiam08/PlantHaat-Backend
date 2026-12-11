import { jest } from "@jest/globals";
import { Logger } from "@nestjs/common";

import type { AppConfigService } from "../../config/app-config.service";
import type { PrismaService } from "../../prisma/prisma.service";
import { AdminBootstrapService } from "./admin-bootstrap.service";

type Row = { id: string; role: string };

function makePrisma() {
  const rows = new Map<string, Row>();
  const user = {
    findUnique: jest.fn(async (args: unknown) => {
      const { where } = args as { where: { email: string } };
      return rows.get(where.email) ?? null;
    }),
    create: jest.fn(async (args: unknown) => {
      const { data } = args as { data: { email: string; role: string } };
      const id = `admin-${rows.size + 1}`;
      rows.set(data.email, { id, role: data.role });
      return { id };
    }),
  };
  const prisma = {
    $connect: jest.fn(async () => undefined),
    user,
  };
  return { prisma: prisma as unknown as PrismaService, user, rows };
}

function config(isProduction: boolean) {
  return {
    isProduction,
    values: {
      ADMIN_EMAIL: "  Admin@Example.COM ",
      ADMIN_PASSWORD: "Str0ngAdminPass1!",
      ADMIN_NAME: "Owner",
    },
  } as unknown as AppConfigService;
}

describe("AdminBootstrapService", () => {
  it("does nothing outside production", async () => {
    const { prisma } = makePrisma();
    const service = new AdminBootstrapService(prisma, config(false));

    await service.onApplicationBootstrap();

    expect(prisma.$connect).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it("creates once on the first startup and leaves the account unchanged on the second", async () => {
    const { prisma, user } = makePrisma();
    const service = new AdminBootstrapService(prisma, config(true));

    await service.onApplicationBootstrap();

    expect(prisma.$connect).toHaveBeenCalledTimes(1);
    expect(user.create).toHaveBeenCalledTimes(1);
    expect(user.findUnique).toHaveBeenLastCalledWith({
      where: { email: "admin@example.com" },
      select: { id: true, role: true },
    });

    await service.onApplicationBootstrap();

    expect(user.create).toHaveBeenCalledTimes(1);
    expect(user.findUnique).toHaveBeenCalledTimes(2);
  });

  it("fails startup for a non-admin account without logging secrets", async () => {
    const { prisma, user, rows } = makePrisma();
    rows.set("admin@example.com", { id: "user1", role: "CUSTOMER" });
    const logSpy = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

    const service = new AdminBootstrapService(prisma, config(true));
    const error = await service.onApplicationBootstrap().catch((caught) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/non-admin/i);
    expect((error as Error).message).not.toContain("Str0ngAdminPass1!");
    expect(user.create).not.toHaveBeenCalled();
    const logged = logSpy.mock.calls
      .map((call) => call.map(String).join(" "))
      .join("\n");
    expect(logged).not.toContain("Str0ngAdminPass1!");

    logSpy.mockRestore();
  });

  it("never logs the password on a successful bootstrap", async () => {
    const { prisma } = makePrisma();
    const logSpy = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const service = new AdminBootstrapService(prisma, config(true));

    await service.onApplicationBootstrap();

    const logged = logSpy.mock.calls
      .map((call) => call.map(String).join(" "))
      .join("\n");
    expect(logged).toContain("created");
    expect(logged).not.toContain("Str0ngAdminPass1!");

    logSpy.mockRestore();
  });
});
