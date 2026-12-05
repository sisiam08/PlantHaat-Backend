import { payoutDestinationError } from "./payout-destination";

describe("payoutDestinationError", () => {
  it("accepts valid bKash, Nagad and Upay mobile numbers", () => {
    expect(payoutDestinationError("BKASH", "01712345678")).toBeNull();
    expect(payoutDestinationError("NAGAD", "+8801812345678")).toBeNull();
    expect(payoutDestinationError("UPAY", "01912345678")).toBeNull();
  });

  it("rejects invalid mobile numbers", () => {
    expect(payoutDestinationError("BKASH", "123456")).toMatch(/mobile/i);
    expect(payoutDestinationError("NAGAD", "0180000000")).toMatch(/mobile/i);
    expect(payoutDestinationError("BKASH", "017123456789")).toMatch(/mobile/i);
  });

  it("accepts 11 or 12 digit Rocket numbers", () => {
    expect(payoutDestinationError("ROCKET", "01712345678")).toBeNull();
    expect(payoutDestinationError("ROCKET", "017123456789")).toBeNull();
    expect(payoutDestinationError("ROCKET", "0171234567")).toMatch(/rocket/i);
  });

  it("keeps bank legacy-only and rejects unsupported methods", () => {
    expect(payoutDestinationError("BANK", "1234-5678-9012")).toMatch(/no longer supported/i);
    expect(payoutDestinationError("BANK", "123456")).toMatch(/no longer supported/i);
  });
});
