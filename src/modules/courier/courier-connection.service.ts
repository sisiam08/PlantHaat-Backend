import { Injectable } from "@nestjs/common";

import { AppException } from "../../common/errors/app.exception";
import { AppConfigService } from "../../config/app-config.service";
import { ErrorCode } from "../../common/errors/error-codes";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { SellerContextService } from "../sellers/seller-context.service";
import { SettingsService } from "../settings/settings.service";
import { CourierCryptoService } from "./courier-crypto.service";
import {
  SteadfastCourierClient,
  SteadfastError,
  type SteadfastCredentials,
} from "./steadfast-courier.client";

export interface SaveCourierConnectionDto {
  apiKey: string;
  secretKey: string;
}

export interface SavePickupDto {
  defaultNote?: string | null;
  pickupThanaId?: string | null;
}

@Injectable()
export class CourierConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sellerContext: SellerContextService,
    private readonly crypto: CourierCryptoService,
    private readonly client: SteadfastCourierClient,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfigService,
  ) {}

  async statusForSeller(userId: string) {
    const { shop } = await this.sellerContext.requireShop(userId);
    const connection = await this.prisma.courierConnection.findUnique({
      where: { shopId_provider: { shopId: shop.id, provider: "STEADFAST" } },
      include: {
        issues: {
          where: { status: "OPEN" },
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    });
    if (!connection) {
      return this.emptyStatus(shop.id);
    }
    const [warnBelow, criticalBelow, fallbackHours] = await Promise.all([
      this.settings.getNumber("courier.balance.warnBelow"),
      this.settings.getNumber("courier.balance.criticalBelow"),
      this.settings.getNumber("courier.lostFallbackHours"),
    ]);
    const apiKey = this.safeDecrypt(connection.apiKeyEnc, connection.keyId);
    const inFlightCount = await this.prisma.shopOrder.count({
      where: {
        shopId: shop.id,
        courierBookingStatus: "BOOKED",
        status: { notIn: ["DELIVERED", "CANCELLED", "FAILED_DELIVERY"] },
      },
    });
    return {
      shopId: shop.id,
      state: connection.status === "ACTIVE" ? "CONNECTED" : connection.status,
      status: connection.status,
      provider: connection.provider,
      maskedKey: this.crypto.mask(apiKey),
      balance:
        connection.lastBalance === null ? null : connection.lastBalance.toString(),
      lastBalanceAt: connection.lastBalanceAt,
      lowBalanceLevel: lowBalanceLevel(connection.lastBalance, warnBelow, criticalBelow),
      webhookUrl: this.webhookUrl(connection.webhookPublicId),
      webhookTokenMasked: this.maskedToken(connection.webhookTokenEnc, connection.keyId),
      lastWebhookAt: connection.lastWebhookAt,
      lastVerifiedAt: connection.lastVerifiedAt,
      lastErrorCode: connection.lastErrorCode,
      pickup: {
        pickupAddressId: connection.pickupAddressId,
        pickupContactNumber: connection.pickupContactNumber,
        pickupAddressText: connection.pickupAddressText,
        defaultNote: connection.defaultNote,
        pickupThanaId: shop.pickupThanaId,
      },
      inFlightCount,
      fallbackHours,
      issues: connection.issues.map((issue) => ({
        id: issue.id,
        type: issue.type,
        status: issue.status,
        createdAt: issue.createdAt,
      })),
    };
  }

  async save(userId: string, dto: SaveCourierConnectionDto) {
    const { shop } = await this.sellerContext.requireShop(userId);
    const apiKey = dto.apiKey.trim();
    const secretKey = dto.secretKey.trim();
    if (!apiKey || !secretKey) {
      throw AppException.badRequest(
        ErrorCode.COURIER_VALIDATION,
        "API key and secret are required",
      );
    }
    const existing = await this.prisma.courierConnection.findUnique({
      where: { shopId_provider: { shopId: shop.id, provider: "STEADFAST" } },
    });
    this.assertNotAdminDisabled(existing?.status);
    await this.assertAuthAllowed(shop.id);
    let balance: number | null;
    try {
      balance = await this.verifyCredentials({ apiKey, secretKey });
    } catch (error) {
      await this.recordAuthFailure(shop.id);
      throw error;
    }
    await this.clearAuthFailures(shop.id);
    const publicId = existing?.webhookPublicId ?? this.crypto.newWebhookPublicId();
    const webhookToken = this.crypto.newWebhookToken();
    const row = await this.prisma.courierConnection.upsert({
      where: { shopId_provider: { shopId: shop.id, provider: "STEADFAST" } },
      update: {
        status: "ACTIVE",
        apiKeyEnc: this.crypto.encrypt(apiKey),
        secretKeyEnc: this.crypto.encrypt(secretKey),
        keyId: this.crypto.keyId,
        webhookPublicId: publicId,
        webhookTokenEnc: this.crypto.encrypt(webhookToken),
        lastVerifiedAt: new Date(),
        lastBalance: balance,
        lastBalanceAt: new Date(),
        lastErrorCode: null,
      },
      create: {
        shopId: shop.id,
        provider: "STEADFAST",
        status: "ACTIVE",
        apiKeyEnc: this.crypto.encrypt(apiKey),
        secretKeyEnc: this.crypto.encrypt(secretKey),
        keyId: this.crypto.keyId,
        webhookPublicId: publicId,
        webhookTokenEnc: this.crypto.encrypt(webhookToken),
        lastVerifiedAt: new Date(),
        lastBalance: balance,
        lastBalanceAt: new Date(),
      },
    });
    return {
      ...(await this.statusForSeller(userId)),
      webhookPublicId: row.webhookPublicId,
      webhookUrl: this.webhookUrl(row.webhookPublicId),
      webhookToken,
    };
  }

  async test(userId: string) {
    const { shop } = await this.sellerContext.requireShop(userId);
    const connection = await this.prisma.courierConnection.findUnique({
      where: { shopId_provider: { shopId: shop.id, provider: "STEADFAST" } },
    });
    this.assertNotAdminDisabled(connection?.status);
    if (!connection?.apiKeyEnc || !connection.secretKeyEnc) {
      throw AppException.badRequest(
        ErrorCode.COURIER_NOT_CONNECTED,
        "Connect a Steadfast account first",
      );
    }
    await this.assertAuthAllowed(shop.id);
    try {
      const balance = await this.client.getBalance(this.credentials(connection));
      await this.prisma.courierConnection.update({
        where: { id: connection.id },
        data: {
          status: "ACTIVE",
          lastVerifiedAt: new Date(),
          lastBalance: balanceValue(balance),
          lastBalanceAt: new Date(),
          lastErrorCode: null,
        },
      });
      await this.clearAuthFailures(shop.id);
      return this.statusForSeller(userId);
    } catch (error) {
      await this.recordAuthFailure(shop.id);
      await this.handleConnectionError(connection.id, shop.id, error);
      throw this.mapError(error);
    }
  }

  async updatePickup(userId: string, dto: SavePickupDto) {
    const { shop } = await this.sellerContext.requireShop(userId);
    const connection = await this.prisma.courierConnection.findUnique({
      where: { shopId_provider: { shopId: shop.id, provider: "STEADFAST" } },
    });
    if (!connection) {
      throw AppException.badRequest(
        ErrorCode.COURIER_NOT_CONNECTED,
        "Connect a Steadfast account first",
      );
    }
    if (dto.defaultNote && dto.defaultNote.length > 500) {
      throw AppException.badRequest(
        ErrorCode.COURIER_VALIDATION,
        "Default note must be 500 characters or fewer",
      );
    }
    if (dto.pickupThanaId) {
      const thana = await this.prisma.thana.findFirst({
        where: { id: dto.pickupThanaId, districtId: shop.pickupDistrictId ?? -1 },
        select: { id: true },
      });
      if (!thana) {
        throw AppException.badRequest(
          ErrorCode.COURIER_VALIDATION,
          "Pickup thana must belong to the shop pickup district",
        );
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.courierConnection.update({
        where: { id: connection.id },
        data: { defaultNote: dto.defaultNote ?? null },
      });
      if (dto.pickupThanaId !== undefined) {
        await tx.shop.update({
          where: { id: shop.id },
          data: { pickupThanaId: dto.pickupThanaId },
        });
      }
    });
    return this.statusForSeller(userId);
  }

  async rotateWebhookToken(userId: string) {
    const { shop } = await this.sellerContext.requireShop(userId);
    const connection = await this.prisma.courierConnection.findUnique({
      where: { shopId_provider: { shopId: shop.id, provider: "STEADFAST" } },
    });
    if (!connection) {
      throw AppException.badRequest(
        ErrorCode.COURIER_NOT_CONNECTED,
        "Connect a Steadfast account first",
      );
    }
    this.assertNotAdminDisabled(connection.status);
    const token = this.crypto.newWebhookToken();
    await this.prisma.courierConnection.update({
      where: { id: connection.id },
      data: { webhookTokenEnc: this.crypto.encrypt(token) },
    });
    return {
      webhookUrl: this.webhookUrl(connection.webhookPublicId),
      webhookToken: token,
    };
  }

  async disconnect(userId: string) {
    const { shop } = await this.sellerContext.requireShop(userId);
    const connection = await this.prisma.courierConnection.findUnique({
      where: { shopId_provider: { shopId: shop.id, provider: "STEADFAST" } },
      select: { status: true },
    });
    this.assertNotAdminDisabled(connection?.status);
    await this.prisma.courierConnection.updateMany({
      where: { shopId: shop.id, provider: "STEADFAST" },
      data: {
        status: "PENDING",
        apiKeyEnc: null,
        secretKeyEnc: null,
        webhookTokenEnc: null,
        lastBalance: null,
        lastBalanceAt: null,
        lastErrorCode: null,
      },
    });
    return this.statusForSeller(userId);
  }

  async activeForShop(shopId: string) {
    const connection = await this.prisma.courierConnection.findFirst({
      where: { shopId, provider: "STEADFAST", status: "ACTIVE" },
    });
    if (!connection?.apiKeyEnc || !connection.secretKeyEnc) return null;
    return { ...connection, credentials: this.credentials(connection) };
  }

  async byPublicId(publicId: string) {
    return this.prisma.courierConnection.findFirst({
      where: { webhookPublicId: publicId, status: "ACTIVE" },
    });
  }

  async enableByAdmin(connectionId: string) {
    const connection = await this.prisma.courierConnection.findUnique({
      where: { id: connectionId },
      select: { id: true, shopId: true, apiKeyEnc: true, secretKeyEnc: true },
    });
    if (!connection) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Courier connection not found");
    }
    if (!connection.apiKeyEnc || !connection.secretKeyEnc) {
      throw AppException.badRequest(
        ErrorCode.COURIER_NOT_CONNECTED,
        "Connect a Steadfast account first",
      );
    }
    try {
      const balance = await this.client.getBalance(this.credentials(connection));
      await this.prisma.courierConnection.update({
        where: { id: connection.id },
        data: {
          status: "ACTIVE",
          lastVerifiedAt: new Date(),
          lastBalance: balanceValue(balance),
          lastBalanceAt: new Date(),
          lastErrorCode: null,
        },
      });
      return { id: connection.id, status: "ACTIVE" as const };
    } catch (error) {
      await this.handleConnectionError(connection.id, connection.shopId, error);
      throw this.mapError(error);
    }
  }

  decryptToken(encrypted: string | null | undefined, keyId?: string | null): string | null {
    return this.safeDecrypt(encrypted, keyId);
  }

  async markWebhook(connectionId: string): Promise<void> {
    await this.prisma.courierConnection.update({
      where: { id: connectionId },
      data: { lastWebhookAt: new Date() },
    });
  }

  async markInvalid(connectionId: string, shopId: string, code: string) {
    await this.prisma.courierConnection.update({
      where: { id: connectionId },
      data: { status: "INVALID", lastErrorCode: code },
    });
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { name: true, sellerProfile: { select: { userId: true } } },
    });
    if (shop) {
      await this.notifications.create({
        userId: shop.sellerProfile.userId,
        type: "SYSTEM",
        title: "Steadfast connection invalid",
        body: "Your Steadfast API key was rejected. Reconnect from Seller > Courier.",
      });
      await this.notifications.createForAdmins({
        type: "SYSTEM",
        title: "Seller Steadfast connection invalid",
        body: `${shop.name} has an invalid Steadfast connection.`,
      });
    }
    const open = await this.prisma.courierIssue.findFirst({
      where: { connectionId, type: "CONNECTION_INVALID", status: "OPEN" },
    });
    if (!open) {
      await this.prisma.courierIssue.create({
        data: {
          connectionId,
          type: "CONNECTION_INVALID",
          details: { code },
        },
      });
    }
  }

  private async assertAuthAllowed(shopId: string): Promise<void> {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { courierAuthCooldownUntil: true },
    });
    if (shop?.courierAuthCooldownUntil && shop.courierAuthCooldownUntil > new Date()) {
      throw new AppException({
        code: ErrorCode.COURIER_AUTH_COOLDOWN,
        message: "Too many failed Steadfast connections; try again later",
        status: 429,
      });
    }
  }

  private async recordAuthFailure(shopId: string): Promise<void> {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: {
        courierAuthFailures: true,
        courierAuthWindowStart: true,
      },
    });
    if (!shop) return;
    const now = new Date();
    const windowExpired =
      !shop.courierAuthWindowStart ||
      now.getTime() - shop.courierAuthWindowStart.getTime() > 5 * 60_000;
    const failures = windowExpired ? 1 : shop.courierAuthFailures + 1;
    await this.prisma.shop.update({
      where: { id: shopId },
      data: {
        courierAuthFailures: failures,
        courierAuthWindowStart: windowExpired ? now : shop.courierAuthWindowStart,
        courierAuthCooldownUntil:
          failures >= 3 ? new Date(now.getTime() + 15 * 60_000) : undefined,
      },
    });
  }

  private async clearAuthFailures(shopId: string): Promise<void> {
    await this.prisma.shop.update({
      where: { id: shopId },
      data: {
        courierAuthFailures: 0,
        courierAuthWindowStart: null,
        courierAuthCooldownUntil: null,
      },
    });
  }

  private assertNotAdminDisabled(status: string | null | undefined) {
    if (status === "DISABLED_BY_ADMIN") {
      throw AppException.forbidden(
        ErrorCode.COURIER_DISABLED,
        "Steadfast is disabled by an admin. Contact support to re-enable it.",
      );
    }
  }

  private async verifyCredentials(credentials: SteadfastCredentials) {
    try {
      const balance = await this.client.getBalance(credentials);
      return balanceValue(balance);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  private async handleConnectionError(connectionId: string, shopId: string, error: unknown) {
    if (error instanceof SteadfastError && error.status === 401) {
      await this.markInvalid(connectionId, shopId, "COURIER_AUTH_FAILED");
    }
  }

  private mapError(error: unknown): AppException {
    if (!(error instanceof SteadfastError)) {
      return AppException.badRequest(
        ErrorCode.COURIER_UNAVAILABLE,
        "Could not reach Steadfast",
      );
    }
    if (error.status === 401) {
      return AppException.unauthorized(
        ErrorCode.COURIER_AUTH_FAILED,
        "Steadfast rejected the API key or secret",
      );
    }
    if (error.status === 403) {
      return AppException.forbidden(
        ErrorCode.COURIER_ACCOUNT_RESTRICTED,
        "The Steadfast account is inactive or needs KYC",
      );
    }
    if (error.status === 429) {
      return new AppException({
        code: ErrorCode.COURIER_RATE_LIMITED,
        message: "Steadfast is rate limiting requests; try again later",
        status: 429,
      });
    }
    return AppException.badRequest(
      ErrorCode.COURIER_UNAVAILABLE,
      error.kind === "TIMEOUT" ? "Steadfast timed out" : "Could not reach Steadfast",
    );
  }

  private credentials(connection: {
    apiKeyEnc: string | null;
    secretKeyEnc: string | null;
    keyId?: string | null;
  }): SteadfastCredentials {
    if (!connection.apiKeyEnc || !connection.secretKeyEnc) {
      throw AppException.badRequest(
        ErrorCode.COURIER_NOT_CONNECTED,
        "Connect a Steadfast account first",
      );
    }
    return {
      apiKey: this.crypto.decrypt(connection.apiKeyEnc, connection.keyId),
      secretKey: this.crypto.decrypt(connection.secretKeyEnc, connection.keyId),
    };
  }

  private safeDecrypt(value: string | null | undefined, keyId?: string | null): string | null {
    if (!value) return null;
    try {
      return this.crypto.decrypt(value, keyId);
    } catch {
      return null;
    }
  }

  private maskedToken(value: string | null, keyId?: string | null): string | null {
    const token = this.safeDecrypt(value, keyId);
    return token ? this.crypto.mask(token) : null;
  }

  private webhookUrl(publicId: string): string {
    return `${this.config.values.PUBLIC_API_BASE_URL.replace(/\/+$/, "")}/api/v1/webhooks/steadfast/${publicId}`;
  }

  private emptyStatus(shopId: string) {
    return {
      state: "MANUAL",
      status: "PENDING" as const,
      provider: "STEADFAST" as const,
      maskedKey: null,
      balance: null,
      lastBalanceAt: null,
      lowBalanceLevel: "OK" as const,
      webhookUrl: null,
      webhookTokenMasked: null,
      lastWebhookAt: null,
      lastVerifiedAt: null,
      lastErrorCode: null,
      pickup: {
        pickupAddressId: null,
        pickupContactNumber: null,
        pickupAddressText: null,
        defaultNote: null,
        pickupThanaId: null,
      },
      shopId,
      inFlightCount: 0,
      issues: [],
    };
  }
}

function balanceValue(response: Record<string, unknown>): number | null {
  const raw = response.current_balance ?? response.balance;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function lowBalanceLevel(
  balance: unknown,
  warnBelow: number,
  criticalBelow: number,
): "OK" | "WARN" | "CRITICAL" {
  const value = balance === null || balance === undefined ? null : Number(balance);
  if (value === null || !Number.isFinite(value)) return "OK";
  if (value <= criticalBelow) return "CRITICAL";
  if (value <= warnBelow) return "WARN";
  return "OK";
}
