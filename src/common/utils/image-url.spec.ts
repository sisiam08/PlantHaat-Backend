import { isPlaceholderImageUrl, normaliseImageList, normalizeImageUrl } from "./image-url";

describe("image-url", () => {
  it("detects demo/seed placeholder folders and legacy picsum photos", () => {
    expect(isPlaceholderImageUrl("https://res.cloudinary.com/demo/image/upload/images/product/x.webp")).toBe(true);
    expect(isPlaceholderImageUrl("https://res.cloudinary.com/demo/image/upload/images/category/x.webp")).toBe(true);
    expect(isPlaceholderImageUrl("https://res.cloudinary.com/demo/image/upload/images/shop-logo/x.webp")).toBe(true);
    expect(isPlaceholderImageUrl("https://picsum.photos/seed/1/800/600")).toBe(true);
  });

  it("keeps real uploads and empty values", () => {
    expect(isPlaceholderImageUrl("https://res.cloudinary.com/demo/image/upload/products/u1/real.webp")).toBe(false);
    expect(isPlaceholderImageUrl(null)).toBe(false);
    expect(isPlaceholderImageUrl("")).toBe(false);
    expect(normalizeImageUrl("https://res.cloudinary.com/demo/image/upload/products/u1/real.webp")).toBe(
      "https://res.cloudinary.com/demo/image/upload/products/u1/real.webp",
    );
    expect(normalizeImageUrl(null)).toBeNull();
    expect(normalizeImageUrl(undefined)).toBeNull();
  });

  it("normalizes placeholder URLs to null and drops them from lists", () => {
    expect(
      normalizeImageUrl("https://res.cloudinary.com/demo/image/upload/images/product/x.webp"),
    ).toBeNull();
    const images = [
      { url: "https://res.cloudinary.com/demo/image/upload/products/u1/real.webp" },
      { url: "https://res.cloudinary.com/demo/image/upload/images/product/x.webp" },
    ];
    expect(normaliseImageList(images)).toEqual([images[0]]);
  });
});
