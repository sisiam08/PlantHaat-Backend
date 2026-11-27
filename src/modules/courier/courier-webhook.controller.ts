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
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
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
    @Headers("idempotency-key") idempotencyKey?: string,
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
    const token = this.connections.decryptToken(connection.webhookTokenEnc);
    if (!token) {
      throw AppException.unauthorized(
        ErrorCode.UNAUTHENTICATED,
        "Webhook token is not configured",
      );
    }
    const bearer = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : "";
    if (!bearer || bearer !== token) {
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
    const key = idempotencyKey?.trim() || `sha256:${sha256(raw)}`;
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
    const open = await this.prisma.courierIssue.findFirst({
      where: {
        connectionId,
        type: "WEBHOOK_SIGNATURE_FAILURES",
        status: "OPEN",
      },
    });
    if (!open) {
      await this.prisma.courierIssue.create({
        data: {
          connectionId,
          type: "WEBHOOK_SIGNATURE_FAILURES",
          details: { firstFailureAt: new Date().toISOString() },
        },
      });
    }
  }
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}





