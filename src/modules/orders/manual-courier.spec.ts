import { describe, expect, it } from "@jest/globals";

import { sanitizeCourierTrackingText } from "./manual-courier";

describe("sanitizeCourierTrackingText", () => {
  it("redacts Bangladeshi phone numbers in tracking text", () => {
    expect(
      sanitizeCourierTrackingText(
        "Rider 01712345678 is calling; backup +8801812345678.",
      ),
    ).toBe("Rider [phone hidden] is calling; backup [phone hidden].");
  });

  it("still removes markup and control characters", () => {
    expect(sanitizeCourierTrackingText("<b>Parcel</b>\u0000 moved")).toBe(
      "Parcel moved",
    );
  });
});
