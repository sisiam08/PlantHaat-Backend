import { jest } from "@jest/globals";

import { Prisma } from "../../generated/prisma/client";
import type { PrismaService } from "../../prisma/prisma.service";
import type { SettingsService } from "../settings/settings.service";
import { CartService } from "./cart.service";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();
const dec = (value: number) => new Prisma.Decimal(value);

function createService(
  item: Record<string, unknown>,
  options: {
    platformCod?: boolean;
    platformAdvance?: boolean;
    codMax?: number;
    shop?: Record<string, unknown>;
  } = {},
) {
  const platformCod = options.platformCod ?? true;
  const platformAdvance = options.platformAdvance ?? true;
  const prisma = {
    cart: { upsert: mockFn().mockResolvedValue({ id: "cart-1" }) },
    cartItem: { findMany: mockFn().mockResolvedValue([item]) },
    shop: {
      findUnique: mockFn().mockResolvedValue({
        acceptsCod: true,
        acceptsAdvance: true,
        freeDeliveryEnabled: false,
        freeDeliveryAbove: null,
        district: "Dhaka",
        pickupDistrict: { name: "Dhaka" },
        pickupThana: { dhakaZone: "CITY" },
        ...options.shop,
      }),
    },
    district: {
      findUnique: mockFn().mockResolvedValue({ name: "Dhaka", insideDhaka: true }),
    },
    thana: { findUnique: mockFn().mockResolvedValue({ dhakaZone: "CITY" }) },
  };
  const settings = {
    getNumber: mockFn().mockImplementation(async (key: unknown) =>
      key === "order.codMaxAmount" ? (options.codMax ?? 0) : 20,
    ),
    getBoolean: mockFn().mockImplementation(async (key: unknown) =>
      key === "payment.cod.enabled" ? platformCod : false,
    ),
    getEffectiveAdvance: mockFn().mockResolvedValue(platformAdvance),
  } as unknown as SettingsService;
  const deliveryQuote = {
    quoteShop: mockFn().mockResolvedValue({
      available: true,
      courierCharge: dec(60),
      extraCharge: dec(0),
      total: dec(60),
      weightKg: dec(0.5),
      lane: "inside_dhaka",
      source: "FALLBACK",
      estimated: true,
      freeDeliveryApplied: false,
      fetchedAt: null,
      fromSteadfastId: 1,
      toSteadfastId: 1,
    }),
  };
  return {
    service: new CartService(
      prisma as unknown as PrismaService,
      settings,
      deliveryQuote as never,
    ),
    prisma,
  };
}

function cartItem(priceSnapshot: Prisma.Decimal | null) {
  return {
    variantId: "variant-1",
    quantity: 2,
    priceSnapshot,
    variant: {
      id: "variant-1",
      name: "Standard",
      price: dec(120),
      stockQty: 5,
      isActive: true,
      product: {
        id: "product-1",
        name: "Monstera",
        slug: "monstera",
        status: "ACTIVE",
        deletedAt: null,
        images: [{ url: "https://example.test/plant.webp", isPrimary: true }],
        shop: {
          id: "shop-1",
          name: "Green Shop",
          slug: "green-shop",
          logoUrl: null,
          district: "Dhaka",
          status: "ACTIVE",
          sellerProfile: { status: "APPROVED" },
        },
      },
    },
  };
}

describe("CartService price snapshots", () => {
  it("flags a line whose price changed and exposes from/to", async () => {
    const { service } = createService(cartItem(dec(100)));

    const cart = (await service.getCart("u-1")) as unknown as {
      priceChanged: boolean;
      changedLineCount: number;
      shops: { priceChanged: boolean; items: Record<string, unknown>[] }[];
    };

    expect(cart.priceChanged).toBe(true);
    expect(cart.changedLineCount).toBe(1);
    expect(cart.shops[0].priceChanged).toBe(true);
    expect(cart.shops[0].items[0]).toMatchObject({
      priceChanged: true,
      priceChangedFrom: "100",
      priceChangedTo: "120",
      lineTotal: dec(240),
    });
  });

  it("does not flag an unchanged or unknown snapshot", async () => {
    const unchanged = createService(cartItem(dec(120)));
    const unknown = createService(cartItem(null));

    const first = (await unchanged.service.getCart("u-1")) as { changedLineCount: number };
    const second = (await unknown.service.getCart("u-1")) as { changedLineCount: number };

    expect(first.changedLineCount).toBe(0);
    expect(second.changedLineCount).toBe(0);
  });
});


describe("CartService payment availability", () => {
  async function flags(options: Parameters<typeof createService>[1]) {
    const { service } = createService(cartItem(dec(120)), options);
    const cart = (await service.getCart("u-1", 1)) as unknown as {
      shops: { codAllowed: boolean | null; advanceAllowed: boolean | null }[];
    };
    return cart.shops[0];
  }

  it("reflects platform and shop payment flags", async () => {
    expect(await flags({})).toMatchObject({ codAllowed: true, advanceAllowed: true });
    expect(await flags({ platformCod: false })).toMatchObject({
      codAllowed: false,
      advanceAllowed: true,
    });
    expect(await flags({ platformAdvance: false })).toMatchObject({
      codAllowed: true,
      advanceAllowed: false,
    });
    expect(await flags({ platformCod: false, platformAdvance: false })).toMatchObject({
      codAllowed: false,
      advanceAllowed: false,
    });
  });

  it("respects shop-level and COD-limit eligibility", async () => {
    expect(await flags({ shop: { acceptsCod: false } })).toMatchObject({
      codAllowed: false,
    });
    expect(await flags({ shop: { acceptsAdvance: false } })).toMatchObject({
      advanceAllowed: false,
    });
    expect(await flags({ codMax: 100 })).toMatchObject({ codAllowed: false });
  });

  it("allows COD exactly at the maximum and blocks it above the maximum", async () => {
    // The fixture totals 240 subtotal + 60 delivery = 300.
    expect(await flags({ codMax: 300 })).toMatchObject({ codAllowed: true });
    expect(await flags({ codMax: 299.99 })).toMatchObject({ codAllowed: false });
  });
});