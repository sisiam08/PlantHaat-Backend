import { mapCourierStatus } from "./courier-status.mapper";

const bookingTime = new Date("2026-11-26T10:00:00Z");

function map(
  currentStatus: Parameters<typeof mapCourierStatus>[0]["currentStatus"],
  rawStatus: string,
  extra: Partial<Parameters<typeof mapCourierStatus>[0]> = {},
) {
  return mapCourierStatus({
    currentStatus,
    rawStatus,
    bookingTime,
    eventTime: new Date("2026-11-26T12:00:00Z"),
    receivedAt: new Date("2026-11-26T12:01:00Z"),
    source: "WEBHOOK",
    ...extra,
  });
}

describe("mapCourierStatus", () => {
  it.each(["in_review", "pending", ""])("does not move PACKED on %s", (status) => {
    expect(map("PACKED", status).transitions).toEqual([]);
  });

  it("opens issues for hold, exceptional and unknown statuses", () => {
    expect(map("PACKED", "hold").issues).toContain("HOLD");
    expect(map("PACKED", "exceptional").issues).toContain("EXCEPTIONAL");
    expect(map("PACKED", "unknown").issues).toContain("UNKNOWN_STATUS");
    expect(map("PACKED", "unknown_approval_pending").issues).toContain(
      "UNKNOWN_STATUS",
    );
    expect(map("PACKED", "weird-new-status").issues).toContain("UNKNOWN_STATUS");
  });

  it("never transitions on approval-pending states", () => {
    for (const status of [
      "delivered_approval_pending",
      "partial_delivered_approval_pending",
      "cancelled_approval_pending",
    ]) {
      const result = map("SHIPPED", status);
      expect(result.transitions).toEqual([]);
      expect(result.issues).toEqual([]);
      expect(result.deliveredAt).toBeNull();
    }
  });

  it("does not treat the booking creation text as SHIPPED", () => {
    const result = map("PACKED", "pending", {
      tracking: [
        {
          text: "Consignment created by Sender(API).",
          courierCreatedAt: new Date("2026-11-26T10:01:00Z"),
        },
      ],
    });
    expect(result.transitions).toEqual([]);
  });

  it("moves PACKED to SHIPPED on real tracking after booking", () => {
    const result = map("PACKED", "pending", {
      tracking: [
        {
          text: "Parcel received at Dhanmondi hub.",
          courierCreatedAt: new Date("2026-11-26T11:00:00Z"),
        },
      ],
    });
    expect(result.transitions).toEqual(["SHIPPED"]);
    expect(result.shippedByRealTracking).toBe(true);
  });

  it("passes through SHIPPED when DELIVERED arrives while still PACKED", () => {
    const result = map("PACKED", "delivered");
    expect(result.transitions).toEqual(["SHIPPED", "DELIVERED"]);
    expect(result.terminal).toBe(true);
  });

  it("clamps deliveredAt to the booking time and to not-future", () => {
    const before = map("SHIPPED", "delivered", {
      eventTime: new Date("2026-11-26T09:00:00Z"),
    });
    expect(before.deliveredAt?.toISOString()).toBe(bookingTime.toISOString());
    const future = map("SHIPPED", "delivered", {
      eventTime: new Date("2026-11-26T18:00:00Z"),
      receivedAt: new Date("2026-11-26T12:01:00Z"),
    });
    expect(future.deliveredAt?.toISOString()).toBe(
      "2026-11-26T12:01:00.000Z",
    );
  });

  it("flags partial delivery without transitioning", () => {
    const result = map("SHIPPED", "partial_delivered");
    expect(result.transitions).toEqual([]);
    expect(result.issues).toContain("PARTIAL_DELIVERY");
  });

  it("maps cancelled to FAILED_DELIVERY and flags COD cancellation", () => {
    const result = map("SHIPPED", "cancelled");
    expect(result.transitions).toEqual(["FAILED_DELIVERY"]);
    expect(result.codCancelled).toBe(true);
    expect(result.terminal).toBe(true);
  });

  it("passes through SHIPPED for a PACKED cancellation", () => {
    expect(map("PACKED", "cancelled").transitions).toEqual([
      "SHIPPED",
      "FAILED_DELIVERY",
    ]);
  });

  it("keeps terminal states sticky against late signals", () => {
    for (const current of ["DELIVERED", "CANCELLED", "FAILED_DELIVERY"] as const) {
      expect(map(current, "pending").transitions).toEqual([]);
      expect(map(current, "delivered").transitions).toEqual([]);
    }
  });

  it("identifies return-received states", () => {
    expect(map("FAILED_DELIVERY", "cancelled_return_received").returnReceived).toBe(
      true,
    );
    expect(
      map("SHIPPED", "delivered", { returnStatus: "partial_delivered_return_received" })
        .returnReceived,
    ).toBe(true);
  });
});
