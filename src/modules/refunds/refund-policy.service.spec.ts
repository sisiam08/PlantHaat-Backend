import { Prisma } from "../../generated/prisma/client";
import {
  RefundPolicyService,
  type RefundPolicyInput,
} from "./refund-policy.service";

const d = (value: string) => new Prisma.Decimal(value);
const base: Omit<RefundPolicyInput, "paymentMethod" | "stage" | "cause"> = {
  productTotal: d("1000.00"),
  deliveryChargePaid: d("60.00"),
  freeDelivery: false,
  platformFee: d("50.00"),
};

describe("RefundPolicyService", () => {
  const service = new RefundPolicyService();

  it("refunds product and delivery before handover and reverses no fee", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "ADVANCE",
      stage: "PRE_BOOKING",
      cause: "CUSTOMER",
    });
    expect(result.customerRefund.toFixed(2)).toBe("1060.00");
    expect(result.feeReversal.toFixed(2)).toBe("0.00");
    expect(result.riskMark).toBe(false);
  });

  it("keeps delivery for an advance customer cancellation after pickup", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "ADVANCE",
      stage: "PICKED_NOT_DELIVERED",
      cause: "CUSTOMER",
    });
    expect(result.customerRefund.toFixed(2)).toBe("1000.00");
    expect(result.deliveryKeptForSeller.toFixed(2)).toBe("60.00");
    expect(result.sellerReturnLossInfo).toBeNull();
  });

  it("refunds delivery for an advance seller/courier failure after pickup", () => {
    const seller = service.compute({
      ...base,
      paymentMethod: "ADVANCE",
      stage: "PICKED_NOT_DELIVERED",
      cause: "SELLER",
    });
    expect(seller.customerRefund.toFixed(2)).toBe("1060.00");
    expect(seller.claimEligible).toBe(false);
    const courier = service.compute({
      ...base,
      paymentMethod: "ADVANCE",
      stage: "PICKED_NOT_DELIVERED",
      cause: "COURIER",
    });
    expect(courier.customerRefund.toFixed(2)).toBe("1060.00");
    expect(courier.claimEligible).toBe(true);
    expect(courier.sellerReturnLossInfo?.amount.toFixed(2)).toBe("60.00");
  });

  it("refunds product only for an advance delivered customer return", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "ADVANCE",
      stage: "DELIVERED",
      cause: "CUSTOMER",
    });
    expect(result.customerRefund.toFixed(2)).toBe("1000.00");
    expect(result.deliveryKeptForSeller.toFixed(2)).toBe("60.00");
    expect(result.feeReversal.toFixed(2)).toBe("50.00");
    expect(result.sellerDueAmount.toFixed(2)).toBe("950.00");
  });

  it("reverses the fee and marks the seller due on a COD delivered return", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "COD",
      stage: "DELIVERED",
      cause: "CUSTOMER",
    });
    expect(result.customerRefund.toFixed(2)).toBe("1000.00");
    expect(result.deliveryKeptForSeller.toFixed(2)).toBe("60.00");
    expect(result.feeReversal.toFixed(2)).toBe("50.00");
    expect(result.sellerDueAmount.toFixed(2)).toBe("1000.00");
    expect(result.claimEligible).toBe(false);
  });

  it("refunds product and delivery for a COD courier failure", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "COD",
      stage: "DELIVERED",
      cause: "COURIER",
    });
    expect(result.customerRefund.toFixed(2)).toBe("1060.00");
    expect(result.sellerDueAmount.toFixed(2)).toBe("1060.00");
    expect(result.claimEligible).toBe(true);
  });

  it("refunds nothing and restores stock for an uncollected COD cancellation", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "COD",
      stage: "BOOKED_NOT_PICKED",
      cause: "CUSTOMER",
    });
    expect(result.customerRefund.toFixed(2)).toBe("0.00");
    expect(result.sellerDueAmount.toFixed(2)).toBe("0.00");
  });

  it("marks a COD pickup refusal as risk and a return loss", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "COD",
      stage: "PICKED_NOT_DELIVERED",
      cause: "CUSTOMER",
    });
    expect(result.customerRefund.toFixed(2)).toBe("0.00");
    expect(result.riskMark).toBe(true);
    expect(result.sellerReturnLossInfo).toEqual({
      amount: d("60.00"),
      estimate: true,
    });
  });

  it("applies an existing seller credit before creating a due", () => {
    const result = service.compute({
      ...base,
      paymentMethod: "ADVANCE",
      stage: "DELIVERED",
      cause: "CUSTOMER",
      sellerCreditRemaining: d("300.00"),
    });
    expect(result.sellerCreditAdjustment.toFixed(2)).toBe("-300.00");
    expect(result.sellerDueAmount.toFixed(2)).toBe("650.00");
  });

  it("requires a cause", () => {
    expect(() =>
      service.compute({
        ...base,
        paymentMethod: "ADVANCE",
        stage: "PRE_BOOKING",
        cause: "UNCLASSIFIED",
      }),
    ).toThrow(/classified/);
  });
});
