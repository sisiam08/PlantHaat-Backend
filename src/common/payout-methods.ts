import type { PayoutMethod } from "../generated/prisma/enums";

/** Selectable payout providers. BANK is legacy-only. */
export const PAYOUT_METHODS = ["BKASH", "NAGAD", "ROCKET", "UPAY"] as const satisfies readonly PayoutMethod[];

export type PayoutProvider = (typeof PAYOUT_METHODS)[number];

export const LEGACY_PAYOUT_METHODS = ["BANK"] as const satisfies readonly PayoutMethod[];

export function isPayoutProvider(method: string | null | undefined): method is PayoutProvider {
  return Boolean(method) && (PAYOUT_METHODS as readonly string[]).includes(method as string);
}

export function enabledPayoutMethods(value: unknown): PayoutProvider[] {
  if (!Array.isArray(value)) return [...PAYOUT_METHODS];
  const allowed: PayoutProvider[] = [];
  let legacyMarker = false;
  for (const entry of value) {
    const method = String(entry);
    if (!isPayoutProvider(method)) {
      if (entry === "BANK" || entry === "") legacyMarker = true;
      continue;
    }
    if (!allowed.includes(method)) allowed.push(method);
  }
  if (legacyMarker && allowed.length > 0) {
    for (const method of ["ROCKET", "UPAY"] as const) {
      if (!allowed.includes(method)) allowed.push(method);
    }
  }
  return allowed.length > 0 ? allowed : [...PAYOUT_METHODS];
}
