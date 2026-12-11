import { jest } from "@jest/globals";
import type { EventEmitter2 } from "@nestjs/event-emitter";

import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { PrismaService } from "../../prisma/prisma.service";
import type { AuditService } from "../audit/audit.service";
import type { OrdersService } from "../orders/orders.service";
import type { StorageService } from "../uploads/storage/storage.types";
import { AdminSellersService } from "./admin-sellers.service";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

const actor = { id: "admin1", role: "ADMIN", email: "admin@example.com" } as AuthenticatedUser;
const meta = { ipAddress: "127.0.0.1", userAgent: "test" };

function setup() {
  const prisma = {
    sellerProfile: { findUnique: mockFn(), update: mockFn() },
    shop: { updateMany: mockFn() },
    user: { update: mockFn() },
    shopOrder: { count: mockFn().mockResolvedValue(0) },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  } as unknown as PrismaService;
  const audit = { record: mockFn() } as unknown as AuditService;
  const events = { emit: jest.fn() } as unknown as EventEmitter2;
  const orders = {} as OrdersService;
  const storage = {} as StorageService;
  const service = new AdminSellersService(prisma, audit, events, orders, storage);
  return { service, prisma };
}

describe("AdminSellersService approval", () => {
  it("upgrades the existing customer account to the SELLER role on approval", async () => {
    const { service, prisma } = setup();
    (prisma.sellerProfile.findUnique as unknown as MockFn)
      .mockResolvedValueOnce({
        id: "sp1",
        userId: "u1",
        status: "PENDING",
        businessName: "Shop",
        user: { role: "CUSTOMER" },
      })
      .mockResolvedValueOnce({ id: "sp1", userId: "u1", status: "APPROVED", shops: [] });
    (prisma.sellerProfile.update as unknown as MockFn).mockResolvedValue({});
    (prisma.shop.updateMany as unknown as MockFn).mockResolvedValue({ count: 1 });
    (prisma.user.update as unknown as MockFn).mockResolvedValue({});
    (prisma.shopOrder.count as unknown as MockFn).mockResolvedValue(0);

    await service.approve("sp1", actor, meta);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { role: "SELLER" },
    });
  });

  it("never demotes an administrator who owns a seller profile", async () => {
    const { service, prisma } = setup();
    (prisma.sellerProfile.findUnique as unknown as MockFn)
      .mockResolvedValueOnce({
        id: "sp2",
        userId: "u2",
        status: "PENDING",
        businessName: "Admin Shop",
        user: { role: "ADMIN" },
      })
      .mockResolvedValueOnce({ id: "sp2", userId: "u2", status: "APPROVED", shops: [] });
    (prisma.sellerProfile.update as unknown as MockFn).mockResolvedValue({});
    (prisma.shop.updateMany as unknown as MockFn).mockResolvedValue({ count: 1 });
    (prisma.shopOrder.count as unknown as MockFn).mockResolvedValue(0);

    await service.approve("sp2", actor, meta);

    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
