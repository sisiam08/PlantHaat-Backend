import { Injectable } from "@nestjs/common";

import { resolvePagination } from "../../common/dto/pagination-query.dto";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { paginate, type PaginatedResult } from "../../common/types/paginated";
import type { RequestMeta } from "../../common/utils/request-meta";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { ShopAvailabilityService } from "../availability/shop-availability.service";
import { SettingsService } from "../settings/settings.service";
import type { DuesGraceDto } from "./dto/dues-grace.dto";
import type { QueryShopsDto } from "./dto/query-shops.dto";

const SHOP_LIST_INCLUDE = {
  sellerProfile: { select: { id: true, businessName: true, status: true } },
} satisfies Prisma.ShopInclude;

@Injectable()
export class AdminShopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly availability: ShopAvailabilityService,
    private readonly settings: SettingsService,
  ) {}

  async list(query: QueryShopsDto): Promise<PaginatedResult<unknown>> {
    const { page, limit, skip } = resolvePagination(query);
    const where: Prisma.ShopWhereInput = query.status ? { status: query.status } : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.shop.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: SHOP_LIST_INCLUDE,
      }),
      this.prisma.shop.count({ where }),
    ]);
    const sellerIds = rows.map((row) => row.sellerProfile.id);
    const [duesRows, codDuesLimit] = await Promise.all([
      sellerIds.length
        ? this.prisma.ledgerEntry.groupBy({
            by: ["sellerProfileId"],
            where: { sellerProfileId: { in: sellerIds }, account: "COD_DUES" },
            _sum: { amount: true },
          })
        : Promise.resolve([]),
      this.settings.getNumber("wallet.codDuesLimit"),
    ]);
    const dues = new Map(
      duesRows.map((row) => [
        row.sellerProfileId,
        (row._sum.amount ?? new Prisma.Decimal(0)).negated().toFixed(2),
      ]),
    );
    return paginate(
      rows.map((row) => ({
        ...row,
        codDues: dues.get(row.sellerProfile.id) ?? "0.00",
        codDuesLimit,
      })),
      total,
      page,
      limit,
    );
  }

  async setDuesGrace(
    id: string,
    dto: DuesGraceDto,
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const shop = await this.getOrThrow(id);
    this.assertApprovedSeller(shop);
    const until = new Date(Date.now() + dto.days * 86_400_000);
    const state = await this.availability.setGrace(
      shop.id,
      until,
      dto.reason,
      actor.id,
      actor.role,
      meta,
    );
    return { ...state, reason: dto.reason };
  }

  async clearDuesGrace(id: string, actor: AuthenticatedUser, meta: RequestMeta) {
    const shop = await this.getOrThrow(id);
    this.assertApprovedSeller(shop);
    return this.availability.clearGrace(shop.id, actor.id, actor.role, meta);
  }

  async suspend(
    id: string,
    reason: string | undefined,
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const shop = await this.getOrThrow(id);
    this.assertApprovedSeller(shop);
    await this.prisma.shop.update({
      where: { id },
      data: { status: "SUSPENDED", suspendedAt: new Date(), suspensionReason: reason ?? null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "shop.suspend",
      entityType: "Shop",
      entityId: id,
      before: { status: shop.status },
      after: { status: "SUSPENDED", reason: reason ?? null },
      ...meta,
    });
  }

  async reactivate(id: string, actor: AuthenticatedUser, meta: RequestMeta) {
    const shop = await this.getOrThrow(id);
    this.assertApprovedSeller(shop);
    await this.prisma.shop.update({
      where: { id },
      data: { status: "ACTIVE", suspendedAt: null, suspensionReason: null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "shop.reactivate",
      entityType: "Shop",
      entityId: id,
      before: { status: shop.status },
      after: { status: "ACTIVE" },
      ...meta,
    });
  }

  private async getOrThrow(id: string) {
    const shop = await this.prisma.shop.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        sellerProfile: { select: { id: true, status: true } },
      },
    });
    if (!shop) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Shop not found");
    }
    return shop;
  }

  private assertApprovedSeller(shop: {
    sellerProfile: { status: string };
  }): void {
    if (shop.sellerProfile.status !== "APPROVED") {
      throw AppException.forbidden(
        ErrorCode.SELLER_NOT_APPROVED,
        "Seller must be approved before managing this shop",
      );
    }
  }
}
