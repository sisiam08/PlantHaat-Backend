import { forwardRef, Inject, Injectable, Logger } from "@nestjs/common";

import { sha256Hex } from "../../common/utils/crypto";
import { Prisma } from "../../generated/prisma/client";
import type { CourierJob } from "../../generated/prisma/client";
import type {
  CourierIssueType,
  CourierTrackingSource,
  OrderStatus,
} from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { OrdersService } from "../orders/orders.service";
import { SettingsService } from "../settings/settings.service";
import { CourierBookingService } from "./courier-booking.service";
import { CourierConnectionService } from "./courier-connection.service";
import { mapCourierStatus } from "./courier-status.mapper";
import {
  SteadfastCourierClient,
  SteadfastError,
} from "./steadfast-courier.client";
import { CourierJobQueueService } from "./courier-job-queue.service";
import { CourierPayoutService } from "./courier-payout.service";

const POLL_FLOOR_MS = 60_000;
const TERMINAL_STATUSES: OrderStatus[] = ["DELIVERED", "CANCELLED", "FAILED_DELIVERY"];

@Injectable()
export class CourierSyncService {
  private readonly logger = new Logger(CourierSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: CourierConnectionService,
    private readonly client: SteadfastCourierClient,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly booking: CourierBookingService,
    private readonly jobs: CourierJobQueueService,
    @Inject(forwardRef(() => OrdersService))
    private readonly orders: OrdersService,
    private readonly payouts: CourierPayoutService,
  ) {}

  async processJob(job: CourierJob): Promise<void> {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    switch (job.type) {
      case "PICKUP_REQUEST":
        await this.processPickup(asString(payload.shopOrderId));
        return;
      case "WEBHOOK_PROCESS":
        await this.processWebhookEvent(asString(payload.eventId));
        return;
      case "POLL_ORDER":
        await this.pollOrder(asString(payload.shopOrderId));
        return;
      case "RETURN_FOLLOW_UP":
        await this.processReturnFollowUp(payload);
        return;
      case "PAYOUT_SYNC":
        await this.payouts.syncForConnection(asString(payload.connectionId));
        return;
      default:
        return;
    }
  }

  async processWebhookEvent(eventId: string): Promise<void> {
    const event = await this.prisma.courierWebhookEvent.findUnique({
      where: { id: eventId },
      include: { connection: { select: { id: true, shopId: true } } },
    });
    if (!event || event.processedAt) return;
    try {
      const body = (event.rawBody ?? {}) as Record<string, unknown>;
      const type = asString(body.notification_type, asString(event.notificationType));
      if (type === "payment_request") {
        await this.jobs.enqueue("PAYOUT_SYNC", { connectionId: event.connection.id });
        await this.prisma.courierWebhookEvent.update({
          where: { id: event.id },
          data: { processedAt: new Date(), processingError: null },
        });
        return;
      }
      const invoice = asString(body.invoice) || null;
      const consignmentId =
        body.consignment_id !== undefined && body.consignment_id !== null
          ? asString(body.consignment_id) || null
          : null;
      const shopOrder = await this.prisma.shopOrder.findFirst({
        where: {
          shopId: event.connection.shopId,
          ...(invoice || consignmentId
            ? {
                OR: [
                  ...(invoice ? [{ courierInvoice: invoice }] : []),
                  ...(consignmentId ? [{ courierConsignmentId: consignmentId }] : []),
                ],
              }
            : { id: "__none__" }),
        },
        select: { id: true },
      });
      if (!shopOrder) {
        await this.prisma.courierWebhookEvent.update({
          where: { id: event.id },
          data: { processedAt: new Date(), processingError: "ORDER_NOT_FOUND" },
        });
        return;
      }
      await this.handleWebhookBody(type, body, shopOrder.id, event.connection.id);
      await this.prisma.courierWebhookEvent.update({
        where: { id: event.id },
        data: { processedAt: new Date(), processingError: null },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      await this.prisma.courierWebhookEvent.update({
        where: { id: event.id },
        data: { processingError: message.slice(0, 500) },
      });
      throw error;
    }
  }

  async processPickup(shopOrderId: string): Promise<void> {
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: shopOrderId },
      select: {
        id: true,
        shopId: true,
        status: true,
        courierBookingStatus: true,
        shop: {
          select: {
            pickupThana: { select: { steadfastPoliceStationId: true } },
          },
        },
      },
    });
    if (!shopOrder) return;
    const connection = await this.connections.activeForShop(shopOrder.shopId);
    if (!connection) return;
    if (
      !connection.pickupAddressId ||
      !connection.pickupContactNumber ||
      !connection.pickupAddressText ||
      !shopOrder.shop.pickupThana?.steadfastPoliceStationId
    ) {
      await this.pickupFailed(shopOrder.id, connection.id, shopOrder.shopId, "PICKUP_INCOMPLETE");
      return;
    }
    const estimate = await this.prisma.shopOrder.count({
      where: { shopId: shopOrder.shopId, status: "PACKED", courierPickupStatus: "NONE" },
    });
    const defaultEstimate = await this.settings.getNumber("courier.pickup.defaultEstimate");
    try {
      await this.client.createPickupRequest(connection.credentials, {
        address_id: connection.pickupAddressId,
        police_station_id: shopOrder.shop.pickupThana.steadfastPoliceStationId,
        address: connection.pickupAddressText,
        contact_number: connection.pickupContactNumber,
        note: connection.defaultNote ?? "",
        estm_qty: Math.max(1, estimate || defaultEstimate),
      });
      await this.prisma.shopOrder.update({
        where: { id: shopOrder.id },
        data: { courierPickupStatus: "REQUESTED" },
      });
    } catch (error) {
      if (error instanceof SteadfastError && error.status === 409) {
        await this.prisma.shopOrder.update({
          where: { id: shopOrder.id },
          data: { courierPickupStatus: "REQUESTED" },
        });
        return;
      }
      if (error instanceof SteadfastError && error.status === 401) {
        await this.connections.markInvalid(connection.id, shopOrder.shopId, "COURIER_AUTH_FAILED");
        await this.pickupFailed(shopOrder.id, connection.id, shopOrder.shopId, "COURIER_AUTH_FAILED");
        return;
      }
      if (
        error instanceof SteadfastError &&
        (error.status === 403 || error.status === 422 || error.status === 400)
      ) {
        await this.pickupFailed(
          shopOrder.id,
          connection.id,
          shopOrder.shopId,
          `HTTP_${error.status}`,
        );
        return;
      }
      throw error;
    }
  }

  async pollOrder(shopOrderId: string): Promise<void> {
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: shopOrderId },
      select: {
        id: true,
        shopId: true,
        status: true,
        courierBookingStatus: true,
        courierConsignmentId: true,
        courierInvoice: true,
        courierLastPolledAt: true,
        courierBookedAt: true,
      },
    });
    if (!shopOrder || shopOrder.courierBookingStatus !== "BOOKED") return;
    if (TERMINAL_STATUSES.includes(shopOrder.status)) return;
    if (!shopOrder.courierConsignmentId) return;
    if (
      shopOrder.courierLastPolledAt &&
      Date.now() - shopOrder.courierLastPolledAt.getTime() < POLL_FLOOR_MS
    ) {
      return;
    }
    const connection = await this.connections.activeForShop(shopOrder.shopId);
    if (!connection) return;
    const claimed = await this.prisma.shopOrder.updateMany({
      where: {
        id: shopOrder.id,
        courierBookingStatus: "BOOKED",
        status: { notIn: TERMINAL_STATUSES },
        courierConsignmentId: { not: null },
        OR: [
          { courierLastPolledAt: null },
          { courierLastPolledAt: { lt: new Date(Date.now() - POLL_FLOOR_MS) } },
        ],
      },
      data: { courierLastPolledAt: new Date() },
    });
    if (claimed.count === 0) return;
    try {
      const response = await this.client.statusWithReturnByCid(
        connection.credentials,
        shopOrder.courierConsignmentId,
      );
      const trackingResponse = await this.client
        .trackingsByInvoice(connection.credentials, shopOrder.courierInvoice ?? "")
        .catch(() => null);
      await this.applyFromPayload(shopOrder.id, "POLL", response, trackingResponse);
    } catch (error) {
      if (error instanceof SteadfastError && error.status === 401) {
        await this.connections.markInvalid(connection.id, shopOrder.shopId, "COURIER_AUTH_FAILED");
        return;
      }
      throw error;
    }
  }

  async enqueueDuePolls(): Promise<void> {
    const now = new Date();
    const rows = await this.prisma.shopOrder.findMany({
      where: {
        courierBookingStatus: "BOOKED",
        status: { notIn: TERMINAL_STATUSES },
        courierConsignmentId: { not: null },
        shop: {
          courierConnections: { some: { provider: "STEADFAST", status: "ACTIVE" } },
        },
      },
      select: {
        id: true,
        courierBookedAt: true,
        courierLastPolledAt: true,
      },
      take: 200,
    });
    for (const row of rows) {
      const ageMs = now.getTime() - (row.courierBookedAt?.getTime() ?? now.getTime());
      const interval = pollIntervalMs(ageMs);
      if (interval === null) {
        await this.createIssue(row.id, null, "UNKNOWN_STATUS", {
          reason: "NO_TERMINAL_STATUS_AFTER_14_DAYS",
        });
        continue;
      }
      if (
        row.courierLastPolledAt &&
        now.getTime() - row.courierLastPolledAt.getTime() < interval
      ) {
        continue;
      }
      await this.jobs.enqueue(
        "POLL_ORDER",
        { shopOrderId: row.id },
        { runAt: new Date(now.getTime() + Math.floor(Math.random() * 30_000)) },
      );
    }
  }

  async processReturnFollowUp(payload: Record<string, unknown>): Promise<void> {
    const shopOrderId = asString(payload.shopOrderId);
    const reason = asString(payload.reason, "Order cancelled");
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: shopOrderId },
      select: {
        id: true,
        shopId: true,
        courierBookingStatus: true,
        courierConsignmentId: true,
        courierInvoice: true,
        courierReturnStatus: true,
      },
    });
    if (!shopOrder || shopOrder.courierBookingStatus !== "BOOKED") return;
    const connection = await this.connections.activeForShop(shopOrder.shopId);
    if (!connection) return;
    try {
      await this.client.createReturnRequest(connection.credentials, {
        consignment_id: shopOrder.courierConsignmentId
          ? Number(shopOrder.courierConsignmentId)
          : undefined,
        invoice: shopOrder.courierInvoice ?? undefined,
        reason,
      });
      await this.prisma.shopOrder.update({
        where: { id: shopOrder.id },
        data: { courierReturnStatus: "requested" },
      });
    } catch (error) {
      if (error instanceof SteadfastError && error.status === 422) {
        await this.prisma.shopOrder.update({
          where: { id: shopOrder.id },
          data: { courierReturnStatus: "requested" },
        });
        return;
      }
      if (error instanceof SteadfastError && error.status === 401) {
        await this.connections.markInvalid(connection.id, shopOrder.shopId, "COURIER_AUTH_FAILED");
        return;
      }
      throw error;
    }
  }

  async handleExhaustedJob(job: CourierJob, message: string): Promise<void> {
    if (job.type === "PICKUP_REQUEST") {
      const payload = job.payload as Record<string, unknown>;
      const shopOrderId = asString(payload.shopOrderId);
      const shopOrder = await this.prisma.shopOrder.findUnique({
        where: { id: shopOrderId },
        select: { shopId: true },
      });
      if (shopOrder) {
        await this.pickupFailed(
          shopOrderId,
          (await this.connections.activeForShop(shopOrder.shopId))?.id ?? null,
          shopOrder.shopId,
          message,
        );
      }
    }
  }

  private async handleWebhookBody(
    type: string,
    body: Record<string, unknown>,
    shopOrderId: string,
    connectionId: string,
  ) {
    if (type === "delivery_status") {
      await this.applyFromPayload(shopOrderId, "WEBHOOK", body, null, connectionId);
      return;
    }
    if (type === "tracking_update") {
      const tracking = Array.isArray(body.tracking)
        ? body.tracking
        : body.tracking_message || body.text
          ? [{ text: body.tracking_message ?? body.text, created_at: body.updated_at }]
          : [];
      const rawStatus = asString(body.status, "pending");
      await this.applySignal({
        shopOrderId,
        rawStatus,
        returnStatus: asString(body.return_status) || null,
        eventTime: parseDhakaTime(body.updated_at),
        tracking: tracking.map((entry) => {
          const row = entry as Record<string, unknown>;
          return {
            text: asString(row.text, asString(row.tracking_message)),
            courierCreatedAt: parseDhakaTime(row.created_at ?? body.updated_at),
          };
        }),
        source: "WEBHOOK",
        connectionId,
      });
      return;
    }
    if (type === "consignment_update") {
      const shopOrder = await this.prisma.shopOrder.findUnique({
        where: { id: shopOrderId },
        select: {
          courierBookedCodAmount: true,
          order: { select: { shippingAddressLine: true, shippingArea: true } },
        },
      });
      if (!shopOrder) return;
      const reported = body.cod_amount === undefined ? null : Number(body.cod_amount);
      const booked = shopOrder.courierBookedCodAmount
        ? Number(shopOrder.courierBookedCodAmount.toString())
        : null;
      const address = asString(body.recipient_address) || null;
      const addressChanged =
        address !== null &&
        !address.includes(shopOrder.order.shippingAddressLine.slice(0, 12));
      if ((reported !== null && booked !== null && reported !== booked) || addressChanged) {
        await this.createIssue(shopOrderId, connectionId, "CONSIGNMENT_CHANGED", {
          bookedCod: booked,
          reportedCod: reported,
          addressChanged,
        });
        await this.timelineNote(
          shopOrderId,
          `Steadfast changed the parcel (COD ${reported ?? "?"} / address ${
            addressChanged ? "changed" : "same"
          }).`,
        );
      }
      return;
    }
    if (type === "return_request") {
      await this.createIssue(shopOrderId, connectionId, "RETURN_REQUESTED_BY_HUB", body);
      const shopOrder = await this.prisma.shopOrder.findUnique({
        where: { id: shopOrderId },
        select: { shop: { select: { sellerProfile: { select: { userId: true } } } } },
      });
      if (shopOrder) {
        await this.notifications.create({
          userId: shopOrder.shop.sellerProfile.userId,
          type: "ORDER_STATUS_CHANGED",
          title: "Steadfast asks to return a parcel",
          body: "Respond in the Steadfast dashboard. The order is unchanged for now.",
          data: { shopOrderId },
        });
      }
      return;
    }
    if (type === "return_list_accepted") {
      await this.jobs.enqueue("RETURN_FOLLOW_UP", {
        shopOrderId,
        reason: "Return accepted by Steadfast",
      });
      return;
    }
    // Other event shapes are stored raw by the receiver and need no action here.
  }

  private async applyFromPayload(
    shopOrderId: string,
    source: "WEBHOOK" | "POLL",
    body: Record<string, unknown>,
    trackingResponse: Record<string, unknown> | null,
    connectionId?: string,
  ) {
    const nested =
      body.consignment && typeof body.consignment === "object"
        ? (body.consignment as Record<string, unknown>)
        : {};
    const tracking = extractTracking(trackingResponse ?? body);
    await this.applySignal({
      shopOrderId,
      rawStatus: asString(body.status, asString(nested.status, "pending")),
      returnStatus:
        asString(body.return_status) ||
        asString(body.returnStatus) ||
        null,
      eventTime: parseDhakaTime(body.updated_at ?? nested.updated_at),
      deliveryCharge:
        body.delivery_charge !== undefined
          ? Number(body.delivery_charge)
          : nested.delivery_charge !== undefined
            ? Number(nested.delivery_charge)
            : null,
      reportedCod:
        body.cod_amount !== undefined
          ? Number(body.cod_amount)
          : nested.cod_amount !== undefined
            ? Number(nested.cod_amount)
            : null,
      tracking,
      source,
      connectionId: connectionId ?? null,
    });
  }

  private async applySignal(input: {
    shopOrderId: string;
    rawStatus: string;
    returnStatus?: string | null;
    eventTime?: Date | null;
    deliveryCharge?: number | null;
    reportedCod?: number | null;
    tracking?: { text: string; courierCreatedAt: Date | null }[];
    source: "WEBHOOK" | "POLL";
    connectionId?: string | null;
  }): Promise<void> {
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: input.shopOrderId },
      include: {
        order: true,
        items: true,
        courierIssues: {
          where: { type: "COURIER_FALLBACK_USED" },
          select: { id: true },
          take: 1,
        },
        shop: {
          select: {
            sellerProfile: { select: { userId: true } },
            courierConnections: { select: { id: true } },
          },
        },
      },
    });
    if (!shopOrder) return;
    const connectionId =
      input.connectionId ?? shopOrder.shop.courierConnections[0]?.id ?? null;
    const tracking = input.tracking ?? [];
    for (const entry of tracking) {
      if (entry.text) {
        await this.storeTracking(
          shopOrder.id,
          entry.text,
          entry.courierCreatedAt,
          input.source === "POLL" ? "POLL" : "WEBHOOK",
        );
      }
    }
    const rawTerminal =
      input.rawStatus.trim().toLowerCase() === "delivered"
        ? "DELIVERED"
        : input.rawStatus.trim().toLowerCase() === "cancelled"
          ? "FAILED_DELIVERY"
          : null;
    const fallbackUsed =
      shopOrder.deliveredAtSource === "SELLER_FALLBACK" ||
      shopOrder.courierIssues.length > 0;
    if (
      fallbackUsed &&
      TERMINAL_STATUSES.includes(shopOrder.status) &&
      rawTerminal &&
      rawTerminal !== shopOrder.status
    ) {
      await this.createIssue(shopOrder.id, connectionId, "COURIER_CONFLICT", {
        sellerStatus: shopOrder.status,
        courierStatus: input.rawStatus,
        deliveredAtSource: shopOrder.deliveredAtSource,
      });
      return;
    }

    const mapped = mapCourierStatus({
      currentStatus: shopOrder.status,
      rawStatus: input.rawStatus,
      returnStatus: input.returnStatus,
      eventTime: input.eventTime,
      bookingTime: shopOrder.courierBookedAt,
      source: input.source,
      tracking,
    });

    for (const status of mapped.transitions) {
      await this.orders.applyCourierTransition(shopOrder.id, status, {
        note: `Steadfast: ${input.rawStatus}`,
        deliveredAt: mapped.deliveredAt ?? undefined,
        deliveredAtSource: status === "DELIVERED" ? "COURIER" : undefined,
        skipDeliveryProof: true,
        softCodCancellation: status === "FAILED_DELIVERY" && mapped.codCancelled,
        suppressRestock: status === "FAILED_DELIVERY",
        courier: {
          rawStatus: input.rawStatus,
          statusAt: input.eventTime ?? new Date(),
          deliveryCharge:
            input.deliveryCharge === null || input.deliveryCharge === undefined
              ? undefined
              : new Prisma.Decimal(input.deliveryCharge),
          reportedCod:
            input.reportedCod === null || input.reportedCod === undefined
              ? undefined
              : new Prisma.Decimal(input.reportedCod),
          returnStatus: input.returnStatus ?? undefined,
        },
      });
    }

    await this.prisma.shopOrder.update({
      where: { id: shopOrder.id },
      data: {
        courierStatus: input.rawStatus,
        courierStatusAt: input.eventTime ?? new Date(),
        ...(input.deliveryCharge !== null && input.deliveryCharge !== undefined
          ? { courierDeliveryCharge: new Prisma.Decimal(input.deliveryCharge) }
          : {}),
        ...(input.reportedCod !== null && input.reportedCod !== undefined
          ? { courierReportedCodAmount: new Prisma.Decimal(input.reportedCod) }
          : {}),
        ...(input.returnStatus !== undefined && input.returnStatus !== null
          ? { courierReturnStatus: input.returnStatus }
          : {}),
        ...(mapped.returnReceived ? { courierReturnReceivedAt: new Date() } : {}),
      },
    });

    for (const issue of mapped.issues) {
      await this.createIssue(shopOrder.id, connectionId, issue, {
        rawStatus: input.rawStatus,
        source: input.source,
      });
    }
    if (mapped.returnReceived) {
      await this.handleReturnReceived(shopOrder.id);
    }
  }

  private async handleReturnReceived(shopOrderId: string): Promise<void> {
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: shopOrderId },
      include: {
        items: true,
        shop: { select: { sellerProfile: { select: { userId: true } } } },
      },
    });
    if (!shopOrder) return;
    const auto = await this.settings.getBoolean("courier.autoRestockOnReturnReceived");
    if (!auto) {
      await this.notifications.create({
        userId: shopOrder.shop.sellerProfile.userId,
        type: "ORDER_STATUS_CHANGED",
        title: "Returned parcel received",
        body: "Steadfast received the return. Confirm whether to restore stock.",
        data: { shopOrderId },
      });
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      for (const item of shopOrder.items) {
        if (!item.variantId) continue;
        const restored = await tx.productVariant.update({
          where: { id: item.variantId },
          data: { stockQty: { increment: item.quantity } },
          select: { stockQty: true },
        });
        await tx.inventoryLog.create({
          data: {
            variantId: item.variantId,
            delta: item.quantity,
            stockAfter: restored.stockQty,
            reason: "ORDER_CANCELLED",
            referenceType: "ShopOrder",
            referenceId: shopOrder.id,
          },
        });
      }
    });
  }

  private async pickupFailed(
    shopOrderId: string,
    connectionId: string | null,
    shopId: string,
    reason: string,
  ) {
    await this.prisma.shopOrder.update({
      where: { id: shopOrderId },
      data: { courierPickupStatus: "FAILED" },
    });
    await this.createIssue(shopOrderId, connectionId, "PICKUP_FAILED", { reason });
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { name: true, sellerProfile: { select: { userId: true } } },
    });
    if (shop) {
      await this.notifications.create({
        userId: shop.sellerProfile.userId,
        type: "ORDER_STATUS_CHANGED",
        title: "Pickup request failed",
        body: "Check the Steadfast pickup address id, contact number and thana.",
        data: { shopOrderId, reason },
      });
      await this.notifications.createForAdmins({
        type: "ORDER_STATUS_CHANGED",
        title: "Courier pickup failed",
        body: `${shop.name}: ${reason}`,
        data: { shopOrderId, reason },
      });
    }
  }

  private async storeTracking(
    shopOrderId: string,
    text: string,
    courierCreatedAt: Date | null,
    source: CourierTrackingSource,
  ): Promise<void> {
    const dedupeHash = sha256Hex(
      `${text}|${courierCreatedAt?.toISOString() ?? ""}`,
    );
    try {
      await this.prisma.courierTrackingEvent.create({
        data: { shopOrderId, text, courierCreatedAt, source, dedupeHash },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return;
      }
      throw error;
    }
  }

  private async timelineNote(shopOrderId: string, note: string): Promise<void> {
    await this.prisma.orderStatusHistory.create({
      data: { shopOrderId, toStatus: "PACKED", note },
    });
  }

  private async createIssue(
    shopOrderId: string | null,
    connectionId: string | null,
    type: CourierIssueType,
    details: Record<string, unknown>,
  ): Promise<void> {
    const existing = await this.prisma.courierIssue.findFirst({
      where: { shopOrderId, connectionId, type, status: "OPEN" },
    });
    if (existing) return;
    await this.prisma.courierIssue.create({
      data: {
        shopOrderId,
        connectionId,
        type,
        details: details as Prisma.InputJsonValue,
      },
    });
    await this.notifications.createForAdmins({
      type: "ORDER_STATUS_CHANGED",
      title: "Courier issue",
      body: type.replace(/_/g, " ").toLowerCase(),
      data: { shopOrderId, connectionId, issueType: type },
    });
    if (shopOrderId) {
      const shopOrder = await this.prisma.shopOrder.findUnique({
        where: { id: shopOrderId },
        select: { shop: { select: { sellerProfile: { select: { userId: true } } } } },
      });
      if (shopOrder) {
        await this.notifications.create({
          userId: shopOrder.shop.sellerProfile.userId,
          type: "ORDER_STATUS_CHANGED",
          title: "Courier issue",
          body: type.replace(/_/g, " ").toLowerCase(),
          data: { shopOrderId, issueType: type },
        });
      }
    }
  }
}

function parseDhakaTime(value: unknown): Date | null {
  if (!value) return null;
  const raw = asString(value).trim();
  const normalized = raw.includes("T")
    ? raw
    : raw.replace(" ", "T");
  const withOffset = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalized)
    ? normalized
    : `${normalized}+06:00`;
  const date = new Date(withOffset);
  return Number.isNaN(date.getTime()) ? null : date;
}

function extractTracking(body: Record<string, unknown>): {
  text: string;
  courierCreatedAt: Date | null;
}[] {
  const list = Array.isArray(body.tracking) ? body.tracking : [];
  return list
    .map((entry) => {
      const row = entry as Record<string, unknown>;
      const text = asString(row.text, asString(row.tracking_message));
      if (!text) return null;
      return {
        text,
        courierCreatedAt: parseDhakaTime(row.created_at ?? row.createdAt),
      };
    })
    .filter((entry): entry is { text: string; courierCreatedAt: Date | null } => Boolean(entry));
}

function pollIntervalMs(ageMs: number): number | null {
  if (ageMs <= 6 * 3_600_000) return 5 * 60_000;
  if (ageMs <= 48 * 3_600_000) return 15 * 60_000;
  if (ageMs <= 14 * 86_400_000) return 60 * 60_000;
  return null;
}




function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : fallback;
}
