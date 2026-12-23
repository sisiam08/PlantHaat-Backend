import { Injectable, Logger } from "@nestjs/common";

import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { decryptAesGcmWithKeyring, encryptAesGcm } from "../../common/utils/crypto";
import { normalizeBdPhone } from "../../common/utils/phone";
import { payoutDestinationError } from "../../common/validators/payout-destination";
import { AppConfigService } from "../../config/app-config.service";
import type { Prisma } from "../../generated/prisma/client";
import type { SellerDocumentType } from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { UploadsService } from "../uploads/uploads.service";
import { toUniqueSlug } from "../../common/utils/slug";
import { SettingsService } from "../settings/settings.service";
import { AuditService } from "../audit/audit.service";
import { enabledPayoutMethods, isPayoutProvider } from "../../common/payout-methods";
import type { RequestMeta } from "../../common/utils/request-meta";
import { SellerContextService } from "./seller-context.service";
import type { AddDocumentDto } from "./dto/add-document.dto";
import type { CreatePayoutAccountDto } from "./dto/create-payout-account.dto";
import type { SubmitSellerApplicationDto } from "./dto/submit-seller-application.dto";
import type { UpdateApplicationDto } from "./dto/update-application.dto";
import type { UpdateOnboardingDto } from "./dto/update-onboarding.dto";
import type { UpdatePersonalStepDto } from "./dto/update-personal-step.dto";
import type { UpdateShopStepDto } from "./dto/update-shop-step.dto";

@Injectable()
export class SellersService {
  private readonly logger = new Logger(SellersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly sellerContext: SellerContextService,
    private readonly notifications: NotificationsService,
    private readonly uploads: UploadsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Draft onboarding endpoints are intentionally disabled. All onboarding
   * details stay in the client until the single atomic submission so closing
   * the wizard cannot leave resumable server progress.
   */
  startApplication(_userId: string): Promise<never> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  async getApplication(userId: string) {
    const profile = await this.sellerContext.requireProfile(userId);
    const applicant = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true, emailVerifiedAt: true },
    });
    const shop = profile.shops[0];
    const documentTypes = new Set(profile.documents.map((document) => document.type));
    const personalComplete =
      Boolean(profile.contactPhone.trim()) && Boolean(profile.businessAddress.trim());
    const shopComplete = Boolean(
      shop?.name.trim() &&
        shop.phone?.trim() &&
        shop.address?.trim() &&
        (shop.pickupDistrictId || shop.district) &&
        (shop.district !== "Dhaka" || shop.pickupThanaId),
    );
    const documentsComplete =
      documentTypes.has("NID_FRONT") && documentTypes.has("NID_BACK");
    // Payout accounts are optional, but a saved account is the only thing
    // that makes the step complete. A skipped step stays pending.
    const payoutComplete = profile.payoutAccounts.length > 0;
    const steps = {
      personal: personalComplete,
      shop: shopComplete,
      documents: documentsComplete,
      payout: payoutComplete,
    };
    const emailVerified = Boolean(applicant?.emailVerifiedAt);
    const currentStep = !emailVerified
      ? "email"
      : !personalComplete
        ? "personal"
        : !shopComplete
          ? "shop"
          : !documentsComplete
            ? "documents"
            : !payoutComplete
              ? "payout"
              : "review";
    return {
      id: profile.id,
      sellerType: profile.sellerType,
      businessName: profile.businessName,
      fullName: applicant?.name ?? profile.businessName,
      email: applicant?.email ?? null,
      emailVerified,
      personalPhone: profile.contactPhone,
      personalAddress: profile.businessAddress,
      contactPhone: profile.contactPhone,
      tradeLicenseNo: profile.tradeLicenseNo,
      businessAddress: profile.businessAddress,
      status: profile.status,
      rejectionReason: profile.rejectionReason,
      payoutAcknowledgedAt: profile.payoutAcknowledgedAt,
      submittedAt: profile.submittedAt,
      reviewedAt: profile.reviewedAt,
      verifiedAt: profile.verifiedAt,
      documents: profile.documents,
      steps,
      currentStep,
      shop: shop
        ? {
            id: shop.id,
            name: shop.name,
            slug: shop.slug,
            status: shop.status,
            phone: shop.phone,
            district: shop.district,
            pickupDistrictId: shop.pickupDistrictId,
            pickupThanaId: shop.pickupThanaId,
            address: shop.address,
          }
        : null,
    };
  }

  updateApplication(_userId: string, _dto: UpdateApplicationDto): Promise<never> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  updatePersonal(_userId: string, _dto: UpdatePersonalStepDto): Promise<never> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  updateShopStep(_userId: string, _dto: UpdateShopStepDto): Promise<never> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  acknowledgePayoutStep(_userId: string): Promise<never> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  updateOnboarding(_userId: string, _dto: UpdateOnboardingDto): Promise<never> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  addDocument(_userId: string, _dto: AddDocumentDto): Promise<never> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  removeDocument(_userId: string, _documentId: string): Promise<void> {
    return Promise.reject(this.draftOnboardingDisabled());
  }

  async submitApplication(
    userId: string,
    dto: SubmitSellerApplicationDto,
    meta: RequestMeta = {},
  ) {
    const fullName = dto.personal.fullName.trim();
    if (fullName.length < 2) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Full name must be at least 2 characters",
        { fullName: "Full name must be at least 2 characters" },
      );
    }
    const contactPhone = this.normalizePhone(dto.personal.contactPhone);
    const businessAddress = dto.personal.businessAddress.trim();
    if (!businessAddress) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Business address is required",
        { businessAddress: "Business address is required" },
      );
    }
    const tradeLicenseNo = dto.personal.tradeLicenseNo?.trim() || null;

    const shopName = dto.shop.shopName.trim();
    if (shopName.length < 2) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Shop name must be at least 2 characters",
        { shopName: "Shop name must be at least 2 characters" },
      );
    }
    const shopPhone = dto.shop.shopPhone.trim();
    if (!shopPhone) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Shop phone is required",
        { shopPhone: "Shop phone is required" },
      );
    }
    const shopAddress = dto.shop.shopAddress.trim();
    if (!shopAddress) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Shop address is required",
        { shopAddress: "Shop address is required" },
      );
    }
    const shopDescription = dto.shop.shopDescription?.trim() || null;
    const logoUrl = dto.shop.logoUrl?.trim() || null;
    const bannerUrl = dto.shop.bannerUrl?.trim() || null;

    const documentMap = new Map<SellerDocumentType, string>();
    for (const document of dto.documents) {
      const fileKey = document.fileKey.trim();
      if (!fileKey) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "Document file key is required",
        );
      }
      documentMap.set(document.type, fileKey);
    }
    if (!documentMap.has("NID_FRONT") || !documentMap.has("NID_BACK")) {
      const missing: string[] = [];
      if (!documentMap.has("NID_FRONT")) missing.push("documents.nidFront");
      if (!documentMap.has("NID_BACK")) missing.push("documents.nidBack");
      throw AppException.unprocessable(
        ErrorCode.SELLER_APPLICATION_INCOMPLETE,
        "NID front and back documents are required",
        missing,
      );
    }

    const payoutInputs = dto.payoutAccounts ?? [];
    const allowedMethods =
      payoutInputs.length > 0 ? enabledPayoutMethods(await this.settings.get("payout.methods")) : [];
    const payoutRows: {
      method: (typeof payoutInputs)[number]["method"];
      accountName: string;
      accountNumberEnc: string;
      accountMasked: string;
      isDefault: boolean;
    }[] = [];
    for (const input of payoutInputs) {
      const accountName = input.accountName.trim();
      if (!accountName) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "Account name is required",
          { accountName: "Account name is required" },
        );
      }
      const invalid = payoutDestinationError(input.method, input.accountNumber);
      if (invalid) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, invalid, {
          accountNumber: invalid,
        });
      }
      if (!isPayoutProvider(input.method) || !allowedMethods.includes(input.method)) {
        throw AppException.unprocessable(
          ErrorCode.PAYOUT_METHOD_NOT_ALLOWED,
          "This payout method is not enabled",
        );
      }
      let normalized: string;
      try {
        normalized =
          input.method === "ROCKET"
            ? input.accountNumber.trim()
            : normalizeBdPhone(input.accountNumber);
      } catch {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Invalid payout account number", {
          accountNumber: "Invalid payout account number",
        });
      }
      const row = {
        method: input.method,
        accountName,
        accountNumberEnc: encryptAesGcm(normalized, this.config.dataEncryptionKeyring.primary),
        accountMasked: maskAccountNumber(normalized),
        isDefault: input.isDefault === true,
      };
      if (row.isDefault) {
        for (const previous of payoutRows) {
          previous.isDefault = false;
        }
      }
      payoutRows.push(row);
    }

    const submitted = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, status: true, emailVerifiedAt: true },
      });
      if (!user) {
        throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, "Authentication required");
      }
      if (user.role === "ADMIN") {
        throw AppException.forbidden(
          ErrorCode.FORBIDDEN_ROLE,
          "Admin accounts cannot apply to become sellers",
        );
      }
      if (user.status !== "ACTIVE") {
        throw AppException.forbidden(ErrorCode.ACCOUNT_SUSPENDED, "Account is suspended");
      }
      if (!user.emailVerifiedAt) {
        throw AppException.forbidden(
          ErrorCode.EMAIL_NOT_VERIFIED,
          "Verify your email before submitting your seller application",
        );
      }

      const existingProfile = await tx.sellerProfile.findUnique({
        where: { userId },
        include: {
          shops: { orderBy: { createdAt: "asc" } },
          documents: { select: { fileKey: true } },
        },
      });
      if (existingProfile?.status === "PENDING") {
        throw AppException.conflict(
          ErrorCode.SELLER_APPLICATION_ALREADY_SUBMITTED,
          "Your application is already under review",
        );
      }
      if (existingProfile?.status === "APPROVED") {
        throw AppException.conflict(
          ErrorCode.CONFLICT,
          "Your seller account is already approved",
        );
      }
      if (existingProfile?.status === "SUSPENDED") {
        throw AppException.conflict(
          ErrorCode.CONFLICT,
          "Your seller account is suspended and cannot submit an application",
        );
      }
      if (!existingProfile && user.role === "SELLER") {
        throw AppException.forbidden(
          ErrorCode.FORBIDDEN_ROLE,
          "Seller accounts cannot create a new seller application",
        );
      }

      const district = await tx.district.findUnique({
        where: { id: dto.shop.pickupDistrictId },
        select: { id: true, name: true },
      });
      if (!district) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Unknown pickup district");
      }
      const pickupThanaId = dto.shop.pickupThanaId ?? null;
      if (pickupThanaId) {
        const thana = await tx.thana.findFirst({
          where: { id: pickupThanaId, districtId: district.id, isActive: true },
          select: { id: true },
        });
        if (!thana) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            "The pickup thana does not belong to the pickup district",
          );
        }
      }
      if (district.name === "Dhaka" && !pickupThanaId) {
        throw AppException.badRequest(
          ErrorCode.ADDRESS_THANA_REQUIRED,
          "Choose a pickup thana for a Dhaka shop",
        );
      }

      const existingFileKeys = new Set(
        existingProfile?.documents.map((document) => document.fileKey) ?? [],
      );
      const newFileKeys = [...documentMap.values()].filter((key) => !existingFileKeys.has(key));
      for (const fileKey of newFileKeys) {
        const ownedUpload = await tx.uploadedAsset.findFirst({
          where: {
            publicId: fileKey,
            ownerId: userId,
            purpose: "seller-document",
            status: "PENDING",
          },
          select: { id: true },
        });
        if (!ownedUpload) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            "Upload your NID documents through your own account before submitting",
            { fileKey },
          );
        }
      }

      const now = new Date();
      let profileId: string;
      if (existingProfile) {
        profileId = existingProfile.id;
        await tx.sellerProfile.update({
          where: { id: profileId },
          data: {
            sellerType: dto.personal.sellerType,
            businessName: shopName,
            contactPhone,
            businessAddress,
            tradeLicenseNo,
            status: "PENDING",
            submittedAt: now,
            rejectionReason: null,
          },
        });
      } else {
        const created = await tx.sellerProfile.create({
          data: {
            userId,
            sellerType: dto.personal.sellerType,
            businessName: shopName,
            contactPhone,
            businessAddress,
            tradeLicenseNo,
            status: "PENDING",
            submittedAt: now,
          },
          select: { id: true },
        });
        profileId = created.id;
      }
      await tx.user.update({
        where: { id: userId },
        data: { name: fullName },
      });

      const shopData = {
        name: shopName,
        description: shopDescription,
        phone: shopPhone,
        district: district.name,
        pickupDistrictId: district.id,
        pickupThanaId,
        address: shopAddress,
        logoUrl,
        bannerUrl,
        latitude: dto.shop.latitude ?? null,
        longitude: dto.shop.longitude ?? null,
        status: "PENDING" as const,
        suspendedAt: null,
        suspensionReason: null,
      };
      const existingShop = existingProfile?.shops[0];
      if (existingShop) {
        await tx.shop.update({ where: { id: existingShop.id }, data: shopData });
      } else {
        const slug = await this.nextShopSlug(tx, shopName);
        await tx.shop.create({
          data: {
            sellerProfileId: profileId,
            slug,
            ...shopData,
          },
        });
      }
      await this.uploads.attachAssetsInTransaction(tx, [logoUrl, bannerUrl]);

      await tx.sellerDocument.deleteMany({ where: { sellerProfileId: profileId } });
      await tx.sellerDocument.createMany({
        data: [...documentMap.entries()].map(([type, fileKey]) => ({
          sellerProfileId: profileId,
          type,
          fileKey,
        })),
      });
      if (newFileKeys.length > 0) {
        await tx.uploadedAsset.updateMany({
          where: {
            publicId: { in: newFileKeys },
            ownerId: userId,
            purpose: "seller-document",
            status: "PENDING",
          },
          data: { status: "ATTACHED", attachedAt: now },
        });
      }

      await tx.sellerPayoutAccount.deleteMany({ where: { sellerProfileId: profileId } });
      if (payoutRows.length > 0) {
        await tx.sellerPayoutAccount.createMany({
          data: payoutRows.map((row) => ({ ...row, sellerProfileId: profileId })),
        });
      }

      return {
        profileId,
        businessName: shopName,
        actorRole: user.role,
        previousStatus: existingProfile?.status ?? null,
        oldLogoUrl: existingShop?.logoUrl ?? null,
        oldBannerUrl: existingShop?.bannerUrl ?? null,
      };
    });

    if (submitted.oldLogoUrl && submitted.oldLogoUrl !== logoUrl) {
      await this.uploads.deleteByUrl(submitted.oldLogoUrl).catch(() => undefined);
    }
    if (submitted.oldBannerUrl && submitted.oldBannerUrl !== bannerUrl) {
      await this.uploads.deleteByUrl(submitted.oldBannerUrl).catch(() => undefined);
    }

    // Record exactly one audit event after the atomic submission commits.
    await this.audit.record({
      actorId: userId,
      actorRole: submitted.actorRole,
      action: "seller.application.submit",
      entityType: "SellerProfile",
      entityId: submitted.profileId,
      before: submitted.previousStatus ? { status: submitted.previousStatus } : undefined,
      after: {
        status: "PENDING",
        businessName: submitted.businessName,
        resubmission: submitted.previousStatus === "REJECTED",
      },
      ...meta,
    });

    // Admin visibility/notification starts only after the atomic submission
    // transaction has committed.
    try {
      await this.notifications.createForAdmins({
        type: "SYSTEM",
        title: "New seller application",
        body: `${submitted.businessName} submitted a seller application for review.`,
        data: { sellerProfileId: submitted.profileId },
      });
    } catch (error) {
      this.logger.warn(
        `Seller application ${submitted.profileId} was committed but admin notification failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }

    return this.getApplication(userId);
  }

  async listPayoutAccounts(userId: string) {
    const profile = await this.sellerContext.requireProfile(userId);
    const accounts = await this.prisma.sellerPayoutAccount.findMany({
      where: { sellerProfileId: profile.id },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
    return accounts.map((account) => this.toPayoutAccountView(account));
  }

  async createPayoutAccount(userId: string, dto: CreatePayoutAccountDto) {
    await this.requireVerifiedEmail(userId);
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertPayoutAccountsManageable(profile);
    const invalid = payoutDestinationError(dto.method, dto.accountNumber);
    if (invalid) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, invalid, {
        accountNumber: invalid,
      });
    }
    const allowed = enabledPayoutMethods(await this.settings.get("payout.methods"));
    if (!isPayoutProvider(dto.method) || !allowed.includes(dto.method)) {
      throw AppException.unprocessable(
        ErrorCode.PAYOUT_METHOD_NOT_ALLOWED,
        "This payout method is not enabled",
      );
    }
    const normalized =
      dto.method === "ROCKET" ? dto.accountNumber.trim() : normalizeBdPhone(dto.accountNumber);
    const accountNumberEnc = encryptAesGcm(
      normalized,
      this.config.dataEncryptionKeyring.primary,
    );
    const accountMasked = maskAccountNumber(normalized);
    const isDefault = dto.isDefault ?? false;

    const account = await this.prisma.$transaction(async (tx) => {
      if (isDefault) {
        await tx.sellerPayoutAccount.updateMany({
          where: { sellerProfileId: profile.id, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.sellerPayoutAccount.create({
        data: {
          sellerProfileId: profile.id,
          method: dto.method,
          accountName: dto.accountName.trim(),
          accountNumberEnc,
          accountMasked,
          isDefault,
        },
      });
    });
    return this.toPayoutAccountView(account);
  }

  async removePayoutAccount(userId: string, accountId: string): Promise<void> {
    await this.requireVerifiedEmail(userId);
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertPayoutAccountsManageable(profile);
    const account = await this.prisma.sellerPayoutAccount.findFirst({
      where: { id: accountId, sellerProfileId: profile.id },
      select: { id: true },
    });
    if (!account) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Payout account not found");
    }
    await this.prisma.sellerPayoutAccount.delete({ where: { id: accountId } });
  }

  private draftOnboardingDisabled(): AppException {
    return AppException.conflict(
      ErrorCode.CONFLICT,
      "Draft seller onboarding is disabled. Complete the wizard and submit the final application in one step.",
    );
  }

  private async requireVerifiedEmail(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { emailVerifiedAt: true },
    });
    if (!user?.emailVerifiedAt) {
      throw AppException.forbidden(
        ErrorCode.EMAIL_NOT_VERIFIED,
        "Verify your email before continuing with onboarding",
        { step: "email" },
      );
    }
  }

  /**
   * Payout accounts are changed in the final application payload until the
   * seller is approved. Approved sellers manage them from the seller wallet.
   */
  private assertPayoutAccountsManageable(profile: { status: string }): void {
    if (profile.status !== "APPROVED") {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        "Payout accounts can only be managed after seller approval; include them when submitting the application",
      );
    }
  }

  private async nextShopSlug(tx: Prisma.TransactionClient, shopName: string): Promise<string> {
    const base = toUniqueSlug(shopName) || "shop";
    let slug = base;
    let attempt = 0;
    while (await tx.shop.findUnique({ where: { slug }, select: { id: true } })) {
      attempt += 1;
      slug = `${base}-${Date.now().toString(36)}${attempt > 1 ? `-${attempt}` : ""}`;
    }
    return slug;
  }

  private toPayoutAccountView(account: {
    id: string;
    method: string;
    accountName: string;
    accountNumberEnc: string;
    accountMasked: string;
    isDefault: boolean;
    createdAt: Date;
  }) {
    let needsUpdate: boolean;
    try {
      const number = decryptAesGcmWithKeyring(
        account.accountNumberEnc,
        this.config.dataEncryptionKeyring,
      );
      needsUpdate = payoutDestinationError(account.method, number) !== null;
    } catch {
      needsUpdate = true;
    }
    return {
      id: account.id,
      method: account.method,
      accountName: account.accountName,
      accountMasked: account.accountMasked,
      isDefault: account.isDefault,
      createdAt: account.createdAt,
      needsUpdate,
    };
  }

  private normalizePhone(phone: string): string {
    try {
      return normalizeBdPhone(phone);
    } catch {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Invalid phone number");
    }
  }
}

function maskAccountNumber(accountNumber: string): string {
  const cleaned = accountNumber.replace(/\s+/g, "");
  if (cleaned.length <= 4) {
    return `****${cleaned}`;
  }
  return `****${cleaned.slice(-4)}`;
}
