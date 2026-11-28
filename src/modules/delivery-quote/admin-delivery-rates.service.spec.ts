import { jest } from "@jest/globals";

import { AdminDeliveryRatesService } from "./admin-delivery-rates.service";

const mockFn = () => jest.fn<(...args: unknown[]) => Promise<unknown>>();
const dec = (value: number) => ({ toString: () => String(value) });

function build() {
  const prisma = {
    courierQuoteCache: {
      findMany: mockFn().mockResolvedValue([
        {
          fromSteadfastId: 1,
          toSteadfastId: 2,
          weightStep: dec(0.5),
          charge: dec(65),
          lane: "inside_dhaka",
          base: dec(50),
          weightExtra: dec(15),
          source: "LIVE",
          fetchedAt: new Date("2026-11-20T10:00:00.000Z"),
          isOverride: false,
        },
      ]),
      count: mockFn().mockResolvedValue(0),
    },
    steadfastLocation: { findMany: mockFn().mockResolvedValue([{ id: 1 }, { id: 2 }]) },
    deliveryQuoteRefreshJob: {
      findFirst: mockFn().mockResolvedValue({ id: "job-1", status: "PENDING" }),
      updateMany: mockFn().mockResolvedValue({ count: 1 }),
      update: mockFn().mockResolvedValue({}),
    },
  };
  const settings = {
    getBoolean: mockFn().mockResolvedValue(true),
    getNumber: mockFn().mockResolvedValue(24),
  };
  const quotes = {
    pinCacheAsOverrides: mockFn().mockResolvedValue(1),
    upsertOverride: mockFn().mockResolvedValue({}),
    refreshCacheRow: mockFn().mockResolvedValue("fetched"),
  };
  const service = new AdminDeliveryRatesService(
    prisma as never,
    settings as never,
    quotes as never,
  );
  return { service, prisma, quotes };
}

describe("AdminDeliveryRatesService cache durability", () => {
  it("exports live cache rows with the cache CSV shape", async () => {
    const { service } = build();
    const csv = await service.exportCacheCsv();
    expect(csv.split("\n")[0]).toBe(
      "from,to,weightStep,charge,lane,base,weight_extra,source,fetchedAt",
    );
    expect(csv).toContain("1,2,0.5,65,inside_dhaka,50,15,LIVE,2026-11-20T10:00:00.000Z");
  });

  it("dry-runs and imports a cache CSV row as an override", async () => {
    const { service, quotes } = build();
    const csv =
      "from,to,weightStep,charge,lane,base,weight_extra,source,fetchedAt\n" +
      '1,2,0.5,65,inside_dhaka,50,15,LIVE,"2026-11-20T10:00:00.000Z"';
    const preview = await service.importOverridesCsv(csv, true);
    expect(preview).toMatchObject({ dryRun: true, valid: 1, errors: [] });
    expect(quotes.upsertOverride).not.toHaveBeenCalled();
    const applied = await service.importOverridesCsv(csv, false);
    expect(applied.imported).toBe(1);
    expect(quotes.upsertOverride).toHaveBeenCalledWith(
      expect.objectContaining({ fromSteadfastId: 1, toSteadfastId: 2, charge: 65 }),
    );
  });

  it("pins cache rows through the quote service", async () => {
    const { service } = build();
    await expect(service.pinCacheAsOverrides()).resolves.toEqual({ count: 1 });
  });

  it("processes a durable stale-rate job", async () => {
    const { service, prisma } = build();
    await service.processRefreshJobs();
    expect(prisma.deliveryQuoteRefreshJob.update).toHaveBeenLastCalledWith({
      where: { id: "job-1" },
      data: expect.objectContaining({ status: "DONE", fetched: 1 }),
    });
  });
});
