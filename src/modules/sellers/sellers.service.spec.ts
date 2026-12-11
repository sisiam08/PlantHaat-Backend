import { jest } from "@jest/globals";

import { AppException } from "../../common/errors/app.exception";
import type { AppConfigService } from "../../config/app-config.service";
import type { PrismaService } from "../../prisma/prisma.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { SettingsService } from "../settings/settings.service";
import type { UploadsService } from "../uploads/uploads.service";
import { SellerContextService } from "./seller-context.service";
import { SellersService } from "./sellers.service";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function draftProfile(overrides: Record<string, unknown> = {}) {
  return {
    id: "sp1",
    userId: "u1",
    sellerType: "NURSERY",
    businessName: "Customer",
    contactPhone: "",
    businessAddress: "",
    status: "DRAFT",
    rejectionReason: null,
    tradeLicenseNo: null,
    payoutAcknowledgedAt: null,
    submittedAt: null,
    reviewedAt: null,
    verifiedAt: null,
    shops: [],
    documents: [],
    ...overrides,
  };
}

function setup() {
  const prisma = {
    user: {
      findUnique: mockFn(),
      update: mockFn(),
    },
    sellerProfile: {
      findUnique: mockFn(),
      create: mockFn(),
      update: mockFn(),
    },
    sellerPayoutAccount: {
      findFirst: mockFn(),
      create: mockFn(),
      delete: mockFn(),
      updateMany: mockFn(),
    },
  } as unknown as PrismaService;
  const context = {
    requireProfile: mockFn(),
  } as unknown as SellerContextService;
  const service = new SellersService(
    prisma,
    {} as AppConfigService,
    context,
    { createForAdmins: mockFn() } as unknown as NotificationsService,
    {} as UploadsService,
    {} as SettingsService,
  );
  return { service, prisma, context };
}

describe("SellersService.startApplication", () => {
  it("creates one draft seller profile for an existing customer account", async () => {
    const { service, prisma, context } = setup();
    (prisma.user.findUnique as unknown as MockFn)
      .mockResolvedValueOnce({
        id: "u1",
        name: "Customer",
        email: "customer@example.com",
        phone: "01712345678",
        role: "CUSTOMER",
      })
      .mockResolvedValueOnce({
        name: "Customer",
        email: "customer@example.com",
        emailVerifiedAt: new Date(),
      });
    (prisma.sellerProfile.findUnique as unknown as MockFn).mockResolvedValueOnce(null);
    (prisma.sellerProfile.create as unknown as MockFn).mockResolvedValue({});
    (context.requireProfile as unknown as MockFn).mockResolvedValue(draftProfile());

    const result = await service.startApplication("u1");

    expect(result.status).toBe("DRAFT");
    expect(prisma.sellerProfile.create).toHaveBeenCalledWith({
      data: {
        userId: "u1",
        businessName: "Customer",
        contactPhone: "01712345678",
        sellerType: "NURSERY",
        businessAddress: "",
        status: "DRAFT",
      },
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("returns the existing profile without creating another application", async () => {
    const { service, prisma, context } = setup();
    (prisma.user.findUnique as unknown as MockFn)
      .mockResolvedValueOnce({
        id: "u1",
        name: "Customer",
        email: "c@example.com",
        phone: null,
        role: "CUSTOMER",
      })
      .mockResolvedValueOnce({
        name: "Customer",
        email: "c@example.com",
        emailVerifiedAt: new Date(),
      });
    (prisma.sellerProfile.findUnique as unknown as MockFn).mockResolvedValueOnce({ id: "sp1" });
    (context.requireProfile as unknown as MockFn).mockResolvedValue(draftProfile());

    const result = await service.startApplication("u1");

    expect(result.id).toBe("sp1");
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
  });

  it("does not let an admin start a seller application", async () => {
    const { service, prisma } = setup();
    (prisma.user.findUnique as unknown as MockFn).mockResolvedValueOnce({
      id: "a1",
      name: "Admin",
      email: "admin@example.com",
      phone: null,
      role: "ADMIN",
    });

    await expect(service.startApplication("a1")).rejects.toMatchObject<Partial<AppException>>({
      code: "FORBIDDEN_ROLE",
    });
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
  });
});

describe("SellersService onboarding lifecycle locks", () => {
  it.each(["PENDING", "APPROVED", "SUSPENDED"])(
    "rejects onboarding edits while the application is %s",
    async (status) => {
      const { service, prisma, context } = setup();
      (prisma.user.findUnique as unknown as MockFn).mockResolvedValueOnce({
        emailVerifiedAt: new Date(),
      });
      (context.requireProfile as unknown as MockFn).mockResolvedValue(
        draftProfile({ status }),
      );

      await expect(service.updateApplication("u1", {})).rejects.toMatchObject<
        Partial<AppException>
      >({ code: "CONFLICT" });
      expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
    },
  );

  it("rejects personal-step edits while pending review", async () => {
    const { service, prisma, context } = setup();
    (prisma.user.findUnique as unknown as MockFn).mockResolvedValueOnce({
      emailVerifiedAt: new Date(),
    });
    (context.requireProfile as unknown as MockFn).mockResolvedValue(
      draftProfile({ status: "PENDING" }),
    );

    await expect(
      service.updatePersonal("u1", { contactPhone: "01712345678" }),
    ).rejects.toMatchObject<Partial<AppException>>({ code: "CONFLICT" });
  });
});

describe("SellersService payout account lifecycle", () => {
  const payoutInput = {
    method: "BKASH",
    accountName: "Shop",
    accountNumber: "01712345678",
  } as never;

  it.each(["PENDING", "SUSPENDED"])(
    "blocks creating a payout account while the application is %s",
    async (status) => {
      const { service, prisma, context } = setup();
      (prisma.user.findUnique as unknown as MockFn).mockResolvedValueOnce({
        emailVerifiedAt: new Date(),
      });
      (context.requireProfile as unknown as MockFn).mockResolvedValue(
        draftProfile({ status }),
      );

      await expect(
        service.createPayoutAccount("u1", payoutInput),
      ).rejects.toMatchObject<Partial<AppException>>({ code: "CONFLICT" });
      expect(prisma.sellerPayoutAccount.create).not.toHaveBeenCalled();
    },
  );

  it.each(["PENDING", "SUSPENDED"])(
    "blocks removing a payout account while the application is %s",
    async (status) => {
      const { service, prisma, context } = setup();
      (prisma.user.findUnique as unknown as MockFn).mockResolvedValueOnce({
        emailVerifiedAt: new Date(),
      });
      (context.requireProfile as unknown as MockFn).mockResolvedValue(
        draftProfile({ status }),
      );

      await expect(service.removePayoutAccount("u1", "pa1")).rejects.toMatchObject<
        Partial<AppException>
      >({ code: "CONFLICT" });
      expect(prisma.sellerPayoutAccount.delete).not.toHaveBeenCalled();
    },
  );

  it.each(["DRAFT", "REJECTED", "APPROVED"])(
    "lets a %s applicant manage existing payout accounts",
    async (status) => {
      const { service, prisma, context } = setup();
      (prisma.user.findUnique as unknown as MockFn).mockResolvedValueOnce({
        emailVerifiedAt: new Date(),
      });
      (context.requireProfile as unknown as MockFn).mockResolvedValue(
        draftProfile({ status }),
      );
      (prisma.sellerPayoutAccount.findFirst as unknown as MockFn).mockResolvedValueOnce({
        id: "pa1",
      });
      (prisma.sellerPayoutAccount.delete as unknown as MockFn).mockResolvedValueOnce({});

      await service.removePayoutAccount("u1", "pa1");

      expect(prisma.sellerPayoutAccount.delete).toHaveBeenCalledWith({
        where: { id: "pa1" },
      });
    },
  );
});
