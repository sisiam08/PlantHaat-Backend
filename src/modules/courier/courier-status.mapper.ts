import type { OrderStatus } from "../../generated/prisma/enums";
import type { CourierIssueType } from "../../generated/prisma/enums";

export type CourierMappingSource = "WEBHOOK" | "POLL";

export interface CourierTrackingEntry {
  text: string;
  courierCreatedAt?: Date | null;
}

export interface CourierMappingInput {
  currentStatus: OrderStatus;
  rawStatus: string;
  returnStatus?: string | null;
  eventTime?: Date | null;
  bookingTime?: Date | null;
  receivedAt?: Date;
  source: CourierMappingSource;
  tracking?: CourierTrackingEntry[];
}

export interface CourierMappingOutput {
  transitions: OrderStatus[];
  issues: CourierIssueType[];
  deliveredAt: Date | null;
  terminal: boolean;
  codCancelled: boolean;
  returnReceived: boolean;
  shippedByRealTracking: boolean;
  cancelApprovalPending: boolean;
}

const BOOKING_CREATION_PATTERN = /consignment created/i;

/**
 * The only place that decides what a courier signal means. Webhooks and polling
 * both call this so the two sources can never disagree.
 */
export function mapCourierStatus(input: CourierMappingInput): CourierMappingOutput {
  const raw = input.rawStatus.trim().toLowerCase();
  const result: CourierMappingOutput = {
    transitions: [],
    issues: [],
    deliveredAt: null,
    terminal: false,
    codCancelled: false,
    returnReceived: false,
    shippedByRealTracking: false,
    cancelApprovalPending: false,
  };
  const returnReceived =
    raw === "cancelled_return_received" ||
    raw === "partial_delivered_return_received" ||
    input.returnStatus === "cancelled_return_received" ||
    input.returnStatus === "partial_delivered_return_received";
  if (returnReceived) {
    result.returnReceived = true;
  }

  const terminalNow = ["DELIVERED", "CANCELLED", "FAILED_DELIVERY"].includes(
    input.currentStatus,
  );
  if (terminalNow) {
    return result;
  }

  if (raw === "in_review" || raw === "pending" || raw === "") {
    result.transitions = maybeShippedFromTracking(input, result);
    return result;
  }
  if (
    raw === "delivered_approval_pending" ||
    raw === "partial_delivered_approval_pending" ||
    raw === "cancelled_approval_pending"
  ) {
    result.cancelApprovalPending = raw === "cancelled_approval_pending";
    return result;
  }
  if (raw === "hold") {
    result.issues.push("HOLD");
    return result;
  }
  if (raw === "exceptional") {
    result.issues.push("EXCEPTIONAL");
    return result;
  }
  if (raw === "unknown" || raw === "unknown_approval_pending") {
    result.issues.push("UNKNOWN_STATUS");
    return result;
  }
  if (raw === "partial_delivered") {
    result.issues.push("PARTIAL_DELIVERY");
    return result;
  }
  if (raw === "cancelled") {
    if (input.currentStatus === "PACKED") result.transitions.push("SHIPPED");
    result.transitions.push("FAILED_DELIVERY");
    result.codCancelled = true;
    result.terminal = true;
    return result;
  }
  if (raw === "delivered") {
    if (input.currentStatus === "PACKED") result.transitions.push("SHIPPED");
    result.transitions.push("DELIVERED");
    result.deliveredAt = clampDeliveredAt(input.eventTime, input.bookingTime, input.receivedAt);
    result.terminal = true;
    return result;
  }

  // Unknown/new raw values: persist and flag, never transition.
  result.issues.push("UNKNOWN_STATUS");
  return result;
}

function maybeShippedFromTracking(
  input: CourierMappingInput,
  result: CourierMappingOutput,
): OrderStatus[] {
  if (input.currentStatus !== "PACKED") return result.transitions;
  const real = (input.tracking ?? []).some((entry) =>
    isRealTrackingEntry(entry.text, entry.courierCreatedAt, input.bookingTime),
  );
  if (real) {
    result.transitions.push("SHIPPED");
    result.shippedByRealTracking = true;
  }
  return result.transitions;
}

export function isRealTrackingEntry(
  text: string,
  createdAt: Date | null | undefined,
  bookingTime: Date | null | undefined,
): boolean {
  if (BOOKING_CREATION_PATTERN.test(text)) return false;
  if (!createdAt || !bookingTime) return false;
  return createdAt.getTime() > bookingTime.getTime();
}

export function clampDeliveredAt(
  eventTime: Date | null | undefined,
  bookingTime: Date | null | undefined,
  receivedAt = new Date(),
): Date {
  const fallback = receivedAt;
  let value = eventTime ?? fallback;
  if (value.getTime() > fallback.getTime()) value = fallback;
  if (bookingTime && value.getTime() < bookingTime.getTime()) value = bookingTime;
  return value;
}

