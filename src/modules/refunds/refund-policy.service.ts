import { Injectable } from "@nestjs/common";

import { Prisma } from "../../generated/prisma/client";

export type RefundPaymentMethod = "ADVANCE" | "COD";
export type RefundPolicyStage = "PRE_BOOKING" | "BOOKED_NOT_PICKED" | "PICKED_NOT_DELIVERED" | "DELIVERED";
export type RefundPolicyCause = "UNCLASSIFIED" | "CUSTOMER" | "SELLER" | "COURIER";

export interface RefundPolicyInput {
  paymentMethod: RefundPaymentMethod;
  stage: RefundPolicyStage;
  cause: RefundPolicyCause;
  productTotal: Prisma.Decimal;
  deliveryChargePaid: Prisma.Decimal;
  freeDelivery: boolean;
  platformFee: Prisma.Decimal;
  sellerCreditRemaining?: Prisma.Decimal;
  sellerReleasedAmount?: Prisma.Decimal;
  pickedUpSource?: string | null;
  actualCourierCharge?: Prisma.Decimal | null;
}

export interface RefundPolicyOutput {
  customerRefund: Prisma.Decimal;
  productRefund: Prisma.Decimal;
  deliveryRefunded: Prisma.Decimal;
  deliveryKeptForSeller: Prisma.Decimal;
  sellerDueAmount: Prisma.Decimal;
  sellerCreditAdjustment: Prisma.Decimal;
  feeReversal: Prisma.Decimal;
  sellerReturnLossInfo: { amount: Prisma.Decimal; estimate: boolean } | null;
  riskMark: boolean;
  claimEligible: boolean;
  explanation: string[];
  policyRow: string;
}

const ZERO = new Prisma.Decimal(0);

function money(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function maxZero(value: Prisma.Decimal): Prisma.Decimal {
  return value.gt(0) ? value : ZERO;
}

function min(a: Prisma.Decimal, b: Prisma.Decimal): Prisma.Decimal {
  return a.lt(b) ? a : b;
}

@Injectable()
export class RefundPolicyService {
  compute(input: RefundPolicyInput): RefundPolicyOutput {
    if (input.cause === "UNCLASSIFIED") {
      throw new Error("Cause must be classified before computing a refund");
    }
    const productTotal = maxZero(money(input.productTotal));
    const delivery = input.freeDelivery ? ZERO : maxZero(money(input.deliveryChargePaid));
    const fee = maxZero(money(input.platformFee));
    const paid = productTotal.plus(delivery);
    const picked = input.stage === "PICKED_NOT_DELIVERED" || input.stage === "DELIVERED";
    const delivered = input.stage === "DELIVERED";
    const explanation: string[] = [];
    let productRefund = ZERO;
    let deliveryRefunded = ZERO;
    let deliveryKeptForSeller = ZERO;
    let feeReversal = ZERO;
    let policyRow: string;

    if (input.paymentMethod === "ADVANCE") {
      if (!picked) {
        productRefund = productTotal;
        deliveryRefunded = delivery;
        policyRow = "ADVANCE_NOT_HANDED_OVER";
        explanation.push("The parcel was not handed to the courier; refund product and delivery.");
      } else if (!delivered) {
        if (input.cause === "CUSTOMER") {
          productRefund = productTotal;
          deliveryKeptForSeller = delivery;
          policyRow = "ADVANCE_PICKED_CUSTOMER";
          explanation.push("Customer changed their mind after pickup; product is refunded, delivery is kept.");
        } else {
          productRefund = productTotal;
          deliveryRefunded = delivery;
          policyRow =
            input.cause === "SELLER" ? "ADVANCE_PICKED_SELLER" : "ADVANCE_PICKED_COURIER";
          explanation.push("Seller/courier cause; product and delivery are refunded.");
        }
      } else {
        productRefund = productTotal;
        deliveryRefunded = input.cause === "CUSTOMER" ? ZERO : delivery;
        if (input.cause === "CUSTOMER") deliveryKeptForSeller = delivery;
        policyRow = `ADVANCE_DELIVERED_${input.cause}`;
        explanation.push("Delivered order; refund follows the classified cause.");
      }
    } else if (!picked) {
      policyRow = "COD_NOT_HANDED_OVER";
      explanation.push("No cash was collected; nothing is refunded and stock is restored.");
    } else if (!delivered) {
      policyRow = `COD_PICKED_${input.cause}`;
      explanation.push("No cash was collected; the courier delivery charge is the seller's return loss.");
    } else {
      productRefund = productTotal;
      deliveryRefunded = input.cause === "CUSTOMER" ? ZERO : delivery;
      if (input.cause === "CUSTOMER") deliveryKeptForSeller = delivery;
      policyRow = `COD_DELIVERED_${input.cause}`;
      explanation.push("Cash was collected; the seller owes the refunded amount.");
    }

    const customerRefund = min(
      money(productRefund.plus(deliveryRefunded)),
      paid,
    );
    if (delivered && productTotal.gt(0) && productRefund.gt(0)) {
      feeReversal = money(fee.mul(productRefund).div(productTotal));
      feeReversal = min(feeReversal, fee);
    }
    const credit = maxZero(money(input.sellerCreditRemaining ?? ZERO));
    const sellerLiability = maxZero(customerRefund.minus(feeReversal));
    const sellerFromCredit = min(credit, sellerLiability);
    const sellerCreditAdjustment = sellerFromCredit.negated();
    let sellerDueAmount = ZERO;
    if (input.paymentMethod === "COD" && delivered) {
      sellerDueAmount = customerRefund;
    } else if (delivered) {
      sellerDueAmount = maxZero(sellerLiability.minus(sellerFromCredit));
    } else if (picked && input.cause !== "CUSTOMER") {
      sellerDueAmount = maxZero(sellerLiability.minus(sellerFromCredit));
    }
    if (input.paymentMethod === "COD" && !delivered) sellerDueAmount = ZERO;

    const returnLossBase = input.actualCourierCharge ?? delivery;
    const returnLoss =
      input.stage === "PICKED_NOT_DELIVERED" &&
      (input.paymentMethod === "COD" || input.cause !== "CUSTOMER")
        ? { amount: money(returnLossBase), estimate: input.actualCourierCharge == null }
        : null;
    if (input.pickedUpSource) {
      explanation.push(
        input.pickedUpSource === "COURIER_VERIFIED"
          ? "Pickup was verified by the courier."
          : "Pickup was declared by the seller.",
      );
    }

    return {
      customerRefund,
      productRefund,
      deliveryRefunded,
      deliveryKeptForSeller,
      sellerDueAmount,
      sellerCreditAdjustment,
      feeReversal,
      sellerReturnLossInfo: returnLoss,
      riskMark:
        input.paymentMethod === "COD" &&
        input.cause === "CUSTOMER" &&
        input.stage === "PICKED_NOT_DELIVERED",
      claimEligible: input.cause === "COURIER" && picked,
      explanation,
      policyRow,
    };
  }
}
