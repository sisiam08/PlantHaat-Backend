import { Injectable } from "@nestjs/common";

import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { SellerContextService } from "../sellers/seller-context.service";
import { SettingsService } from "../settings/settings.service";

export interface EarningsReportQuery {
  from?: string;
  to?: string;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TERMINAL_STATUS = "DELIVERED";

@Injectable()
export class SellerEarningsReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sellerContext: SellerContextService,
    private readonly settings: SettingsService,
  ) {}

  async report(userId: string, query: EarningsReportQuery) {
    const profile = await this.sellerContext.requireProfile(userId);
    const { from, to } = this.range(query);
    const feePercent = await this.settings.getNumber("courier.cod.feePercent");
    const rows = await this.prisma.shopOrder.findMany({
      where: {
        shop: { sellerProfileId: profile.id },
        status: TERMINAL_STATUS,
        deliveredAt: { gte: from, lte: to },
      },
      orderBy: { deliveredAt: "desc" },
      select: {
        id: true,
        shopOrderNumber: true,
        deliveredAt: true,
        subtotal: true,
        deliveryCharge: true,
        commissionAmount: true,
        sellerNetAmount: true,
        courierCharge: true,
        courierDeliveryCharge: true,
        courierPayoutCharge: true,
        courierPayoutMatchedAt: true,
        freeDeliveryApplied: true,
        total: true,
        order: { select: { orderNumber: true, paymentMethod: true } },
      },
    });
    const returnLossOrders = await this.prisma.shopOrder.findMany({
      where: {
        shop: { sellerProfileId: profile.id },
        status: { in: ["FAILED_DELIVERY", "CANCELLED"] },
        pickedUpAt: { gte: from, lte: to },
      },
      orderBy: { pickedUpAt: "desc" },
      select: {
        id: true,
        shopOrderNumber: true,
        status: true,
        pickedUpAt: true,
        cancelledAt: true,
        deliveryCharge: true,
        courierCharge: true,
        courierDeliveryCharge: true,
        courierPayoutCharge: true,
        courierPayoutMatchedAt: true,
        order: { select: { orderNumber: true, paymentMethod: true } },
      },
    });
    const feeRate = new Prisma.Decimal(feePercent).div(100);
    const reportRows = rows.map((row) => {
      const reportedCourier = row.courierPayoutCharge ?? row.courierDeliveryCharge;
      const courierCharge = reportedCourier ?? new Prisma.Decimal(0);
      const codFee =
        row.order.paymentMethod === "COD"
          ? Prisma.Decimal.max(
              row.total.minus(row.deliveryCharge),
              new Prisma.Decimal(0),
            )
              .mul(feeRate)
              .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          : new Prisma.Decimal(0);
      const netAfterCourier = row.subtotal
        .add(row.deliveryCharge)
        .sub(row.commissionAmount)
        .sub(courierCharge)
        .sub(codFee)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const matched =
        row.courierPayoutMatchedAt !== null && row.courierPayoutCharge !== null;
      return {
        shopOrderId: row.id,
        shopOrderNumber: row.shopOrderNumber,
        orderNumber: row.order.orderNumber,
        paymentMethod: row.order.paymentMethod,
        deliveredAt: row.deliveredAt?.toISOString() ?? null,
        grossProductSales: row.subtotal.toFixed(2),
        deliveryCollected: row.deliveryCharge.toFixed(2),
        platformFee: row.commissionAmount.toFixed(2),
        courierCharge: courierCharge.toFixed(2),
        codFee: codFee.toFixed(2),
        netAfterCourier: netAfterCourier.toFixed(2),
        walletNet: row.sellerNetAmount.toFixed(2),
        freeDelivery: row.freeDeliveryApplied,
        matched,
        courierSource: matched
          ? ("MATCHED" as const)
          : reportedCourier !== null
            ? ("REPORTED" as const)
            : ("ESTIMATE" as const),
      };
    });

    const returnLosses = returnLossOrders.map((row) => {
      const reported = row.courierPayoutCharge ?? row.courierDeliveryCharge;
      const amount = reported ?? row.courierCharge ?? row.deliveryCharge;
      const matched =
        row.courierPayoutMatchedAt !== null && row.courierPayoutCharge !== null;
      return {
        shopOrderId: row.id,
        shopOrderNumber: row.shopOrderNumber,
        orderNumber: row.order.orderNumber,
        paymentMethod: row.order.paymentMethod,
        status: row.status,
        pickedUpAt: row.pickedUpAt?.toISOString() ?? null,
        cancelledAt: row.cancelledAt?.toISOString() ?? null,
        courierCharge: amount.toFixed(2),
        matched,
        source: matched
          ? ("MATCHED" as const)
          : reported !== null
            ? ("REPORTED" as const)
            : ("ESTIMATE" as const),
      };
    });
    const returnLossTotal = returnLosses.reduce(
      (sum, row) => sum.add(row.courierCharge),
      new Prisma.Decimal(0),
    );

    const summary = reportRows.reduce(
      (sum, row) => ({
        grossProductSales: sum.grossProductSales.add(row.grossProductSales),
        deliveryCollected: sum.deliveryCollected.add(row.deliveryCollected),
        platformFee: sum.platformFee.add(row.platformFee),
        courierCharge: sum.courierCharge.add(row.courierCharge),
        codFee: sum.codFee.add(row.codFee),
        netAfterCourier: sum.netAfterCourier.add(row.netAfterCourier),
        walletNet: sum.walletNet.add(row.walletNet),
      }),
      {
        grossProductSales: new Prisma.Decimal(0),
        deliveryCollected: new Prisma.Decimal(0),
        platformFee: new Prisma.Decimal(0),
        courierCharge: new Prisma.Decimal(0),
        codFee: new Prisma.Decimal(0),
        netAfterCourier: new Prisma.Decimal(0),
        walletNet: new Prisma.Decimal(0),
      },
    );

    const seriesMap = new Map<string, Prisma.Decimal>();
    for (const row of reportRows) {
      if (!row.deliveredAt) continue;
      const day = dhakaDay(row.deliveredAt);
      seriesMap.set(day, (seriesMap.get(day) ?? new Prisma.Decimal(0)).add(row.netAfterCourier));
    }
    const series = [...seriesMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => ({ date, net: value.toFixed(2) }));

    return {
      from: query.from ?? dhakaDay(from.toISOString()),
      to: query.to ?? dhakaDay(to.toISOString()),
      rows: reportRows,
      returnLosses,
      summary: {
        returnLossTotal: returnLossTotal.toFixed(2),
        returnLossCount: returnLosses.length,
        grossProductSales: summary.grossProductSales.toFixed(2),
        deliveryCollected: summary.deliveryCollected.toFixed(2),
        platformFee: summary.platformFee.toFixed(2),
        courierCharge: summary.courierCharge.toFixed(2),
        codFee: summary.codFee.toFixed(2),
        netAfterCourier: summary.netAfterCourier.toFixed(2),
        walletNet: summary.walletNet.toFixed(2),
        orderCount: reportRows.length,
      },
      series,
      legend: {
        matched: "Matched with a Steadfast payout",
        estimated: "Estimate; not yet matched to a payout",
        codFeePercent: feePercent,
      },
    };
  }

  async csv(userId: string, query: EarningsReportQuery) {
    const report = await this.report(userId, query);
    const header = [
      "shopOrderNumber",
      "orderNumber",
      "deliveredAt",
      "paymentMethod",
      "grossProductSales",
      "deliveryCollected",
      "platformFee",
      "courierCharge",
      "codFee",
      "netAfterCourier",
      "walletNet",
      "freeDelivery",
      "match",
    ];
    const lines = report.rows.map((row) =>
      [
        row.shopOrderNumber,
        row.orderNumber,
        row.deliveredAt ?? "",
        row.paymentMethod,
        row.grossProductSales,
        row.deliveryCollected,
        row.platformFee,
        row.courierCharge,
        row.codFee,
        row.netAfterCourier,
        row.walletNet,
        row.freeDelivery ? "true" : "false",
        row.matched ? "matched" : "estimate",
      ]
        .map(csvCell)
        .join(","),
    );
    return `${[header.map(csvCell).join(","), ...lines].join("\n")}\n`;
  }

  private range(query: EarningsReportQuery) {
    const toText = query.to ?? dhakaDay(new Date().toISOString());
    const fromText =
      query.from ??
      dhakaDay(new Date(Date.now() - 29 * 86_400_000).toISOString());
    if (!DAY_PATTERN.test(fromText) || !DAY_PATTERN.test(toText)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Dates must use YYYY-MM-DD",
      );
    }
    const from = new Date(`${fromText}T00:00:00+06:00`);
    const to = new Date(`${toText}T23:59:59.999+06:00`);
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      from > to ||
      to.getTime() - from.getTime() > 367 * 86_400_000
    ) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Invalid earnings date range",
      );
    }
    return { from, to };
  }
}

function dhakaDay(value: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
