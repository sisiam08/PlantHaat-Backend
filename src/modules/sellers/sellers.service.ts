import { Injectable } from "@nestjs/common";

import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { decryptAesGcmWithKeyring, encryptAesGcm } from "../../common/utils/crypto";
import { normalizeBdPhone } from "../../common/utils/phone";
import { payoutDestinationError } from "../../common/validators/payout-destination";
import { AppConfigService } from "../../config/app-config.service";
import type { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import type { AddDocumentDto } from "./dto/add-document.dto";
import type { CreatePayoutAccountDto } from "./dto/create-payout-account.dto";
import type { UpdateApplicationDto } from "./dto/update-application.dto";
import type { UpdateOnboardingDto } from "./dto/update-onboarding.dto";
import type { UpdatePersonalStepDto } from "./dto/update-personal-step.dto";
import type { UpdateShopStepDto } from "./dto/update-shop-step.dto";
import { UploadsService } from "../uploads/uploads.service";
import { toUniqueSlug } from "../../common/utils/slug";
import { SettingsService } from "../settings/settings.service";
import { enabledPayoutMethods, isPayoutProvider } from "../../common/payout-methods";
import { SellerContextService } from "./seller-context.service";

@Injectable()
export class SellersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly sellerContext: SellerContextService,
    private readonly notifications: NotificationsService,
    private readonly uploads: UploadsService,
    private readonly settings: SettingsService,
  ) {}

  async startApplication(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, phone: true, role: true },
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

    const existing = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (existing) {
      return this.getApplication(userId);
    }

    try {
      await this.prisma.sellerProfile.create({
        data: {
          userId,
          businessName: user.name.trim() || user.email,
          contactPhone: user.phone ?? "",
          sellerType: "NURSERY",
          businessAddress: "",
          status: "DRAFT",
        },
      });
    } catch (error) {
      if ((error as { code?: unknown }).code !== "P2002") {
        throw error;
      }
    }

    return this.getApplication(userId);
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
    const payoutComplete = Boolean(profile.payoutAcknowledgedAt);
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

  async updateApplication(userId: string, dto: UpdateApplicationDto) {
    await this.requireVerifiedEmail(userId);
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertApplicationEditable(profile);
    const data: Prisma.SellerProfileUpdateInput = {};
    if (dto.sellerType !== undefined) data.sellerType = dto.sellerType;
    if (dto.contactPhone !== undefined) data.contactPhone = this.normalizePhone(dto.contactPhone);
    if (dto.businessAddress !== undefined) data.businessAddress = dto.businessAddress.trim();
    if (dto.tradeLicenseNo !== undefined) data.tradeLicenseNo = dto.tradeLicenseNo;

    await this.prisma.sellerProfile.update({ where: { id: profile.id }, data });
    return this.getApplication(userId);
  }

  async updatePersonal(userId: string, dto: UpdatePersonalStepDto) {
    await this.requireVerifiedEmail(userId);
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertApplicationEditable(profile);
    await this.prisma.$transaction(async (tx) => {
      if (dto.fullName !== undefined) {
        await tx.user.update({
          where: { id: userId },
          data: { name: dto.fullName.trim() },
        });
      }
      const data: Prisma.SellerProfileUpdateInput = {};
      if (dto.sellerType !== undefined) data.sellerType = dto.sellerType;
      if (dto.contactPhone !== undefined) data.contactPhone = this.normalizePhone(dto.contactPhone);
      if (dto.businessAddress !== undefined) {
        data.businessAddress = dto.businessAddress.trim();
      }
      if (dto.tradeLicenseNo !== undefined) data.tradeLicenseNo = dto.tradeLicenseNo;
      if (Object.keys(data).length > 0) {
        await tx.sellerProfile.update({ where: { id: profile.id }, data });
      }
    });
    return this.getApplication(userId);
  }

  async updateShopStep(userId: string, dto: UpdateShopStepDto) {
    await this.requireVerifiedEmail(userId);
    await this.assertPreviousStep(userId, "shop");
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertApplicationEditable(profile);
    const existing = profile.shops[0];
    if (!existing && !dto.shopName) {
      throw AppException.unprocessable(
        ErrorCode.SELLER_APPLICATION_INCOMPLETE,
        "Add your shop name",
        ["shopName"],
      );
    }

    let districtName = existing?.district ?? null;
    let pickupDistrictId = dto.pickupDistrictId ?? existing?.pickupDistrictId ?? null;
    if (dto.pickupDistrictId) {
      const district = await this.prisma.district.findUnique({
        where: { id: dto.pickupDistrictId },
        select: { id: true, name: true },
      });
      if (!district) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Unknown pickup district");
      }
      pickupDistrictId = district.id;
      districtName = district.name;
    }
    const pickupThanaId = dto.pickupThanaId ?? existing?.pickupThanaId ?? null;
    if (pickupThanaId) {
      if (!pickupDistrictId) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Choose a pickup district");
      }
      const thana = await this.prisma.thana.findFirst({
        where: { id: pickupThanaId, districtId: pickupDistrictId, isActive: true },
        select: { id: true },
      });
      if (!thana) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "The pickup thana does not belong to the pickup district",
        );
      }
    }
    if (districtName === "Dhaka" && !pickupThanaId) {
      throw AppException.badRequest(
        ErrorCode.ADDRESS_THANA_REQUIRED,
        "Choose a pickup thana for a Dhaka shop",
      );
    }

    const shopData = {
      ...(dto.shopName !== undefined ? { name: dto.shopName.trim() } : {}),
      ...(dto.shopDescription !== undefined ? { description: dto.shopDescription } : {}),
      ...(dto.shopPhone !== undefined ? { phone: dto.shopPhone.trim() } : {}),
      ...(dto.shopAddress !== undefined ? { address: dto.shopAddress.trim() } : {}),
      ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
      ...(dto.bannerUrl !== undefined ? { bannerUrl: dto.bannerUrl } : {}),
      ...(dto.latitude !== undefined ? { latitude: dto.latitude } : {}),
      ...(dto.longitude !== undefined ? { longitude: dto.longitude } : {}),
      ...(pickupDistrictId ? { pickupDistrictId } : {}),
      ...(pickupThanaId ? { pickupThanaId } : {}),
      ...(districtName ? { district: districtName } : {}),
    };

    await this.prisma.$transaction(async (tx) => {
      if (existing) {
        await tx.shop.update({ where: { id: existing.id }, data: shopData });
      } else {
        const base = toUniqueSlug(dto.shopName!);
        const taken = await tx.shop.findUnique({ where: { slug: base }, select: { id: true } });
        const slug = taken ? `${base}-${Date.now().toString(36)}` : base;
        await tx.shop.create({
          data: {
            sellerProfileId: profile.id,
            name: dto.shopName!,
            slug,
            status: "PENDING",
            ...shopData,
          },
        });
      }
      await this.uploads.attachAssetsInTransaction(tx, [dto.logoUrl, dto.bannerUrl]);
    });

    if (existing) {
      const removed = [
        dto.logoUrl !== undefined && existing.logoUrl !== dto.logoUrl
          ? existing.logoUrl
          : null,
        dto.bannerUrl !== undefined && existing.bannerUrl !== dto.bannerUrl
          ? existing.bannerUrl
          : null,
      ].filter((url): url is string => Boolean(url));
      for (const url of removed) {
        await this.uploads.deleteByUrl(url).catch(() => undefined);
      }
    }

    return this.getApplication(userId);
  }

  async acknowledgePayoutStep(userId: string) {
    await this.requireVerifiedEmail(userId);
    await this.assertPreviousStep(userId, "payout");
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertApplicationEditable(profile);
    await this.prisma.sellerProfile.update({
      where: { id: profile.id },
      data: { payoutAcknowledgedAt: new Date() },
    });
    return this.getApplication(userId);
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
   * Onboarding details are only editable while the application is a draft or
   * was rejected (so the applicant can correct it). Pending, approved and
   * suspended applications are locked; approved sellers use the shop, payout
   * and wallet endpoints instead.
   */
  private assertApplicationEditable(profile: { status: string }): void {
    if (profile.status === "PENDING") {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        "Your application is under review and cannot be edited",
      );
    }
    if (profile.status === "APPROVED") {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        "Approved sellers cannot change onboarding details",
      );
    }
    if (profile.status === "SUSPENDED") {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        "Suspended seller accounts cannot change onboarding details",
      );
    }
  }

  /**
   * Payout accounts can be added/removed during onboarding (draft or rejected)
   * and by approved sellers from the wallet. A pending application is under
   * review and a suspended account is on hold, so both are locked.
   */
  private assertPayoutAccountsManageable(profile: { status: string }): void {
    if (profile.status === "PENDING") {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        "Your application is under review and payout accounts cannot be changed",
      );
    }
    if (profile.status === "SUSPENDED") {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        "Suspended seller accounts cannot change payout accounts",
      );
    }
  }

  private async assertPreviousStep(userId: string, step: "shop" | "documents" | "payout") {
    const application = await this.getApplication(userId);
    const order = ["personal", "shop", "documents", "payout"] as const;
    const index = order.indexOf(step);
    for (const previous of order.slice(0, index)) {
      if (!application.steps[previous]) {
        throw AppException.unprocessable(
          ErrorCode.PREVIOUS_STEP_INCOMPLETE,
          `Complete the ${previous} step first`,
          { step: previous },
        );
      }
    }
  }

  async updateOnboarding(userId: string, dto: UpdateOnboardingDto) {
    await this.requireVerifiedEmail(userId);
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertApplicationEditable(profile);
    const existing = profile.shops[0];
    if (!existing && !dto.shopName) {
      throw AppException.unprocessable(
        ErrorCode.SELLER_APPLICATION_INCOMPLETE,
        "Add your shop name",
        ["shop"],
      );
    }

    let districtName = dto.shopDistrict ?? existing?.district ?? null;
    let pickupDistrictId = dto.pickupDistrictId ?? existing?.pickupDistrictId ?? null;
    if (dto.pickupDistrictId) {
      const district = await this.prisma.district.findUnique({
        where: { id: dto.pickupDistrictId },
        select: { id: true, name: true },
      });
      if (!district) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Unknown pickup district");
      }
      pickupDistrictId = district.id;
      districtName = district.name;
    }
    const pickupThanaId = dto.pickupThanaId ?? existing?.pickupThanaId ?? null;
    if (pickupThanaId && pickupDistrictId) {
      const thana = await this.prisma.thana.findFirst({
        where: { id: pickupThanaId, districtId: pickupDistrictId, isActive: true },
        select: { id: true },
      });
      if (!thana) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "The pickup thana does not belong to the pickup district",
        );
      }
    }
    if (districtName === "Dhaka" && !pickupThanaId) {
      throw AppException.badRequest(
        ErrorCode.ADDRESS_THANA_REQUIRED,
        "Choose a pickup thana for a Dhaka shop",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const profileData: Prisma.SellerProfileUpdateInput = {};
      if (dto.sellerType !== undefined) profileData.sellerType = dto.sellerType;
      if (dto.contactPhone !== undefined) profileData.contactPhone = this.normalizePhone(dto.contactPhone);
      if (dto.businessAddress !== undefined) profileData.businessAddress = dto.businessAddress.trim();
      if (dto.tradeLicenseNo !== undefined) profileData.tradeLicenseNo = dto.tradeLicenseNo;
      if (Object.keys(profileData).length > 0) {
        await tx.sellerProfile.update({ where: { id: profile.id }, data: profileData });
      }

      const shopData = {
        ...(dto.shopName !== undefined ? { name: dto.shopName.trim() } : {}),
        ...(dto.shopDescription !== undefined ? { description: dto.shopDescription } : {}),
        ...(dto.shopPhone !== undefined ? { phone: dto.shopPhone } : {}),
        ...(dto.shopDistrict !== undefined ? { district: dto.shopDistrict } : {}),
        ...(dto.shopAddress !== undefined ? { address: dto.shopAddress } : {}),
        ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
        ...(dto.bannerUrl !== undefined ? { bannerUrl: dto.bannerUrl } : {}),
        ...(dto.latitude !== undefined ? { latitude: dto.latitude } : {}),
        ...(dto.longitude !== undefined ? { longitude: dto.longitude } : {}),
        ...(pickupDistrictId ? { pickupDistrictId } : {}),
        ...(pickupThanaId ? { pickupThanaId } : {}),
        ...(dto.shopDistrict === undefined && districtName ? { district: districtName } : {}),
      };

      if (existing) {
        await tx.shop.update({ where: { id: existing.id }, data: shopData });
      } else {
        const base = toUniqueSlug(dto.shopName!);
        const taken = await tx.shop.findUnique({ where: { slug: base }, select: { id: true } });
        const slug = taken ? `${base}-${Date.now().toString(36)}` : base;
        await tx.shop.create({
          data: {
            sellerProfileId: profile.id,
            name: dto.shopName!,
            slug,
            status: "PENDING",
            ...shopData,
          },
        });
      }
      await this.uploads.attachAssetsInTransaction(tx, [dto.logoUrl, dto.bannerUrl]);
      return true;
    });

    return this.getApplication(userId);
  }

  async addDocument(userId: string, dto: AddDocumentDto) {
    await this.requireVerifiedEmail(userId);
    await this.assertPreviousStep(userId, "documents");
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertApplicationEditable(profile);
    return this.prisma.sellerDocument.create({
      data: { sellerProfileId: profile.id, type: dto.type, fileKey: dto.fileKey },
    });
  }

  async removeDocument(userId: string, documentId: string): Promise<void> {
    await this.requireVerifiedEmail(userId);
    await this.assertPreviousStep(userId, "documents");
    const profile = await this.sellerContext.requireProfile(userId);
    this.assertApplicationEditable(profile);
    const document = await this.prisma.sellerDocument.findFirst({
      where: { id: documentId, sellerProfileId: profile.id },
      select: { id: true },
    });
    if (!document) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Document not found");
    }
    await this.prisma.sellerDocument.delete({ where: { id: documentId } });
  }

  async submitApplication(userId: string) {
    const profile = await this.sellerContext.requireProfile(userId);

    if (profile.status === "PENDING") {
      throw AppException.conflict(
        ErrorCode.SELLER_APPLICATION_ALREADY_SUBMITTED,
        "Your application is already under review",
      );
    }
    if (profile.status === "APPROVED" || profile.status === "SUSPENDED") {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        "Your seller account is not in a submittable state",
      );
    }

    await this.requireVerifiedEmail(userId);
    await this.assertPreviousStep(userId, "payout");
    const application = await this.getApplication(userId);
    if (!application.steps.payout) {
      throw AppException.unprocessable(
        ErrorCode.PREVIOUS_STEP_INCOMPLETE,
        "Complete the payout step before submitting",
        { step: "payout" },
      );
    }

    const shop = profile.shops[0];
    const documentTypes = new Set(profile.documents.map((document) => document.type));

    const missing: string[] = [];
    if (profile.contactPhone.trim().length === 0) missing.push("contactPhone");
    if (profile.businessAddress.trim().length === 0) missing.push("businessAddress");
    if (!documentTypes.has("NID_FRONT")) missing.push("documents.nidFront");
    if (!documentTypes.has("NID_BACK")) missing.push("documents.nidBack");
    if (!shop) missing.push("shop");

    if (missing.length > 0) {
      throw AppException.unprocessable(
        ErrorCode.SELLER_APPLICATION_INCOMPLETE,
        "Your application is incomplete",
        missing,
      );
    }

    const now = new Date();
    await this.prisma.sellerProfile.update({
      where: { id: profile.id },
      data: {
        status: "PENDING",
        submittedAt: now,
        rejectionReason: null,
        ...(shop ? { businessName: shop.name } : {}),
      },
    });

    await this.notifications.createForAdmins({
      type: "SYSTEM",
      title: "New seller application",
      body: `${shop?.name ?? profile.businessName} submitted a seller application for review.`,
      data: { sellerProfileId: profile.id },
    });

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
    // Approved sellers manage payout accounts from their wallet; the ordered
    // onboarding gate only applies while the application is still in progress.
    if (profile.status !== "APPROVED") {
      await this.assertPreviousStep(userId, "payout");
    }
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
