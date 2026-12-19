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
    sellerProfile: {
      findFirst: mockFn(),
      findMany: mockFn(),
      count: mockFn(),
      update: mockFn(),
    },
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

describe("AdminSellersService submission visibility", () => {
  it("excludes DRAFT and unsubmitted profiles from the admin list", async () => {
    const { service, prisma } = setup();
    (prisma.sellerProfile.findMany as unknown as MockFn).mockResolvedValueOnce([]);
    (prisma.sellerProfile.count as unknown as MockFn).mockResolvedValueOnce(0);

    await service.list({ page: 1, limit: 20 });

    const args = (prisma.sellerProfile.findMany as unknown as MockFn).mock.calls[0][0] as {
      where: unknown;
    };
    expect(args.where).toMatchObject({
      AND: expect.arrayContaining([
        expect.objectContaining({
          status: { not: "DRAFT" },
          OR: expect.arrayContaining([
            { submittedAt: { not: null } },
            { status: { in: ["APPROVED", "SUSPENDED"] } },
          ]),
        }),
      ]),
    });
  });

  it("hides DRAFT profiles from admin detail and actions", async () => {
    const { service, prisma } = setup();
    (prisma.sellerProfile.findFirst as unknown as MockFn).mockResolvedValueOnce(null);
    await expect(service.get("draft-profile")).rejects.toMatchObject({ code: "NOT_FOUND" });

    (prisma.sellerProfile.findFirst as unknown as MockFn).mockResolvedValueOnce(null);
    await expect(service.approve("draft-profile", actor, meta)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(prisma.sellerProfile.update).not.toHaveBeenCalled();

    const visibility = (
      (prisma.sellerProfile.findFirst as unknown as MockFn).mock.calls.at(-1)?.[0] as {
        where: unknown;
      }
    ).where;
    expect(visibility).toMatchObject({
      AND: expect.arrayContaining([
        { id: "draft-profile" },
        expect.objectContaining({ status: { not: "DRAFT" } }),
      ]),
    });
  });
});

describe("AdminSellersService approval", () => {
  it("upgrades the existing customer account to the SELLER role on approval", async () => {
    const { service, prisma } = setup();
    (prisma.sellerProfile.findFirst as unknown as MockFn)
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
    (prisma.sellerProfile.findFirst as unknown as MockFn)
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
