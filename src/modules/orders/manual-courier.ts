import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";

const MAX_URL_LENGTH = 500;


export interface ManualCourierFields {
  courierName: string | null | undefined;
  trackingCode: string | null | undefined;
  trackingUrl: string | null | undefined;
  expectedDeliveryDate: string | null | undefined;
  estimatedDeliveryFrom: Date | null | undefined;
  estimatedDeliveryTo: Date | null | undefined;
}

export function dhakaDateKey(value: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

export function sanitizeCourierTrackingText(value: string): string {
  return value
    .replace(/(?:\+?88[\s-]?)?0?1[3-9](?:[\s-]?\d){8}/g, "[phone hidden]")
    .replace(/<[^>]*>/g, " ")
    .split("")
    .map((char) => (isControlChar(char) ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

export function safeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length > MAX_URL_LENGTH || containsControlChar(value)) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      "Tracking URL must be a valid HTTPS link",
    );
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      "Tracking URL must be a valid HTTPS link",
    );
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !url.hostname ||
    value.startsWith("//")
  ) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      "Tracking URL must be an HTTPS link without credentials",
    );
  }
  return url.toString();
}

export function hasManualCourierInput(input: {
  courierName?: string;
  trackingCode?: string;
  trackingUrl?: string;
  expectedDeliveryDate?: string;
}): boolean {
  return [input.courierName, input.trackingCode, input.trackingUrl, input.expectedDeliveryDate].some(
    (value) => value !== undefined,
  );
}

export function normalizeManualCourierFields(input: {
  courierName?: string;
  trackingCode?: string;
  trackingUrl?: string;
  expectedDeliveryDate?: string;
  estimatedDeliveryFrom?: string;
  estimatedDeliveryTo?: string;
}): ManualCourierFields {
  const text = (value: string | undefined) => {
    if (value === undefined) return undefined;
    if (containsControlChar(value)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Courier details must be printable text",
      );
    }
    return value.trim() ? value.trim() : null;
  };
  const expected =
    input.expectedDeliveryDate === undefined
      ? undefined
      : parseExpectedDeliveryDate(input.expectedDeliveryDate);
  return {
    courierName: text(input.courierName),
    trackingCode: text(input.trackingCode),
    trackingUrl:
      input.trackingUrl === undefined
        ? undefined
        : input.trackingUrl.trim()
          ? safeHttpsUrl(input.trackingUrl.trim())
          : null,
    expectedDeliveryDate:
      input.expectedDeliveryDate === undefined
        ? undefined
        : dhakaDateKey(expected ?? new Date()),
    estimatedDeliveryFrom:
      expected ??
      (input.estimatedDeliveryFrom ? parseDeliveryDate(input.estimatedDeliveryFrom) : undefined),
    estimatedDeliveryTo:
      expected ??
      (input.estimatedDeliveryTo ? parseDeliveryDate(input.estimatedDeliveryTo) : undefined),
  };
}

function containsControlChar(value: string): boolean {
  return value.split("").some(isControlChar);
}

function isControlChar(char: string): boolean {
  const code = char.charCodeAt(0);
  return code < 32 || code === 127;
}

function parseExpectedDeliveryDate(value: string): Date {
  const date = parseDeliveryDate(value);
  if (dhakaDateKey(date) < dhakaDateKey()) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      "Expected delivery date cannot be in the past",
    );
  }
  return date;
}

function parseDeliveryDate(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      "Expected delivery date is invalid",
    );
  }
  return date;
}
