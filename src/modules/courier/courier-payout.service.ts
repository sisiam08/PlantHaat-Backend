import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";

import { Prisma } from "../../generated/prisma/client";
import type { CourierIssueType } from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { CourierConnectionService } from "./courier-connection.service";
import { CourierJobQueueService } from "./courier-job-queue.service";
import {
  SteadfastCourierClient,
  SteadfastError,
} from "./steadfast-courier.client";

const MAX_PAGES = 5;
const MAX_DETAILS = 20;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function decimal(value: unknown): Prisma.Decimal | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(typeof value === "string" ? value.replace(/,/g, "") : value);
  return Number.isFinite(parsed) ? new Prisma.Decimal(parsed.toFixed(2)) : null;
}

function integer(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

function paymentRows(body: Record<string, unknown>): Record<string, unknown>[] {
  const direct = asArray(body.data);
  if (direct.length > 0) return direct.map(asRecord);
  const data = asRecord(body.data);
  for (const key of ["payments", "data", "items", "results"]) {
    const rows = asArray(data[key] ?? body[key]);
    if (rows.length > 0) return rows.map(asRecord);
  }
  return [];
}

function detailRecord(body: Record<string, unknown>): Record<string, unknown> {
  const data = body.data;
  return data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : body;
}

function payoutLines(body: Record<string, unknown>): Record<string, unknown>[] {
  const detail = detailRecord(body);
  for (const key of ["bills", "consignments", "parcels", "orders", "lines"]) {
    const rows = asArray(detail[key] ?? body[key]);
    if (rows.length > 0) return rows.map(asRecord);
  }
  const data = asArray(body.data);
  if (data.length > 0) return data.map(asRecord);
  return [];
}

function lineInvoice(line: Record<string, unknown>): string | null {
  return (
    text(line.invoice) ??
    text(line.consignment_invoice) ??
    text(line.merchant_invoice) ??
    text(asRecord(line.consignment).invoice)
  );
}

function lineCod(line: Record<string, unknown>): Prisma.Decimal | null {
  return (
    decimal(line.cod_amount) ??
    decimal(line.cod) ??
    decimal(line.collected_amount) ??
    decimal(asRecord(line.consignment).cod_amount)
  );
}

function lineDeliveryCharge(line: Record<string, unknown>): Prisma.Decimal | null {
  return (
    decimal(line.delivery_charge) ??
    decimal(line.deliveryCharge) ??
    decimal(line.charge) ??
    decimal(asRecord(line.consignment).delivery_charge)
  );
}

@Injectable()
export class CourierPayoutService {
  private readonly logger = new Logger(CourierPayoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: CourierConnectionService,
    private readonly client: SteadfastCourierClient,
    private readonly settings: SettingsService,
    private readonly jobs: CourierJobQueueService,
  ) {}

  async syncForConnection(connectionId: string): Promise<void> {
    const connection = await this.prisma.courierConnection.findUnique({
      where: { id: connectionId },
    });
    if (!connection || connection.status !== "ACTIVE") return;
    const active = await this.connections.activeForShop(connection.shopId);
    if (!active || active.id !== connection.id) return;

    let details = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const response = await this.client.listPayments(active.credentials, page);
      const rows = paymentRows(response);
      if (rows.length === 0) break;
      let reachedKnown = false;
      for (const row of rows) {
        const externalId = text(row.payment_id) ?? text(row.id);
        if (!externalId) continue;
        const known = await this.prisma.courierPayout.findUnique({
          where: {
            connectionId_externalId: {
              connectionId: connection.id,
              externalId,
            },
          },
          select: { id: true, syncComplete: true },
        });
        if (known?.syncComplete) {
          reachedKnown = true;
          break;
        }
        if (details >= MAX_DETAILS) {
          reachedKnown = true;
          break;
        }
        let detail: Record<string, unknown>;
        try {
          detail = await this.client.getPayment(active.credentials, externalId);
        } catch (error) {
          if (error instanceof SteadfastError && error.status === 401) {
            await this.connections.markInvalid(
              connection.id,
              connection.shopId,
              "COURIER_AUTH_FAILED",
            );
            return;
          }
          throw error;
        }
        details += 1;
        await this.recordPayout(connection, externalId, row, detail);
      }
      if (reachedKnown) break;
    }
    await this.flagDeliveredNotPaid(connection.id, connection.shopId);
  }

  async enqueueForAll(): Promise<number> {
    const rows = await this.prisma.courierConnection.findMany({
      where: { status: "ACTIVE" },
      select: { id: true },
    });
    for (const row of rows) {
      await this.jobs.enqueue("PAYOUT_SYNC", { connectionId: row.id });
    }
    return rows.length;
  }

  async listForAdmin(query: {
    page?: number;
    limit?: number;
    connectionId?: string;
    match?: string;
  }) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const where: Prisma.CourierPayoutWhereInput = {
      ...(query.connectionId ? { connectionId: query.connectionId } : {}),
      ...(query.match === "unmatched"
        ? { lines: { some: { shopOrderId: null } } }
        : query.match === "matched"
          ? { lines: { some: { shopOrderId: { not: null } } } }
          : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.courierPayout.findMany({
        where,
        orderBy: { firstSeenAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          connection: {
            select: { id: true, shopId: true, shop: { select: { name: true } } },
          },
          lines: {
            orderBy: { invoice: "asc" },
            include: {
              shopOrder: {
                select: {
                  id: true,
                  shopOrderNumber: true,
                  status: true,
                  courierBookedCodAmount: true,
                  courierReportedCodAmount: true,
                  courierDeliveryCharge: true,
                  courierPayoutCharge: true,
                  courierChargeConflict: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.courierPayout.count({ where }),
    ]);
    return {
      data: rows,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  @Cron("15 2 * * *")
  async enqueueDaily(): Promise<void> {
    try {
      await this.enqueueForAll();
    } catch (error) {
      this.logger.warn(
        `Payout daily enqueue failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  private async recordPayout(
    connection: { id: string; shopId: string },
    externalId: string,
    header: Record<string, unknown>,
    detail: Record<string, unknown>,
  ): Promise<void> {
    const body = detailRecord(detail);
    const now = new Date();
    const fields = {
      amount: decimal(header.amount ?? body.amount),
      method: text(header.method ?? body.method),
      dueBills: integer(header.due_bills ?? body.due_bills),
      paidBills: integer(header.paid_bills ?? body.paid_bills),
      charges: decimal(header.charges ?? body.charges),
      total: decimal(header.total ?? body.total),
      statusLabel: text(header.status_label ?? body.status_label),
      rawCreatedAt: text(header.created_at ?? body.created_at),
      rawReadyAt: text(header.ready_at ?? body.ready_at),
      rawPaidAt: text(header.paid_at ?? body.paid_at),
      raw: (detail as Prisma.InputJsonValue) ?? {},
    };
    const existing = await this.prisma.courierPayout.findUnique({
      where: {
        connectionId_externalId: { connectionId: connection.id, externalId },
      },
      select: { id: true },
    });
    const payout = existing
      ? await this.prisma.courierPayout.update({
          where: { id: existing.id },
          data: { ...fields, syncComplete: false },
        })
      : await this.prisma.courierPayout.create({
          data: {
            connectionId: connection.id,
            externalId,
            ...fields,
            syncComplete: false,
          },
        });

    const lines = payoutLines(detail);
    for (const rawLine of lines) {
      const invoice = lineInvoice(rawLine);
      if (!invoice) continue;
      const codAmount = lineCod(rawLine);
      const deliveryCharge = lineDeliveryCharge(rawLine);
      const shopOrder = invoice.startsWith("PH-")
        ? await this.prisma.shopOrder.findFirst({
            where: { courierInvoice: invoice, shopId: connection.shopId },
            select: {
              id: true,
              status: true,
              courierBookedCodAmount: true,
              courierReportedCodAmount: true,
              courierDeliveryCharge: true,
            },
          })
        : null;
      await this.prisma.courierPayoutLine.upsert({
        where: { payoutId_invoice: { payoutId: payout.id, invoice } },
        update: {
          shopOrderId: shopOrder?.id ?? null,
          codAmount,
          deliveryCharge,
          matchState: shopOrder ? "MATCHED" : "UNMATCHED",
          raw: rawLine as Prisma.InputJsonValue,
        },
        create: {
          payoutId: payout.id,
          invoice,
          shopOrderId: shopOrder?.id ?? null,
          codAmount,
          deliveryCharge,
          matchState: shopOrder ? "MATCHED" : "UNMATCHED",
          raw: rawLine as Prisma.InputJsonValue,
        },
      });
      if (!shopOrder) {
        await this.createUnmatchedIssue(connection.id, invoice, rawLine);
        continue;
      }
      const updates: Prisma.ShopOrderUpdateInput = {
        courierPayoutMatchedAt: now,
        ...(deliveryCharge ? { courierPayoutCharge: deliveryCharge } : {}),
      };
      if (
        deliveryCharge &&
        shopOrder.courierDeliveryCharge &&
        !shopOrder.courierDeliveryCharge.eq(deliveryCharge)
      ) {
        updates.courierChargeConflict = true;
      } else if (deliveryCharge && !shopOrder.courierDeliveryCharge) {
        updates.courierDeliveryCharge = deliveryCharge;
      }
      await this.prisma.shopOrder.update({ where: { id: shopOrder.id }, data: updates });

      const booked = shopOrder.courierBookedCodAmount;
      const reported = shopOrder.courierReportedCodAmount;
      if (
        codAmount &&
        ((booked && !booked.eq(codAmount)) || (reported && !reported.eq(codAmount)))
      ) {
        await this.createOrderIssue(shopOrder.id, connection.id, "COD_AMOUNT_MISMATCH", {
          payoutId: payout.id,
          invoice,
          payoutCod: codAmount.toFixed(2),
          bookedCod: booked?.toFixed(2) ?? null,
          reportedCod: reported?.toFixed(2) ?? null,
        });
      }
      if (shopOrder.status !== "DELIVERED") {
        await this.createOrderIssue(shopOrder.id, connection.id, "PAID_NOT_DELIVERED", {
          payoutId: payout.id,
          invoice,
          orderStatus: shopOrder.status,
        });
      }
    }
    await this.prisma.courierPayout.update({
      where: { id: payout.id },
      data: { syncComplete: true, updatedAt: new Date() },
    });
  }

  private async flagDeliveredNotPaid(connectionId: string, shopId: string): Promise<void> {
    const days = await this.settings.getNumber("courier.payout.expectedDays");
    const cutoff = new Date(Date.now() - days * 86_400_000);
    const orders = await this.prisma.shopOrder.findMany({
      where: {
        shopId,
        status: "DELIVERED",
        deliveredAt: { lt: cutoff },
        courierBookedCodAmount: { gt: 0 },
        courierPayoutLines: { none: {} },
      },
      select: {
        id: true,
        courierInvoice: true,
        courierBookedCodAmount: true,
        deliveredAt: true,
      },
      take: 100,
    });
    for (const order of orders) {
      await this.createOrderIssue(order.id, connectionId, "DELIVERED_NOT_PAID", {
        invoice: order.courierInvoice,
        codAmount: order.courierBookedCodAmount?.toFixed(2) ?? null,
        deliveredAt: order.deliveredAt?.toISOString() ?? null,
        expectedDays: days,
      });
    }
  }

  private async createOrderIssue(
    shopOrderId: string,
    connectionId: string,
    type: CourierIssueType,
    details: Record<string, unknown>,
  ): Promise<void> {
    const existing = await this.prisma.courierIssue.findFirst({
      where: { shopOrderId, connectionId, type, status: "OPEN" },
      select: { id: true },
    });
    if (existing) return;
    await this.prisma.courierIssue.create({
      data: { shopOrderId, connectionId, type, details: details as Prisma.InputJsonValue },
    });
  }

  private async createUnmatchedIssue(
    connectionId: string,
    invoice: string,
    rawLine: Record<string, unknown>,
  ): Promise<void> {
    const open = await this.prisma.courierIssue.findMany({
      where: { connectionId, type: "PAYOUT_LINE_UNMATCHED", status: "OPEN" },
      select: { id: true, details: true },
    });
    if (
      open.some((row) => {
        const details = asRecord(row.details);
        return details.invoice === invoice;
      })
    ) {
      return;
    }
    await this.prisma.courierIssue.create({
      data: {
        connectionId,
        type: "PAYOUT_LINE_UNMATCHED",
        details: { invoice, line: rawLine } as Prisma.InputJsonValue,
      },
    });
  }
}


