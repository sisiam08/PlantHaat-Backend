import { Injectable, Logger } from "@nestjs/common";

import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { randomChars } from "../../common/utils/crypto";
import { normalizeBdPhone } from "../../common/utils/phone";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { CourierConnectionService } from "./courier-connection.service";
import { CourierCryptoService } from "./courier-crypto.service";
import { CourierJobQueueService } from "./courier-job-queue.service";
import {
  SteadfastCourierClient,
  SteadfastError,
  type SteadfastCredentials,
} from "./steadfast-courier.client";

export interface CourierBookingResult {
  invoice: string;
  consignmentId: string | null;
  trackingCode: string | null;
  trackingLink: string | null;
  rawStatus: string | null;
  codAmount: Prisma.Decimal;
  bookedAt: Date;
}

const FORBIDDEN_CHARACTERS = /[{}<>\\$]/g;

export function sanitizeCourierText(value: string, maxLength: number): string {
  return value
    .replace(FORBIDDEN_CHARACTERS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function composeCourierNote(lines: string[], maxLength = 480): string {
  let note = "";
  for (const raw of lines) {
    const line = sanitizeCourierText(raw, maxLength);
    if (!line) continue;
    const candidate = note ? `${note} | ${line}` : line;
    if (candidate.length > maxLength) break;
    note = candidate;
  }
  return note;
}

@Injectable()
export class CourierBookingService {
  private readonly logger = new Logger(CourierBookingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: CourierConnectionService,
    private readonly client: SteadfastCourierClient,
    private readonly settings: SettingsService,
    private readonly jobs: CourierJobQueueService,
    private readonly crypto: CourierCryptoService,
  ) {}

  async prepare(shopOrderId: string): Promise<CourierBookingResult | null> {
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: shopOrderId },
      include: {
        items: { orderBy: { createdAt: "asc" } },
        order: true,
        shop: {
          select: {
            id: true,
            name: true,
            pickupThana: { select: { steadfastPoliceStationId: true, name: true } },
          },
        },
      },
    });
    if (!shopOrder) {
      throw AppException.notFound(ErrorCode.ORDER_NOT_FOUND, "Order not found");
    }
    const connection = await this.connections.activeForShop(shopOrder.shopId);
    if (!connection) {
      if (await this.settings.getBoolean("courier.steadfast.required")) {
        throw AppException.badRequest(
          ErrorCode.COURIER_CONNECTION_REQUIRED,
          "Connect a Steadfast account before packing orders",
        );
      }
      return null;
    }
    if (shopOrder.courierBookingStatus === "BOOKED") {
      return this.fromExisting(shopOrder);
    }

    let phone: string;
    try {
      phone = normalizeBdPhone(shopOrder.order.contactPhone).replace(/^\+88/, "");
    } catch {
      throw AppException.badRequest(
        ErrorCode.COURIER_VALIDATION,
        "The delivery phone number is not valid for Steadfast",
      );
    }

    const invoice = await this.resolveInvoice(shopOrder.id, shopOrder.shopOrderNumber);
    const platformLine = await this.settings.get<string>(
      shopOrder.order.paymentMethod === "COD"
        ? "courier.note.platformLine"
        : "courier.note.prepaidLine",
    );
    const payload = {
      invoice,
      recipient_name: sanitizeCourierText(shopOrder.order.contactName, 100),
      recipient_phone: phone,
      recipient_address: sanitizeCourierText(
        [
          shopOrder.order.shippingDistrictName,
          shopOrder.order.shippingThanaName,
          shopOrder.order.shippingArea,
          shopOrder.order.shippingAddressLine,
        ]
          .filter(Boolean)
          .join(", "),
        490,
      ),
      cod_amount:
        shopOrder.order.paymentMethod === "COD" ? Number(shopOrder.total.toString()) : 0,
      note: composeCourierNote([
        platformLine,
        shopOrder.order.deliveryNote,
        connection.defaultNote,
      ].filter((value): value is string => Boolean(value))),
      item_description: sanitizeCourierText(this.itemDescription(shopOrder.items), 255),
      total_lot: shopOrder.items.reduce((sum, item) => sum + item.quantity, 0),
    };
    if (!payload.recipient_address) {
      throw AppException.badRequest(
        ErrorCode.COURIER_VALIDATION,
        "The delivery address is empty",
      );
    }

    const attempt = await this.startAttempt(shopOrder.id, invoice, payload);
    try {
      const response = await this.client.createBulkOrderExtended(
        connection.credentials,
        payload,
      );
      const entry = Array.isArray(response.data) ? response.data[0] : undefined;
      if (!entry) {
        throw new SteadfastError("Steadfast returned no booking entry", "INVALID_RESPONSE");
      }
      if (entry.status === "success" && entry.consignment_id) {
        await this.finishAttempt(attempt.id, "SUCCESS", "BOOKED", {
          status: entry.status,
          consignment_id: entry.consignment_id,
          tracking_code: entry.tracking_code ?? null,
        });
        return {
          invoice,
          consignmentId: String(entry.consignment_id),
          trackingCode: entry.tracking_code ?? null,
          trackingLink: entry.tracking_link ?? null,
          rawStatus: "in_review",
          codAmount: new Prisma.Decimal(payload.cod_amount),
          bookedAt: new Date(),
        };
      }
      const errors = entry.error
        ? Array.isArray(entry.error)
          ? entry.error
          : [entry.error]
        : [];
      if (errors.some((value) => /already.?exists/i.test(String(value)))) {
        if (!attempt.invoice || attempt.invoice !== invoice) {
          await this.finishAttempt(attempt.id, "FAILED", "INVOICE_NOT_GENERATED", {
            error: errors,
          });
          await this.recordUnsafeDuplicateInvoice(shopOrder.id, connection.id, invoice);
          throw AppException.badRequest(
            ErrorCode.COURIER_BOOKING_REFUSED,
            "Steadfast reported a duplicate invoice that PlantHaat did not generate",
          );
        }
        return this.adoptExisting(
          connection.credentials,
          invoice,
          attempt.id,
          new Prisma.Decimal(payload.cod_amount),
        );
      }
      await this.finishAttempt(attempt.id, "FAILED", "COURIER_BOOKING_REFUSED", {
        status: entry.status ?? null,
        error: errors,
      });
      throw AppException.badRequest(
        ErrorCode.COURIER_BOOKING_REFUSED,
        "Steadfast refused this booking",
        { errors },
      );
    } catch (error) {
      return this.handleBookingError(
        error,
        attempt.id,
        invoice,
        connection.credentials,
        new Prisma.Decimal(payload.cod_amount),
        connection.id,
        shopOrder.shopId,
      );
    }
  }

  async schedulePickupDelay(shopOrderId: string): Promise<void> {
    const hours = await this.settings.getNumber("courier.pickupDelayHours");
    await this.jobs.enqueue(
      "PICKUP_DELAY_CHECK",
      { shopOrderId },
      { runAt: new Date(Date.now() + hours * 3_600_000) },
    );
  }

  async requestReturn(shopOrderId: string, reason: string): Promise<void> {
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: shopOrderId },
      select: {
        id: true,
        shopId: true,
        courierBookingStatus: true,
        courierStatus: true,
        courierConsignmentId: true,
        courierInvoice: true,
      },
    });
    if (
      !shopOrder ||
      shopOrder.courierBookingStatus !== "BOOKED" ||
      !shopOrder.courierConsignmentId
    ) {
      return;
    }
    if (shopOrder.courierStatus?.toLowerCase() === "delivered") {
      throw AppException.badRequest(
        ErrorCode.COURIER_ALREADY_DELIVERED,
        "The courier has already delivered this parcel; use the return/complaint route",
      );
    }
    const connection = await this.connections.activeForShop(shopOrder.shopId);
    if (!connection) {
      await this.jobs.enqueue("RETURN_FOLLOW_UP", {
        shopOrderId,
        reason,
        attempts: 0,
      });
      return;
    }
    try {
      await this.client.createReturnRequest(connection.credentials, {
        consignment_id: Number(shopOrder.courierConsignmentId),
        invoice: shopOrder.courierInvoice ?? undefined,
        reason: sanitizeCourierText(reason, 500),
      });
      await this.prisma.shopOrder.update({
        where: { id: shopOrderId },
        data: { courierReturnStatus: "requested" },
      });
    } catch (error) {
      if (error instanceof SteadfastError && error.status === 422) {
        const body = JSON.stringify(error.body ?? "");
        if (/deliver/i.test(body)) {
          throw AppException.badRequest(
            ErrorCode.COURIER_ALREADY_DELIVERED,
            "The courier has already delivered this parcel",
          );
        }
        await this.prisma.shopOrder.update({
          where: { id: shopOrderId },
          data: { courierReturnStatus: "requested" },
        });
        return;
      }
      await this.jobs.enqueue("RETURN_FOLLOW_UP", {
        shopOrderId,
        reason,
        attempts: 1,
      });
    }
  }

  private async resolveInvoice(shopOrderId: string, shopOrderNumber: string): Promise<string> {
    const existing = await this.prisma.courierBookingAttempt.findFirst({
      where: { shopOrderId, invoice: { not: null } },
      orderBy: { startedAt: "desc" },
      select: { invoice: true },
    });
    if (existing?.invoice) return existing.invoice;
    const base = sanitizeInvoice(shopOrderNumber).slice(0, 80);
    return `PH-${base}-${randomChars(8, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`;
  }

  private async recordUnsafeDuplicateInvoice(
    shopOrderId: string,
    connectionId: string,
    invoice: string,
  ): Promise<void> {
    const existing = await this.prisma.courierIssue.findFirst({
      where: {
        shopOrderId,
        connectionId,
        type: "BOOKING_REPEATEDLY_FAILED",
        status: "OPEN",
      },
      select: { id: true },
    });
    if (existing) return;
    await this.prisma.courierIssue.create({
      data: {
        shopOrderId,
        connectionId,
        type: "BOOKING_REPEATEDLY_FAILED",
        details: {
          reason: "INVOICE_NOT_GENERATED_BY_PLANTHAAT",
          invoice,
        },
      },
    });
  }

  private async startAttempt(
    shopOrderId: string,
    invoice: string,
    payload: Record<string, unknown>,
  ) {
    const requestHash = this.crypto.digest(JSON.stringify(payload));
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "ShopOrder" WHERE "id" = ${shopOrderId} FOR UPDATE`;
      const active = await tx.courierBookingAttempt.findFirst({
        where: {
          shopOrderId,
          state: "BOOKING",
          startedAt: { gte: new Date(Date.now() - 2 * 60_000) },
        },
      });
      if (active) {
        throw new AppException({
          code: ErrorCode.COURIER_BOOKING_IN_PROGRESS,
          message: "A booking is already in progress for this order",
          status: 409,
        });
      }
      return tx.courierBookingAttempt.create({
        data: {
          shopOrderId,
          state: "BOOKING",
          invoice,
          requestHash,
          outcomeCode: invoice,
        },
      });
    });
  }

  private async finishAttempt(
    id: string,
    state: "SUCCESS" | "FAILED" | "UNKNOWN",
    outcomeCode: string,
    responseRedacted: Record<string, unknown>,
  ) {
    await this.prisma.courierBookingAttempt.update({
      where: { id },
      data: {
        state,
        outcomeCode,
        responseRedacted: responseRedacted as Prisma.InputJsonValue,
        finishedAt: new Date(),
      },
    });
  }

  private async handleBookingError(
    error: unknown,
    attemptId: string,
    invoice: string,
    credentials: SteadfastCredentials,
    codAmount: Prisma.Decimal,
    connectionId: string,
    shopId: string,
  ): Promise<CourierBookingResult> {
    if (error instanceof AppException) throw error;
    if (!(error instanceof SteadfastError)) {
      await this.finishAttempt(attemptId, "FAILED", "COURIER_UNAVAILABLE", {});
      throw AppException.badRequest(
        ErrorCode.COURIER_UNAVAILABLE,
        "Could not reach Steadfast",
      );
    }
    if (error.status === 401) {
      await this.finishAttempt(attemptId, "FAILED", "COURIER_AUTH_FAILED", {});
      await this.connections.markInvalid(connectionId, shopId, "COURIER_AUTH_FAILED");
      throw AppException.unauthorized(
        ErrorCode.COURIER_AUTH_FAILED,
        "Steadfast rejected this shop's API key",
      );
    }
    if (error.status === 403) {
      await this.finishAttempt(attemptId, "FAILED", "COURIER_ACCOUNT_RESTRICTED", {});
      throw AppException.forbidden(
        ErrorCode.COURIER_ACCOUNT_RESTRICTED,
        "The Steadfast account is inactive or needs KYC",
      );
    }
    if (error.status === 422 || error.status === 400) {
      const errors = extractErrors(error.body);
      await this.finishAttempt(attemptId, "FAILED", "COURIER_VALIDATION", { errors });
      throw AppException.badRequest(
        ErrorCode.COURIER_VALIDATION,
        "Steadfast rejected the parcel details",
        { errors },
      );
    }
    if (error.status === 429) {
      await this.finishAttempt(attemptId, "FAILED", "COURIER_RATE_LIMITED", {});
      throw new AppException({
        code: ErrorCode.COURIER_RATE_LIMITED,
        message: "Steadfast is rate limiting bookings; try again later",
        status: 429,
      });
    }

    // Timeout, 5xx, network: the parcel may exist. Reconcile before retrying.
    await this.finishAttempt(attemptId, "UNKNOWN", "COURIER_BOOKING_UNKNOWN", {
      kind: error.kind,
      status: error.status ?? null,
    });
    try {
      return await this.adoptExisting(credentials, invoice, attemptId, codAmount);
    } catch {
      await this.finishAttempt(attemptId, "FAILED", "COURIER_UNAVAILABLE", {});
      throw AppException.badRequest(
        ErrorCode.COURIER_UNAVAILABLE,
        "Steadfast did not respond and the parcel could not be confirmed",
      );
    }
  }

  private async adoptExisting(
    credentials: SteadfastCredentials,
    invoice: string,
    attemptId: string,
    codAmount: Prisma.Decimal,
  ): Promise<CourierBookingResult> {
    let consignmentId: string | null = null;
    let rawStatus = "in_review";
    try {
      const status = await this.client.statusByInvoice(credentials, invoice);
      const raw = status;
      const consignment = raw.consignment as Record<string, unknown> | undefined;
      consignmentId =
        raw.consignment_id !== undefined
          ? asString(raw.consignment_id) || null
          : consignment?.consignment_id !== undefined
            ? asString(consignment.consignment_id) || null
            : null;
      rawStatus = asString(raw.status, asString(consignment?.status, "in_review"));
    } catch {
      // Fall through to trackings.
    }
    try {
      const trackings = await this.client.trackingsByInvoice(credentials, invoice);
      const list = Array.isArray(trackings.tracking) ? trackings.tracking : [];
      const first = list[0] as Record<string, unknown> | undefined;
      if (!consignmentId && first?.consignment_id !== undefined) {
        consignmentId = asString(first.consignment_id) || null;
      }
    } catch {
      // No tracking yet.
    }
    if (!consignmentId) throw new Error("Parcel not found");
    await this.finishAttempt(attemptId, "SUCCESS", "BOOKED_ADOPTED", {
      consignment_id: consignmentId,
      status: rawStatus,
    });
    return {
      invoice,
      consignmentId,
      trackingCode: null,
      trackingLink: null,
      rawStatus,
      codAmount,
      bookedAt: new Date(),
    };
  }

  private fromExisting(shopOrder: {
    courierInvoice: string | null;
    courierConsignmentId: string | null;
    courierTrackingCode: string | null;
    courierTrackingLink: string | null;
    courierStatus: string | null;
    courierBookedCodAmount: Prisma.Decimal | null;
    courierBookedAt: Date | null;
  }): CourierBookingResult {
    return {
      invoice: shopOrder.courierInvoice ?? "",
      consignmentId: shopOrder.courierConsignmentId,
      trackingCode: shopOrder.courierTrackingCode,
      trackingLink: shopOrder.courierTrackingLink,
      rawStatus: shopOrder.courierStatus,
      codAmount: shopOrder.courierBookedCodAmount ?? new Prisma.Decimal(0),
      bookedAt: shopOrder.courierBookedAt ?? new Date(),
    };
  }

  private itemDescription(items: { productName: string; quantity: number }[]): string {
    const total = items.reduce((sum, item) => sum + item.quantity, 0);
    const names = items.map((item) => item.productName).join(", ");
    const base = `Plants (${total} item${total === 1 ? "" : "s"})`;
    return names ? `${base}: ${names}` : base;
  }
}

function sanitizeInvoice(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100);
}


function extractErrors(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  if (Array.isArray(record.errors)) return record.errors.map(String);
  if (record.errors && typeof record.errors === "object") {
    return Object.values(record.errors as Record<string, unknown>).flatMap((value) =>
      Array.isArray(value) ? value.map(String) : [String(value)],
    );
  }
  if (Array.isArray(record.error)) return record.error.map(String);
  if (typeof record.message === "string") return [record.message];
  return [];
}



function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : fallback;
}
