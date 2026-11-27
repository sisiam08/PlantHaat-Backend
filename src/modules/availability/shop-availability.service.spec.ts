import { jest } from "@jest/globals";

import { Prisma } from "../../generated/prisma/client";
import { ShopAvailabilityService } from "./shop-availability.service";

const mockFn = () => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function serviceWith(options: {
  dues: number;
  limit?: number;
  hide?: boolean;
  graceUntil?: Date | null;
  hidden?: boolean;
  warning?: string | null;
}) {
  const shop = {
    id: "shop-1",
    sellerProfileId: "seller-1",
    duesHidden: options.hidden ?? false,
    duesWarningState: options.warning ?? "OK",
    duesStateUpdatedAt: null,
    duesGraceUntil: options.graceUntil ?? null,
    duesGraceReason: options.graceUntil ? "Admin grace" : null,
    sellerProfile: { userId: "user-1" },
  };
  const prisma = {
    shop: {
      findUnique: mockFn().mockResolvedValue(shop),
      update: mockFn().mockResolvedValue(shop),
    },
    ledgerEntry: {
      aggregate: mockFn().mockResolvedValue({
        _sum: { amount: new Prisma.Decimal(-options.dues) },
      }),
    },
  };
  const settings = {
    getBoolean: mockFn().mockImplementation(async (key) =>
      key === "dues.hideProductsAtLimit" ? (options.hide ?? true) : false,
    ),
    getNumber: mockFn().mockImplementation(async (key) =>
      key === "wallet.codDuesLimit" ? (options.limit ?? 1000) : 80,
    ),
  };
  const notifications = { create: mockFn().mockResolvedValue(undefined) };
  const audit = { record: mockFn().mockResolvedValue(undefined) };
  const service = new ShopAvailabilityService(
    prisma as never,
    settings as never,
    notifications as never,
    audit as never,
  );
  return { service, prisma, notifications, audit };
}

describe("ShopAvailabilityService", () => {
  it("hides a shop when COD dues reach the limit", async () => {
    const { service } = serviceWith({ dues: 1000 });
    await expect(service.stateForShop("shop-1")).resolves.toMatchObject({
      hidden: true,
      reason: "DUES_LIMIT",
      warning: "LIMIT",
      codDues: "1000.00",
    });
  });

  it("keeps a shop visible during an admin grace window", async () => {
    const { service } = serviceWith({
      dues: 1200,
      graceUntil: new Date(Date.now() + 86_400_000),
    });
    await expect(service.stateForShop("shop-1")).resolves.toMatchObject({
      hidden: false,
      reason: null,
      warning: "LIMIT",
      graceUntil: expect.any(String),
    });
  });

  it("warns at the configured share below the limit", async () => {
    const { service } = serviceWith({ dues: 800 });
    await expect(service.stateForShop("shop-1")).resolves.toMatchObject({
      hidden: false,
      warning: "WARN",
    });
  });

  it("does not hide products when the setting is off", async () => {
    const { service } = serviceWith({ dues: 5000, hide: false });
    await expect(service.stateForShop("shop-1")).resolves.toMatchObject({
      hidden: false,
      warning: "LIMIT",
    });
  });

  it("refreshes the shop flag and notifies once on a limit crossing", async () => {
    const { service, prisma, notifications, audit } = serviceWith({ dues: 1000 });
    await service.refreshForShop("shop-1");
    expect(prisma.shop.update).toHaveBeenCalledWith({
      where: { id: "shop-1" },
      data: expect.objectContaining({ duesHidden: true, duesWarningState: "LIMIT" }),
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "shop.dues_visibility" }),
    );
    expect(notifications.create).toHaveBeenCalledTimes(1);
  });
});
