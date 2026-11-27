import { jest } from "@jest/globals";

import { Prisma } from "../../generated/prisma/client";
import { DeliveryVarianceService } from "./delivery-variance.service";

const mockFn = () => jest.fn<(...args: unknown[]) => Promise<unknown>>();
const dec = (value: number) => new Prisma.Decimal(value);

function serviceWith(rows: unknown[], settings: Record<string, number> = {}) {
  const prisma = {
    shopOrder: { findMany: mockFn().mockResolvedValue(rows) },
    deliveryVarianceAlert: {
      findUnique: mockFn().mockResolvedValue(null),
      upsert: mockFn().mockResolvedValue({}),
    },
  };
  const settingsService = {
    getNumber: mockFn().mockImplementation(async (key) => settings[key as string] ?? 0),
  };
  const notifications = { createForAdmins: mockFn().mockResolvedValue(undefined) };
  const service = new DeliveryVarianceService(
    prisma as never,
    settingsService as never,
    notifications as never,
  );
  return { service, prisma, notifications };
}

function row(input: {
  id: string;
  quoted: number;
  actual: number;
  lane?: string;
  free?: boolean;
}) {
  return {
    id: input.id,
    shopOrderNumber: `SO-${input.id}`,
    shopId: "shop-1",
    deliveredAt: new Date("2026-11-20T10:00:00.000Z"),
    courierLane: input.lane ?? "inside_dhaka",
    quoteSource: "FALLBACK",
    courierCharge: dec(input.quoted),
    sellerExtraCharge: dec(0),
    parcelWeightKg: dec(0.5),
    courierDeliveryCharge: dec(input.actual),
    deliveryCharge: dec(input.free ? 0 : input.quoted),
    freeDeliveryApplied: input.free ?? false,
    shop: {
      name: "Shop",
      pickupDistrict: { name: "Dhaka", steadfastLocationId: 1 },
      pickupThana: { name: "Mirpur", dhakaZone: "CITY", steadfastPoliceStationId: 1 },
    },
    order: {
      shippingDistrictId: 1,
      shippingDistrictName: "Dhaka",
      shippingThanaName: "Mirpur",
      shippingDistrict: { steadfastLocationId: 1 },
    },
  };
}

describe("DeliveryVarianceService", () => {
  it("computes difference, free-delivery labels and lane summary", async () => {
    const { service } = serviceWith([
      row({ id: "1", quoted: 65, actual: 80 }),
      row({ id: "2", quoted: 65, actual: 70, free: true }),
    ]);
    const report = await service.report({});
    expect(report.rows).toHaveLength(2);
    expect(report.rows[0]).toMatchObject({
      difference: "15.00",
      aboveQuote: true,
      freeDeliveryApplied: false,
    });
    expect(report.rows[1]).toMatchObject({
      difference: "5.00",
      freeDeliveryApplied: true,
    });
    expect(report.summary).toMatchObject({
      count: 2,
      shareAboveQuote: 100,
      averageByLane: [
        expect.objectContaining({ lane: "inside_dhaka", averageDifference: "10.00" }),
      ],
    });
  });

  it("raises one admin alert when a lane averages above the threshold", async () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      row({ id: String(index), quoted: 65, actual: 100 }),
    );
    const { service, notifications, prisma } = serviceWith(rows, {
      "delivery.variance.alertAboveBdt": 20,
    });
    await service.alertLanes();
    expect(prisma.deliveryVarianceAlert.upsert).toHaveBeenCalledTimes(1);
    expect(notifications.createForAdmins).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the alert setting is off", async () => {
    const { service, notifications } = serviceWith([], {
      "delivery.variance.alertAboveBdt": 0,
    });
    await service.alertLanes();
    expect(notifications.createForAdmins).not.toHaveBeenCalled();
  });
});

