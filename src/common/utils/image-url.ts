/**
 * Demo/seed images are generated from the bundled placeholder and then uploaded
 * under these folders. They are not real product photos, so API responses drop
 * them and the storefront renders `public/placeholders/plant-placeholder.webp`.
 *
 * Real uploads live under `products/`, `categories/`, `shops/`, `banners/`, …,
 * so they are never matched here.
 */
const PLACEHOLDER_PATTERNS = [
  "/images/product/",
  "/images/category/",
  "/images/shop-logo/",
  "picsum.photos",
] as const;

export function isPlaceholderImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return PLACEHOLDER_PATTERNS.some((pattern) => url.includes(pattern));
}

/** Drops known placeholder rows from an image list. */
export function normaliseImageList<T extends { url: string }>(images: T[]): T[] {
  return images.filter((image) => !isPlaceholderImageUrl(image.url));
}

/** Returns `null` for a known placeholder URL so the UI uses the static file. */
export function normalizeImageUrl(url: string | null | undefined): string | null {
  if (!url || isPlaceholderImageUrl(url)) {
    return null;
  }
  return url;
}
