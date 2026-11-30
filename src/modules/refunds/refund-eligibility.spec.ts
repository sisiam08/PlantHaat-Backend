import { computeRefundEligibility } from "./refund-eligibility";

describe("computeRefundEligibility", () => {
  const now = new Date("2026-11-30T10:00:00.000Z");

  it("allows a delivered order inside the window and returns its deadline", () => {
    const eligibility = computeRefundEligibility({
      status: "DELIVERED",
      paymentMethod: "COD",
      deliveredAt: new Date("2026-11-30T08:00:00.000Z"),
      windowHours: 48,
      hasCase: false,
      now,
    });
    expect(eligibility.canRequestRefund).toBe(true);
    expect(eligibility.reasonCode).toBe("ELIGIBLE");
    expect(eligibility.deadline).toBe("2026-12-02T08:00:00.000Z");
  });

  it("explains a closed delivered window instead of offering the button", () => {
    const eligibility = computeRefundEligibility({
      status: "DELIVERED",
      paymentMethod: "ADVANCE",
      deliveredAt: new Date("2026-11-20T08:00:00.000Z"),
      windowHours: 48,
      hasCase: false,
      now,
    });
    expect(eligibility.canRequestRefund).toBe(false);
    expect(eligibility.reasonCode).toBe("WINDOW_CLOSED");
    expect(eligibility.deadline).toBe("2026-11-22T08:00:00.000Z");
  });

  it("allows cancelled/failed advance orders but not COD orders", () => {
    expect(
      computeRefundEligibility({
        status: "FAILED_DELIVERY",
        paymentMethod: "ADVANCE",
        deliveredAt: null,
        windowHours: 48,
        hasCase: false,
        now,
      }).canRequestRefund,
    ).toBe(true);
    expect(
      computeRefundEligibility({
        status: "FAILED_DELIVERY",
        paymentMethod: "COD",
        deliveredAt: null,
        windowHours: 48,
        hasCase: false,
        now,
      }).reasonCode,
    ).toBe("ORDER_NOT_ELIGIBLE");
  });

  it("does not offer a second request when a case already exists", () => {
    expect(
      computeRefundEligibility({
        status: "DELIVERED",
        paymentMethod: "COD",
        deliveredAt: new Date("2026-11-30T08:00:00.000Z"),
        windowHours: 48,
        hasCase: true,
        now,
      }),
    ).toEqual({
      canRequestRefund: false,
      reasonCode: "REFUND_ALREADY_REQUESTED",
      deadline: null,
    });
  });
});
