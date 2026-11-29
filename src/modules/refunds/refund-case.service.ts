import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";

import { resolvePagination } from "../../common/dto/pagination-query.dto";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { paginate } from "../../common/types/paginated";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { RequestMeta } from "../../common/utils/request-meta";
import { Prisma } from "../../generated/prisma/client";
import type {
  RefundCallOutcome,
  RefundCaseStatus,
  RefundCause,
} from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { WorkingDayService } from "../calendar/working-day.service";
import { LedgerService } from "../ledger/ledger.service";
import { NotificationsService } from "../notifications/notifications.service";
import {
  RefundPolicyService,
  type RefundPaymentMethod,
  type RefundPolicyInput,
  type RefundPolicyStage,
} from "./refund-policy.service";
import { SettingsReauthService } from "../settings/settings-reauth.service";

const ACTIVE_STATUSES: RefundCaseStatus[] = ["REQUESTED", "CALL_PENDING", "CONFIRMED", "PAYABLE"];
const POLICY_CAUSES = ["CUSTOMER", "SELLER", "COURIER"] as const;

function maskPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.length > 5 ? `${value.slice(0, 3)}${"•".repeat(Math.max(0, value.length - 5))}${value.slice(-2)}` : "••••";
}

@Injectable()
export class RefundCaseService {
  private readonly logger = new Logger(RefundCaseService.name);
  private adopting = false;
  private alerting = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workingDays: WorkingDayService,
    private readonly policy: RefundPolicyService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly reauth: SettingsReauthService,
  ) {}

  async list(query: {
    tab?: string;
    q?: string;
    page?: number;
    limit?: number;
  }) {
    await this.adoptExisting();
    const { page, limit, skip } = resolvePagination(query);
    const now = new Date();
    const where: Prisma.RefundCaseWhereInput = {};
    const filters: Prisma.RefundCaseWhereInput[] = [];
    if (query.tab === "call") where.status = { in: ["REQUESTED", "CALL_PENDING"] };
    if (query.tab === "overdue") {
      where.status = { in: ["REQUESTED", "CALL_PENDING", "CONFIRMED", "PAYABLE"] };
      filters.push({
        OR: [
          { callDueBy: { lt: now }, status: { in: ["REQUESTED", "CALL_PENDING"] } },
          { payDueBy: { lt: now }, status: { in: ["CONFIRMED", "PAYABLE"] } },
        ],
      });
    }
    if (query.tab === "awaiting_payment") where.status = { in: ["CONFIRMED", "PAYABLE"] };
    if (query.tab === "paid") where.status = "PAID";
    if (query.tab === "rejected") where.status = "REJECTED";
    if (query.q?.trim()) {
      filters.push({
        OR: [
          { shopOrder: { shopOrderNumber: { contains: query.q.trim(), mode: "insensitive" } } },
          { shopOrder: { order: { orderNumber: { contains: query.q.trim(), mode: "insensitive" } } } },
          { shopOrder: { shop: { name: { contains: query.q.trim(), mode: "insensitive" } } } },
          { shopOrder: { order: { contactPhone: { contains: query.q.trim() } } } },
        ],
      });
    }
    if (filters.length > 0) where.AND = filters;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.refundCase.findMany({
        where,
        orderBy: [{ status: "asc" }, { callDueBy: "asc" }, { createdAt: "asc" }],
        skip,
        take: limit,
        include: {
          shopOrder: {
            select: {
              id: true,
              shopOrderNumber: true,
              status: true,
              total: true,
              order: {
                select: {
                  orderNumber: true,
                  contactName: true,
                  contactPhone: true,
                  paymentMethod: true,
                  customerId: true,
                },
              },
              shop: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.refundCase.count({ where }),
    ]);
    return paginate(
      rows.map((row) => ({
        ...row,
        shopOrder: {
          ...row.shopOrder,
          order: {
            ...row.shopOrder.order,
            contactPhone: maskPhone(row.shopOrder.order.contactPhone),
          },
        },
      })),
      total,
      page,
      limit,
    );
  }

  async detail(id: string) {
    await this.adoptExisting();
    const row = await this.prisma.refundCase.findUnique({
      where: { id },
      include: {
        calls: { orderBy: { createdAt: "desc" } },
        shopOrder: {
          include: {
            order: {
              select: {
                id: true,
                orderNumber: true,
                contactName: true,
                contactPhone: true,
                paymentMethod: true,
                paymentStatus: true,
                customerId: true,
              },
            },
            shop: { select: { id: true, name: true, sellerProfileId: true } },
            courierTrackingEvents: {
              orderBy: [{ courierCreatedAt: "desc" }, { createdAt: "desc" }],
              take: 50,
            },
          },
        },
      },
    });
    if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
    const credit = await this.sellerCredit(
      row.shopOrder.shop.sellerProfileId,
      row.shopOrderId,
    );
    const policyProposals = Object.fromEntries(
      POLICY_CAUSES.map((cause) => [
        cause,
        serializePolicy(this.policy.compute(this.policyInput(row, cause, credit))),
      ]),
    );
    return {
      ...row,
      policyProposals,
      shopOrder: {
        ...row.shopOrder,
        order: {
          ...row.shopOrder.order,
          contactPhone: maskPhone(row.shopOrder.order.contactPhone),
        },
      },
    };
  }

  async addCall(
    id: string,
    input: { outcome: RefundCallOutcome; note?: string },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const row = await this.prisma.refundCase.findUnique({ where: { id } });
    if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
    if (row.status !== "CALL_PENDING" && row.status !== "REQUESTED") {
      throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case is not awaiting a call");
    }
    if (input.outcome === "REJECTED" && !input.note?.trim()) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Call rejection needs a note");
    }
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.refundCase.update({
        where: { id },
        data: { status: "CALL_PENDING", callAttempts: { increment: 1 } },
      });
      return tx.refundCallAttempt.create({
        data: {
          caseId: id,
          outcome: input.outcome,
          note: input.note?.trim() || null,
          createdById: actor.id,
        },
      });
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "refund.case.call",
      entityType: "RefundCase",
      entityId: id,
      after: { outcome: input.outcome, note: input.note?.trim() || null },
      ...meta,
    });
    return result;
  }

  async confirm(
    id: string,
    input: {
      cause: RefundCause;
      note?: string;
      amountOverride?: string;
      reauthToken?: string;
    },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const row = await this.prisma.refundCase.findUnique({
      where: { id },
      include: {
        calls: { take: 1 },
        shopOrder: {
          include: {
            order: { select: { paymentMethod: true, customerId: true } },
            shop: { select: { sellerProfileId: true } },
          },
        },
      },
    });
    if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
    if (row.status !== "CALL_PENDING" && row.status !== "REQUESTED") {
      throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case is not awaiting confirmation");
    }
    if (input.cause === "UNCLASSIFIED") {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Cause is required");
    }
    if (row.calls.length === 0) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "At least one call attempt is required");
    }
    const sellerProfileId = row.shopOrder.shop.sellerProfileId;
    const credit = await this.sellerCredit(sellerProfileId, row.shopOrderId);
    const paymentMethod = row.shopOrder.order.paymentMethod as "ADVANCE" | "COD";
    const policy = this.policy.compute(this.policyInput(row, input.cause, credit));
    let customerRefund = policy.customerRefund;
    let productRefund = policy.productRefund;
    let deliveryRefunded = policy.deliveryRefunded;
    let feeReversal = policy.feeReversal;
    let sellerDueAmount = policy.sellerDueAmount;
    let sellerCreditAdjustment = policy.sellerCreditAdjustment;
    if (input.amountOverride !== undefined) {
      if (!input.note?.trim()) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "An amount override needs a note");
      }
      const override = new Prisma.Decimal(input.amountOverride);
      if (override.lte(0) || override.gt(policy.customerRefund)) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "Refund override must be positive and cannot exceed the proposed amount",
        );
      }
      this.reauth.assert(input.reauthToken, actor.id, [`refund.override:${id}`]);
      customerRefund = override;
      productRefund = Prisma.Decimal.min(policy.productRefund, override);
      deliveryRefunded = Prisma.Decimal.min(
        policy.deliveryRefunded,
        Prisma.Decimal.max(override.minus(productRefund), new Prisma.Decimal(0)),
      );
      feeReversal = policy.productRefund.gt(0)
        ? Prisma.Decimal.min(
            policy.feeReversal.mul(productRefund).div(policy.productRefund),
            policy.feeReversal,
          )
        : new Prisma.Decimal(0);
      const liability = Prisma.Decimal.max(
        customerRefund.minus(feeReversal),
        new Prisma.Decimal(0),
      );
      sellerCreditAdjustment = Prisma.Decimal.min(credit, liability).negated();
      sellerDueAmount =
        paymentMethod === "COD" && row.stage === "DELIVERED"
          ? customerRefund
          : Prisma.Decimal.max(liability.minus(credit), new Prisma.Decimal(0));
    }
    if (sellerDueAmount.gt(0) && !input.note?.trim()) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "A seller due needs a stated reason",
      );
    }
    const reasonCode =
      sellerDueAmount.gt(0)
        ? paymentMethod === "COD" && row.stage === "DELIVERED"
          ? `COD_REFUND_${input.cause}`
          : "ADVANCE_REFUND_AFTER_RELEASE"
        : (row.reasonCode ?? "REFUND_CONFIRMED");
    const reasonText =
      sellerDueAmount.gt(0)
        ? (input.note?.trim() as string)
        : (row.reasonText ?? "Refund confirmed");
    const applied = {
      ...policy,
      customerRefund,
      productRefund,
      deliveryRefunded,
      deliveryKeptForSeller: policy.deliveryKeptForSeller,
      sellerDueAmount,
      sellerCreditAdjustment,
      feeReversal,
      explanation: policy.explanation,
    };
    const payDueBy = await this.workingDays.payDueDate(new Date());
    const updated = await this.prisma.$transaction(async (tx) => {
      const confirmed = await tx.refundCase.updateMany({
      where: { id, status: { in: ["CALL_PENDING", "REQUESTED"] } },
      data: {
        status: "CONFIRMED",
        cause: input.cause,
        confirmedAt: new Date(),
        confirmedBy: actor.id,
        confirmationNote: input.note?.trim() || null,
        reasonCode,
        reasonText,
        payDueBy,
        customerRefund,
        productRefund,
        deliveryRefunded,
        deliveryKeptForSeller: policy.deliveryKeptForSeller,
        sellerDueAmount,
        sellerCreditAdjustment,
        feeReversal,
        returnLossInfo: policy.sellerReturnLossInfo
          ? {
              amount: policy.sellerReturnLossInfo.amount.toFixed(2),
              estimate: policy.sellerReturnLossInfo.estimate,
            }
          : Prisma.JsonNull,
        riskMark: policy.riskMark,
        claimEligible: policy.claimEligible,
        policySnapshot: {
          ...serializePolicy(applied),
          policyRow: policy.policyRow,
          explanation: applied.explanation,
          stage: row.stage,
          paymentMethod: row.shopOrder.order.paymentMethod,
          pickedUpSource: row.shopOrder.pickedUpSource,
          cause: input.cause,
          override: input.amountOverride ?? null,
        },
      },
      });
      if (confirmed.count === 0) return 0;
      const payable = await tx.refundCase.updateMany({
        where: { id, status: "CONFIRMED" },
        data: { status: "PAYABLE" },
      });
      if (payable.count === 0) {
        throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case changed; reload it");
      }
      return payable.count;
    });
    if (updated === 0) {
      throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case changed; reload it");
    }
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "refund.case.confirm",
      entityType: "RefundCase",
      entityId: id,
      after: {
        transition: "CALL_PENDING->CONFIRMED->PAYABLE",
        cause: input.cause,
        customerRefund: customerRefund.toFixed(2),
      },
      ...meta,
    });
    await this.notifications.create({
      userId: row.shopOrder.order.customerId,
      type: "ORDER_STATUS_CHANGED",
      title: "Refund confirmed",
      body: "Your refund has been confirmed and will be paid within 2 working days.",
      data: { refundCaseId: id, status: "PAYABLE" },
    });
    return this.detail(id);
  }

  async pay(
    id: string,
    input: { trxId?: string; note?: string; reauthToken?: string },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const pre = await this.prisma.refundCase.findUnique({
      where: { id },
      select: { status: true, customerRefund: true },
    });
    if (!pre) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
    if (pre.status === "PAID") return this.detail(id);
    if (pre.customerRefund.gt(0)) {
      this.reauth.assert(input.reauthToken, actor.id, [`refund.pay:${id}`]);
    }
    const trxId = input.trxId?.trim() || null;
    const zeroRefund = pre.customerRefund.lte(0);
    if (!zeroRefund && !trxId) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Transaction ID is required");
    }

    const paid = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "RefundCase" WHERE "id" = ${id} FOR UPDATE`;
      const row = await tx.refundCase.findUnique({
        where: { id },
        include: {
          shopOrder: {
            include: {
              shop: { select: { sellerProfileId: true } },
              order: { select: { id: true, paymentMethod: true } },
            },
          },
        },
      });
      if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
      if (row.status === "PAID") return false;
      if (row.status !== "PAYABLE" && row.status !== "CONFIRMED") {
        throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case is not payable");
      }
      const sellerProfileId = row.shopOrder.shop.sellerProfileId;
      const reasonCode = row.reasonCode ?? `REFUND_${row.cause}`;
      const reasonText = row.reasonText ?? row.confirmationNote ?? "Refund confirmed";
      if (row.customerRefund.gt(0)) {
        if (!reasonCode.trim() || !reasonText.trim()) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            "Refund ledger effects require reasonCode and reasonText",
          );
        }
        await this.ledger.postRefundCasePaid(tx, {
          caseId: id,
          shopOrderId: row.shopOrderId,
          orderId: row.shopOrder.order.id,
          sellerProfileId,
          paymentMethod: row.shopOrder.order.paymentMethod as "ADVANCE" | "COD",
          stage: row.stage,
          cause: row.cause as "CUSTOMER" | "SELLER" | "COURIER",
          customerRefund: row.customerRefund,
          productRefund: row.productRefund,
          deliveryRefunded: row.deliveryRefunded,
          deliveryKeptForSeller: row.deliveryKeptForSeller,
          feeReversal: row.feeReversal,
          reasonCode,
          reasonText,
          createdById: actor.id,
        });
      }

      if (row.refundObligationId) {
        const obligation = await tx.refundObligation.findUnique({
          where: { id: row.refundObligationId },
          select: { intentId: true },
        });
        if (obligation) {
          await tx.refundObligation.update({
            where: { id: row.refundObligationId },
            data: {
              status: "COMPLETED",
              amount: row.customerRefund,
              refundTrxId: trxId,
              completedById: actor.id,
              completedAt: new Date(),
            },
          });
          if (row.customerRefund.gt(0)) {
            const intent = await tx.paymentIntent.update({
              where: { id: obligation.intentId },
              data: { refundedAmount: { increment: row.customerRefund } },
            });
            await tx.paymentIntent.update({
              where: { id: intent.id },
              data: {
                status: intent.refundedAmount.gte(intent.amountDue)
                  ? "REFUNDED"
                  : "PARTIALLY_REFUNDED",
              },
            });
          }
        }
      } else if (row.refundId) {
        await tx.refund.update({
          where: { id: row.refundId },
          data: {
            status: "PROCESSED",
            amount: row.customerRefund,
            method: "BKASH",
            reference: trxId ?? "NO_PAYMENT",
            note: input.note?.trim() || null,
            processedById: actor.id,
            processedAt: new Date(),
          },
        });
      }

      const updated = await tx.refundCase.updateMany({
        where: { id, status: { in: ["PAYABLE", "CONFIRMED"] } },
        data: { status: "PAID", paidAt: new Date(), paidBy: actor.id },
      });
      if (updated.count === 0) {
        throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case changed; reload it");
      }
      return true;
    });
    if (!paid) return this.detail(id);
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "refund.case.paid",
      entityType: "RefundCase",
      entityId: id,
      after: {
        amount: pre.customerRefund.toFixed(2),
        trxId: trxId ?? "NONE",
        reauth: pre.customerRefund.gt(0),
        zeroRefund: pre.customerRefund.lte(0),
      },
      ...meta,
    });
    return this.detail(id);
  }
  async reject(
    id: string,
    input: { reason: string },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    if (!input.reason.trim()) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Reject reason is required");
    }
    const row = await this.prisma.refundCase.findUnique({ where: { id } });
    if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
    if (row.status === "PAID" || row.status === "REJECTED") {
      throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case cannot be rejected");
    }
    const updated = await this.prisma.refundCase.updateMany({
      where: { id, status: { in: ACTIVE_STATUSES } },
      data: { status: "REJECTED", confirmationNote: input.reason.trim() },
    });
    if (updated.count === 0) {
      throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case changed; reload it");
    }
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "refund.case.reject",
      entityType: "RefundCase",
      entityId: id,
      after: { reason: input.reason.trim() },
      ...meta,
    });
    return this.detail(id);
  }

  @Cron(CronExpression.EVERY_HOUR)
  async alertDeadlines(): Promise<void> {
    if (this.alerting) return;
    this.alerting = true;
    try {
      const now = new Date();
      const soon = new Date(now.getTime() + 24 * 3_600_000);
      const callSoon = await this.prisma.refundCase.findMany({
        where: {
          status: { in: ["REQUESTED", "CALL_PENDING"] },
          callDueBy: { lte: soon },
          callReminderSentAt: null,
        },
        take: 100,
      });
      for (const row of callSoon) {
        await this.prisma.refundCase.updateMany({
          where: { id: row.id, callReminderSentAt: null },
          data: { callReminderSentAt: now },
        });
        await this.notifyAdmins("Refund call due soon", row.id, "CALL_DUE_SOON");
      }
      const callOverdue = await this.prisma.refundCase.findMany({
        where: {
          status: { in: ["REQUESTED", "CALL_PENDING"] },
          callDueBy: { lt: now },
          callOverdueAlertedAt: null,
        },
        take: 100,
      });
      for (const row of callOverdue) {
        await this.prisma.refundCase.updateMany({
          where: { id: row.id, callOverdueAlertedAt: null },
          data: { callOverdueAlertedAt: now },
        });
        await this.notifyAdmins("Refund call overdue", row.id, "CALL_OVERDUE");
      }
      const paySoon = await this.prisma.refundCase.findMany({
        where: { status: { in: ["CONFIRMED", "PAYABLE"] }, payDueBy: { lte: soon }, payReminderSentAt: null },
        take: 100,
      });
      for (const row of paySoon) {
        await this.prisma.refundCase.updateMany({
          where: { id: row.id, payReminderSentAt: null },
          data: { payReminderSentAt: now },
        });
        await this.notifyAdmins("Refund payment due soon", row.id, "PAY_DUE_SOON");
      }
      const payOverdue = await this.prisma.refundCase.findMany({
        where: {
          status: { in: ["CONFIRMED", "PAYABLE"] },
          payDueBy: { lt: now },
          payOverdueAlertedAt: null,
        },
        take: 100,
      });
      for (const row of payOverdue) {
        await this.prisma.refundCase.updateMany({
          where: { id: row.id, payOverdueAlertedAt: null },
          data: { payOverdueAlertedAt: now },
        });
        await this.notifyAdmins("Refund payment overdue", row.id, "PAY_OVERDUE");
      }
    } catch (error) {
      this.logger.warn(
        `Refund deadline alert failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
    } finally {
      this.alerting = false;
    }
  }

  private async notifyAdmins(title: string, caseId: string, status: string) {
    await this.notifications.createForAdmins({
      type: "COMPLAINT_UPDATED",
      title,
      body: `Refund case ${caseId} needs attention.`,
      data: { refundCaseId: caseId, status },
    });
  }

  private policyInput(
    row: {
      stage: RefundPolicyStage;
      shopOrder: {
        subtotal: Prisma.Decimal;
        deliveryCharge: Prisma.Decimal;
        commissionAmount: Prisma.Decimal;
        freeDeliveryApplied: boolean;
        pickedUpSource: string | null;
        order: { paymentMethod: string };
      };
    },
    cause: RefundCause,
    sellerCreditRemaining = new Prisma.Decimal(0),
  ): RefundPolicyInput {
    return {
      paymentMethod: row.shopOrder.order.paymentMethod as RefundPaymentMethod,
      stage: row.stage,
      cause,
      productTotal: row.shopOrder.subtotal,
      deliveryChargePaid: row.shopOrder.deliveryCharge,
      freeDelivery: row.shopOrder.freeDeliveryApplied,
      platformFee: row.shopOrder.commissionAmount,
      sellerCreditRemaining,
      pickedUpSource: row.shopOrder.pickedUpSource ?? null,
      actualCourierCharge: null,
    };
  }

  private async sellerCredit(sellerProfileId: string, shopOrderId: string) {
    const [onHold, pending, available] = await Promise.all([
      this.ledger.accountSum(this.prisma, sellerProfileId, "SELLER_ON_HOLD", shopOrderId),
      this.ledger.accountSum(this.prisma, sellerProfileId, "SELLER_PENDING", shopOrderId),
      this.ledger.accountSum(this.prisma, sellerProfileId, "SELLER_AVAILABLE", shopOrderId),
    ]);
    return [onHold, pending, available].reduce(
      (sum, amount) => sum.plus(Prisma.Decimal.max(amount, new Prisma.Decimal(0))),
      new Prisma.Decimal(0),
    );
  }

  private async adoptExisting(): Promise<void> {
    if (this.adopting) return;
    this.adopting = true;
    try {
      const obligations = await this.prisma.refundObligation.findMany({
        where: { refundCase: null },
        take: 200,
      });
      const obligationShopOrders = await this.prisma.shopOrder.findMany({
        where: {
          id: {
            in: obligations
              .map((row) => row.shopOrderId)
              .filter((id): id is string => Boolean(id)),
          },
        },
        include: { order: { select: { paymentMethod: true } } },
      });
      const obligationOrderById = new Map(
        obligationShopOrders.map((row) => [row.id, row]),
      );
      for (const obligation of obligations) {
        const shopOrder = obligation.shopOrderId
          ? obligationOrderById.get(obligation.shopOrderId)
          : undefined;
        if (!shopOrder) continue;
        const deadlines = await this.workingDays.requestDeadlines(obligation.createdAt);
        await this.prisma.refundCase.create({
          data: {
            shopOrderId: shopOrder.id,
            refundObligationId: obligation.id,
            source: obligation.courierFailed ? "COURIER_FAILED" : "CANCELLATION",
            status: obligation.status === "COMPLETED" ? "PAID" : "CALL_PENDING",
            cause: "UNCLASSIFIED",
            reasonCode: obligation.courierFailed ? "COURIER_FAILED" : "CANCELLATION",
            reasonText: obligation.reason,
            stage: this.stageFor(shopOrder),
            requestedAt: obligation.createdAt,
            callDueBy: deadlines.callDueBy,
            paidAt: obligation.completedAt,
            paidBy: obligation.completedById,
            customerRefund: obligation.amount,
          },
        }).catch((error: unknown) => {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
          throw error;
        });
      }
      const refunds = await this.prisma.refund.findMany({
        where: { refundCase: null },
        include: {
          shopOrder: { include: { order: { select: { paymentMethod: true } } } },
        },
        take: 200,
      });
      for (const refund of refunds) {
        const deadlines = await this.workingDays.requestDeadlines(refund.createdAt);
        const status =
          refund.status === "PROCESSED"
            ? "PAID"
            : refund.status === "REJECTED"
              ? "REJECTED"
              : "CALL_PENDING";
        await this.prisma.refundCase.create({
          data: {
            shopOrderId: refund.shopOrderId,
            refundId: refund.id,
            source: refund.complaintId ? "COMPLAINT" : "LEGACY_REFUND",
            status,
            cause: "UNCLASSIFIED",
            reasonCode: refund.complaintId ? "COMPLAINT" : "LEGACY_REFUND",
            reasonText: refund.reason,
            stage: this.stageFor(refund.shopOrder),
            requestedAt: refund.createdAt,
            callDueBy: deadlines.callDueBy,
            paidAt: refund.processedAt,
            paidBy: refund.processedById,
            customerRefund: refund.amount,
          },
        }).catch((error: unknown) => {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
          throw error;
        });
      }
    } finally {
      this.adopting = false;
    }
  }

  private stageFor(shopOrder: {
    status: string;
    courierBookingStatus: string;
    pickedUpAt: Date | null;
    courierBookedAt: Date | null;
  }): RefundPolicyStage {
    if (shopOrder.status === "DELIVERED") return "DELIVERED";
    if (shopOrder.pickedUpAt) return "PICKED_NOT_DELIVERED";
    if (shopOrder.courierBookedAt || shopOrder.courierBookingStatus === "BOOKED") return "BOOKED_NOT_PICKED";
    return "PRE_BOOKING";
  }
}

function serializePolicy(policy: ReturnType<RefundPolicyService["compute"]>) {
  return {
    customerRefund: policy.customerRefund.toFixed(2),
    productRefund: policy.productRefund.toFixed(2),
    deliveryRefunded: policy.deliveryRefunded.toFixed(2),
    deliveryKeptForSeller: policy.deliveryKeptForSeller.toFixed(2),
    sellerDueAmount: policy.sellerDueAmount.toFixed(2),
    sellerCreditAdjustment: policy.sellerCreditAdjustment.toFixed(2),
    feeReversal: policy.feeReversal.toFixed(2),
    sellerReturnLossInfo: policy.sellerReturnLossInfo
      ? {
          amount: policy.sellerReturnLossInfo.amount.toFixed(2),
          estimate: policy.sellerReturnLossInfo.estimate,
        }
      : null,
    riskMark: policy.riskMark,
    claimEligible: policy.claimEligible,
    policyRow: policy.policyRow,
    explanation: policy.explanation,
  };
}
