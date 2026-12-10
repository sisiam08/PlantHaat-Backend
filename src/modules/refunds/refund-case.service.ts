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
import { CodRiskService } from "../cod-risk/cod-risk.service";
import { CourierClaimService } from "../courier/courier-claim.service";
import { LedgerService } from "../ledger/ledger.service";
import { NotificationsService } from "../notifications/notifications.service";
import { applyFullRefundReviewPolicy } from "../reviews/review-refund-policy";
import { SettingsService } from "../settings/settings.service";
import {
  RefundPolicyService,
  type RefundPaymentMethod,
  type RefundPolicyInput,
  type RefundPolicyStage,
} from "./refund-policy.service";
import { computeRefundEligibility } from "./refund-eligibility";
import {
  ACTIVE_REFUND_CASE_STATUSES,
  lockRefundShopOrder,
} from "./lib/refund-case-lock";
import { hasCompletedItemRefund } from "./lib/item-refund-policy";
import { SettingsReauthService } from "../settings/settings-reauth.service";

const ACTIVE_STATUSES: RefundCaseStatus[] = ["REQUESTED", "CALL_PENDING", "CONFIRMED", "PAYABLE"];
const POLICY_CAUSES = ["CUSTOMER", "SELLER", "COURIER"] as const;

const CUSTOMER_CASE_INCLUDE = {
  orderItem: {
    select: {
      id: true,
      productName: true,
      variantName: true,
      quantity: true,
      lineTotal: true,
    },
  },
  shopOrder: {
    select: {
      id: true,
      shopOrderNumber: true,
      status: true,
      total: true,
      deliveryCharge: true,
      order: { select: { id: true, orderNumber: true, paymentMethod: true } },
    },
  },
} satisfies Prisma.RefundCaseInclude;

type CustomerCaseRow = Prisma.RefundCaseGetPayload<{ include: typeof CUSTOMER_CASE_INCLUDE }>;

function maskPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.length > 5 ? `${value.slice(0, 3)}${"â€¢".repeat(Math.max(0, value.length - 5))}${value.slice(-2)}` : "â€¢â€¢â€¢â€¢";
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
    private readonly settings: SettingsService,
    private readonly codRisk: CodRiskService,
    private readonly claims: CourierClaimService,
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

  async customerList(
    customerId: string,
    query: { orderId?: string; shopOrderId?: string; page?: number; limit?: number },
  ) {
    const { page, limit, skip } = resolvePagination(query);
    const where: Prisma.RefundCaseWhereInput = {
      shopOrder: {
        order: { customerId },
        ...(query.shopOrderId ? { id: query.shopOrderId } : {}),
        ...(query.orderId ? { orderId: query.orderId } : {}),
      },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.refundCase.findMany({
        where,
        include: CUSTOMER_CASE_INCLUDE,
        orderBy: { requestedAt: "desc" },
        skip,
        take: limit,
      }),
      this.prisma.refundCase.count({ where }),
    ]);
    return paginate(
      rows.map((row) => this.customerView(row)),
      total,
      page,
      limit,
    );
  }

  async customerDetail(id: string, customerId: string) {
    const row = await this.prisma.refundCase.findFirst({
      where: { id, shopOrder: { order: { customerId } } },
      include: CUSTOMER_CASE_INCLUDE,
    });
    if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
    return this.customerView(row);
  }

  async createCustomerRequest(
    customerId: string,
    input: {
      shopOrderId: string;
      orderItemId?: string;
      reasonCode: string;
      reasonText: string;
      idempotencyKey?: string;
    },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const idempotencyKey = input.idempotencyKey?.trim();
    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Idempotency-Key header is required",
      );
    }
    const reasonText = input.reasonText.trim();
    if (reasonText.length < 3) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "A reason is required");
    }
    const windowHours = await this.settings.getNumber("return.windowHours");
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await lockRefundShopOrder(tx, input.shopOrderId);
        const shopOrder = await tx.shopOrder.findFirst({
          where: { id: input.shopOrderId, order: { customerId } },
          include: { order: { select: { customerId: true, paymentMethod: true } } },
        });
        if (!shopOrder) {
          throw AppException.notFound(ErrorCode.ORDER_NOT_FOUND, "Order not found");
        }
        const orderItems = await tx.orderItem.findMany({
          where: input.orderItemId
            ? { id: input.orderItemId, shopOrderId: shopOrder.id }
            : { shopOrderId: shopOrder.id },
          select: { id: true, lineTotal: true },
          take: 2,
        });
        if (orderItems.length === 0) {
          throw AppException.notFound(ErrorCode.NOT_FOUND, "Order item not found");
        }
        if (orderItems.length > 1) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            "Choose the product to refund",
          );
        }
        const orderItem = orderItems[0];
        if (await hasCompletedItemRefund(tx, orderItem.id)) {
          throw AppException.badRequest(
            ErrorCode.REFUND_REQUEST_NOT_ALLOWED,
            "This item has already been refunded",
          );
        }

        const byKey = await tx.refundCase.findFirst({
          where: {
            requestIdempotencyKey: idempotencyKey,
            shopOrder: { order: { customerId } },
          },
          include: CUSTOMER_CASE_INCLUDE,
        });
        if (byKey) return { row: byKey, created: false };
        const keyUsed = await tx.refundCase.findUnique({
          where: { requestIdempotencyKey: idempotencyKey },
          select: { id: true },
        });
        if (keyUsed) {
          throw AppException.conflict(
            ErrorCode.CONFLICT,
            "Idempotency key was already used",
          );
        }

        await this.adoptOneForShopOrder(tx, shopOrder.id);
        const active = await tx.refundCase.findFirst({
          where: {
            status: { in: [...ACTIVE_REFUND_CASE_STATUSES] },
            OR: [
              { orderItemId: orderItem.id },
              { orderItemId: null, shopOrderId: shopOrder.id },
            ],
          },
          include: CUSTOMER_CASE_INCLUDE,
        });
        if (active) return { row: active, created: false };

        const eligibility = computeRefundEligibility({
          status: shopOrder.status,
          paymentMethod: shopOrder.order.paymentMethod,
          deliveredAt: shopOrder.deliveredAt,
          windowHours,
          hasCase: false,
        });
        if (!eligibility.canRequestRefund) {
          throw AppException.badRequest(
            eligibility.reasonCode === "WINDOW_CLOSED"
              ? ErrorCode.REFUND_WINDOW_CLOSED
              : ErrorCode.REFUND_REQUEST_NOT_ALLOWED,
            eligibility.reasonCode === "WINDOW_CLOSED"
              ? "The refund request window has closed"
              : "This order is not eligible for a refund request",
          );
        }

        const requestedAt = new Date();
        const deadlines = await this.workingDays.requestDeadlines(requestedAt);
        const obligation = await tx.refundObligation.findFirst({
          where: {
            shopOrderId: shopOrder.id,
            status: { in: ["REFUND_REQUIRED", "REFUND_PAYABLE"] },
            refundCase: null,
          },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        const legacyRefund = await tx.refund.findFirst({
          where: {
            shopOrderId: shopOrder.id,
            status: { in: ["REQUESTED", "APPROVED"] },
            refundCase: null,
          },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        const created = await tx.refundCase.create({
          data: {
            shopOrderId: shopOrder.id,
            orderItemId: orderItem.id,
            refundObligationId: obligation?.id ?? null,
            refundId: legacyRefund?.id ?? null,
            source: "CUSTOMER_REQUEST",
            status: "CALL_PENDING",
            cause: "UNCLASSIFIED",
            reasonCode: input.reasonCode,
            reasonText,
            requestIdempotencyKey: idempotencyKey,
            customerReasonCode: input.reasonCode,
            customerReasonText: reasonText,
            stage: this.stageFor(shopOrder),
            requestedAt,
            callDueBy: deadlines.callDueBy,
          },
          include: CUSTOMER_CASE_INCLUDE,
        });
        return { row: created, created: true };
      }, { timeout: 15_000 });

      if (!result.created) return this.customerView(result.row);
      await this.audit.record({
        actorId: actor.id,
        actorRole: actor.role,
        action: "refund.case.requested",
        entityType: "RefundCase",
        entityId: result.row.id,
        after: {
          source: "CUSTOMER_REQUEST",
          reasonCode: input.reasonCode,
          shopOrderId: result.row.shopOrderId,
        },
        ...meta,
      });
      return this.customerView(result.row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const byKey = await this.prisma.refundCase.findFirst({
          where: {
            requestIdempotencyKey: idempotencyKey,
            shopOrder: { order: { customerId } },
          },
          include: CUSTOMER_CASE_INCLUDE,
        });
        if (byKey) return this.customerView(byKey);
        const active = await this.prisma.refundCase.findFirst({
          where: {
            status: { in: [...ACTIVE_REFUND_CASE_STATUSES] },
            ...(input.orderItemId
              ? {
                  OR: [
                    { orderItemId: input.orderItemId },
                    { orderItemId: null, shopOrderId: input.shopOrderId },
                  ],
                }
              : { shopOrderId: input.shopOrderId }),
          },
          include: CUSTOMER_CASE_INCLUDE,
        });
        if (active) return this.customerView(active);
      }
      throw error;
    }
  }

  private customerView(row: CustomerCaseRow) {
    const amountConfirmed = ["CONFIRMED", "PAYABLE", "PAID"].includes(row.status);
    return {
      id: row.id,
      orderItemId: row.orderItemId,
      orderItem: row.orderItem
        ? {
            id: row.orderItem.id,
            productName: row.orderItem.productName,
            variantName: row.orderItem.variantName,
            quantity: row.orderItem.quantity,
            lineTotal: row.orderItem.lineTotal.toFixed(2),
          }
        : null,
      status: row.status,
      requestedAt: row.requestedAt,
      callDueBy: row.callDueBy,
      confirmedAt: row.confirmedAt,
      payDueBy: row.payDueBy,
      paidAt: row.paidAt,
      customerReason:
        row.customerReasonCode || row.customerReasonText
          ? {
              code: row.customerReasonCode,
              text: row.customerReasonText,
            }
          : null,
      rejectionReason: row.status === "REJECTED" ? row.confirmationNote : null,
      cancellationReason: row.status === "CANCELLED" ? row.cancelReason : null,
      amountConfirmed,
      explanationKey: amountConfirmed
        ? row.customerRefund.lte(0)
          ? "NO_CHARGE"
          : row.deliveryKeptForSeller.gt(0)
            ? "DELIVERY_KEPT"
            : row.deliveryRefunded.gt(0)
              ? "DELIVERY_REFUNDED"
              : "PRODUCT_REFUNDED"
        : null,
      customerRefund: amountConfirmed ? row.customerRefund.toFixed(2) : null,
      productRefund: amountConfirmed ? row.productRefund.toFixed(2) : null,
      deliveryRefunded: amountConfirmed ? row.deliveryRefunded.toFixed(2) : null,
      deliveryKeptForSeller: amountConfirmed ? row.deliveryKeptForSeller.toFixed(2) : null,
      shopOrder: {
        id: row.shopOrder.id,
        shopOrderNumber: row.shopOrder.shopOrderNumber,
        status: row.shopOrder.status,
        total: row.shopOrder.total.toFixed(2),
        deliveryCharge: row.shopOrder.deliveryCharge.toFixed(2),
        paymentMethod: row.shopOrder.order.paymentMethod,
        orderId: row.shopOrder.order.id,
        orderNumber: row.shopOrder.order.orderNumber,
      },
    };
  }

  async createComplaintCase(
    tx: Prisma.TransactionClient,
    input: {
      shopOrderId: string;
      orderItemId?: string | null;
      refundId: string;
      amount: Prisma.Decimal;
      reason: string;
      paidAt?: Date | null;
      paidById?: string | null;
    },
  ): Promise<string> {
    const shopOrder = await tx.shopOrder.findUnique({
      where: { id: input.shopOrderId },
      include: { order: { select: { paymentMethod: true } } },
    });
    if (!shopOrder) {
      throw AppException.notFound(ErrorCode.ORDER_NOT_FOUND, "Order not found");
    }
    const orderItem = input.orderItemId
      ? await tx.orderItem.findFirst({
          where: { id: input.orderItemId, shopOrderId: input.shopOrderId },
          select: { lineTotal: true },
        })
      : null;
    if (input.orderItemId && !orderItem) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Order item not found");
    }
    const requestedAt = new Date();
    const deadlines = await this.workingDays.requestDeadlines(requestedAt);
    const refundable = orderItem?.lineTotal ?? shopOrder.subtotal;
    const productRefund = Prisma.Decimal.min(input.amount, refundable);
    const deliveryRefunded = orderItem
      ? new Prisma.Decimal(0)
      : Prisma.Decimal.max(input.amount.minus(productRefund), new Prisma.Decimal(0));
    const row = await tx.refundCase.create({
      data: {
        shopOrderId: input.shopOrderId,
        orderItemId: input.orderItemId ?? null,
        refundId: input.refundId,
        source: "COMPLAINT",
        status: input.paidAt ? "PAID" : "CALL_PENDING",
        cause: "UNCLASSIFIED",
        reasonCode: "COMPLAINT",
        reasonText: input.reason,
        stage: this.stageFor(shopOrder),
        requestedAt,
        callDueBy: deadlines.callDueBy,
        paidAt: input.paidAt ?? null,
        paidBy: input.paidById ?? null,
        customerRefund: input.amount,
        productRefund,
        deliveryRefunded,
      },
    });
    if (input.paidAt) {
      await applyFullRefundReviewPolicy(tx, input.shopOrderId, row.orderItemId);
    }
    return row.id;
  }

  async detail(id: string) {
    const row = await this.prisma.refundCase.findUnique({
      where: { id },
      include: {
        calls: { orderBy: { createdAt: "desc" } },
        orderItem: {
          select: {
            id: true,
            productName: true,
            variantName: true,
            quantity: true,
            lineTotal: true,
          },
        },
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
            courierIssues: {
              where: {
                type: { in: ["REFUND_CALL_OVERDUE", "REFUND_PAYMENT_OVERDUE"] },
                status: "OPEN",
              },
              orderBy: { createdAt: "desc" },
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
      await lockRefundShopOrder(tx, row.shopOrderId);
      const fresh = await tx.refundCase.findUnique({
        where: { id },
        select: { status: true },
      });
      if (
        !fresh ||
        (fresh.status !== "CALL_PENDING" && fresh.status !== "REQUESTED")
      ) {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "Refund case changed; reload it",
        );
      }
      const updated = await tx.refundCase.updateMany({
        where: { id, status: { in: ["CALL_PENDING", "REQUESTED"] } },
        data: { status: "CALL_PENDING", callAttempts: { increment: 1 } },
      });
      if (updated.count === 0) {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "Refund case changed; reload it",
        );
      }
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
        calls: { where: { outcome: "CONFIRMED" }, take: 1 },
        orderItem: {
          select: {
            id: true,
            productName: true,
            variantName: true,
            quantity: true,
            lineTotal: true,
          },
        },
        shopOrder: {
          include: {
            order: {
              select: {
                id: true,
                paymentMethod: true,
                customerId: true,
                contactPhone: true,
                shippingDistrictId: true,
                shippingArea: true,
                shippingAddressLine: true,
              },
            },
            shop: { select: { sellerProfileId: true, sellerProfile: { select: { userId: true } } } },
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
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "At least one CONFIRMED call attempt is required",
      );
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
      await lockRefundShopOrder(tx, row.shopOrderId);
      const fresh = await tx.refundCase.findUnique({
        where: { id },
        select: {
          status: true,
          calls: { where: { outcome: "CONFIRMED" }, take: 1, select: { id: true } },
        },
      });
      if (
        !fresh ||
        (fresh.status !== "CALL_PENDING" && fresh.status !== "REQUESTED")
      ) {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "Refund case changed; reload it",
        );
      }
      if (fresh.calls.length === 0) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "At least one CONFIRMED call attempt is required",
        );
      }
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
      data: { refundCaseId: id, orderId: row.shopOrder.order.id, status: "PAYABLE" },
    });
    if (input.cause === "COURIER") {
      await this.claims.ensureForRefundCase(id, actor.id);
    }
    if (policy.riskMark && paymentMethod === "COD") {
      await this.codRisk.recordRefundCustomerCause(
        row.shopOrder.order.contactPhone,
        this.addressFingerprint(row.shopOrder.order),
        id,
      );
    }
    return this.detail(id);
  }

  async pay(
    id: string,
    input: {
      trxId?: string;
      note?: string;
      reauthToken?: string;
      trxIdOverride?: boolean;
    },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const pre = await this.prisma.refundCase.findUnique({
      where: { id },
      select: { status: true, customerRefund: true, shopOrderId: true },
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

    let trxOverrideApplied = false;
    let paid: boolean;
    try {
      paid = await this.prisma.$transaction(async (tx) => {
      await lockRefundShopOrder(tx, pre.shopOrderId);
      await tx.$queryRaw`SELECT "id" FROM "RefundCase" WHERE "id" = ${id} FOR UPDATE`;
      const row = await tx.refundCase.findUnique({
        where: { id },
        include: {
          orderItem: { select: { lineTotal: true } },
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
      if (row.orderItem && row.customerRefund.gt(row.orderItem.lineTotal)) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "Refund amount exceeds the item refundable amount",
        );
      }
      if (
        row.orderItemId &&
        (await hasCompletedItemRefund(tx, row.orderItemId, {
          refundCaseId: id,
          refundId: row.refundId,
        }))
      ) {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "This item already has a completed refund",
        );
      }
      let paidTrxKey: string | null = null;
      if (trxId) {
        const normalized = trxId.trim().toLowerCase();
        const duplicate =
          (await tx.refundCase.findFirst({
            where: { paidTrxKey: normalized, id: { not: id } },
            select: { id: true },
          })) ??
          (await tx.refund.findFirst({
            where: {
              reference: { equals: trxId, mode: "insensitive" },
              ...(row.refundId ? { id: { not: row.refundId } } : {}),
            },
            select: { id: true },
          })) ??
          (await tx.refundObligation.findFirst({
            where: {
              refundTrxId: { equals: trxId, mode: "insensitive" },
              ...(row.refundObligationId
                ? { id: { not: row.refundObligationId } }
                : {}),
            },
            select: { id: true },
          }));
        if (duplicate && !input.trxIdOverride) {
          throw AppException.conflict(
            ErrorCode.REFUND_INVALID_STATUS,
            "This transaction ID is already attached to another refund",
          );
        }
        if (duplicate && !input.note?.trim()) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            "A duplicate transaction override needs a note",
          );
        }
        const trxOverride = Boolean(duplicate);
        trxOverrideApplied = trxOverride;
        paidTrxKey = trxOverride ? `${normalized}:override:${id}` : normalized;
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
        const ledgerEffect = await this.ledger.postRefundCasePaid(tx, {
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
        await tx.refundCase.update({
          where: { id },
          data: {
            sellerDueAmount: ledgerEffect.sellerDueAmount,
            sellerCreditAdjustment: ledgerEffect.sellerCreditAdjusted.negated(),
          },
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
        data: {
          status: "PAID",
          paidAt: new Date(),
          paidBy: actor.id,
          paidTrxId: trxId,
          paidTrxKey,
        },
      });
      if (updated.count === 0) {
        throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case changed; reload it");
      }
      await applyFullRefundReviewPolicy(tx, row.shopOrderId, row.orderItemId);
      await this.resolveDeadlineIssues(tx, row.shopOrderId);
      return true;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "This transaction ID is already attached to another refund",
        );
      }
      throw error;
    }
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
        trxOverride: trxOverrideApplied,
        reauth: pre.customerRefund.gt(0),
        zeroRefund: pre.customerRefund.lte(0),
      },
      ...meta,
    });
    const paidRow = await this.prisma.refundCase.findUnique({
      where: { id },
      select: {
        customerRefund: true,
        sellerDueAmount: true,
        reasonText: true,
        shopOrder: {
          select: {
            id: true,
            shopOrderNumber: true,
            shop: { select: { sellerProfile: { select: { userId: true } } } },
            order: { select: { id: true, customerId: true } },
          },
        },
      },
    });
    if (paidRow?.customerRefund.gt(0)) {
      await this.notifications.create({
        userId: paidRow.shopOrder.order.customerId,
        type: "ORDER_STATUS_CHANGED",
        title: "Refund paid",
        body: `Your refund for order ${paidRow.shopOrder.shopOrderNumber} has been marked paid.`,
        data: { refundCaseId: id, orderId: paidRow.shopOrder.order.id, status: "PAID" },
      });
    }
    if (paidRow?.sellerDueAmount.gt(0)) {
      await this.notifications.create({
        userId: paidRow.shopOrder.shop.sellerProfile.userId,
        type: "ORDER_STATUS_CHANGED",
        title: "Refund due created",
        body: `A refund due of BDT ${paidRow.sellerDueAmount.toFixed(2)} was created for order ${paidRow.shopOrder.shopOrderNumber}: ${paidRow.reasonText ?? "refund paid to the customer"}`,
        data: {
          refundCaseId: id,
          shopOrderId: paidRow.shopOrder.id,
          sellerDueAmount: paidRow.sellerDueAmount.toFixed(2),
          reasonText: paidRow.reasonText,
        },
      });
    }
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
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRefundShopOrder(tx, row.shopOrderId);
      const fresh = await tx.refundCase.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!fresh || fresh.status === "PAID" || fresh.status === "REJECTED") {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "Refund case cannot be rejected",
        );
      }
      const result = await tx.refundCase.updateMany({
        where: { id, status: { in: ACTIVE_STATUSES } },
        data: { status: "REJECTED", confirmationNote: input.reason.trim() },
      });
      if (result.count > 0) {
        await this.resolveDeadlineIssues(tx, row.shopOrderId);
      }
      return result;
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

  async cancel(
    id: string,
    input: { reason: string },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const reason = input.reason.trim();
    if (!reason) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Cancel reason is required");
    }
    const row = await this.prisma.refundCase.findUnique({ where: { id } });
    if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Refund case not found");
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRefundShopOrder(tx, row.shopOrderId);
      const fresh = await tx.refundCase.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!fresh || (fresh.status !== "REQUESTED" && fresh.status !== "CALL_PENDING")) {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "Only a case awaiting a call can be cancelled",
        );
      }
      const result = await tx.refundCase.updateMany({
        where: { id, status: { in: ["REQUESTED", "CALL_PENDING"] } },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelledBy: actor.id,
          cancelReason: reason,
        },
      });
      if (result.count > 0) {
        await this.resolveDeadlineIssues(tx, row.shopOrderId);
      }
      return result;
    });
    if (updated.count === 0) {
      throw AppException.conflict(ErrorCode.REFUND_INVALID_STATUS, "Refund case changed; reload it");
    }
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "refund.case.cancel",
      entityType: "RefundCase",
      entityId: id,
      after: { reason },
      ...meta,
    });
    return this.detail(id);
  }

  @Cron(CronExpression.EVERY_HOUR)
  async alertDeadlines(): Promise<void> {
    if (this.alerting) return;
    this.alerting = true;
    try {
      await this.adoptExisting();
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
        await this.sendReminder(
          row.id,
          "callReminderSentAt",
          now,
          "Refund call due soon",
          "CALL_DUE_SOON",
        );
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
        if (
          await this.sendReminder(
            row.id,
            "callOverdueAlertedAt",
            now,
            "Refund call overdue",
            "CALL_OVERDUE",
          )
        ) {
          await this.createDeadlineIssue(row, "REFUND_CALL_OVERDUE");
        }
      }
      const paySoon = await this.prisma.refundCase.findMany({
        where: { status: { in: ["CONFIRMED", "PAYABLE"] }, payDueBy: { lte: soon }, payReminderSentAt: null },
        take: 100,
      });
      for (const row of paySoon) {
        await this.sendReminder(
          row.id,
          "payReminderSentAt",
          now,
          "Refund payment due soon",
          "PAY_DUE_SOON",
        );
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
        if (
          await this.sendReminder(
            row.id,
            "payOverdueAlertedAt",
            now,
            "Refund payment overdue",
            "PAY_OVERDUE",
          )
        ) {
          await this.createDeadlineIssue(row, "REFUND_PAYMENT_OVERDUE");
        }
      }
    } catch (error) {
      this.logger.warn(
        `Refund deadline alert failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
    } finally {
      this.alerting = false;
    }
  }

  private async sendReminder(
    id: string,
    field:
      | "callReminderSentAt"
      | "callOverdueAlertedAt"
      | "payReminderSentAt"
      | "payOverdueAlertedAt",
    now: Date,
    title: string,
    status: string,
  ): Promise<boolean> {
    const data = { [field]: now } as Prisma.RefundCaseUpdateManyMutationInput;
    const claimed = await this.prisma.refundCase.updateMany({
      where: { id, [field]: null },
      data,
    });
    if (claimed.count !== 1) return false;
    try {
      await this.notifyAdmins(title, id, status);
      return true;
    } catch (error) {
      await this.prisma.refundCase.updateMany({
        where: { id, [field]: now },
        data: { [field]: null },
      });
      this.logger.warn(
        `Refund reminder send failed for ${id}: ${
          error instanceof Error ? error.message : "unknown"
        }`,
      );
      return false;
    }
  }

  private async resolveDeadlineIssues(
    tx: Prisma.TransactionClient,
    shopOrderId: string,
  ): Promise<void> {
    await tx.courierIssue.updateMany({
      where: {
        shopOrderId,
        status: "OPEN",
        type: { in: ["REFUND_CALL_OVERDUE", "REFUND_PAYMENT_OVERDUE"] },
      },
      data: { status: "RESOLVED", resolvedAt: new Date() },
    });
  }

  private async createDeadlineIssue(
    row: {
      id: string;
      shopOrderId: string;
      callDueBy: Date | null;
      payDueBy: Date | null;
    },
    type: "REFUND_CALL_OVERDUE" | "REFUND_PAYMENT_OVERDUE",
  ): Promise<void> {
    const dueAt = type === "REFUND_CALL_OVERDUE" ? row.callDueBy : row.payDueBy;
    try {
      await this.prisma.courierIssue.create({
        data: {
          shopOrderId: row.shopOrderId,
          type,
          dedupeKey: `refund_case:${row.id}:${type}`,
          details: {
            refundCaseId: row.id,
            dueAt: dueAt?.toISOString() ?? null,
          },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return;
      }
      throw error;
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
      orderItem?: { lineTotal: Prisma.Decimal } | null;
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
    const itemTotal = row.orderItem?.lineTotal;
    const platformFee =
      itemTotal && row.shopOrder.subtotal.gt(0)
        ? row.shopOrder.commissionAmount
            .mul(itemTotal)
            .div(row.shopOrder.subtotal)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
        : row.shopOrder.commissionAmount;
    return {
      paymentMethod: row.shopOrder.order.paymentMethod as RefundPaymentMethod,
      stage: row.stage,
      cause,
      productTotal: itemTotal ?? row.shopOrder.subtotal,
      deliveryChargePaid: itemTotal ? new Prisma.Decimal(0) : row.shopOrder.deliveryCharge,
      freeDelivery: itemTotal ? true : row.shopOrder.freeDeliveryApplied,
      platformFee,
      sellerCreditRemaining,
      pickedUpSource: row.shopOrder.pickedUpSource ?? null,
      actualCourierCharge: null,
    };
  }

  private addressFingerprint(order: {
    shippingDistrictId: number;
    shippingArea: string;
    shippingAddressLine: string;
  }): string {
    return this.codRisk.fingerprint({
      districtId: order.shippingDistrictId,
      area: order.shippingArea,
      addressLine: order.shippingAddressLine,
    });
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
      const [obligations, refunds] = await Promise.all([
        this.prisma.refundObligation.findMany({
          where: { refundCase: null, shopOrderId: { not: null } },
          select: { shopOrderId: true },
          take: 200,
        }),
        this.prisma.refund.findMany({
          where: { refundCase: null },
          select: { shopOrderId: true },
          take: 200,
        }),
      ]);
      const shopOrderIds = [
        ...new Set([
          ...obligations
            .map((row) => row.shopOrderId)
            .filter((id): id is string => Boolean(id)),
          ...refunds.map((row) => row.shopOrderId),
        ]),
      ];
      for (const shopOrderId of shopOrderIds) {
        await this.prisma.$transaction(async (tx) => {
          await lockRefundShopOrder(tx, shopOrderId);
          await this.adoptOneForShopOrder(tx, shopOrderId);
        });
      }
    } finally {
      this.adopting = false;
    }
  }

  /**
   * Adopt one legacy obligation/refund while the caller holds the shop-order
   * advisory lock. At most one active case is created; a terminal case does not
   * block a later source from becoming active.
   */
  private async adoptOneForShopOrder(
    tx: Prisma.TransactionClient,
    shopOrderId: string,
  ): Promise<void> {
    const shopOrder = await tx.shopOrder.findUnique({
      where: { id: shopOrderId },
      include: { order: { select: { paymentMethod: true } } },
    });
    if (!shopOrder) return;
    const hasActive = async () =>
      Boolean(
        await tx.refundCase.findFirst({
          where: {
            shopOrderId,
            status: { in: [...ACTIVE_REFUND_CASE_STATUSES] },
          },
          select: { id: true },
        }),
      );

    const obligations = await tx.refundObligation.findMany({
      where: { shopOrderId, refundCase: null },
      orderBy: { createdAt: "asc" },
    });
    for (const obligation of obligations) {
      if (await hasActive()) break;
      const deadlines = await this.workingDays.requestDeadlines(obligation.createdAt);
      await tx.refundCase
        .create({
          data: {
            shopOrderId,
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
        })
        .catch((error: unknown) => {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
          throw error;
        });
    }

    const refunds = await tx.refund.findMany({
      where: { shopOrderId, refundCase: null },
      orderBy: { createdAt: "asc" },
    });
    for (const refund of refunds) {
      if (await hasActive()) break;
      const deadlines = await this.workingDays.requestDeadlines(refund.createdAt);
      const status =
        refund.status === "PROCESSED"
          ? "PAID"
          : refund.status === "REJECTED"
            ? "REJECTED"
            : "CALL_PENDING";
      await tx.refundCase
        .create({
          data: {
            shopOrderId,
            orderItemId: refund.orderItemId,
            refundId: refund.id,
            source: refund.complaintId ? "COMPLAINT" : "LEGACY_REFUND",
            status,
            cause: "UNCLASSIFIED",
            reasonCode: refund.complaintId ? "COMPLAINT" : "LEGACY_REFUND",
            reasonText: refund.reason,
            stage: this.stageFor(shopOrder),
            requestedAt: refund.createdAt,
            callDueBy: deadlines.callDueBy,
            paidAt: refund.processedAt,
            paidBy: refund.processedById,
            customerRefund: refund.amount,
          },
        })
        .catch((error: unknown) => {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
          throw error;
        });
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
