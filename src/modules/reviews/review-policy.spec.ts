import { isReviewEditable, REVIEW_EDIT_WINDOW_MS, reviewEditDeadline } from "./review-policy";

describe("review editing policy", () => {
  const createdAt = new Date("2026-01-01T00:00:00.000Z");

  it("allows editing inside the seven-day window", () => {
    expect(isReviewEditable(createdAt, new Date(createdAt.getTime() + REVIEW_EDIT_WINDOW_MS - 1))).toBe(
      true,
    );
  });

  it("allows editing at the exact seven-day boundary", () => {
    expect(isReviewEditable(createdAt, reviewEditDeadline(createdAt))).toBe(true);
  });

  it("locks editing after the seven-day boundary", () => {
    expect(isReviewEditable(createdAt, new Date(createdAt.getTime() + REVIEW_EDIT_WINDOW_MS + 1))).toBe(
      false,
    );
  });
});
