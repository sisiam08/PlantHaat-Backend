import { composeCourierNote, sanitizeCourierText } from "./courier-booking.service";

describe("courier booking note", () => {
  it("keeps the platform line first and adds the buyer note", () => {
    expect(
      composeCourierNote(["PlantHaat order. Delivery only.", "Call before arrival."]),
    ).toBe("PlantHaat order. Delivery only. | Call before arrival.");
  });

  it("never lets later lines push the platform line out", () => {
    const note = composeCourierNote(["Platform rule", "x".repeat(600)]);
    expect(note).toBe("Platform rule");
  });

  it("strips Steadfast-forbidden characters", () => {
    expect(sanitizeCourierText("Gate {A} <left> $5", 100)).toBe("Gate A left 5");
  });
});
