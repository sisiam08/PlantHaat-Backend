import { jest } from "@jest/globals";

import type { PrismaService } from "../../prisma/prisma.service";
import { DeliveryService } from "./delivery.service";
import type { SellerContextService } from "./seller-context.service";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function createService(shop: Record<string, unknown>) {
  const prisma = {
    shopDeliveryZone: { findMany: mockFn(), findFirst: mockFn() },
  };
  prisma.shopDeliveryZone.findMany.mockResolvedValue([
    {
      id: "z1",
      condition: "INSIDE_DHAKA",
      charge: "60",
      freeDeliveryAbove: null,
      estimatedDaysMin: 1,
      estimatedDaysMax: 3,
      // Stale legacy value; it must not win over the shop fields.
      paymentMode: "COD_AND_ADVANCE",
      freeDeliveryEnabled: false,
      isActive: true,
    },
  ]);
  prisma.shopDeliveryZone.findFirst.mockResolvedValue(null);
  const requireShop = mockFn();
  requireShop.mockResolvedValue({ shop });
  const sellerContext = { requireShop } as unknown as SellerContextService;
  return new DeliveryService(prisma as unknown as PrismaService, sellerContext);
}

describe("DeliveryService.listConditions", () => {
  it("reports the shop-level COD-only mode, not the stale condition row", async () => {
    const service = createService({ id: "s1", acceptsCod: true, acceptsAdvance: false });
    const conditions = await service.listConditions("u1");
    expect(conditions.every((row) => row.paymentMode === "COD_ONLY")).toBe(true);
  });

  it("reports advance-only when the shop no longer accepts COD", async () => {
    const service = createService({ id: "s1", acceptsCod: false, acceptsAdvance: true });
    const conditions = await service.listConditions("u1");
    expect(conditions.every((row) => row.paymentMode === "ADVANCE_ONLY")).toBe(true);
  });

  it("reports no mode when a legacy shop accepts neither method", async () => {
    const service = createService({ id: "s1", acceptsCod: false, acceptsAdvance: false });
    const conditions = await service.listConditions("u1");
    expect(conditions.every((row) => row.paymentMode === null)).toBe(true);
  });
});
