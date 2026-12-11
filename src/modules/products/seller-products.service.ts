import { Injectable } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";

import { resolvePagination } from "../../common/dto/pagination-query.dto";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { paginate, type PaginatedResult } from "../../common/types/paginated";
import { normaliseImageList } from "../../common/utils/image-url";
import { toUniqueSlug } from "../../common/utils/slug";
import type { Prisma } from "../../generated/prisma/client";
import type {
  CareDifficulty,
  LightRequirement,
  WateringFrequency,
} from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { SellerContextService } from "../sellers/seller-context.service";
import { SettingsService } from "../settings/settings.service";
import { UploadsService } from "../uploads/uploads.service";
import type { AdjustStockDto } from "./dto/adjust-stock.dto";
import type { CreateProductDto } from "./dto/create-product.dto";
import type { CreateVariantDto } from "./dto/create-variant.dto";
import type { AggregateImageDto, AggregateVariantDto } from "./dto/product-aggregate.dto";
import type { SetProductStatusDto } from "./dto/set-product-status.dto";
import type { UpdateProductDto } from "./dto/update-product.dto";
import type { UpdateVariantDto } from "./dto/update-variant.dto";
import { recomputeProductAggregates } from "./product-aggregates";
import type { ProductKind } from "./product-kinds/product-kind.types";
import {
  missingRequiredAttributes,
  validateAttributes,
} from "./product-kinds/product-kind.validation";

const MAX_IMAGES = 8;

/** Audit marker for stock changed through the product editor rather than a stock action. */
const PRODUCT_EDIT_REFERENCE = "PRODUCT_EDIT";
const PRODUCT_CREATE_ENTITY = "ProductCreate";

const PRODUCT_DETAIL_INCLUDE = {
  variants: {
    orderBy: { sortOrder: "asc" },
    include: { _count: { select: { orderItems: true } } },
  },
  images: { orderBy: { sortOrder: "asc" } },
  category: { select: { id: true, name: true, nameBn: true, slug: true, productKind: true } },
} satisfies Prisma.ProductInclude;

interface PlannedVariant {
  id?: string;
  name: string;
  sku?: string | null;
  sizeLabel?: string | null;
  heightCm?: number | null;
  potType?: string | null;
  potSizeInch?: number | null;
  attributes: Record<string, unknown>;
  price: number;
  compareAtPrice: number | null;
  stockQty?: number;
  lowStockThreshold: number;
  weightGrams?: number | null;
  isActive: boolean;
  sortOrder: number;
}

function asAttributes(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

interface PlantColumnPatch {
  scientificName?: string;
  lightRequirement?: LightRequirement;
  wateringFrequency?: WateringFrequency;
  careDifficulty?: CareDifficulty;
  careInstructions?: string;
  isPetSafe?: boolean | null;
}

/**
 * The compare-at ("original") price is optional. Zero/empty means "no
 * discount"; a positive value must be strictly greater than the selling price
 * so cards and the PDP never show an equal or lower struck-through price.
 */
function normalizeCompareAt(
  compareAtPrice: number | null | undefined,
  price: number,
): number | null {
  if (compareAtPrice === undefined || compareAtPrice === null || compareAtPrice <= 0) {
    return null;
  }
  if (compareAtPrice <= price) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      "Original price must be greater than the selling price",
    );
  }
  return compareAtPrice;
}

function plantColumns(attributes: Record<string, unknown>): PlantColumnPatch {
  const patch: PlantColumnPatch = {};
  if (typeof attributes.light === "string") patch.lightRequirement = attributes.light as LightRequirement;
  if (typeof attributes.watering === "string") {
    patch.wateringFrequency = attributes.watering as WateringFrequency;
  }
  if (typeof attributes.difficulty === "string") {
    patch.careDifficulty = attributes.difficulty as CareDifficulty;
  }
  if (typeof attributes.careInstructions === "string") {
    patch.careInstructions = attributes.careInstructions;
  }
  if (typeof attributes.scientificName === "string") patch.scientificName = attributes.scientificName;
  if (attributes.petSafe === "YES") patch.isPetSafe = true;
  else if (attributes.petSafe === "NO") patch.isPetSafe = false;
  else if (attributes.petSafe === "UNKNOWN") patch.isPetSafe = null;
  return patch;
}


@Injectable()
export class SellerProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sellerContext: SellerContextService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly uploads: UploadsService,
    private readonly events: EventEmitter2,
  ) {}

  async list(userId: string): Promise<PaginatedResult<unknown>> {
    const { shop } = await this.sellerContext.requireShop(userId);
    const products = await this.prisma.product.findMany({
      where: { shopId: shop.id, deletedAt: null },
      orderBy: { createdAt: "desc" },
      include: {
        variants: { select: { id: true, price: true, stockQty: true, isActive: true } },
        images: { select: { id: true, url: true, isPrimary: true } },
        category: { select: { id: true, name: true, slug: true, productKind: true } },
      },
    });
    const { page, limit } = resolvePagination({});
    const visible = products.map((product) => ({
      ...product,
      images: normaliseImageList(product.images),
    }));
    return paginate(visible, visible.length, page, limit);
  }

  async get(userId: string, productId: string) {
    return this.toView(await this.getOwned(userId, productId));
  }

  async create(userId: string, dto: CreateProductDto, idempotencyKey?: string) {
    const key = idempotencyKey?.trim() || undefined;
    if (key) {
      const previous = await this.findIdempotentCreate(userId, key);
      if (previous) return this.get(userId, previous);
    }

    const { shop } = await this.sellerContext.requireShop(userId);
    const category = await this.assertCategory(dto.categoryId);
    const categoryKind = category.productKind;
    const kind = categoryKind ?? "GENERIC";
    const suppliedAttributes = dto.attributes ?? {};
    const categorySpecificKeys = Object.keys(suppliedAttributes).filter(
      (key) => key !== "additionalInfo",
    );
    if (categoryKind === null && categorySpecificKeys.length > 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "This category has no product type yet; ask the admin",
      );
    }
    const attributes = this.validateProductAttributes(kind, dto.attributes);

    // The one-form editor sends variants and images in the same request and
    // expects the product to be complete afterwards. The legacy granular path
    // (basics only) still creates a draft for compatibility.
    const aggregate = dto.variants !== undefined || dto.images !== undefined;
    const images = dto.images ?? [];
    const plannedVariants = (dto.variants ?? []).map((variant, index) =>
      this.buildPlannedVariant(kind, attributes, variant, index, "create"),
    );

    if (aggregate) {
      this.validateImageList(images);
      if (plannedVariants.length === 0) {
        this.throwProductVariantRequired("variants");
      }
      this.assertPublishable(kind, attributes, plannedVariants, images.length);
    }

    const autoApprove = aggregate
      ? await this.settings.getBoolean("product.autoApprove")
      : false;
    if (aggregate && (await this.settings.getBoolean("courier.steadfast.required"))) {
      await this.assertCourierConnected(shop.id);
    }
    const status = aggregate ? (autoApprove ? "ACTIVE" : "PENDING_REVIEW") : "DRAFT";
    const slug = await this.generateUniqueSlug(dto.name);

    const product = await this.prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          shopId: shop.id,
          categoryId: dto.categoryId,
          kind,
          attributes: attributes as Prisma.InputJsonValue,
          name: dto.name.trim(),
          nameBn: dto.nameBn ?? null,
          scientificName: dto.scientificName ?? null,
          description: dto.description?.trim() ?? "",
          careInstructions: dto.careInstructions ?? null,
          lightRequirement: dto.lightRequirement ?? null,
          wateringFrequency: dto.wateringFrequency ?? null,
          careDifficulty: dto.careDifficulty ?? null,
          isPetSafe: dto.isPetSafe ?? null,
          matureHeightCm: dto.matureHeightCm ?? null,
          tags: dto.tags ?? [],
          careDetails: (dto.careDetails ?? undefined) as Prisma.InputJsonValue | undefined,
          weightKg: dto.weightKg ?? null,
          extraChargeAfterQty: dto.extraChargeAfterQty ?? null,
          extraChargePerUnit: dto.extraChargePerUnit ?? null,
          slug,
          status,
          publishedAt: status === "ACTIVE" ? new Date() : null,
          ...(kind === "PLANT" ? plantColumns(attributes) : {}),
        },
      });

      for (const planned of plannedVariants) {
        await this.createVariantRow(tx, created.id, planned);
      }
      if (images.length > 0) {
        await this.applyImageDiff(tx, created.id, images, []);
        await this.uploads.attachAssetsInTransaction(
          tx,
          images.map((image) => image.url),
        );
      }
      await recomputeProductAggregates(tx, created.id);

      if (key) {
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "CREATE",
            entityType: PRODUCT_CREATE_ENTITY,
            entityId: key,
            after: { productId: created.id },
          },
        });
      }

      return tx.product.findUniqueOrThrow({
        where: { id: created.id },
        include: PRODUCT_DETAIL_INCLUDE,
      });
    });
    this.events.emit("product.changed");
    return this.toView(product);
  }

  async update(userId: string, productId: string, dto: UpdateProductDto) {
    const product = await this.getOwned(userId, productId);

    if (dto.expectedUpdatedAt !== undefined) {
      const expected = new Date(dto.expectedUpdatedAt);
      if (
        Number.isNaN(expected.getTime()) ||
        expected.getTime() !== product.updatedAt.getTime()
      ) {
        throw AppException.conflict(
          ErrorCode.PRODUCT_CHANGED,
          "This product was changed in another tab. Reload it and try again.",
          { path: "product" },
        );
      }
    }

    const categoryKind =
      dto.categoryId !== undefined
        ? (await this.assertCategory(dto.categoryId)).productKind
        : product.kind;
    // A category without a kind keeps the product's stored kind; the seller form
    // shows only the minimal fields in that case.
    const nextKind = categoryKind ?? product.kind;
    const kindChanged = nextKind !== product.kind;
    const categoryUnset = dto.categoryId !== undefined && categoryKind === null;

    let attributes: Record<string, unknown> | undefined;
    if (dto.attributes !== undefined) {
      const categorySpecificKeys = Object.keys(dto.attributes).filter(
        (key) => key !== "additionalInfo",
      );
      if (categoryUnset && categorySpecificKeys.length > 0) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "This category has no product type yet; ask the admin",
        );
      }
      attributes = this.validateProductAttributes(nextKind, dto.attributes);
    } else if (kindChanged) {
      // Fields of the old kind no longer apply.
      const previous = asAttributes(product.attributes);
      const additionalInfo =
        typeof previous.additionalInfo === "string" ? previous.additionalInfo : undefined;
      attributes = additionalInfo ? { additionalInfo } : {};
    }
    const effectiveAttributes = attributes ?? asAttributes(product.attributes);

    const aggregate = dto.variants !== undefined || dto.images !== undefined;
    let plannedVariants: PlannedVariant[] | undefined;
    if (dto.variants !== undefined) {
      if (dto.variants.length === 0) {
        this.throwProductVariantRequired("variants");
      }
      plannedVariants = dto.variants.map((variant, index) =>
        this.buildPlannedVariant(nextKind, effectiveAttributes, variant, index, "update"),
      );
    }
    if (dto.images !== undefined) {
      this.validateImageList(dto.images);
    }

    const autoApprove = await this.settings.getBoolean("product.autoApprove");

    // A legacy draft becomes complete and visible on its first aggregate save.
    // An intentionally inactive or already-active product keeps its status;
    // active products with content changes still respect moderation.
    const shouldPublish = aggregate && product.status === "DRAFT";
    if (shouldPublish) {
      this.assertPublishable(
        nextKind,
        effectiveAttributes,
        plannedVariants ??
          product.variants.map((variant) => ({
            attributes: asAttributes(variant.attributes),
            isActive: variant.isActive,
          })),
        dto.images !== undefined ? dto.images.length : product.images.length,
      );
      if (await this.settings.getBoolean("courier.steadfast.required")) {
        await this.assertCourierConnected(product.shopId);
      }
    }

    const data: Prisma.ProductUpdateInput = {};
    if (dto.categoryId !== undefined) data.category = { connect: { id: dto.categoryId } };
    if (kindChanged) data.kind = nextKind;
    if (attributes !== undefined) data.attributes = attributes as Prisma.InputJsonValue;
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.nameBn !== undefined) data.nameBn = dto.nameBn;
    if (dto.scientificName !== undefined) data.scientificName = dto.scientificName;
    if (dto.description !== undefined) data.description = dto.description.trim();
    if (dto.careInstructions !== undefined) data.careInstructions = dto.careInstructions;
    if (dto.lightRequirement !== undefined) data.lightRequirement = dto.lightRequirement;
    if (dto.wateringFrequency !== undefined) data.wateringFrequency = dto.wateringFrequency;
    if (dto.careDifficulty !== undefined) data.careDifficulty = dto.careDifficulty;
    if (dto.isPetSafe !== undefined) data.isPetSafe = dto.isPetSafe;
    if (dto.matureHeightCm !== undefined) data.matureHeightCm = dto.matureHeightCm;
    if (dto.tags !== undefined) data.tags = dto.tags;
    if (dto.weightKg !== undefined) data.weightKg = dto.weightKg;
    if (dto.extraChargeAfterQty !== undefined)
      data.extraChargeAfterQty = dto.extraChargeAfterQty;
    if (dto.extraChargePerUnit !== undefined)
      data.extraChargePerUnit = dto.extraChargePerUnit;
    if (dto.careDetails !== undefined) {
      data.careDetails = dto.careDetails as Prisma.InputJsonValue;
    }
    if (nextKind === "PLANT" && attributes !== undefined) {
      Object.assign(data, plantColumns(attributes));
    }
    if (kindChanged && nextKind !== "PLANT") {
      // Leave the legacy plant columns unused for non-plant kinds.
      data.lightRequirement = null;
      data.wateringFrequency = null;
      data.careDifficulty = null;
      data.careInstructions = null;
      data.isPetSafe = null;
    }

    const contentChanged =
      dto.name !== undefined ||
      dto.nameBn !== undefined ||
      dto.scientificName !== undefined ||
      dto.description !== undefined;

    if (shouldPublish) {
      data.status = autoApprove ? "ACTIVE" : "PENDING_REVIEW";
      data.publishedAt = autoApprove ? new Date() : null;
    } else if (!autoApprove && contentChanged && product.status === "ACTIVE") {
      data.status = "PENDING_REVIEW";
    }

    const removedImageUrls: string[] = [];
    const updated = await this.prisma.$transaction(async (tx) => {
      if (kindChanged) {
        await tx.productVariant.updateMany({ where: { productId }, data: { attributes: {} } });
      }
      if (plannedVariants) {
        await this.applyVariantDiff(tx, productId, userId, plannedVariants, product.variants);
      }
      if (dto.images !== undefined) {
        await this.applyImageDiff(tx, productId, dto.images, product.images, removedImageUrls);
        await this.uploads.attachAssetsInTransaction(
          tx,
          dto.images.map((image) => image.url),
        );
      }
      await recomputeProductAggregates(tx, productId);
      return tx.product.update({
        where: { id: productId },
        data,
        include: PRODUCT_DETAIL_INCLUDE,
      });
    });

    await this.cleanupRemovedImages(removedImageUrls);
    this.events.emit("product.changed");
    return this.toView(updated);
  }

  private buildPlannedVariant(
    kind: ProductKind,
    productAttributes: Record<string, unknown>,
    input: AggregateVariantDto,
    index: number,
    mode: "create" | "update",
  ): PlannedVariant {
    if (input.price === undefined || input.price === null) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Enter a price for every option",
        [{ path: `variants[${index}].price`, code: "PRODUCT_VARIANT_PRICE_REQUIRED", message: "Enter a price" }],
      );
    }
    const price = Number(input.price);
    if (!Number.isFinite(price) || price < 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Enter a valid price for every option",
        [{ path: `variants[${index}].price`, code: "PRODUCT_VARIANT_PRICE_REQUIRED", message: "Enter a valid price" }],
      );
    }
    const attributes = this.validateVariantAttributes(
      kind,
      productAttributes,
      input.attributes ?? {},
    );
    const name =
      input.name?.trim() || this.composeVariantName(attributes) || `Option ${index + 1}`;

    return {
      id: input.id,
      name,
      sku: input.sku ?? null,
      sizeLabel: input.sizeLabel ?? null,
      heightCm: input.heightCm ?? null,
      potType: input.potType ?? null,
      potSizeInch: input.potSizeInch ?? null,
      attributes,
      price,
      compareAtPrice: normalizeCompareAt(input.compareAtPrice, price),
      stockQty: mode === "create" ? (input.stockQty ?? 0) : input.stockQty,
      lowStockThreshold: input.lowStockThreshold ?? 3,
      weightGrams: input.weightGrams ?? null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? index,
    };
  }

  private composeVariantName(attributes: Record<string, unknown>): string {
    const values = Object.entries(attributes)
      .filter(([key, value]) =>
        typeof value === "string" &&
        value.trim() !== "" &&
        !/(Unit|Cm|Grams|Ml)$/.test(key),
      )
      .map(([, value]) => String(value));
    return values.join(" · ");
  }

  private throwProductVariantRequired(path: string): never {
    throw AppException.badRequest(
      ErrorCode.PRODUCT_VARIANT_REQUIRED,
      "Add at least one active option",
      [{ path, code: ErrorCode.PRODUCT_VARIANT_REQUIRED, message: "Add at least one active option" }],
    );
  }

  private throwProductImageRequired(path: string): never {
    throw AppException.badRequest(
      ErrorCode.PRODUCT_IMAGE_REQUIRED,
      "Add at least one image",
      [{ path, code: ErrorCode.PRODUCT_IMAGE_REQUIRED, message: "Add at least one image" }],
    );
  }

  private validateImageList(images: AggregateImageDto[]): void {
    if (images.length > MAX_IMAGES) {
      throw AppException.badRequest(ErrorCode.TOO_MANY_IMAGES, `Maximum ${MAX_IMAGES} images`);
    }
  }

  private assertPublishable(
    kind: ProductKind,
    productAttributes: Record<string, unknown>,
    variants: Array<{ attributes: Record<string, unknown>; isActive: boolean }>,
    imageCount: number,
  ): void {
    if (imageCount < 1) {
      this.throwProductImageRequired("images");
    }
    if (!variants.some((variant) => variant.isActive)) {
      this.throwProductVariantRequired("variants");
    }

    const details: Array<{ path: string; code: string; message: string }> = [];
    for (const field of missingRequiredAttributes(
      kind,
      "product",
      productAttributes,
      productAttributes,
    )) {
      details.push({
        path: field,
        code: "PRODUCT_FIELD_REQUIRED",
        message: "This field is required to publish",
      });
    }
    variants.forEach((variant, index) => {
      for (const field of missingRequiredAttributes(
        kind,
        "variant",
        variant.attributes,
        productAttributes,
      )) {
        details.push({
          path: `variants[${index}].${field}`,
          code: "PRODUCT_FIELD_REQUIRED",
          message: "This field is required to publish",
        });
      }
    });
    if (details.length > 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Complete the required fields before publishing",
        details,
      );
    }
  }

  private async assertCourierConnected(shopId: string): Promise<void> {
    const connection = await this.prisma.courierConnection.findFirst({
      where: { shopId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!connection) {
      throw AppException.badRequest(
        ErrorCode.COURIER_CONNECTION_REQUIRED,
        "Connect a Steadfast account before publishing products",
      );
    }
  }

  private async findIdempotentCreate(userId: string, key: string): Promise<string | undefined> {
    const entry = await this.prisma.auditLog.findFirst({
      where: {
        actorId: userId,
        action: "CREATE",
        entityType: PRODUCT_CREATE_ENTITY,
        entityId: key,
      },
      select: { after: true },
    });
    const productId =
      entry?.after && typeof entry.after === "object" && !Array.isArray(entry.after)
        ? (entry.after as { productId?: unknown }).productId
        : undefined;
    if (typeof productId !== "string") return undefined;
    const exists = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null, shop: { sellerProfile: { userId } } },
      select: { id: true },
    });
    return exists?.id;
  }

  private async createVariantRow(
    tx: Prisma.TransactionClient,
    productId: string,
    planned: PlannedVariant,
  ) {
    const stockQty = planned.stockQty ?? 0;
    const variant = await tx.productVariant.create({
      data: {
        productId,
        name: planned.name,
        sku: planned.sku ?? null,
        sizeLabel: planned.sizeLabel ?? null,
        heightCm: planned.heightCm ?? null,
        potType: planned.potType ?? null,
        potSizeInch: planned.potSizeInch ?? null,
        attributes: planned.attributes as Prisma.InputJsonValue,
        price: planned.price,
        compareAtPrice: planned.compareAtPrice,
        stockQty,
        lowStockThreshold: planned.lowStockThreshold,
        weightGrams: planned.weightGrams ?? null,
        isActive: planned.isActive,
        sortOrder: planned.sortOrder,
      },
    });
    if (stockQty > 0) {
      await tx.inventoryLog.create({
        data: {
          variantId: variant.id,
          delta: stockQty,
          stockAfter: stockQty,
          reason: "INITIAL",
        },
      });
    }
    return variant;
  }

  private async applyVariantDiff(
    tx: Prisma.TransactionClient,
    productId: string,
    userId: string,
    planned: PlannedVariant[],
    existing: Array<{
      id: string;
      stockQty: number;
      isActive: boolean;
      attributes: Prisma.JsonValue | null;
      _count?: { orderItems: number };
    }>,
  ): Promise<void> {
    const existingMap = new Map(existing.map((variant) => [variant.id, variant]));
    const seen = new Set<string>();

    for (const [index, variant] of planned.entries()) {
      if (variant.id) {
        const current = existingMap.get(variant.id);
        if (!current) {
          throw AppException.notFound(ErrorCode.NOT_FOUND, "Variant not found");
        }
        seen.add(variant.id);
        await tx.productVariant.update({
          where: { id: variant.id },
          data: {
            name: variant.name,
            sku: variant.sku ?? null,
            sizeLabel: variant.sizeLabel ?? null,
            heightCm: variant.heightCm ?? null,
            potType: variant.potType ?? null,
            potSizeInch: variant.potSizeInch ?? null,
            attributes: variant.attributes as Prisma.InputJsonValue,
            price: variant.price,
            compareAtPrice: variant.compareAtPrice,
            lowStockThreshold: variant.lowStockThreshold,
            weightGrams: variant.weightGrams ?? null,
            isActive: variant.isActive,
            sortOrder: variant.sortOrder ?? index,
            ...(variant.stockQty !== undefined ? { stockQty: variant.stockQty } : {}),
          },
        });
        if (variant.stockQty !== undefined && variant.stockQty !== current.stockQty) {
          await tx.inventoryLog.create({
            data: {
              variantId: variant.id,
              delta: variant.stockQty - current.stockQty,
              stockAfter: variant.stockQty,
              reason: "ADJUSTMENT",
              referenceType: PRODUCT_EDIT_REFERENCE,
              referenceId: productId,
              createdById: userId,
            },
          });
        }
      } else {
        const created = await this.createVariantRow(tx, productId, variant);
        seen.add(created.id);
      }
    }

    for (const current of existing) {
      if (seen.has(current.id)) continue;
      const orderCount =
        current._count?.orderItems ??
        (await tx.orderItem.count({ where: { variantId: current.id } }));
      if (orderCount > 0) {
        // Order history keeps the variant; the seller can only deactivate it.
        await tx.productVariant.update({
          where: { id: current.id },
          data: { isActive: false },
        });
      } else {
        await tx.productVariant.delete({ where: { id: current.id } });
      }
    }
  }

  private async applyImageDiff(
    tx: Prisma.TransactionClient,
    productId: string,
    images: AggregateImageDto[],
    existing: Array<{ id: string; url: string }>,
    removedUrls: string[] = [],
  ): Promise<void> {
    const existingMap = new Map(existing.map((image) => [image.id, image]));
    const seen = new Set<string>();
    let primaryId: string | null = null;

    for (const [index, image] of images.entries()) {
      const makePrimary = image.isPrimary ?? index === 0;
      if (image.id) {
        const current = existingMap.get(image.id);
        if (!current) {
          throw AppException.notFound(ErrorCode.NOT_FOUND, "Image not found");
        }
        seen.add(image.id);
        await tx.productImage.update({
          where: { id: image.id },
          data: {
            url: image.url,
            altText: image.altText ?? null,
            sortOrder: image.sortOrder ?? index,
          },
        });
        if (makePrimary) primaryId = image.id;
      } else {
        const created = await tx.productImage.create({
          data: {
            productId,
            url: image.url,
            altText: image.altText ?? null,
            sortOrder: image.sortOrder ?? index,
            isPrimary: false,
          },
        });
        seen.add(created.id);
        if (makePrimary) primaryId = created.id;
      }
    }

    for (const current of existing) {
      if (seen.has(current.id)) continue;
      await tx.productImage.delete({ where: { id: current.id } });
      removedUrls.push(current.url);
    }

    if (!primaryId && images.length > 0) {
      const first = await tx.productImage.findFirst({
        where: { productId },
        orderBy: { sortOrder: "asc" },
        select: { id: true },
      });
      primaryId = first?.id ?? null;
    }
    await tx.productImage.updateMany({ where: { productId }, data: { isPrimary: false } });
    if (primaryId) {
      await tx.productImage.update({ where: { id: primaryId }, data: { isPrimary: true } });
    }
  }

  private async cleanupRemovedImages(urls: string[]): Promise<void> {
    for (const url of new Set(urls)) {
      const [orderRefs, imageRefs] = await Promise.all([
        this.prisma.orderItem.count({ where: { imageUrl: url } }),
        this.prisma.productImage.count({ where: { url } }),
      ]);
      if (orderRefs === 0 && imageRefs === 0) {
        await this.uploads.deleteByUrl(url);
      }
    }
  }

  async setStatus(userId: string, productId: string, dto: SetProductStatusDto) {
    const product = await this.getOwned(userId, productId);

    if (dto.status === "INACTIVE") {
      if (product.status !== "ACTIVE") {
        throw AppException.badRequest(
          ErrorCode.INVALID_STATUS_TRANSITION,
          "Only an active product can be deactivated",
        );
      }
      const updated = await this.prisma.product.update({
        where: { id: productId },
        data: { status: "INACTIVE" },
        include: PRODUCT_DETAIL_INCLUDE,
      });
      this.events.emit("product.changed");
      return this.toView(updated);
    }

    const imageCount = await this.prisma.productImage.count({ where: { productId } });
    if (imageCount === 0) {
      throw AppException.badRequest(ErrorCode.IMAGE_REQUIRED, "Add at least one image first");
    }
    const activeVariantRows = await this.prisma.productVariant.findMany({
      where: { productId, isActive: true },
      select: { attributes: true },
    });
    if (activeVariantRows.length === 0) {
      throw AppException.badRequest(
        ErrorCode.VARIANT_UNAVAILABLE,
        "Add at least one active variant first",
      );
    }

    const productAttributes = asAttributes(product.attributes);
    const missingProduct = missingRequiredAttributes(
      product.kind,
      "product",
      productAttributes,
      productAttributes,
    );
    const missingVariant = Array.from(
      new Set(
        activeVariantRows.flatMap((variant) =>
          missingRequiredAttributes(
            product.kind,
            "variant",
            asAttributes(variant.attributes),
            productAttributes,
          ),
        ),
      ),
    );
    if (missingProduct.length > 0 || missingVariant.length > 0) {
      const missing = [...missingProduct, ...missingVariant].join(", ");
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        `Complete the required ${product.kind.toLowerCase()} fields before activating: ${missing}`,
      );
    }

    if (await this.settings.getBoolean("courier.steadfast.required")) {
      const connection = await this.prisma.courierConnection.findFirst({
        where: { shopId: product.shopId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!connection) {
        throw AppException.badRequest(
          ErrorCode.COURIER_CONNECTION_REQUIRED,
          "Connect a Steadfast account before publishing products",
        );
      }
    }

    const autoApprove = await this.settings.getBoolean("product.autoApprove");
    const nextStatus = autoApprove ? "ACTIVE" : "PENDING_REVIEW";
    const updated = await this.prisma.product.update({
      where: { id: productId },
      data: {
        status: nextStatus,
        ...(nextStatus === "ACTIVE" ? { publishedAt: new Date() } : {}),
      },
      include: PRODUCT_DETAIL_INCLUDE,
    });
    this.events.emit("product.changed");
    return this.toView(updated);
  }

  async remove(userId: string, productId: string): Promise<void> {
    await this.getOwned(userId, productId);
    await this.prisma.product.update({
      where: { id: productId },
      data: { deletedAt: new Date(), status: "INACTIVE" },
    });
    this.events.emit("product.changed");
  }

  async addVariant(userId: string, productId: string, dto: CreateVariantDto) {
    const product = await this.getOwned(userId, productId);
    const attributes = this.validateVariantAttributes(
      product.kind,
      asAttributes(product.attributes),
      dto.attributes,
    );
    const stockQty = dto.stockQty ?? 0;

    await this.prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.create({
        data: {
          productId,
          name: dto.name.trim(),
          sku: dto.sku ?? null,
          sizeLabel: dto.sizeLabel ?? null,
          heightCm: dto.heightCm ?? null,
          potType: dto.potType ?? null,
          potSizeInch: dto.potSizeInch ?? null,
          attributes: attributes as Prisma.InputJsonValue,
          price: dto.price,
          compareAtPrice: normalizeCompareAt(dto.compareAtPrice, dto.price),
          stockQty,
          lowStockThreshold: dto.lowStockThreshold ?? 3,
          weightGrams: dto.weightGrams ?? null,
          isActive: dto.isActive ?? true,
          sortOrder: dto.sortOrder ?? 0,
        },
      });
      if (stockQty > 0) {
        await tx.inventoryLog.create({
          data: {
            variantId: variant.id,
            delta: stockQty,
            stockAfter: stockQty,
            reason: "INITIAL",
          },
        });
      }
      await recomputeProductAggregates(tx, productId);
    });

    this.events.emit("product.changed");
    return this.get(userId, productId);
  }

  async updateVariant(userId: string, productId: string, variantId: string, dto: UpdateVariantDto) {
    const product = await this.getOwned(userId, productId);
    const variant = await this.getVariant(productId, variantId);
    const attributes =
      dto.attributes !== undefined
        ? this.validateVariantAttributes(
            product.kind,
            asAttributes(product.attributes),
            dto.attributes,
          )
        : undefined;

    if (dto.isActive === false && variant.isActive) {
      const otherActive = await this.prisma.productVariant.count({
        where: { productId, isActive: true, id: { not: variantId } },
      });
      if (otherActive === 0) {
        throw AppException.badRequest(
          ErrorCode.VARIANT_UNAVAILABLE,
          "A product must keep at least one active variant",
        );
      }
    }

    const effectivePrice = dto.price ?? Number(variant.price);
    const effectiveCompareAt =
      dto.compareAtPrice !== undefined
        ? dto.compareAtPrice
        : variant.compareAtPrice !== null
          ? Number(variant.compareAtPrice)
          : undefined;
    const normalizedCompareAt =
      dto.price !== undefined || dto.compareAtPrice !== undefined
        ? normalizeCompareAt(effectiveCompareAt, effectivePrice)
        : undefined;

    const data: Prisma.ProductVariantUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.sku !== undefined) data.sku = dto.sku;
    if (dto.sizeLabel !== undefined) data.sizeLabel = dto.sizeLabel;
    if (dto.heightCm !== undefined) data.heightCm = dto.heightCm;
    if (dto.potType !== undefined) data.potType = dto.potType;
    if (dto.potSizeInch !== undefined) data.potSizeInch = dto.potSizeInch;
    if (dto.price !== undefined) data.price = dto.price;
    if (dto.price !== undefined || dto.compareAtPrice !== undefined) {
      data.compareAtPrice = normalizedCompareAt ?? null;
    }
    if (attributes !== undefined) data.attributes = attributes as Prisma.InputJsonValue;
    if (dto.lowStockThreshold !== undefined) data.lowStockThreshold = dto.lowStockThreshold;
    if (dto.weightGrams !== undefined) data.weightGrams = dto.weightGrams;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;

    await this.prisma.$transaction(async (tx) => {
      await tx.productVariant.update({ where: { id: variantId }, data });
      await recomputeProductAggregates(tx, productId);
    });
    this.events.emit("product.changed");
    return this.get(userId, productId);
  }

  async deleteVariant(userId: string, productId: string, variantId: string) {
    await this.getOwned(userId, productId);
    await this.getVariant(productId, variantId);
    const count = await this.prisma.productVariant.count({ where: { productId } });
    if (count <= 1) {
      throw AppException.badRequest(
        ErrorCode.VARIANT_UNAVAILABLE,
        "A product must keep at least one variant",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.productVariant.delete({ where: { id: variantId } });
      await recomputeProductAggregates(tx, productId);
    });
    this.events.emit("product.changed");
  }

  async adjustStock(userId: string, variantId: string, dto: AdjustStockDto) {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, product: { shop: { sellerProfile: { userId } } } },
      include: { product: { select: { id: true } } },
    });
    if (!variant) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Variant not found");
    }
    if (dto.delta === undefined && dto.set === undefined) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Provide either delta or set");
    }
    if (dto.delta !== undefined && dto.set !== undefined) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Provide only delta or set");
    }

    const productId = variant.product.id;
    const reason = dto.reason ?? "ADJUSTMENT";

    await this.prisma.$transaction(async (tx) => {
      const current = variant.stockQty;
      const next = dto.set !== undefined ? dto.set : current + (dto.delta ?? 0);
      if (next < 0) {
        throw AppException.unprocessable(
          ErrorCode.INSUFFICIENT_STOCK,
          "Stock cannot go below zero",
        );
      }
      const applied = next - current;

      const result = await tx.productVariant.updateMany({
        where: applied < 0 ? { id: variantId, stockQty: { gte: -applied } } : { id: variantId },
        data: { stockQty: { increment: applied } },
      });
      if (result.count === 0) {
        throw AppException.unprocessable(ErrorCode.INSUFFICIENT_STOCK, "Not enough stock");
      }

      await tx.inventoryLog.create({
        data: {
          variantId,
          delta: applied,
          stockAfter: next,
          reason,
          createdById: userId,
        },
      });
      await recomputeProductAggregates(tx, productId);
    });

    this.events.emit("product.changed");
    const updated = await this.prisma.productVariant.findUniqueOrThrow({
      where: { id: variantId },
      select: { id: true, stockQty: true, lowStockThreshold: true },
    });
    if (updated.stockQty <= updated.lowStockThreshold) {
      await this.notifyLowStock(userId, productId, updated.stockQty);
    }
    return updated;
  }

  private async notifyLowStock(
    sellerUserId: string,
    productId: string,
    stockQty: number,
  ): Promise<void> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { name: true },
    });
    await this.notifications.create({
      userId: sellerUserId,
      type: "LOW_STOCK",
      title: "Low stock",
      body: `"${product?.name ?? "A product"}" is running low (${stockQty} left).`,
      data: { productId },
    });
  }

  async addImage(
    userId: string,
    productId: string,
    dto: { url: string; altText?: string; sortOrder?: number; isPrimary?: boolean },
  ) {
    await this.getOwned(userId, productId);
    const count = await this.prisma.productImage.count({ where: { productId } });
    if (count >= MAX_IMAGES) {
      throw AppException.badRequest(ErrorCode.TOO_MANY_IMAGES, `Maximum ${MAX_IMAGES} images`);
    }
    const makePrimary = dto.isPrimary ?? count === 0;

    await this.prisma.$transaction(async (tx) => {
      if (makePrimary) {
        await tx.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      await tx.productImage.create({
        data: {
          productId,
          url: dto.url,
          altText: dto.altText ?? null,
          sortOrder: dto.sortOrder ?? count,
          isPrimary: makePrimary,
        },
      });
      await this.uploads.attachAssetsInTransaction(tx, [dto.url]);
    });
    return this.get(userId, productId);
  }

  async updateImage(
    userId: string,
    productId: string,
    imageId: string,
    dto: { altText?: string; sortOrder?: number; isPrimary?: boolean },
  ) {
    await this.getOwned(userId, productId);
    await this.getImage(productId, imageId);

    await this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary === true) {
        await tx.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      await tx.productImage.update({
        where: { id: imageId },
        data: {
          ...(dto.altText !== undefined ? { altText: dto.altText } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
        },
      });
    });
    return this.get(userId, productId);
  }

  async deleteImage(userId: string, productId: string, imageId: string) {
    await this.getOwned(userId, productId);
    const image = await this.prisma.productImage.findFirstOrThrow({
      where: { id: imageId, productId },
      select: { url: true },
    });
    await this.prisma.productImage.delete({ where: { id: imageId } });

    // Order history keeps an image snapshot; never delete an asset that a
    // historical order or another product image still points at.
    const [orderRefs, imageRefs] = await Promise.all([
      this.prisma.orderItem.count({ where: { imageUrl: image.url } }),
      this.prisma.productImage.count({ where: { url: image.url } }),
    ]);
    if (orderRefs === 0 && imageRefs === 0) {
      await this.uploads.deleteByUrl(image.url);
    }
    return this.get(userId, productId);
  }

  private async getOwned(userId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null, shop: { sellerProfile: { userId } } },
      include: PRODUCT_DETAIL_INCLUDE,
    });
    if (!product) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Product not found");
    }
    return product;
  }

  private async getVariant(productId: string, variantId: string) {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId },
    });
    if (!variant) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Variant not found");
    }
    return variant;
  }

  private async getImage(productId: string, imageId: string) {
    const image = await this.prisma.productImage.findFirst({
      where: { id: imageId, productId },
      select: { id: true },
    });
    if (!image) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Image not found");
    }
    return image;
  }

  private async assertCategory(categoryId: string) {
    const category = await this.prisma.category.findUnique({
      where: { id: categoryId },
      select: { id: true, productKind: true },
    });
    if (!category) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Unknown category");
    }
    return category;
  }

  private validateProductAttributes(kind: ProductKind, input: unknown): Record<string, unknown> {
    const { value, issues } = validateAttributes(kind, "product", input, {});
    if (issues.length > 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        issues.map((issue) => `${issue.field}: ${issue.message}`).join("; "),
      );
    }
    return value;
  }

  private validateVariantAttributes(
    kind: ProductKind,
    productAttributes: Record<string, unknown>,
    input: unknown,
  ): Record<string, unknown> {
    const { value, issues } = validateAttributes(kind, "variant", input, productAttributes);
    if (issues.length > 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        issues.map((issue) => `${issue.field}: ${issue.message}`).join("; "),
      );
    }
    return value;
  }

  private async generateUniqueSlug(name: string): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const slug = toUniqueSlug(name);
      const existing = await this.prisma.product.findUnique({
        where: { slug },
        select: { id: true },
      });
      if (!existing) {
        return slug;
      }
    }
    throw AppException.internal("Could not generate a unique product slug");
  }

  private toView(product: {
    id: string;
    name: string;
    nameBn: string | null;
    kind: string;
    attributes: unknown;
    scientificName: string | null;
    slug: string;
    description: string;
    careInstructions: string | null;
    lightRequirement: string | null;
    wateringFrequency: string | null;
    careDifficulty: string | null;
    isIndoor: boolean | null;
    isPetSafe: boolean | null;
    matureHeightCm: number | null;
    tags: string[];
    careDetails: unknown;
    weightKg: unknown;
    extraChargeAfterQty: number | null;
    extraChargePerUnit: unknown;
    status: string;
    rejectionReason: string | null;
    minPrice: unknown;
    maxPrice: unknown;
    inStock: boolean;
    ratingAvg: unknown;
    ratingCount: number;
    soldCount: number;
    viewCount: number;
    publishedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    category: unknown;
    variants: unknown;
    images: unknown;
  }) {
    return {
      id: product.id,
      name: product.name,
      nameBn: product.nameBn,
      kind: product.kind,
      attributes: product.attributes,
      scientificName: product.scientificName,
      slug: product.slug,
      description: product.description,
      careInstructions: product.careInstructions,
      lightRequirement: product.lightRequirement,
      wateringFrequency: product.wateringFrequency,
      careDifficulty: product.careDifficulty,
      isIndoor: product.isIndoor,
      isPetSafe: product.isPetSafe,
      matureHeightCm: product.matureHeightCm,
      tags: product.tags,
      careDetails: product.careDetails,
      weightKg: product.weightKg,
      extraChargeAfterQty: product.extraChargeAfterQty,
      extraChargePerUnit: product.extraChargePerUnit,
      status: product.status,
      rejectionReason: product.rejectionReason,
      minPrice: product.minPrice,
      maxPrice: product.maxPrice,
      inStock: product.inStock,
      ratingAvg: product.ratingAvg,
      ratingCount: product.ratingCount,
      soldCount: product.soldCount,
      viewCount: product.viewCount,
      publishedAt: product.publishedAt,
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
      category: product.category,
      variants: Array.isArray(product.variants)
        ? (product.variants as Array<Record<string, unknown> & { _count?: { orderItems?: number } }>).map(
            ({ _count, ...variant }) => ({
              ...variant,
              hasOrders: (_count?.orderItems ?? 0) > 0,
            }),
          )
        : product.variants,
      images: Array.isArray(product.images)
        ? normaliseImageList(product.images as { url: string }[])
        : product.images,
    };
  }
}
