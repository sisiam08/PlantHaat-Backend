export type RefundEligibilityReason =
  | "ELIGIBLE"
  | "ORDER_NOT_ELIGIBLE"
  | "WINDOW_CLOSED"
  | "REFUND_ALREADY_REQUESTED";

export interface RefundEligibility {
  canRequestRefund: boolean;
  reasonCode: RefundEligibilityReason;
  deadline: string | null;
}

export function computeRefundEligibility(input: {
  status: string;
  paymentMethod: string;
  deliveredAt: Date | null;
  windowHours: number;
  hasCase: boolean;
  now?: Date;
}): RefundEligibility {
  if (input.hasCase) {
    return {
      canRequestRefund: false,
      reasonCode: "REFUND_ALREADY_REQUESTED",
      deadline: null,
    };
  }
  if (input.status === "DELIVERED") {
    if (!input.deliveredAt) {
      return {
        canRequestRefund: false,
        reasonCode: "ORDER_NOT_ELIGIBLE",
        deadline: null,
      };
    }
    const deadline = new Date(
      input.deliveredAt.getTime() + input.windowHours * 3_600_000,
    );
    const now = input.now ?? new Date();
    return {
      canRequestRefund: now.getTime() <= deadline.getTime(),
      reasonCode:
        now.getTime() <= deadline.getTime() ? "ELIGIBLE" : "WINDOW_CLOSED",
      deadline: deadline.toISOString(),
    };
  }
  if (
    input.paymentMethod === "ADVANCE" &&
    (input.status === "CANCELLED" || input.status === "FAILED_DELIVERY")
  ) {
    return {
      canRequestRefund: true,
      reasonCode: "ELIGIBLE",
      deadline: null,
    };
  }
  return {
    canRequestRefund: false,
    reasonCode: "ORDER_NOT_ELIGIBLE",
    deadline: null,
  };
}
