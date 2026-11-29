import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { RawBodyRequest } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

import { Public } from "../../common/decorators/public.decorator";
import { safeEqual } from "../../common/utils/crypto";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { SettingsService } from "../settings/settings.service";
import { CourierConnectionService } from "./courier-connection.service";
import { CourierJobQueueService } from "./courier-job-queue.service";

const MAX_BODY_BYTES = 64 * 1024;

@ApiTags("Courier webhooks")
@Controller("webhooks/steadfast")
export class CourierWebhookController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: CourierConnectionService,
    private readonly jobs: CourierJobQueueService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Public()
  @Post(":publicId")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: "Steadfast webhook receiver (HMAC verified, raw body)" })
  async receive(
    @Param("publicId") publicId: string,
    @Req() request: RawBodyRequest<Request>,
    @Headers("authorization") authorization?: string,
    @Headers("x-signature") signature?: string,
  ) {
    const raw = request.rawBody;
    if (!raw || raw.length === 0) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Empty webhook body");
    }
    if (raw.length > MAX_BODY_BYTES) {
      throw new AppException({
        code: ErrorCode.VALIDATION_FAILED,
        message: "Webhook body is too large",
        status: 413,
      });
    }
    const connection = await this.connections.byPublicId(publicId);
    if (!connection) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Unknown webhook");
    }
    const token = this.connections.decryptToken(
      connection.webhookTokenEnc,
      connection.keyId,
    );
    if (!token) {
      throw AppException.unauthorized(
        ErrorCode.UNAUTHENTICATED,
        "Webhook token is not configured",
      );
    }
    const bearer = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : "";
    if (!bearer || !safeEqual(bearer, token)) {
      await this.recordSignatureFailure(connection.id);
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, "Invalid webhook token");
    }
    if (!signature) {
      await this.recordSignatureFailure(connection.id);
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, "Missing signature");
    }
    const expected = createHmac("sha256", token).update(raw).digest();
    const provided = Buffer.from(signature.trim(), "hex");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      await this.recordSignatureFailure(connection.id);
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, "Invalid signature");
    }

    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Invalid JSON body");
    }
    const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const updatedAt = record.updated_at;
    const eventTime =
      typeof updatedAt === "string" || typeof updatedAt === "number"
        ? new Date(updatedAt)
        : null;
    const maxAgeHours = await this.settings.getNumber("courier.webhookMaxAgeHours");
    if (
      eventTime &&
      Number.isFinite(eventTime.getTime()) &&
      Date.now() - eventTime.getTime() > maxAgeHours * 3_600_000
    ) {
      return { received: true, stale: true };
    }
    const invoice = typeof record.invoice === "string" ? record.invoice : null;
    const rawConsignmentId = record.consignment_id;
    const consignmentId =
      typeof rawConsignmentId === "string" || typeof rawConsignmentId === "number"
        ? String(rawConsignmentId)
        : null;
    const shopOrder =
      invoice || consignmentId
        ? await this.prisma.shopOrder.findFirst({
            where: {
              shopId: connection.shopId,
              OR: [
                ...(invoice ? [{ courierInvoice: invoice }] : []),
                ...(consignmentId ? [{ courierConsignmentId: consignmentId }] : []),
              ],
            },
            select: { courierStatusAt: true },
          })
        : null;
    if (
      eventTime &&
      Number.isFinite(eventTime.getTime()) &&
      shopOrder?.courierStatusAt &&
      eventTime.getTime() < shopOrder.courierStatusAt.getTime()
    ) {
      return { received: true, stale: true };
    }
    const rateLimit = await this.settings.getNumber("courier.webhookRatePerMinute");
    const recent = await this.prisma.courierWebhookEvent.count({
      where: {
        connectionId: connection.id,
        receivedAt: { gte: new Date(Date.now() - 60_000) },
      },
    });
    if (recent >= rateLimit) {
      throw new AppException({
        code: ErrorCode.TOO_MANY_REQUESTS,
        message: "Webhook rate limit exceeded for this connection",
        status: 429,
      });
    }
    const key = `sha256:${sha256(raw)}`;
    try {
      const event = await this.prisma.courierWebhookEvent.create({
        data: {
          connectionId: connection.id,
          idempotencyKey: key.slice(0, 200),
          notificationType:
            typeof body === "object" && body !== null
              ? typeof (body as Record<string, unknown>).notification_type === "string"
                ? ((body as Record<string, unknown>).notification_type as string)
                : null
              : null,
          rawBody: body as Prisma.InputJsonValue,
          signatureValid: true,
        },
      });
      await this.connections.markWebhook(connection.id);
      await this.jobs.enqueue("WEBHOOK_PROCESS", { eventId: event.id });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return { received: true, duplicate: true };
      }
      throw error;
    }
    return { received: true };
  }

  private async recordSignatureFailure(connectionId: string): Promise<void> {
    const now = new Date();
    const open = await this.prisma.courierIssue.findFirst({
      where: {
        connectionId,
        type: "WEBHOOK_SIGNATURE_FAILURES",
        status: "OPEN",
      },
      select: { id: true, details: true },
    });
    const details = (open?.details ?? {}) as Record<string, unknown>;
    const rawNotifiedAt = details.lastNotifiedAt;
    const lastNotifiedAt =
      typeof rawNotifiedAt === "string" || typeof rawNotifiedAt === "number"
        ? new Date(rawNotifiedAt)
        : null;
    const shouldNotify =
      !lastNotifiedAt ||
      !Number.isFinite(lastNotifiedAt.getTime()) ||
      now.getTime() - lastNotifiedAt.getTime() >= 3_600_000;
    if (!open) {
      await this.prisma.courierIssue.create({
        data: {
          connectionId,
          type: "WEBHOOK_SIGNATURE_FAILURES",
          details: { firstFailureAt: now.toISOString(), lastNotifiedAt: now.toISOString() },
        },
      });
    } else if (shouldNotify) {
      await this.prisma.courierIssue.update({
        where: { id: open.id },
        data: {
          details: {
            ...details,
            lastFailureAt: now.toISOString(),
            lastNotifiedAt: now.toISOString(),
          },
        },
      });
    }
    if (shouldNotify) {
      await this.notifications.createForAdmins({
        type: "SYSTEM",
        title: "Courier webhook signature failures",
        body: "A Steadfast webhook connection has repeated invalid signature or token attempts.",
        data: { connectionId, issueType: "WEBHOOK_SIGNATURE_FAILURES" },
      });
    }
  }
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
