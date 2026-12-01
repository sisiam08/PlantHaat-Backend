/**
 * Product-kind registry types. This module is the single source of truth for
 * which fields a seller sees and the server accepts for each kind of product.
 * The generated OpenAPI document exposes the registry through
 * `GET /product-kinds`, so the frontend never duplicates this list.
 */

export const PRODUCT_KINDS = [
  "PLANT",
  "SEED",
  "CONTAINER",
  "SOIL",
  "FERTILIZER",
  "TOOL",
  "GENERIC",
] as const;

export type ProductKind = (typeof PRODUCT_KINDS)[number];

export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "select"
  | "multiselect"
  | "boolean"
  | "date"
  | "colour";

export type UnitKind = "length" | "weight" | "volume" | "pack";

export interface ProductKindField {
  key: string;
  type: FieldType;
  /** Product-level fields are stored on Product.attributes (or legacy columns). */
  scope: "product" | "variant";
  /** Required before the product may be activated. Drafts may omit it. */
  required?: boolean;
  options?: string[];
  /** Unit selector for dimensions, weights, volumes and seed packs. */
  unit?: UnitKind;
  maxLength?: number;
  min?: number;
  max?: number;
  /** Only show (and accept) when another product attribute has this value. */
  when?: { field: string; equals: string | boolean };
  /** Legacy column that mirrors a PLANT field (kept readable for old data). */
  legacyColumn?:
    | "scientificName"
    | "lightRequirement"
    | "wateringFrequency"
    | "careDifficulty"
    | "careInstructions"
    | "isPetSafe"
    | "matureHeightCm";
  helpKey?: string;
}

export interface ProductKindDefinition {
  kind: ProductKind;
  /** Whether the PDP shows the plant care guide instead of Specifications. */
  careGuide: boolean;
  fields: ProductKindField[];
}

export const PRODUCT_KIND_REGISTRY: Record<ProductKind, ProductKindDefinition> = {
  PLANT: {
    kind: "PLANT",
    careGuide: true,
    fields: [
      { key: "scientificName", type: "text", scope: "product", maxLength: 200, legacyColumn: "scientificName" },
      { key: "variety", type: "text", scope: "product", maxLength: 120 },
      {
        key: "plantType",
        type: "select",
        scope: "product",
        required: true,
        options: [
          "FOLIAGE",
          "FLOWERING",
          "SUCCULENT_CACTUS",
          "HERB",
          "VEGETABLE",
          "FRUIT_TREE",
          "PALM",
          "BONSAI",
          "CLIMBER",
          "WATER_PLANT",
          "OTHER",
        ],
      },
      {
        key: "light",
        type: "select",
        scope: "product",
        required: true,
        options: ["FULL_SUN", "PARTIAL_SHADE", "SHADE", "BRIGHT_INDIRECT", "LOW_LIGHT"],
        legacyColumn: "lightRequirement",
      },
      {
        key: "watering",
        type: "select",
        scope: "product",
        required: true,
        options: ["DAILY", "EVERY_2_3_DAYS", "WEEKLY", "FORTNIGHTLY", "MINIMAL"],
        legacyColumn: "wateringFrequency",
      },
      {
        key: "difficulty",
        type: "select",
        scope: "product",
        required: true,
        options: ["EASY", "MODERATE", "HARD"],
        legacyColumn: "careDifficulty",
      },
      {
        key: "careInstructions",
        type: "textarea",
        scope: "product",
        required: true,
        maxLength: 5000,
        legacyColumn: "careInstructions",
      },
      {
        key: "petSafe",
        type: "select",
        scope: "product",
        required: true,
        options: ["YES", "NO", "UNKNOWN"],
        legacyColumn: "isPetSafe",
      },
      { key: "flowerColour", type: "multiselect", scope: "product", options: ["RED", "PINK", "WHITE", "YELLOW", "PURPLE", "ORANGE", "BLUE", "GREEN", "MULTI"] },
      { key: "fruitColour", type: "text", scope: "product", maxLength: 80 },
      { key: "bloomSeason", type: "text", scope: "product", maxLength: 120 },
      { key: "soldWithPot", type: "boolean", scope: "product", required: true },
      {
        key: "sizeLabel",
        type: "select",
        scope: "variant",
        options: ["SMALL", "MEDIUM", "LARGE", "CUSTOM"],
      },
      { key: "height", type: "number", scope: "variant", unit: "length", min: 0, max: 10000 },
      {
        key: "potMaterial",
        type: "select",
        scope: "variant",
        options: ["PLASTIC", "CLAY_TERRACOTTA", "CERAMIC", "FIBRE", "CEMENT", "METAL", "WOOD", "GLASS", "OTHER"],
        when: { field: "soldWithPot", equals: true },
      },
      { key: "potColour", type: "colour", scope: "variant", maxLength: 80, when: { field: "soldWithPot", equals: true } },
      { key: "potSize", type: "number", scope: "variant", unit: "length", min: 0, max: 1000, when: { field: "soldWithPot", equals: true } },
    ],
  },
  SEED: {
    kind: "SEED",
    careGuide: false,
    fields: [
      { key: "variety", type: "text", scope: "product", required: true, maxLength: 120 },
      {
        key: "seedType",
        type: "select",
        scope: "product",
        required: true,
        options: ["VEGETABLE", "FLOWER", "HERB", "FRUIT", "TREE", "MICROGREEN", "OTHER"],
      },
      { key: "flowerOrFruitColour", type: "text", scope: "product", maxLength: 80 },
      {
        key: "type",
        type: "select",
        scope: "product",
        required: true,
        options: ["HYBRID_F1", "OPEN_POLLINATED", "HEIRLOOM"],
      },
      { key: "sowingSeason", type: "text", scope: "product", required: true, maxLength: 120 },
      { key: "daysToGerminate", type: "text", scope: "product", required: true, maxLength: 40 },
      { key: "daysToHarvest", type: "text", scope: "product", maxLength: 40 },
      {
        key: "sunlight",
        type: "select",
        scope: "product",
        required: true,
        options: ["FULL_SUN", "PARTIAL_SHADE", "SHADE"],
      },
      { key: "sowingInstructions", type: "textarea", scope: "product", required: true, maxLength: 5000 },
      { key: "bestBefore", type: "date", scope: "product" },
      { key: "petSafe", type: "select", scope: "product", options: ["YES", "NO", "UNKNOWN"] },
      { key: "packSize", type: "number", scope: "variant", required: true, unit: "pack", min: 0, max: 1000000 },
    ],
  },
  CONTAINER: {
    kind: "CONTAINER",
    careGuide: false,
    fields: [
      {
        key: "containerType",
        type: "select",
        scope: "product",
        required: true,
        options: ["POT", "TUB", "PLANTER", "HANGING_BASKET", "TRAY", "SAUCER", "SEED_TRAY", "OTHER"],
      },
      {
        key: "shape",
        type: "select",
        scope: "product",
        required: true,
        options: ["ROUND", "SQUARE", "RECTANGULAR", "OTHER"],
      },
      { key: "drainageHoles", type: "boolean", scope: "product", required: true },
      { key: "saucerIncluded", type: "boolean", scope: "product", required: true },
      {
        key: "indoorOutdoor",
        type: "select",
        scope: "product",
        options: ["INDOOR", "OUTDOOR", "BOTH"],
      },
      {
        key: "material",
        type: "select",
        scope: "variant",
        required: true,
        options: ["PLASTIC", "CLAY_TERRACOTTA", "CERAMIC", "FIBRE", "CEMENT", "METAL", "WOOD", "GLASS", "OTHER"],
      },
      { key: "colour", type: "colour", scope: "variant", required: true, maxLength: 80 },
      { key: "colourSwatch", type: "colour", scope: "variant", maxLength: 9 },
      { key: "height", type: "number", scope: "variant", unit: "length", min: 0, max: 1000 },
      { key: "topDiameter", type: "number", scope: "variant", unit: "length", min: 0, max: 1000, when: { field: "shape", equals: "ROUND" } },
      { key: "length", type: "number", scope: "variant", unit: "length", min: 0, max: 1000, when: { field: "shape", equals: "RECTANGULAR" } },
      { key: "width", type: "number", scope: "variant", unit: "length", min: 0, max: 1000, when: { field: "shape", equals: "RECTANGULAR" } },
      { key: "capacityLitres", type: "number", scope: "variant", unit: "volume", min: 0, max: 10000 },
    ],
  },
  SOIL: {
    kind: "SOIL",
    careGuide: false,
    fields: [
      {
        key: "mediaType",
        type: "select",
        scope: "product",
        required: true,
        options: ["POTTING_MIX", "GARDEN_SOIL", "COCO_PEAT", "COMPOST", "VERMICOMPOST", "SAND", "PERLITE_VERMICULITE", "PEAT_MOSS", "OTHER"],
      },
      {
        key: "suitableFor",
        type: "multiselect",
        scope: "product",
        required: true,
        options: ["INDOOR_PLANTS", "SUCCULENTS", "VEGETABLES", "FLOWERS", "GENERAL"],
      },
      { key: "organic", type: "boolean", scope: "product", required: true },
      { key: "ingredients", type: "textarea", scope: "product", maxLength: 5000 },
      { key: "phRange", type: "text", scope: "product", maxLength: 40 },
      { key: "usageInstructions", type: "textarea", scope: "product", required: true, maxLength: 5000 },
      { key: "expandsWhenWet", type: "number", scope: "product", unit: "volume", min: 0, max: 10000 },
      { key: "netWeight", type: "number", scope: "variant", required: true, unit: "weight", min: 0, max: 1000000 },
    ],
  },
  FERTILIZER: {
    kind: "FERTILIZER",
    careGuide: false,
    fields: [
      { key: "type", type: "select", scope: "product", required: true, options: ["ORGANIC", "CHEMICAL", "BIO"] },
      {
        key: "form",
        type: "select",
        scope: "product",
        required: true,
        options: ["GRANULAR", "POWDER", "LIQUID", "TABLET", "SPIKE", "PELLETS"],
      },
      { key: "npk", type: "text", scope: "product", maxLength: 40, helpKey: "npk" },
      {
        key: "suitableFor",
        type: "multiselect",
        scope: "product",
        required: true,
        options: ["FOLIAGE", "FLOWERING", "FRUITING", "LAWN", "ALL"],
      },
      {
        key: "applicationMethod",
        type: "select",
        scope: "product",
        required: true,
        options: ["SOIL", "FOLIAR_SPRAY", "MIXED_IN_WATER"],
      },
      { key: "frequencyDosage", type: "textarea", scope: "product", required: true, maxLength: 5000 },
      { key: "bestBefore", type: "date", scope: "product" },
      { key: "petSafe", type: "select", scope: "product", required: true, options: ["YES", "NO", "UNKNOWN"] },
      { key: "netWeight", type: "number", scope: "variant", required: true, unit: "weight", min: 0, max: 1000000 },
    ],
  },
  TOOL: {
    kind: "TOOL",
    careGuide: false,
    fields: [
      {
        key: "toolType",
        type: "select",
        scope: "product",
        required: true,
        options: ["PRUNER", "TROWEL", "SPADE", "WATERING_CAN", "SPRAYER", "GLOVES", "SHEARS", "MOISTURE_METER", "STAND", "OTHER"],
      },
      { key: "material", type: "text", scope: "product", maxLength: 120 },
      { key: "powerType", type: "select", scope: "product", options: ["MANUAL", "ELECTRIC", "BATTERY"] },
      { key: "piecesInSet", type: "number", scope: "product", min: 1, max: 10000 },
      { key: "usageNotes", type: "textarea", scope: "product", maxLength: 5000 },
      { key: "sizeLength", type: "number", scope: "variant", unit: "length", min: 0, max: 10000 },
      { key: "height", type: "number", scope: "variant", unit: "length", min: 0, max: 10000 },
      { key: "colour", type: "colour", scope: "variant", maxLength: 80 },
    ],
  },
  GENERIC: {
    kind: "GENERIC",
    careGuide: false,
    fields: [
      { key: "material", type: "text", scope: "product", maxLength: 120 },
      { key: "usageNotes", type: "textarea", scope: "product", maxLength: 5000 },
      { key: "colour", type: "colour", scope: "variant", maxLength: 80 },
      { key: "length", type: "number", scope: "variant", unit: "length", min: 0, max: 10000 },
      { key: "width", type: "number", scope: "variant", unit: "length", min: 0, max: 10000 },
      { key: "height", type: "number", scope: "variant", unit: "length", min: 0, max: 10000 },
    ],
  },
};
