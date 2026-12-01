import { Injectable, Logger } from "@nestjs/common";

import { resolvePagination } from "../../common/dto/pagination-query.dto";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { paginate } from "../../common/types/paginated";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { RequestMeta } from "../../common/utils/request-meta";
import { Prisma } from "../../generated/prisma/client";
import type { CourierClaimStatus, CourierClaimType } from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { NotificationsService } from "../notifications/notifications.service";

const CLAIM_INCLUDE = {
  shopOrder: {
    select: {
      id: true,
      shopOrderNumber: true,
      status: true,
      total: true,
      subtotal: true,
      deliveryCharge: true,
      courierInvoice: true,
      courierConsignmentId: true,
      courierTrackingCode: true,
      courierTrackingLink: true,
      courierBookedAt: true,
      pickedUpAt: true,
      courierDeliveryCharge: true,
      courierPayoutCharge: true,
      courierPayoutMatchedAt: true,
      order: {
        select: {
          id: true,
          orderNumber: true,
          paymentMethod: true,
          contactName: true,
          contactPhone: true,
          shippingDistrictName: true,
          shippingArea: true,
        },
      },
      shop: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.CourierClaimInclude;

const PACKET_INCLUDE = {
  ...CLAIM_INCLUDE,
  shopOrder: {
    include: {
      order: true,
      shop: { select: { id: true, name: true } },
      items: {
        select: {
          productName: true,
          variantName: true,
          quantity: true,
          unitPrice: true,
        },
      },
      courierTrackingEvents: {
        orderBy: [{ courierCreatedAt: "desc" }, { createdAt: "desc" }],
        take: 100,
      },
      deliveryProofs: { select: { url: true, createdAt: true } },
      complaints: {
        select: {
          id: true,
          type: true,
          description: true,
          attachments: { select: { url: true } },
        },
      },
    },
  },
} satisfies Prisma.CourierClaimInclude;

type PacketClaim = Prisma.CourierClaimGetPayload<{ include: typeof PACKET_INCLUDE }>;

@Injectable()
export class CourierClaimService {
  private readonly logger = new Logger(CourierClaimService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async ensureForRefundCase(caseId: string, actorId: string): Promise<void> {
    const refundCase = await this.prisma.refundCase.findUnique({
      where: { id: caseId },
      select: {
        id: true,
        cause: true,
        claimEligible: true,
        customerRefund: true,
        shopOrderId: true,
        shopOrder: {
          select: {
            total: true,
            shop: { select: { sellerProfile: { select: { userId: true } } } },
          },
        },
      },
    });
    if (!refundCase || refundCase.cause !== "COURIER" || !refundCase.claimEligible) return;
    const existing = await this.prisma.courierClaim.findUnique({
      where: { refundCaseId: caseId },
      select: { id: true },
    });
    if (existing) return;
    try {
      const claim = await this.prisma.courierClaim.create({
        data: {
          shopOrderId: refundCase.shopOrderId,
          refundCaseId: refundCase.id,
          type: "OTHER",
          claimedAmount: refundCase.shopOrder.total,
          createdById: actorId,
          updatedById: actorId,
        },
      });
      await this.notifications.create({
        userId: refundCase.shopOrder.shop.sellerProfile.userId,
        type: "COMPLAINT_UPDATED",
        title: "Courier claim opened",
        body: "A courier claim was opened for your order. Track its status under courier claims.",
        data: { courierClaimId: claim.id, shopOrderId: refundCase.shopOrderId },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return;
      }
      this.logger.warn(
        `Could not create a courier claim for ${caseId}: ${
          error instanceof Error ? error.message : "unknown"
        }`,
      );
    }
  }

  async list(query: {
    status?: CourierClaimStatus;
    type?: CourierClaimType;
    q?: string;
    page?: number;
    limit?: number;
  }) {
    const { page, limit, skip } = resolvePagination(query);
    const where: Prisma.CourierClaimWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.q?.trim()
        ? {
            OR: [
              { shopOrder: { shopOrderNumber: { contains: query.q.trim(), mode: "insensitive" } } },
              { shopOrder: { order: { orderNumber: { contains: query.q.trim(), mode: "insensitive" } } } },
              { shopOrder: { order: { contactPhone: { contains: query.q.trim() } } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.courierClaim.findMany({
        where,
        include: CLAIM_INCLUDE,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      this.prisma.courierClaim.count({ where }),
    ]);
    return paginate(rows, total, page, limit);
  }

  async detail(id: string) {
    const claim = await this.prisma.courierClaim.findUnique({
      where: { id },
      include: CLAIM_INCLUDE,
    });
    if (!claim) throw AppException.notFound(ErrorCode.NOT_FOUND, "Courier claim not found");
    return claim;
  }

  async create(
    input: {
      shopOrderId: string;
      type: CourierClaimType;
      claimedAmount: string;
      adminNote?: string;
      sellerNote?: string;
    },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const shopOrder = await this.prisma.shopOrder.findUnique({
      where: { id: input.shopOrderId },
      select: { id: true, total: true },
    });
    if (!shopOrder) throw AppException.notFound(ErrorCode.ORDER_NOT_FOUND, "Order not found");
    const claim = await this.prisma.courierClaim.create({
      data: {
        shopOrderId: shopOrder.id,
        type: input.type,
        claimedAmount: this.amount(input.claimedAmount, shopOrder.total),
        adminNote: input.adminNote?.trim() || null,
        sellerNote: input.sellerNote?.trim() || null,
        createdById: actor.id,
        updatedById: actor.id,
      },
      include: CLAIM_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "courier.claim.created",
      entityType: "CourierClaim",
      entityId: claim.id,
      after: { type: claim.type, claimedAmount: claim.claimedAmount.toFixed(2) },
      ...meta,
    });
    return claim;
  }

  async update(
    id: string,
    input: {
      type?: CourierClaimType;
      status?: CourierClaimStatus;
      claimedAmount?: string;
      recoveredAmount?: string;
      adminNote?: string;
      sellerNote?: string;
    },
    actor: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const existing = await this.prisma.courierClaim.findUnique({
      where: { id },
      include: { shopOrder: { select: { total: true, shop: { select: { sellerProfile: { select: { userId: true } } } } } } },
    });
    if (!existing) throw AppException.notFound(ErrorCode.NOT_FOUND, "Courier claim not found");
    if (input.status && input.status !== existing.status) {
      const allowed: Record<CourierClaimStatus, CourierClaimStatus[]> = {
        OPEN: ["SUBMITTED"],
        SUBMITTED: ["SETTLED", "REJECTED"],
        SETTLED: [],
        REJECTED: [],
      };
      if (!allowed[existing.status].includes(input.status)) {
        throw AppException.conflict(
          ErrorCode.REFUND_INVALID_STATUS,
          "Courier claim status cannot move that way",
        );
      }
    }
    const updated = await this.prisma.courierClaim.updateMany({
      where: { id, updatedAt: existing.updatedAt },
      data: {
        ...(input.type ? { type: input.type } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.claimedAmount !== undefined
          ? { claimedAmount: this.amount(input.claimedAmount, existing.shopOrder.total) }
          : {}),
        ...(input.recoveredAmount !== undefined
          ? { recoveredAmount: this.amount(input.recoveredAmount, existing.shopOrder.total) }
          : {}),
        ...(input.adminNote !== undefined
          ? { adminNote: input.adminNote.trim() || null }
          : {}),
        ...(input.sellerNote !== undefined
          ? { sellerNote: input.sellerNote.trim() || null }
          : {}),
        ...(input.status === "SUBMITTED" ? { submittedAt: new Date() } : {}),
        ...(input.status === "SETTLED" ? { settledAt: new Date() } : {}),
        updatedById: actor.id,
      },
    });
    if (updated.count === 0) {
      throw AppException.conflict(
        ErrorCode.REFUND_INVALID_STATUS,
        "Courier claim changed; reload it",
      );
    }
    const claim = await this.prisma.courierClaim.findUniqueOrThrow({
      where: { id },
      include: CLAIM_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "courier.claim.updated",
      entityType: "CourierClaim",
      entityId: id,
      after: {
        status: claim.status,
        type: claim.type,
        claimedAmount: claim.claimedAmount.toFixed(2),
        recoveredAmount: claim.recoveredAmount?.toFixed(2) ?? null,
      },
      ...meta,
    });
    await this.notifications.create({
      userId: existing.shopOrder.shop.sellerProfile.userId,
      type: "COMPLAINT_UPDATED",
      title: "Courier claim updated",
      body:
        claim.status === "SETTLED"
          ? "Your courier claim was settled. See the seller note for details."
          : `Your courier claim is now ${claim.status.toLowerCase()}.`,
      data: { courierClaimId: claim.id, shopOrderId: claim.shopOrderId },
    });
    return claim;
  }

  async packet(id: string, actor: AuthenticatedUser, meta: RequestMeta) {
    const claim = await this.prisma.courierClaim.findUnique({
      where: { id },
      include: PACKET_INCLUDE,
    });
    if (!claim) throw AppException.notFound(ErrorCode.NOT_FOUND, "Courier claim not found");
    const packet = this.buildPacket(claim);
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: "courier.claim.packet.viewed",
      entityType: "CourierClaim",
      entityId: id,
      after: { claimedAmount: claim.claimedAmount.toFixed(2) },
      ...meta,
    });
    return packet;
  }

  async listForSeller(sellerUserId: string) {
    return this.prisma.courierClaim.findMany({
      where: { shopOrder: { shop: { sellerProfile: { userId: sellerUserId } } } },
      select: {
        id: true,
        type: true,
        status: true,
        claimedAmount: true,
        recoveredAmount: true,
        sellerNote: true,
        submittedAt: true,
        settledAt: true,
        createdAt: true,
        updatedAt: true,
        shopOrder: {
          select: {
            id: true,
            shopOrderNumber: true,
            order: { select: { orderNumber: true, paymentMethod: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  private buildPacket(claim: PacketClaim) {
    const order = claim.shopOrder.order;
    const photos = [
      ...claim.shopOrder.deliveryProofs.map((proof) => ({
        url: proof.url,
        label: "seller delivery proof",
      })),
      ...claim.shopOrder.complaints.flatMap((complaint) =>
        complaint.attachments.map((attachment) => ({
          url: attachment.url,
          label: `complaint ${complaint.type}`,
        })),
      ),
    ];
    const items = claim.shopOrder.items.map(
      (item) => `${item.quantity} x ${item.productName} (${item.variantName})`,
    );
    const tracking = claim.shopOrder.courierTrackingEvents.map((event) => ({
      text: event.text,
      at: event.courierCreatedAt ?? event.createdAt,
      source: event.source,
    }));
    const emailText = [
      "Subject: Courier claim for PlantHaat consignment",
      "",
      `Shop order: ${claim.shopOrder.shopOrderNumber}`,
      `Order: ${order.orderNumber}`,
      `Invoice: ${claim.shopOrder.courierInvoice ?? "not booked"}`,
      `Consignment ID: ${claim.shopOrder.courierConsignmentId ?? "not booked"}`,
      `Tracking code: ${claim.shopOrder.courierTrackingCode ?? "not booked"}`,
      `Tracking link: ${claim.shopOrder.courierTrackingLink ?? "not available"}`,
      `Booked at: ${this.date(claim.shopOrder.courierBookedAt)}`,
      `Picked up at: ${this.date(claim.shopOrder.pickedUpAt)}`,
      `Claim type: ${claim.type}`,
      `Claimed amount: BDT ${claim.claimedAmount.toFixed(2)}`,
      `COD / declared amount: BDT ${claim.shopOrder.courierBookedCodAmount?.toFixed(2) ?? claim.shopOrder.total.toFixed(2)}`,
      `Delivery charge: BDT ${claim.shopOrder.courierDeliveryCharge?.toFixed(2) ?? claim.shopOrder.deliveryCharge.toFixed(2)}`,
      `Items: ${items.join("; ")}`,
      "",
      "Please investigate and let us know the claim outcome.",
    ].join("\n");
    return {
      claim: {
        id: claim.id,
        type: claim.type,
        status: claim.status,
        claimedAmount: claim.claimedAmount.toFixed(2),
        recoveredAmount: claim.recoveredAmount?.toFixed(2) ?? null,
        adminNote: claim.adminNote,
        sellerNote: claim.sellerNote,
        submittedAt: claim.submittedAt,
        settledAt: claim.settledAt,
        createdAt: claim.createdAt,
        updatedAt: claim.updatedAt,
      },
      order: {
        orderNumber: order.orderNumber,
        shopOrderNumber: claim.shopOrder.shopOrderNumber,
        status: claim.shopOrder.status,
        paymentMethod: order.paymentMethod,
        contactName: order.contactName,
        contactPhone: order.contactPhone,
        district: order.shippingDistrictName,
        area: order.shippingArea,
        shopName: claim.shopOrder.shop.name,
        subtotal: claim.shopOrder.subtotal.toFixed(2),
        deliveryCharge: claim.shopOrder.deliveryCharge.toFixed(2),
        total: claim.shopOrder.total.toFixed(2),
      },
      courier: {
        invoice: claim.shopOrder.courierInvoice,
        consignmentId: claim.shopOrder.courierConsignmentId,
        trackingCode: claim.shopOrder.courierTrackingCode,
        trackingLink: claim.shopOrder.courierTrackingLink,
        bookedAt: claim.shopOrder.courierBookedAt,
        pickedUpAt: claim.shopOrder.pickedUpAt,
        bookedCodAmount: claim.shopOrder.courierBookedCodAmount?.toFixed(2) ?? null,
        deliveryCharge: claim.shopOrder.courierDeliveryCharge?.toFixed(2) ?? null,
      },
      items,
      tracking,
      photos,
      emailText,
    };
  }

  private amount(value: string, max?: Prisma.Decimal): Prisma.Decimal {
    let amount: Prisma.Decimal;
    try {
      amount = new Prisma.Decimal(value);
    } catch {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Invalid claim amount");
    }
    if (amount.lt(0)) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Amount cannot be negative");
    }
    if (max && amount.gt(max)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Claim amount cannot exceed the order value",
      );
    }
    return amount;
  }

  private date(value: Date | null | undefined): string {
    return value
      ? new Intl.DateTimeFormat("en-BD", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Asia/Dhaka",
        }).format(value)
      : "not recorded";
  }
}
