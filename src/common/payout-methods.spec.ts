import { enabledPayoutMethods } from "./payout-methods";

describe("enabledPayoutMethods", () => {
  it("keeps an explicit provider subset", () => {
    expect(enabledPayoutMethods(["BKASH", "NAGAD"])).toEqual(["BKASH", "NAGAD"]);
  });

  it("upgrades legacy BANK and empty placeholders to the new providers", () => {
    expect(enabledPayoutMethods(["BKASH", "NAGAD", "BANK"])).toEqual([
      "BKASH",
      "NAGAD",
      "ROCKET",
      "UPAY",
    ]);
    expect(enabledPayoutMethods(["BKASH", "NAGAD", ""])).toEqual([
      "BKASH",
      "NAGAD",
      "ROCKET",
      "UPAY",
    ]);
  });

  it("falls back to all providers for invalid or empty values", () => {
    expect(enabledPayoutMethods(undefined)).toEqual(["BKASH", "NAGAD", "ROCKET", "UPAY"]);
    expect(enabledPayoutMethods([])).toEqual(["BKASH", "NAGAD", "ROCKET", "UPAY"]);
  });
});
