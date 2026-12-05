import type { Prisma } from "../../generated/prisma/client";
import type { DeliveryCondition } from "../../generated/prisma/enums";
import type { PrismaService } from "../../prisma/prisma.service";
import type { SettingsService } from "../settings/settings.service";

export interface ResolvedDeliveryCondition {
  acceptsCod: boolean;
  acceptsAdvance: boolean;
  freeDeliveryEnabled: boolean;
  freeDeliveryAbove: Prisma.Decimal | null;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  /** Historical destination label only; it no longer drives pricing or rules. */
  condition: DeliveryCondition | null;
}

const DHAKA = "Dhaka";

/**
 * Nationwide delivery: the shop-level payment/free-delivery settings and the
 * admin courier-lane ETA replace the old seller delivery-zone conditions.
 * ShopDeliveryZone and District.insideDhaka are not read for rates, payment
 * methods, free delivery or ETA.
 */
export async function resolveDeliveryCondition(
  prisma: PrismaService,
  settings: SettingsService,
  shopId: string,
  destination: { districtId: number; thanaId?: string | null },
): Promise<ResolvedDeliveryCondition | null> {
  const [shop, district, thana] = await Promise.all([
    prisma.shop.findUnique({
      where: { id: shopId },
      select: {
        acceptsCod: true,
        acceptsAdvance: true,
        freeDeliveryEnabled: true,
        freeDeliveryAbove: true,
        district: true,
        pickupDistrict: { select: { name: true } },
        pickupThana: { select: { dhakaZone: true } },
      },
    }),
    prisma.district.findUnique({
      where: { id: destination.districtId },
      select: { name: true, insideDhaka: true },
    }),
    destination.thanaId
      ? prisma.thana.findUnique({
          where: { id: destination.thanaId },
          select: { dhakaZone: true },
        })
      : Promise.resolve(null),
  ]);
  if (!shop || !district) {
    return null;
  }

  const pickupDhaka = shop.pickupDistrict?.name === DHAKA || shop.district === DHAKA;
  const destinationDhaka = district.name === DHAKA;
  const pickupCity = shop.pickupThana?.dhakaZone === "CITY";
  const destinationCity = thana?.dhakaZone === "CITY";
  const lane =
    pickupDhaka && destinationDhaka && pickupCity && destinationCity
      ? "city"
      : pickupDhaka && destinationDhaka
        ? "neighbour"
        : "other";
  const [minRaw, maxRaw] = await Promise.all([
    settings.getNumber(`delivery.eta.${lane}Min`),
    settings.getNumber(`delivery.eta.${lane}Max`),
  ]);
  const estimatedDaysMin = Number.isInteger(minRaw) && minRaw >= 0 ? minRaw : 3;
  const estimatedDaysMax =
    Number.isInteger(maxRaw) && maxRaw >= estimatedDaysMin ? maxRaw : estimatedDaysMin;

  return {
    acceptsCod: shop.acceptsCod,
    acceptsAdvance: shop.acceptsAdvance,
    freeDeliveryEnabled: shop.freeDeliveryEnabled,
    freeDeliveryAbove: shop.freeDeliveryAbove,
    estimatedDaysMin,
    estimatedDaysMax,
    condition: district.insideDhaka ? "INSIDE_DHAKA" : "OUTSIDE_DHAKA",
  };
}
