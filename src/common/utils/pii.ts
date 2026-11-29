const SENSITIVE_KEY =
  /(phone|mobile|email|address|recipient|contact|rider|name|note|tracking_message)/i;
const PHONE_PATTERN = /(?:\+?88[\s-]?)?0?1[3-9](?:[\s-]?\d){8}/g;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

function maskString(value: string): string {
  return value
    .replace(PHONE_PATTERN, "[phone hidden]")
    .replace(EMAIL_PATTERN, "[email hidden]");
}

export function maskAdminPayload(value: unknown, key = ""): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return SENSITIVE_KEY.test(key) ? "[hidden]" : maskString(value);
  }
  if (Array.isArray(value)) return value.map((item) => maskAdminPayload(item));
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([entryKey, entryValue]) => [
        entryKey,
        maskAdminPayload(entryValue, entryKey),
      ]),
    );
  }
  return value;
}
