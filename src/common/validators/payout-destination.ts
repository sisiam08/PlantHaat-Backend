/**
 * One payout-destination validation used by the server and mirrored by the
 * seller form:
 * - bKash / Nagad / Upay: a Bangladeshi mobile number.
 * - Rocket: 11 or 12 digits (often a mobile number with one extra trailing digit).
 * - Bank: legacy only; existing rows are readable but cannot be used for new payouts.
 * Existing stored rows are never rewritten; invalid legacy rows are flagged and
 * withdrawals are blocked until the seller replaces them.
 */
export const BD_MOBILE_REGEX = /^(?:\+?88)?01[3-9]\d{8}$/;
export const BD_MOBILE_MESSAGE = "Enter a valid Bangladeshi mobile number";
export const ROCKET_REGEX = /^(?:\+?88)?01[3-9]\d{8,9}$/;
export const ROCKET_MESSAGE = "Enter a Rocket number with 11 or 12 digits";
export const BANK_ACCOUNT_MESSAGE = "Bank payouts are no longer supported";

export function bankAccountDigits(value: string): string {
  return value.replace(/[\s-]/g, "");
}

export function payoutDestinationError(method: string, raw: string): string | null {
  const value = raw.trim();
  if (method === "BKASH" || method === "NAGAD" || method === "UPAY") {
    return BD_MOBILE_REGEX.test(value) ? null : BD_MOBILE_MESSAGE;
  }
  if (method === "ROCKET") {
    return ROCKET_REGEX.test(value) ? null : ROCKET_MESSAGE;
  }
  if (method === "BANK") {
    return BANK_ACCOUNT_MESSAGE;
  }
  return "Unsupported payout method";
}
