import { Injectable } from "@nestjs/common";

import { resolvePagination } from "../../common/dto/pagination-query.dto";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { maskAdminPayload } from "../../common/utils/pii";
import { paginate } from "../../common/types/paginated";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { OrdersService } from "../orders/orders.service";
import { CourierConnectionService } from "./courier-connection.service";
import { CourierJobQueueService } from "./courier-job-queue.service";
import { CourierPayoutService } from "./courier-payout.service";
import { CourierStatsService } from "./courier-stats.service";
import { DeliveryVarianceService } from "./delivery-variance.service";
import type {
  AdminCourierQueryDto,
  CourierPayoutQueryDto,
  ResolveCourierIssueDto,
  ResolvePartialDeliveryDto,
  VarianceQueryDto,
} from "./dto/courier.dto";

@Injectable()
export class AdminCourierService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly jobs: CourierJobQueueService,
    private readonly orders: OrdersService,
    private readonly payoutService: CourierPayoutService,
    private readonly varianceService: DeliveryVarianceService,
    private readonly stats: CourierStatsService,
    private readonly connectionService: CourierConnectionService,
  ) {}

  async connections(query: AdminCourierQueryDto) {
    const { page, limit, skip } = resolvePagination(query);
    const where: Prisma.CourierConnectionWhereInput = {
      ...(query.status ? { status: query.status as never } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.courierConnection.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip,
        take: limit,
        include: {
          shop: {
            select: {
              id: true,
              name: true,
              sellerProfile: { select: { userId: true } },
            },
          },
          issues: {
            where: { status: "OPEN" },
            select: { id: true, type: true, createdAt: true },
          },
        },
      }),
      this.prisma.courierConnection.count({ where }),
    ]);
    return paginate(
      rows.map((row) => ({
        id: row.id,
        shopId: row.shopId,
        shopName: row.shop.name,
        provider: row.provider,
        status: row.status,
        lastVerifiedAt: row.lastVerifiedAt,
        lastWebhookAt: row.lastWebhookAt,
        lastBalance: row.lastBalance,
        lastErrorCode: row.lastErrorCode,
        webhookPublicId: row.webhookPublicId,
        openIssueCount: row.issues.length,
        openIssues: row.issues,
        stats: row.status === "ACTIVE" ? this.stats.peek(row.shopId) : null,
      })),
      total,
      page,
      limit,
    );
  }

  async setStatus(id: string, actorId: string, status: "ACTIVE" | "DISABLED_BY_ADMIN") {
    if (status === "ACTIVE") {
      const result = await this.connectionService.enableByAdmin(id);
      await this.audit.record({
        actorId,
        action: "courier.connection.status",
        entityType: "CourierConnection",
        entityId: id,
        after: { status: result.status },
      });
      return result;
    }
    const connection = await this.prisma.courierConnection.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!connection) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Courier connection not found");
    }
    await this.prisma.courierConnection.update({
      where: { id },
      data: { status },
    });
    await this.audit.record({
      actorId,
      action: "courier.connection.status",
      entityType: "CourierConnection",
      entityId: id,
      after: { status },
    });
    return { id, status };
  }

  async issues(query: AdminCourierQueryDto) {
    const { page, limit, skip } = resolvePagination(query);
    const where: Prisma.CourierIssueWhereInput = {
      ...(query.status ? { status: query.status as never } : {}),
      ...(query.type ? { type: query.type as never } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.courierIssue.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          connection: { select: { id: true, shopId: true, shop: { select: { name: true } } } },
          shopOrder: { select: { id: true, shopOrderNumber: true } },
        },
      }),
      this.prisma.courierIssue.count({ where }),
    ]);
    return paginate(rows, total, page, limit);
  }

  async resolveIssue(id: string, actorId: string, dto: ResolveCourierIssueDto) {
    const issue = await this.prisma.courierIssue.findUnique({ where: { id } });
    if (!issue) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Courier issue not found");
    }
    const updated = await this.prisma.courierIssue.update({
      where: { id },
      data: {
        status: dto.status,
        resolvedById: actorId,
        resolvedAt: new Date(),
        resolutionNote: dto.note ?? null,
      },
    });
    await this.audit.record({
      actorId,
      action: "courier.issue.resolve",
      entityType: "CourierIssue",
      entityId: id,
      after: { status: dto.status },
    });
    return updated;
  }

  async resolvePartialIssue(
    id: string,
    actorId: string,
    dto: ResolvePartialDeliveryDto,
  ) {
    const issue = await this.prisma.courierIssue.findUnique({
      where: { id },
      include: { shopOrder: { select: { id: true, status: true } } },
    });
    if (!issue) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Courier issue not found");
    }
    if (issue.type !== "PARTIAL_DELIVERY" || !issue.shopOrder) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "This issue is not a partial-delivery issue with an order",
      );
    }
    if (issue.status !== "OPEN") {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "This issue has already been resolved",
      );
    }
    const note = dto.note.trim();
    if (note.length < 5) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Add a note explaining what the rider confirmed",
      );
    }
    const current = issue.shopOrder.status;
    if (current === "DELIVERED") {
      if (dto.outcome !== "DELIVERED") {
        throw AppException.badRequest(
          ErrorCode.INVALID_STATUS_TRANSITION,
          "The order is already delivered",
        );
      }
    } else if (current === "PACKED") {
      await this.orders.applyCourierTransition(issue.shopOrder.id, "SHIPPED", {
        note: "Courier reported partial delivery",
      });
      await this.applyPartialOutcome(issue.shopOrder.id, dto.outcome, note);
    } else if (current === "SHIPPED") {
      await this.applyPartialOutcome(issue.shopOrder.id, dto.outcome, note);
    } else {
      throw AppException.badRequest(
        ErrorCode.INVALID_STATUS_TRANSITION,
        `A partial delivery cannot be resolved while the order is ${current}`,
      );
    }
    const updated = await this.prisma.courierIssue.update({
      where: { id },
      data: {
        status: "RESOLVED",
        resolvedById: actorId,
        resolvedAt: new Date(),
        resolutionNote: `Partial delivery ${dto.outcome.toLowerCase()}: ${note}`,
      },
    });
    await this.audit.record({
      actorId,
      action: "courier.issue.resolve_partial",
      entityType: "CourierIssue",
      entityId: id,
      before: { status: "OPEN", orderStatus: current },
      after: {
        status: "RESOLVED",
        outcome: dto.outcome,
        orderStatus: dto.outcome,
        shopOrderId: issue.shopOrder.id,
      },
    });
    return updated;
  }

  private async applyPartialOutcome(
    shopOrderId: string,
    outcome: "DELIVERED" | "FAILED",
    note: string,
  ) {
    if (outcome === "DELIVERED") {
      await this.orders.applyCourierTransition(shopOrderId, "DELIVERED", {
        deliveredAt: new Date(),
        deliveredAtSource: "COURIER",
        skipDeliveryProof: true,
        note,
      });
      return;
    }
    await this.orders.applyCourierTransition(shopOrderId, "FAILED_DELIVERY", {
      note,
    });
  }

  async payouts(query: CourierPayoutQueryDto) {
    return this.payoutService.listForAdmin(query);
  }

  async syncPayouts(actorId: string) {
    const queued = await this.payoutService.enqueueForAll();
    await this.audit.record({
      actorId,
      action: "courier.payouts.sync",
      entityType: "CourierPayout",
      after: { connections: queued },
    });
    return { queued };
  }

  async varianceReport(query: VarianceQueryDto) {
    return this.varianceService.report(query);
  }

  async bookingFailures(query: AdminCourierQueryDto) {
    const { page, limit, skip } = resolvePagination(query);
    const where: Prisma.CourierBookingAttemptWhereInput = {
      state: { in: ["FAILED", "UNKNOWN"] },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.courierBookingAttempt.findMany({
        where,
        orderBy: { startedAt: "desc" },
        skip,
        take: limit,
        include: {
          shopOrder: {
            select: {
              id: true,
              shopOrderNumber: true,
              shop: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.courierBookingAttempt.count({ where }),
    ]);
    return paginate(
      rows.map((row) => ({
        ...row,
        responseRedacted: maskAdminPayload(row.responseRedacted) as Prisma.JsonValue,
      })),
      total,
      page,
      limit,
    );
  }

  async webhooks(query: AdminCourierQueryDto) {
    const { page, limit, skip } = resolvePagination(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.courierWebhookEvent.findMany({
        orderBy: { receivedAt: "desc" },
        skip,
        take: limit,
        include: {
          connection: { select: { id: true, shopId: true, shop: { select: { name: true } } } },
        },
      }),
      this.prisma.courierWebhookEvent.count(),
    ]);
    return paginate(
      rows.map((row) => ({ ...row, rawBody: maskAdminPayload(row.rawBody) })),
      total,
      page,
      limit,
    );
  }

  async revealWebhook(id: string, actorId: string) {
    const event = await this.prisma.courierWebhookEvent.findUnique({ where: { id } });
    if (!event) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Webhook event not found");
    }
    await this.audit.record({
      actorId,
      action: "courier.webhook.reveal",
      entityType: "CourierWebhookEvent",
      entityId: id,
    });
    return { rawBody: event.rawBody, revealed: true };
  }

  async revealBookingAttempt(id: string, actorId: string) {
    const attempt = await this.prisma.courierBookingAttempt.findUnique({ where: { id } });
    if (!attempt) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Booking attempt not found");
    }
    await this.audit.record({
      actorId,
      action: "courier.booking_attempt.reveal",
      entityType: "CourierBookingAttempt",
      entityId: id,
    });
    return { responseRedacted: attempt.responseRedacted, revealed: true };
  }

  async health() {
    const [unprocessed, failed, retrying, oldest, signatureFailures] =
      await Promise.all([
        this.prisma.courierWebhookEvent.count({
          where: { processedAt: null, processingError: null },
        }),
        this.prisma.courierWebhookEvent.count({
          where: { processedAt: null, processingError: { not: null } },
        }),
        this.prisma.courierJob.count({ where: { attempts: { gt: 0 } } }),
        this.prisma.courierJob.findFirst({
          orderBy: { runAt: "asc" },
          select: { runAt: true },
        }),
        this.prisma.courierIssue.count({
          where: { type: "WEBHOOK_SIGNATURE_FAILURES", status: "OPEN" },
        }),
      ]);
    return {
      unprocessedWebhooks: unprocessed,
      failedWebhooks: failed,
      retryingJobs: retrying,
      oldestQueueAgeSeconds: oldest
        ? Math.max(0, Math.floor((Date.now() - oldest.runAt.getTime()) / 1000))
        : 0,
      openSignatureFailures: signatureFailures,
    };
  }

  async replayWebhook(id: string, actorId: string) {
    const event = await this.prisma.courierWebhookEvent.findUnique({ where: { id } });
    if (!event) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Webhook event not found");
    }
    await this.prisma.courierWebhookEvent.update({
      where: { id },
      data: { processedAt: null, processingError: null },
    });
    await this.jobs.enqueue("WEBHOOK_PROCESS", { eventId: id });
    await this.audit.record({
      actorId,
      action: "courier.webhook.replay",
      entityType: "CourierWebhookEvent",
      entityId: id,
    });
    return { queued: true };
  }

}
