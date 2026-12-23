import { jest } from "@jest/globals";

import { AppException } from "../../common/errors/app.exception";
import type { AppConfigService } from "../../config/app-config.service";
import type { PrismaService } from "../../prisma/prisma.service";
import type { AuditService } from "../audit/audit.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { SettingsService } from "../settings/settings.service";
import type { UploadsService } from "../uploads/uploads.service";
import { SellerContextService } from "./seller-context.service";
import type { SubmitSellerApplicationDto } from "./dto/submit-seller-application.dto";
import { SellersService } from "./sellers.service";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

const ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

function profile(overrides: Record<string, unknown> = {}) {
  return {
    id: "sp1",
    userId: "u1",
    sellerType: "NURSERY",
    businessName: "Green Valley Nursery",
    contactPhone: "+8801712345678",
    businessAddress: "Mirpur, Dhaka",
    status: "PENDING",
    rejectionReason: null,
    tradeLicenseNo: null,
    payoutAcknowledgedAt: null,
    submittedAt: new Date(),
    reviewedAt: null,
    verifiedAt: null,
    shops: [
      {
        id: "shop1",
        name: "Green Valley Nursery",
        slug: "green-valley-nursery-abcd",
        status: "PENDING",
        phone: "01812345678",
        district: "Sylhet",
        pickupDistrictId: 1,
        pickupThanaId: null,
        address: "Zindabazar, Sylhet",
      },
    ],
    documents: [
      { id: "doc1", sellerProfileId: "sp1", type: "NID_FRONT", fileKey: "front.pdf" },
      { id: "doc2", sellerProfileId: "sp1", type: "NID_BACK", fileKey: "back.pdf" },
    ],
    payoutAccounts: [],
    ...overrides,
  };
}

function validDto(
  overrides: Partial<SubmitSellerApplicationDto> = {},
): SubmitSellerApplicationDto {
  return {
    personal: {
      fullName: "Seller User",
      sellerType: "NURSERY",
      contactPhone: "01712345678",
      businessAddress: "Mirpur, Dhaka",
    },
    shop: {
      shopName: "Green Valley Nursery",
      shopPhone: "01812345678",
      shopDescription: "Seasonal plants grown locally.",
      pickupDistrictId: 1,
      shopAddress: "Zindabazar, Sylhet",
    },
    documents: [
      { type: "NID_FRONT", fileKey: "front.pdf" },
      { type: "NID_BACK", fileKey: "back.pdf" },
    ],
    ...overrides,
  };
}

function setup() {
  const tx: Record<string, unknown> = {
    user: { findUnique: mockFn(), update: mockFn() },
    sellerProfile: { findUnique: mockFn(), create: mockFn(), update: mockFn() },
    district: { findUnique: mockFn() },
    thana: { findFirst: mockFn() },
    shop: { findUnique: mockFn(), create: mockFn(), update: mockFn() },
    sellerDocument: { deleteMany: mockFn(), createMany: mockFn() },
    uploadedAsset: { findFirst: mockFn(), updateMany: mockFn() },
    sellerPayoutAccount: {
      findFirst: mockFn(),
      create: mockFn(),
      delete: mockFn(),
      updateMany: mockFn(),
      deleteMany: mockFn(),
      createMany: mockFn(),
    },
    auditLog: { create: mockFn() },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = { ...tx };
  prisma.$transaction = jest.fn(async (arg: unknown) => {
    if (typeof arg === "function") {
      return (arg as (client: unknown) => Promise<unknown>)(prisma);
    }
    return Promise.all(arg as Promise<unknown>[]);
  });

  const context = {
    requireProfile: mockFn(),
  } as unknown as SellerContextService;
  const notifications = { createForAdmins: mockFn() } as unknown as NotificationsService;
  const uploads = {
    attachAssetsInTransaction: mockFn(),
    deleteByUrl: mockFn(),
  } as unknown as UploadsService;
  const settings = {
    get: jest.fn(async () => ["BKASH", "NAGAD", "ROCKET"]),
  } as unknown as SettingsService;
  const config = {
    dataEncryptionKeyring: { primary: ENCRYPTION_KEY, keys: [ENCRYPTION_KEY] },
  } as unknown as AppConfigService;
  const audit = { record: mockFn().mockResolvedValue(undefined) } as unknown as AuditService;

  const service = new SellersService(
    prisma as PrismaService,
    config,
    context,
    notifications,
    uploads,
    settings,
    audit,
  );
  return { service, prisma, context, notifications, uploads, settings, audit };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockOwnerLookup(prisma: Record<string, any>) {
  prisma.user.findUnique.mockResolvedValue({
    id: "u1",
    role: "CUSTOMER",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
    name: "Seller User",
    email: "seller@example.com",
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockSubmitDependencies(prisma: Record<string, any>) {
  mockOwnerLookup(prisma);
  prisma.sellerProfile.findUnique.mockResolvedValue(null);
  prisma.district.findUnique.mockResolvedValue({ id: 1, name: "Sylhet" });
  prisma.sellerProfile.create.mockResolvedValue({ id: "sp1" });
  prisma.shop.findUnique.mockResolvedValue(null);
  prisma.shop.create.mockResolvedValue({ id: "shop1" });
  prisma.uploadedAsset.findFirst.mockResolvedValue({ id: "ua1" });
  prisma.uploadedAsset.updateMany.mockResolvedValue({ count: 2 });
  prisma.sellerDocument.deleteMany.mockResolvedValue({ count: 0 });
  prisma.sellerDocument.createMany.mockResolvedValue({ count: 2 });
  prisma.sellerPayoutAccount.deleteMany.mockResolvedValue({ count: 0 });
  prisma.sellerPayoutAccount.createMany.mockResolvedValue({ count: 0 });
  prisma.user.update.mockResolvedValue({});
  prisma.sellerProfile.update.mockResolvedValue({});
}

describe("SellersService legacy draft write neutralization", () => {
  const draftWrites: Array<[string, (service: SellersService) => Promise<unknown>]> = [
    ["startApplication", (service) => service.startApplication("u1")],
    ["updateApplication", (service) => service.updateApplication("u1", {})],
    ["updatePersonal", (service) => service.updatePersonal("u1", {})],
    ["updateShopStep", (service) => service.updateShopStep("u1", {})],
    ["acknowledgePayoutStep", (service) => service.acknowledgePayoutStep("u1")],
    ["updateOnboarding", (service) => service.updateOnboarding("u1", {})],
    ["addDocument", (service) => service.addDocument("u1", {} as never)],
    ["removeDocument", (service) => service.removeDocument("u1", "doc1")],
  ];

  it.each(draftWrites)("%s rejects with CONFLICT and writes nothing", async (_name, call) => {
    const { service, prisma } = setup();

    await expect(call(service)).rejects.toMatchObject<Partial<AppException>>({
      code: "CONFLICT",
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
    expect(prisma.sellerDocument.deleteMany).not.toHaveBeenCalled();
  });
});

describe("SellersService.getApplication payout derivation", () => {
  it("treats an optional skipped payout step as pending even if legacy acknowledgement exists", async () => {
    const { service, prisma, context } = setup();
    mockOwnerLookup(prisma);
    (context.requireProfile as unknown as MockFn).mockResolvedValue(
      profile({
        payoutAcknowledgedAt: new Date(),
        payoutAccounts: [],
      }),
    );

    const result = await service.getApplication("u1");

    expect(result.steps.payout).toBe(false);
    expect(result.currentStep).toBe("payout");
  });

  it("treats the payout step as complete only when saved payout account rows exist", async () => {
    const { service, prisma, context } = setup();
    mockOwnerLookup(prisma);
    (context.requireProfile as unknown as MockFn).mockResolvedValue(
      profile({ payoutAcknowledgedAt: null, payoutAccounts: [{ id: "pa1" }] }),
    );

    const result = await service.getApplication("u1");

    expect(result.steps.payout).toBe(true);
    expect(result.currentStep).toBe("review");
  });

  it("requires email verification before later steps", async () => {
    const { service, prisma, context } = setup();
    prisma.user.findUnique.mockResolvedValue({
      name: "Seller User",
      email: "seller@example.com",
      emailVerifiedAt: null,
    });
    (context.requireProfile as unknown as MockFn).mockResolvedValue(profile());

    const result = await service.getApplication("u1");

    expect(result.emailVerified).toBe(false);
    expect(result.currentStep).toBe("email");
  });
});

describe("SellersService.submitApplication atomic validation", () => {
  it("requires both NID front and back documents", async () => {
    const { service, prisma } = setup();

    await expect(
      service.submitApplication(
        "u1",
        validDto({ documents: [{ type: "NID_FRONT", fileKey: "front.pdf" }] }),
      ),
    ).rejects.toMatchObject<Partial<AppException>>({
      code: "SELLER_APPLICATION_INCOMPLETE",
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid payout destination before any write", async () => {
    const { service, prisma } = setup();

    await expect(
      service.submitApplication(
        "u1",
        validDto({
          payoutAccounts: [
            { method: "BKASH", accountName: "Seller", accountNumber: "12345" },
          ],
        }),
      ),
    ).rejects.toMatchObject<Partial<AppException>>({ code: "VALIDATION_FAILED" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("blocks admins from submitting an application", async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({
      id: "a1",
      role: "ADMIN",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    });

    await expect(service.submitApplication("u1", validDto())).rejects.toMatchObject<
      Partial<AppException>
    >({ code: "FORBIDDEN_ROLE" });
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
    expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
  });

  it("blocks unverified accounts from submitting", async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({
      id: "u1",
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerifiedAt: null,
    });

    await expect(service.submitApplication("u1", validDto())).rejects.toMatchObject<
      Partial<AppException>
    >({ code: "EMAIL_NOT_VERIFIED" });
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
  });

  it.each([
    ["PENDING", "SELLER_APPLICATION_ALREADY_SUBMITTED", "sp-pending", "CUSTOMER"],
    ["APPROVED", "CONFLICT", "sp-approved", "SELLER"],
    ["SUSPENDED", "CONFLICT", "sp-suspended", "SELLER"],
  ] as const)(
    "rejects an existing %s application without overwriting it",
    async (status, code, profileId, role) => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({
        id: "u1",
        role,
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
      });
      prisma.sellerProfile.findUnique.mockResolvedValue({
        id: profileId,
        status,
        shops: [],
        documents: [],
      });

      await expect(service.submitApplication("u1", validDto())).rejects.toMatchObject<
        Partial<AppException>
      >({ code });
      expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
      expect(prisma.shop.create).not.toHaveBeenCalled();
      expect(prisma.sellerDocument.deleteMany).not.toHaveBeenCalled();
    },
  );

  it("blocks a SELLER account without a seller profile from creating a second application", async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({
      id: "u1",
      role: "SELLER",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    });
    prisma.sellerProfile.findUnique.mockResolvedValue(null);

    await expect(service.submitApplication("u1", validDto())).rejects.toMatchObject<
      Partial<AppException>
    >({ code: "FORBIDDEN_ROLE" });
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
  });

  it("rejects uploading a document key owned by another account", async () => {
    const { service, prisma, notifications } = setup();
    mockSubmitDependencies(prisma);
    prisma.uploadedAsset.findFirst.mockResolvedValueOnce({ id: "ua1" });
    prisma.uploadedAsset.findFirst.mockResolvedValueOnce(null);

    await expect(service.submitApplication("u1", validDto())).rejects.toMatchObject<
      Partial<AppException>
    >({ code: "VALIDATION_FAILED" });
    expect(prisma.uploadedAsset.findFirst).toHaveBeenCalledWith({
      where: {
        publicId: "back.pdf",
        ownerId: "u1",
        purpose: "seller-document",
        status: "PENDING",
      },
      select: { id: true },
    });
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
    expect(notifications.createForAdmins).not.toHaveBeenCalled();
  });
});

describe("SellersService.submitApplication atomic persistence", () => {
  it("creates the profile, shop, documents and submits in one transaction, then audits and notifies admins", async () => {
    const { service, prisma, context, notifications, uploads, audit } = setup();
    mockSubmitDependencies(prisma);
    (context.requireProfile as unknown as MockFn).mockResolvedValue(profile());
    const events: string[] = [];
    notifications.createForAdmins = jest.fn(async () => {
      events.push("notify");
    }) as never;
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: unknown) => {
      if (typeof arg === "function") {
        return (arg as (client: unknown) => Promise<unknown>)(prisma);
      }
      return Promise.all(arg as Promise<unknown>[]);
    });
    const originalCreate = prisma.sellerProfile.create as MockFn;
    prisma.sellerProfile.create = jest.fn(async (...args: unknown[]) => {
      const result = await originalCreate(...args);
      events.push("profile-created");
      return result;
    }) as unknown as MockFn;

    const result = await service.submitApplication("u1", validDto());

    expect(result.status).toBe("PENDING");
    expect(events).toEqual(["profile-created", "notify"]);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "u1",
        actorRole: "CUSTOMER",
        action: "seller.application.submit",
        entityType: "SellerProfile",
        entityId: "sp1",
        after: expect.objectContaining({ status: "PENDING", resubmission: false }),
      }),
    );
    expect(prisma.sellerProfile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "u1",
        businessName: "Green Valley Nursery",
        contactPhone: "+8801712345678",
        businessAddress: "Mirpur, Dhaka",
        sellerType: "NURSERY",
        status: "PENDING",
        submittedAt: expect.any(Date),
      }),
      select: { id: true },
    });
    expect(prisma.shop.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sellerProfileId: "sp1",
        name: "Green Valley Nursery",
        phone: "01812345678",
        district: "Sylhet",
        pickupDistrictId: 1,
        status: "PENDING",
        slug: expect.stringMatching(/^green-valley-nursery-/),
      }),
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { name: "Seller User" },
    });
    expect(prisma.sellerDocument.createMany).toHaveBeenCalledWith({
      data: [
        { sellerProfileId: "sp1", type: "NID_FRONT", fileKey: "front.pdf" },
        { sellerProfileId: "sp1", type: "NID_BACK", fileKey: "back.pdf" },
      ],
    });
    expect(prisma.sellerPayoutAccount.deleteMany).toHaveBeenCalledWith({
      where: { sellerProfileId: "sp1" },
    });
    expect(prisma.sellerPayoutAccount.createMany).not.toHaveBeenCalled();
    expect(uploads.attachAssetsInTransaction).toHaveBeenCalledWith(prisma, [null, null]);
    expect(notifications.createForAdmins).toHaveBeenCalledWith({
      type: "SYSTEM",
      title: "New seller application",
      body: "Green Valley Nursery submitted a seller application for review.",
      data: { sellerProfileId: "sp1" },
    });
  });

  it("stores validated payout accounts encrypted and masked in the same final submission", async () => {
    const { service, prisma, context } = setup();
    mockSubmitDependencies(prisma);
    (context.requireProfile as unknown as MockFn).mockResolvedValue(
      profile({ payoutAccounts: [{ id: "pa1" }] }),
    );

    await service.submitApplication(
      "u1",
      validDto({
        payoutAccounts: [
          { method: "BKASH", accountName: "Seller", accountNumber: "01712345678", isDefault: true },
          { method: "NAGAD", accountName: "Seller", accountNumber: "01812345678", isDefault: true },
        ],
      }),
    );

    const createArgs = (prisma.sellerPayoutAccount.createMany as unknown as MockFn).mock
      .calls[0][0] as { data: Array<Record<string, unknown>> };
    expect(createArgs.data).toHaveLength(2);
    expect(createArgs.data[0]).toMatchObject({
      sellerProfileId: "sp1",
      method: "BKASH",
      accountName: "Seller",
      accountMasked: "****5678",
      isDefault: false,
    });
    expect(createArgs.data[1]).toMatchObject({
      sellerProfileId: "sp1",
      method: "NAGAD",
      accountMasked: "****5678",
      isDefault: true,
    });
    expect(String(createArgs.data[0].accountNumberEnc)).not.toContain("01712345678");
    expect(String(createArgs.data[1].accountNumberEnc)).not.toContain("01812345678");
  });

  it("reuses a REJECTED application profile and shop on resubmission", async () => {
    const { service, prisma, context, notifications, audit } = setup();
    mockSubmitDependencies(prisma);
    prisma.sellerProfile.findUnique.mockResolvedValue({
      id: "sp-rejected",
      status: "REJECTED",
      shops: [{ id: "shop-old", logoUrl: null, bannerUrl: null }],
      documents: [{ fileKey: "front.pdf" }, { fileKey: "back.pdf" }],
    });
    prisma.sellerProfile.update.mockResolvedValue({});
    prisma.shop.update.mockResolvedValue({});
    (context.requireProfile as unknown as MockFn).mockResolvedValue(
      profile({ id: "sp-rejected" }),
    );

    await service.submitApplication(
      "u1",
      validDto({
        documents: [
          { type: "NID_FRONT", fileKey: "front.pdf" },
          { type: "NID_BACK", fileKey: "back.pdf" },
        ],
      }),
    );

    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
    expect(prisma.sellerProfile.update).toHaveBeenCalledWith({
      where: { id: "sp-rejected" },
      data: expect.objectContaining({ status: "PENDING", rejectionReason: null }),
    });
    expect(prisma.shop.create).not.toHaveBeenCalled();
    expect(prisma.shop.update).toHaveBeenCalledWith({
      where: { id: "shop-old" },
      data: expect.objectContaining({ status: "PENDING", name: "Green Valley Nursery" }),
    });
    // Existing own documents remain valid without a fresh upload.
    expect(prisma.uploadedAsset.findFirst).not.toHaveBeenCalled();
    expect(notifications.createForAdmins).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "seller.application.submit",
        entityId: "sp-rejected",
        before: { status: "REJECTED" },
        after: expect.objectContaining({ status: "PENDING", resubmission: true }),
      }),
    );
  });

  it("does not record a submission audit or notify admins when the transaction fails", async () => {
    const { service, prisma, context, notifications, audit } = setup();
    mockSubmitDependencies(prisma);
    (context.requireProfile as unknown as MockFn).mockResolvedValue(profile());
    (prisma.$transaction as unknown as MockFn).mockRejectedValueOnce(new Error("write failed"));

    await expect(service.submitApplication("u1", validDto())).rejects.toThrow("write failed");
    expect(prisma.sellerProfile.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(notifications.createForAdmins).not.toHaveBeenCalled();
  });

  it("keeps the submitted application committed when the admin notification fails", async () => {
    const { service, prisma, context, notifications } = setup();
    mockSubmitDependencies(prisma);
    (context.requireProfile as unknown as MockFn).mockResolvedValue(profile());
    (notifications.createForAdmins as unknown as MockFn).mockRejectedValue(
      new Error("notification service down"),
    );

    const result = await service.submitApplication("u1", validDto());

    expect(result.status).toBe("PENDING");
    expect(prisma.sellerProfile.create).toHaveBeenCalledTimes(1);
  });
});

describe("SellersService payout account lifecycle", () => {
  const payoutInput = {
    method: "BKASH",
    accountName: "Shop",
    accountNumber: "01712345678",
  } as never;

  it.each(["PENDING", "SUSPENDED", "DRAFT", "REJECTED"])(
    "blocks pre-approval payout account writes while the application is %s",
    async (status) => {
      const { service, prisma, context } = setup();
      mockOwnerLookup(prisma);
      (context.requireProfile as unknown as MockFn).mockResolvedValue(profile({ status }));

      await expect(service.createPayoutAccount("u1", payoutInput)).rejects.toMatchObject<
        Partial<AppException>
      >({ code: "CONFLICT" });
      expect(prisma.sellerPayoutAccount.create).not.toHaveBeenCalled();

      await expect(service.removePayoutAccount("u1", "pa1")).rejects.toMatchObject<
        Partial<AppException>
      >({ code: "CONFLICT" });
      expect(prisma.sellerPayoutAccount.delete).not.toHaveBeenCalled();
    },
  );

  it("lets an approved seller remove a payout account", async () => {
    const { service, prisma, context } = setup();
    mockOwnerLookup(prisma);
    (context.requireProfile as unknown as MockFn).mockResolvedValue(
      profile({ status: "APPROVED" }),
    );
    prisma.sellerPayoutAccount.findFirst.mockResolvedValue({ id: "pa1" });
    prisma.sellerPayoutAccount.delete.mockResolvedValue({});

    await service.removePayoutAccount("u1", "pa1");

    expect(prisma.sellerPayoutAccount.delete).toHaveBeenCalledWith({
      where: { id: "pa1" },
    });
  });
});
