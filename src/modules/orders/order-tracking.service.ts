import { Injectable } from "@nestjs/common";

import { resolvePagination } from "../../common/dto/pagination-query.dto";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { PrismaService } from "../../prisma/prisma.service";
import { CourierSyncService } from "../courier/courier-sync.service";
import type { OrderTrackingDto } from "./dto/order-tracking-response.dto";
import { safeHttpsUrl, sanitizeCourierTrackingText } from "./manual-courier";

const REFRESH_FLOOR_MS = 60_000;
const STALE_AFTER_MS = 10 * 60_000;
const TERMINAL_STATUSES = ["DELIVERED", "CANCELLED", "FAILED_DELIVERY"];

export interface TrackingQuery {
  page?: number;
  limit?: number;
}

@Injectable()
export class OrderTrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly courierSync: CourierSyncService,
  ) {}

  async getForCustomer(
    customerId: string,
    orderId: string,
    shopOrderId: string,
    query: TrackingQuery,
  ): Promise<OrderTrackingDto> {
    const { page, limit, skip } = resolvePagination(query);
    const initial = await this.prisma.shopOrder.findFirst({
      where: { id: shopOrderId, orderId, order: { customerId } },
      select: {
        id: true,
        status: true,
        courierBookingStatus: true,
        courierConsignmentId: true,
        courierLastPolledAt: true,
      },
    });
    if (!initial) {
      throw AppException.notFound(ErrorCode.ORDER_NOT_FOUND, "Order not found");
    }

    const eligible =
      initial.courierBookingStatus === "BOOKED" &&
      !TERMINAL_STATUSES.includes(initial.status) &&
      Boolean(initial.courierConsignmentId);
    const now = Date.now();
    const canRefreshBefore =
      eligible &&
      (!initial.courierLastPolledAt ||
        now - initial.courierLastPolledAt.getTime() >= REFRESH_FLOOR_MS);
    let refreshFailed = false;
    if (canRefreshBefore) {
      try {
        await this.courierSync.pollOrder(shopOrderId);
      } catch {
        refreshFailed = true;
      }
    }

    const [shopOrder, total] = await Promise.all([
      this.prisma.shopOrder.findFirst({
        where: { id: shopOrderId, orderId, order: { customerId } },
        select: {
          id: true,
          shopOrderNumber: true,
          status: true,
          courierProvider: true,
          courierBookingStatus: true,
          courierConsignmentId: true,
          courierTrackingCode: true,
          courierTrackingLink: true,
          courierStatus: true,
          courierStatusAt: true,
          courierBookedAt: true,
          courierLastPolledAt: true,
          courierName: true,
          trackingCode: true,
          trackingUrl: true,
          estimatedDeliveryFrom: true,
          estimatedDeliveryTo: true,
          createdAt: true,
          order: { select: { placedAt: true } },
          statusHistory: {
            orderBy: { createdAt: "asc" },
            select: { id: true, toStatus: true, createdAt: true },
          },
          courierTrackingEvents: {
            orderBy: [{ courierCreatedAt: "desc" }, { createdAt: "desc" }],
            skip,
            take: limit,
            select: { id: true, text: true, courierCreatedAt: true, createdAt: true },
          },
        },
      }),
      this.prisma.courierTrackingEvent.count({ where: { shopOrderId } }),
    ]);
    if (!shopOrder) {
      throw AppException.notFound(ErrorCode.ORDER_NOT_FOUND, "Order not found");
    }

    const connected = shopOrder.courierBookingStatus === "BOOKED";
    const terminal = TERMINAL_STATUSES.includes(shopOrder.status);
    const nextRefreshAt =
      connected && !terminal && shopOrder.courierLastPolledAt
        ? new Date(shopOrder.courierLastPolledAt.getTime() + REFRESH_FLOOR_MS)
        : null;
    const canRefresh =
      connected &&
      !terminal &&
      Boolean(shopOrder.courierConsignmentId) &&
      (!nextRefreshAt || nextRefreshAt.getTime() <= Date.now());
    const stale =
      refreshFailed ||
      (connected &&
        !terminal &&
        Boolean(shopOrder.courierLastPolledAt) &&
        Date.now() - (shopOrder.courierLastPolledAt as Date).getTime() > STALE_AFTER_MS);
    const events = shopOrder.courierTrackingEvents.map((event) => {
      const at = event.courierCreatedAt ?? event.createdAt;
      return {
        id: event.id,
        text: sanitizeCourierTrackingText(event.text) || "Courier update received.",
        at: at.toISOString(),
      };
    });

    return {
      shopOrderId: shopOrder.id,
      shopOrderNumber: shopOrder.shopOrderNumber,
      status: shopOrder.status,
      placedAt: (shopOrder.order.placedAt ?? shopOrder.createdAt).toISOString(),
      history: shopOrder.statusHistory.map((entry) => ({
        id: entry.id,
        status: entry.toStatus,
        at: entry.createdAt.toISOString(),
      })),
      expectedDeliveryFrom:
        shopOrder.estimatedDeliveryFrom?.toISOString() ?? null,
      expectedDeliveryTo: shopOrder.estimatedDeliveryTo?.toISOString() ?? null,
      courier: {
        connected,
        provider: connected ? shopOrder.courierProvider : null,
        name: connected ? "Steadfast" : shopOrder.courierName,
        trackingCode: connected
          ? shopOrder.courierTrackingCode
          : shopOrder.trackingCode,
        trackingUrl: this.displayUrl(
          connected ? shopOrder.courierTrackingLink : shopOrder.trackingUrl,
        ),
        status: connected ? shopOrder.courierStatus : null,
        statusAt: connected ? shopOrder.courierStatusAt?.toISOString() ?? null : null,
        bookedAt: connected ? shopOrder.courierBookedAt?.toISOString() ?? null : null,
      },
      events,
      latestEventAt: events[0]?.at ?? null,
      canRefresh,
      nextRefreshAt: nextRefreshAt?.toISOString() ?? null,
      refreshedAt: connected ? shopOrder.courierLastPolledAt?.toISOString() ?? null : null,
      stale,
      staleReason: refreshFailed ? "REFRESH_FAILED" : stale ? "STALE" : null,
      meta: {
        page,
        limit,
        total,
        totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
      },
    };
  }

  private displayUrl(value: string | null): string | null {
    if (!value) return null;
    try {
      return safeHttpsUrl(value);
    } catch {
      return null;
    }
  }
}


