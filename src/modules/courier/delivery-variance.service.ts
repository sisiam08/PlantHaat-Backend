import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";

import { Prisma } from "../../generated/prisma/client";
import type { DeliveryQuoteSource } from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { SettingsService } from "../settings/settings.service";

export interface VarianceQuery {
  from?: string;
  to?: string;
  shopId?: string;
  lane?: string;
  origin?: string;
  destination?: string;
  quoteSource?: string;
  page?: number;
  limit?: number;
}

@Injectable()
export class DeliveryVarianceService {
  private readonly logger = new Logger(DeliveryVarianceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  async report(query: VarianceQuery) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const where: Prisma.ShopOrderWhereInput = {
      status: "DELIVERED",
      deliveredAt: {
        ...(query.from ? { gte: startOfDay(query.from) } : {}),
        ...(query.to ? { lte: endOfDay(query.to) } : {}),
      },
      courierCharge: { not: null },
      courierDeliveryCharge: { not: null },
      ...(query.shopId ? { shopId: query.shopId } : {}),
      ...(query.lane ? { courierLane: query.lane } : {}),
      ...(query.quoteSource
        ? { quoteSource: query.quoteSource as DeliveryQuoteSource }
        : {}),
      shop: query.origin
        ? { pickupDistrict: { name: { contains: query.origin, mode: "insensitive" } } }
        : undefined,
      order: query.destination
        ? { shippingDistrictName: { contains: query.destination, mode: "insensitive" } }
        : undefined,
    };
    const rows = await this.prisma.shopOrder.findMany({
      where,
      orderBy: { deliveredAt: "desc" },
      select: {
        id: true,
        shopOrderNumber: true,
        shopId: true,
        deliveredAt: true,
        courierLane: true,
        quoteSource: true,
        courierCharge: true,
        sellerExtraCharge: true,
        parcelWeightKg: true,
        courierDeliveryCharge: true,
        deliveryCharge: true,
        freeDeliveryApplied: true,
        shop: {
          select: {
            name: true,
            pickupDistrict: { select: { name: true, steadfastLocationId: true } },
            pickupThana: {
              select: { name: true, dhakaZone: true, steadfastPoliceStationId: true },
            },
          },
        },
        order: {
          select: {
            shippingDistrictId: true,
            shippingDistrictName: true,
            shippingThanaName: true,
            shippingDistrict: { select: { steadfastLocationId: true } },
          },
        },
      },
    });

    const data = rows.map((row) => {
      const quoted = row.courierCharge ?? new Prisma.Decimal(0);
      const actual = row.courierDeliveryCharge ?? new Prisma.Decimal(0);
      const difference = actual.minus(quoted);
      const origin =
        row.shop.pickupDistrict?.name ?? row.shop.pickupThana?.name ?? "Unknown";
      const destination = row.order.shippingDistrictName;
      return {
        id: row.id,
        shopOrderNumber: row.shopOrderNumber,
        shopId: row.shopId,
        shopName: row.shop.name,
        deliveredAt: row.deliveredAt?.toISOString() ?? null,
        lane: row.courierLane,
        origin,
        destination,
        originSteadfastId: originSteadfastId(row.shop),
        destinationSteadfastId: destinationSteadfastId(row.order),
        quoteSource: row.quoteSource,
        quotedCharge: quoted.toFixed(2),
        actualCharge: actual.toFixed(2),
        difference: difference.toFixed(2),
        weightKg: row.parcelWeightKg?.toFixed(2) ?? null,
        customerDeliveryCharge: row.deliveryCharge.toFixed(2),
        freeDeliveryApplied: row.freeDeliveryApplied,
        aboveQuote: difference.gt(0),
      };
    });

    const summary = summarize(data);
    const start = (page - 1) * limit;
    return {
      rows: data.slice(start, start + limit),
      summary,
    };
  }

  @Cron("30 3 * * *")
  async alertLanes(): Promise<void> {
    try {
      const threshold = await this.settings.getNumber("delivery.variance.alertAboveBdt");
      if (threshold <= 0) return;
      const since = new Date(Date.now() - 30 * 86_400_000);
      const rows = await this.prisma.shopOrder.findMany({
        where: {
          status: "DELIVERED",
          deliveredAt: { gte: since },
          courierCharge: { not: null },
          courierDeliveryCharge: { not: null },
          courierLane: { not: null },
        },
        select: { courierLane: true, courierCharge: true, courierDeliveryCharge: true },
      });
      const lanes = new Map<string, Prisma.Decimal[]>();
      for (const row of rows) {
        if (!row.courierLane || !row.courierCharge || !row.courierDeliveryCharge) continue;
        const list = lanes.get(row.courierLane) ?? [];
        list.push(row.courierDeliveryCharge.minus(row.courierCharge));
        lanes.set(row.courierLane, list);
      }
      const now = new Date();
      for (const [lane, differences] of lanes) {
        if (differences.length < 10) continue;
        const total = differences.reduce((sum, value) => sum.plus(value), new Prisma.Decimal(0));
        const average = total.div(differences.length);
        if (average.lte(threshold)) continue;
        const last = await this.prisma.deliveryVarianceAlert.findUnique({
          where: { lane },
        });
        if (last && now.getTime() - last.lastNotifiedAt.getTime() < 7 * 86_400_000) {
          continue;
        }
        await this.prisma.deliveryVarianceAlert.upsert({
          where: { lane },
          update: { lastNotifiedAt: now },
          create: { lane, lastNotifiedAt: now },
        });
        await this.notifications.createForAdmins({
          type: "SYSTEM",
          title: "Delivery variance alert",
          body: `Lane ${lane}: ${differences.length} delivered orders average ${average.toFixed(
            2,
          )} BDT above the quote.`,
          data: { lane, count: differences.length, average: average.toFixed(2) },
        });
      }
    } catch (error) {
      this.logger.warn(
        `Delivery variance alert failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }
}

function startOfDay(value: string): Date {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function endOfDay(value: string): Date {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}

function originSteadfastId(shop: {
  pickupDistrict: { steadfastLocationId: number | null } | null;
  pickupThana: { dhakaZone: string | null; steadfastPoliceStationId: number | null } | null;
}): number {
  if (shop.pickupThana?.dhakaZone === "CITY") return 1;
  if (shop.pickupThana?.dhakaZone === "SUBURBAN") return 18;
  return shop.pickupDistrict?.steadfastLocationId ?? 1;
}

function destinationSteadfastId(order: {
  shippingDistrictId: number;
  shippingDistrict: { steadfastLocationId: number | null };
  shippingThanaName: string | null;
}): number {
  if (order.shippingDistrictId === 1) return 1;
  return order.shippingDistrict.steadfastLocationId ?? 1;
}

function summarize(
  rows: {
    lane: string | null;
    origin: string;
    destination: string;
    difference: string;
    aboveQuote: boolean;
  }[],
) {
  const byLane = new Map<string, { count: number; total: number }>();
  const byRoute = new Map<string, { count: number; total: number }>();
  let above = 0;
  for (const row of rows) {
    const difference = Number(row.difference);
    if (row.aboveQuote) above += 1;
    const lane = row.lane ?? "Unknown";
    const laneEntry = byLane.get(lane) ?? { count: 0, total: 0 };
    laneEntry.count += 1;
    laneEntry.total += difference;
    byLane.set(lane, laneEntry);
    const route = `${row.origin} -> ${row.destination}`;
    const routeEntry = byRoute.get(route) ?? { count: 0, total: 0 };
    routeEntry.count += 1;
    routeEntry.total += difference;
    byRoute.set(route, routeEntry);
  }
  const average = (entry: { count: number; total: number }) =>
    entry.count ? entry.total / entry.count : 0;
  return {
    count: rows.length,
    shareAboveQuote: rows.length ? Math.round((above / rows.length) * 1000) / 10 : 0,
    averageByLane: [...byLane.entries()]
      .map(([lane, entry]) => ({
        lane,
        count: entry.count,
        averageDifference: average(entry).toFixed(2),
      }))
      .sort((a, b) => Number(b.averageDifference) - Number(a.averageDifference)),
    worstRoutes: [...byRoute.entries()]
      .map(([route, entry]) => ({
        route,
        count: entry.count,
        averageDifference: average(entry).toFixed(2),
      }))
      .sort((a, b) => Number(b.averageDifference) - Number(a.averageDifference))
      .slice(0, 5),
  };
}


