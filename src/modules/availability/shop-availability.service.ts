import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";

import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { Prisma } from "../../generated/prisma/client";
import type { Role } from "../../generated/prisma/enums";
import type { RequestMeta } from "../../common/utils/request-meta";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { NotificationsService } from "../notifications/notifications.service";
import { SettingsService } from "../settings/settings.service";

export type DuesWarningState = "OK" | "WARN" | "LIMIT";

export interface ShopDuesState {
  shopId: string;
  hidden: boolean;
  reason: "DUES_LIMIT" | null;
  warning: DuesWarningState;
  codDues: string;
  limit: number;
  warnAtPercent: number;
  graceUntil: string | null;
  graceReason: string | null;
  updatedAt: string | null;
}

@Injectable()
export class ShopAvailabilityService {
  private readonly logger = new Logger(ShopAvailabilityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async stateForShop(shopId: string): Promise<ShopDuesState> {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: {
        id: true,
        sellerProfileId: true,
        duesHidden: true,
        duesWarningState: true,
        duesStateUpdatedAt: true,
        duesGraceUntil: true,
        duesGraceReason: true,
      },
    });
    if (!shop) {
      return {
        shopId,
        hidden: false,
        reason: null,
        warning: "OK",
        codDues: "0.00",
        limit: 0,
        warnAtPercent: 0,
        graceUntil: null,
        graceReason: null,
        updatedAt: null,
      };
    }
    const computed = await this.compute(shop);
    return {
      shopId: shop.id,
      hidden: computed.hidden,
      reason: computed.hidden ? "DUES_LIMIT" : null,
      warning: computed.warning,
      codDues: computed.dues.toFixed(2),
      limit: computed.limit,
      warnAtPercent: computed.warnAtPercent,
      graceUntil: shop.duesGraceUntil?.toISOString() ?? null,
      graceReason: shop.duesGraceReason,
      updatedAt: shop.duesStateUpdatedAt?.toISOString() ?? null,
    };
  }

  async isPurchasable(shopId: string): Promise<boolean> {
    const state = await this.stateForShop(shopId);
    return !state.hidden;
  }

  async refreshVisibilityForSellerInTx(
    client: Prisma.TransactionClient | PrismaService,
    sellerProfileId: string,
  ): Promise<void> {
    const shops = await client.shop.findMany({
      where: { sellerProfileId },
      select: {
        id: true,
        sellerProfileId: true,
        duesGraceUntil: true,
        duesHidden: true,
        duesWarningState: true,
      },
    });
    for (const shop of shops) {
      const computed = await this.compute(shop, client);
      if (
        computed.hidden === shop.duesHidden &&
        computed.warning === (shop.duesWarningState ?? "OK")
      ) {
        continue;
      }
      await client.shop.update({
        where: { id: shop.id },
        data: {
          duesHidden: computed.hidden,
          duesWarningState: computed.warning,
          duesStateUpdatedAt: new Date(),
        },
      });
    }
  }

  async refreshForSeller(
    sellerProfileId: string,
    actorId?: string,
    actorRole?: Role,
  ): Promise<void> {
    const shops = await this.prisma.shop.findMany({
      where: { sellerProfileId },
      select: { id: true },
    });
    for (const shop of shops) {
      try {
        await this.refreshShop(shop.id, actorId, actorRole);
      } catch (error) {
        this.logger.warn(
          `COD dues refresh failed for shop ${shop.id}: ${(error as Error).message}`,
        );
      }
    }
  }

  async refreshForShop(
    shopId: string,
    actorId?: string,
    actorRole?: Role,
  ): Promise<ShopDuesState> {
    await this.refreshShop(shopId, actorId, actorRole);
    return this.stateForShop(shopId);
  }

  async setGrace(
    shopId: string,
    until: Date,
    reason: string,
    actorId: string,
    actorRole?: Role,
    meta?: RequestMeta,
  ): Promise<ShopDuesState> {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, duesHidden: true, duesGraceUntil: true },
    });
    if (!shop) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Shop not found");
    }
    await this.prisma.shop.update({
      where: { id: shopId },
      data: {
        duesGraceUntil: until,
        duesGraceReason: reason.trim(),
        duesGraceById: actorId,
      },
    });
    await this.audit.record({
      actorId,
      actorRole: actorRole ?? null,
      action: "shop.dues_grace",
      entityType: "Shop",
      entityId: shopId,
      before: {
        hidden: shop.duesHidden,
        graceUntil: shop.duesGraceUntil?.toISOString() ?? null,
      },
      after: { graceUntil: until.toISOString(), reason: reason.trim() },
      ...meta,
    });
    return this.refreshForShop(shopId, actorId, actorRole);
  }

  async clearGrace(
    shopId: string,
    actorId: string,
    actorRole?: Role,
    meta?: RequestMeta,
  ): Promise<ShopDuesState> {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, duesGraceUntil: true, duesGraceReason: true },
    });
    if (!shop) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Shop not found");
    }
    await this.prisma.shop.update({
      where: { id: shopId },
      data: {
        duesGraceUntil: null,
        duesGraceReason: null,
        duesGraceById: null,
      },
    });
    await this.audit.record({
      actorId,
      actorRole: actorRole ?? null,
      action: "shop.dues_grace_clear",
      entityType: "Shop",
      entityId: shopId,
      before: {
        graceUntil: shop.duesGraceUntil?.toISOString() ?? null,
        reason: shop.duesGraceReason,
      },
      after: { graceUntil: null, reason: null },
      ...meta,
    });
    return this.refreshForShop(shopId, actorId, actorRole);
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async refreshAll(): Promise<void> {
    const [duesSellers, graceShops] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: { account: "COD_DUES" },
        distinct: ["sellerProfileId"],
        select: { sellerProfileId: true },
      }),
      this.prisma.shop.findMany({
        where: {
          OR: [
            { duesHidden: true },
            { duesWarningState: { in: ["WARN", "LIMIT"] } },
            { duesGraceUntil: { not: null } },
          ],
        },
        select: { id: true },
      }),
    ]);
    const shops = await this.prisma.shop.findMany({
      where: {
        OR: [
          {
            sellerProfileId: {
              in: duesSellers
                .map((row) => row.sellerProfileId)
                .filter((id): id is string => id !== null),
            },
          },
          { id: { in: graceShops.map((shop) => shop.id) } },
        ],
      },
      select: { id: true },
    });
    for (const shop of shops) {
      try {
        await this.refreshShop(shop.id);
      } catch (error) {
        this.logger.warn(
          `COD dues sweep failed for shop ${shop.id}: ${(error as Error).message}`,
        );
      }
    }
    if (shops.length) {
      this.logger.debug(`Refreshed COD dues visibility for ${shops.length} shop(s)`);
    }
  }

  private async refreshShop(
    shopId: string,
    actorId?: string,
    actorRole?: Role,
  ): Promise<void> {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: {
        id: true,
        sellerProfileId: true,
        duesHidden: true,
        duesWarningState: true,
        duesStateUpdatedAt: true,
        duesGraceUntil: true,
        duesGraceReason: true,
        sellerProfile: { select: { userId: true } },
      },
    });
    if (!shop) return;
    const computed = await this.compute(shop);
    const warning = computed.warning;
    const hidden = computed.hidden;
    const previousWarning = (shop.duesWarningState ?? "OK") as DuesWarningState;
    const changed = hidden !== shop.duesHidden || warning !== previousWarning;
    if (!changed) return;

    await this.prisma.shop.update({
      where: { id: shop.id },
      data: {
        duesHidden: hidden,
        duesWarningState: warning,
        duesStateUpdatedAt: new Date(),
      },
    });
    if (hidden !== shop.duesHidden) {
      await this.audit.record({
        actorId: actorId ?? null,
        actorRole: actorRole ?? null,
        action: "shop.dues_visibility",
        entityType: "Shop",
        entityId: shop.id,
        before: { hidden: shop.duesHidden, warning: previousWarning },
        after: { hidden, warning, codDues: computed.dues.toFixed(2) },
      });
    }
    await this.notify(
      shop.sellerProfile.userId,
      shop.id,
      warning,
      previousWarning,
      hidden,
      computed,
    );
  }

  private async compute(shop: {
    sellerProfileId: string;
    duesGraceUntil: Date | null;
  }, client: Prisma.TransactionClient | PrismaService = this.prisma): Promise<{
    hidden: boolean;
    warning: DuesWarningState;
    dues: Prisma.Decimal;
    limit: number;
    warnAtPercent: number;
  }> {
    const [sum, hide, limit, warnAtPercent] = await Promise.all([
      client.ledgerEntry.aggregate({
        where: { sellerProfileId: shop.sellerProfileId, account: "COD_DUES" },
        _sum: { amount: true },
      }),
      this.settings.getBoolean("dues.hideProductsAtLimit"),
      this.settings.getNumber("wallet.codDuesLimit"),
      this.settings.getNumber("dues.warnAtPercent"),
    ]);
    const dues = (sum._sum.amount ?? new Prisma.Decimal(0)).negated();
    const graceActive =
      shop.duesGraceUntil !== null && shop.duesGraceUntil.getTime() > Date.now();
    const positiveLimit = limit > 0;
    const hidden = hide && positiveLimit && dues.gte(limit) && !graceActive;
    const warning: DuesWarningState = !positiveLimit
      ? "OK"
      : dues.gte(limit)
        ? "LIMIT"
        : dues.gte(new Prisma.Decimal(limit).mul(warnAtPercent).div(100))
          ? "WARN"
          : "OK";
    return { hidden, warning, dues, limit, warnAtPercent };
  }

  private async notify(
    userId: string,
    shopId: string,
    warning: DuesWarningState,
    previous: DuesWarningState,
    hidden: boolean,
    computed: { dues: Prisma.Decimal; limit: number },
  ): Promise<void> {
    if (warning === previous && !hidden) return;
    if (warning === "WARN") {
      await this.notifications.create({
        userId,
        type: "SYSTEM",
        title: "COD dues warning",
        body: `Your COD commission dues are ${computed.dues.toFixed(2)}. Clear them before ${computed.limit.toFixed(2)}.`,
        data: { shopId, codDues: computed.dues.toFixed(2), limit: computed.limit },
      });
      return;
    }
    if (warning === "LIMIT") {
      await this.notifications.create({
        userId,
        type: "SYSTEM",
        title: hidden ? "Shop hidden: COD dues limit reached" : "COD dues limit reached",
        body: hidden
          ? "Your shop and products are hidden from buyers because COD dues reached the limit."
          : "Your shop is over the COD dues limit. An admin grace window is keeping it visible.",
        data: { shopId, codDues: computed.dues.toFixed(2), limit: computed.limit, hidden },
      });
      return;
    }
    if (previous === "WARN" || previous === "LIMIT") {
      await this.notifications.create({
        userId,
        type: "SYSTEM",
        title: "COD dues cleared",
        body: "Your COD dues are below the limit. Your shop is visible again.",
        data: { shopId, codDues: computed.dues.toFixed(2) },
      });
    }
  }
}
