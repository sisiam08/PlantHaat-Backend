import { jest } from "@jest/globals";
import type { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "./settings.service";

function fakePrisma() {
  const rows = new Map<string, unknown>();
  const history: Array<Record<string, unknown>> = [];
  const tx = {
    $executeRaw: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => {
      const entry = [...rows.entries()][0];
      return entry ? [{ value: entry[1] }] : [];
    }),
    systemSetting: {
      findMany: jest.fn(async () => [...rows.entries()].map(([key, value]) => ({ key, value }))),
      update: jest.fn(async ({ where, data }) => {
        rows.set(where.key, data.value);
        return { key: where.key, value: data.value };
      }),
    },
    systemSettingHistory: { create: jest.fn(async ({ data }) => history.push(data)) },
  };
  const prisma = {
    systemSetting: {
      findMany: jest.fn(async () => [...rows.entries()].map(([key, value]) => ({ key, value }))),
    },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<void>) => fn(tx)),
  } as unknown as PrismaService;
  return { prisma, rows, history, tx };
}

describe("SettingsService", () => {
  it("falls back to registry defaults", async () => {
    const { prisma } = fakePrisma();
    const service = new SettingsService(prisma);
    await expect(service.get<boolean>("payment.advance.enabled")).resolves.toBe(false);
    await expect(service.getNumber("commission.default")).resolves.toBe(10);
  });

  it("ignores retired review-window rows without deleting them", async () => {
    const { prisma, rows } = fakePrisma();
    rows.set("review.windowDays", 60);
    const service = new SettingsService(prisma);
    await expect(service.get("review.windowDays")).resolves.toBeUndefined();
    await expect(service.getAll()).resolves.not.toHaveProperty("review.windowDays");
    expect(rows.get("review.windowDays")).toBe(60);
  });

  it("invalidates cache after write and returns the new value", async () => {
    const { prisma } = fakePrisma();
    const service = new SettingsService(prisma);
    await service.getNumber("commission.default");
    await service.update({ "commission.default": 12 }, "admin-1");
    await expect(service.getNumber("commission.default")).resolves.toBe(12);
  });

  it("writes one history row per change in the same transaction", async () => {
    const { prisma, history, tx } = fakePrisma();
    const service = new SettingsService(prisma);
    await service.update({ "commission.default": 12 }, "admin-1", { reason: "test" });
    expect(tx.systemSettingHistory.create).toHaveBeenCalledTimes(1);
    expect(history[0]).toMatchObject({ key: "commission.default", newValue: 12, reason: "test" });
  });

  it("leaves no history when the write transaction fails", async () => {
    const { prisma, history, tx } = fakePrisma();
    tx.systemSettingHistory.create.mockImplementationOnce(async () => {
      throw new Error("write failed");
    });
    const service = new SettingsService(prisma);
    await expect(service.update({ "commission.default": 15 }, "admin-1")).rejects.toThrow(/write failed/);
    expect(history).toHaveLength(0);
  });

  it("rejects both payment methods disabled", async () => {
    const { prisma } = fakePrisma();
    const service = new SettingsService(prisma);
    await expect(
      service.update({ "payment.cod.enabled": false, "payment.advance.enabled": false }, "admin-1"),
    ).rejects.toThrow(/Some settings are invalid/);
  });
});
