import {
  PRODUCT_KIND_REGISTRY,
  PRODUCT_KINDS,
  type ProductKind,
  type ProductKindField,
} from "./product-kind.types";

export interface AttributeIssue {
  field: string;
  code: "UNKNOWN_FIELD" | "INVALID_TYPE" | "INVALID_OPTION" | "OUT_OF_RANGE" | "TOO_LONG";
  message: string;
}

export interface AttributeValidationResult {
  value: Record<string, unknown>;
  issues: AttributeIssue[];
}

const LENGTH_UNITS = new Set(["cm", "inch"]);
const WEIGHT_UNITS = new Set(["kg", "g", "L", "ml"]);

const COMMON_PRODUCT_FIELDS: ProductKindField[] = [
  { key: "additionalInfo", type: "textarea", scope: "product", maxLength: 5000 },
];

function isProductKind(value: unknown): value is ProductKind {
  return typeof value === "string" && (PRODUCT_KINDS as readonly string[]).includes(value);
}

export function assertProductKind(value: unknown): ProductKind {
  if (!isProductKind(value)) {
    throw new Error(`Unknown product kind: ${String(value)}`);
  }
  return value;
}

export function getKindDefinition(kind: ProductKind) {
  return PRODUCT_KIND_REGISTRY[kind];
}

function companionKeys(field: ProductKindField): string[] {
  if (!field.unit) return [];
  if (field.unit === "length") return [`${field.key}Unit`, `${field.key}Cm`];
  if (field.unit === "weight") return [`${field.key}Unit`, `${field.key}Grams`, `${field.key}Ml`];
  if (field.unit === "volume") return [`${field.key}Unit`, `${field.key}Ml`];
  return [`${field.key}Unit`];
}

function allowedKeys(fields: ProductKindField[]): Set<string> {
  const keys = new Set<string>();
  for (const field of fields) {
    keys.add(field.key);
    for (const companion of companionKeys(field)) keys.add(companion);
  }
  return keys;
}

function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function normalizeUnit(field: ProductKindField, value: number, unit: string, out: Record<string, unknown>) {
  if (field.unit === "length") {
    const normalizedUnit = LENGTH_UNITS.has(unit) ? unit : "cm";
    out[`${field.key}Unit`] = normalizedUnit;
    out[`${field.key}Cm`] = normalizedUnit === "inch" ? Math.round(value * 2.54 * 10) / 10 : value;
  } else if (field.unit === "weight") {
    const normalizedUnit = WEIGHT_UNITS.has(unit) ? unit : "kg";
    out[`${field.key}Unit`] = normalizedUnit;
    if (normalizedUnit === "kg") out[`${field.key}Grams`] = Math.round(value * 1000 * 10) / 10;
    if (normalizedUnit === "g") out[`${field.key}Grams`] = value;
    if (normalizedUnit === "L") out[`${field.key}Ml`] = Math.round(value * 1000 * 10) / 10;
    if (normalizedUnit === "ml") out[`${field.key}Ml`] = value;
  } else if (field.unit === "volume") {
    const normalizedUnit = unit === "ml" ? "ml" : unit === "L" ? "L" : "L";
    out[`${field.key}Unit`] = normalizedUnit;
    out[`${field.key}Ml`] = normalizedUnit === "L" ? Math.round(value * 1000 * 10) / 10 : value;
  } else if (field.unit === "pack") {
    const normalizedUnit = unit === "GRAMS" ? "GRAMS" : "SEEDS";
    out[`${field.key}Unit`] = normalizedUnit;
  }
}

function isVisible(field: ProductKindField, context: Record<string, unknown>): boolean {
  if (!field.when) return true;
  return context[field.when.field] === field.when.equals;
}

/**
 * Validates and normalizes the attributes for one scope. Unknown keys are
 * rejected, option values must come from the registry, numbers are bounded,
 * text is length-limited and length/weight/volume units get a normalized
 * companion key (cm, grams or millilitres) for display-independent storage.
 */
export function validateAttributes(
  kind: ProductKind,
  scope: "product" | "variant",
  input: unknown,
  context: Record<string, unknown>,
): AttributeValidationResult {
  const definition = PRODUCT_KIND_REGISTRY[kind];
  const fields = [
    ...definition.fields.filter((field) => field.scope === scope),
    ...(scope === "product" ? COMMON_PRODUCT_FIELDS : []),
  ];
  const allowed = allowedKeys(fields);
  const issues: AttributeIssue[] = [];
  const out: Record<string, unknown> = {};

  if (input === undefined || input === null) {
    return { value: out, issues };
  }
  if (typeof input !== "object" || Array.isArray(input)) {
    return {
      value: out,
      issues: [{ field: scope, code: "INVALID_TYPE", message: "Attributes must be an object" }],
    };
  }

  const raw = input as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      issues.push({
        field: key,
        code: "UNKNOWN_FIELD",
        message: `Field "${key}" is not valid for a ${kind} ${scope}`,
      });
    }
  }

  for (const field of fields) {
    if (!isVisible(field, context)) {
      if (raw[field.key] !== undefined) {
        issues.push({
          field: field.key,
          code: "UNKNOWN_FIELD",
          message: `Field "${field.key}" is not available for this product`,
        });
      }
      continue;
    }
    const value = raw[field.key];
    if (value === undefined || value === null || value === "") continue;

    switch (field.type) {
      case "number": {
        const numeric = coerceNumber(value);
        if (numeric === null) {
          issues.push({ field: field.key, code: "INVALID_TYPE", message: "Must be a number" });
          break;
        }
        if ((field.min !== undefined && numeric < field.min) || (field.max !== undefined && numeric > field.max)) {
          issues.push({
            field: field.key,
            code: "OUT_OF_RANGE",
            message: `Must be between ${field.min ?? 0} and ${field.max ?? "∞"}`,
          });
          break;
        }
        out[field.key] = numeric;
        if (field.unit) {
          const unit = typeof raw[`${field.key}Unit`] === "string" ? (raw[`${field.key}Unit`] as string) : "";
          normalizeUnit(field, numeric, unit, out);
        }
        break;
      }
      case "boolean": {
        if (typeof value !== "boolean") {
          issues.push({ field: field.key, code: "INVALID_TYPE", message: "Must be true or false" });
          break;
        }
        out[field.key] = value;
        break;
      }
      case "select": {
        if (typeof value !== "string" || !field.options?.includes(value)) {
          issues.push({
            field: field.key,
            code: "INVALID_OPTION",
            message: field.options?.length ? `Choose one of: ${field.options.join(", ")}` : "Invalid value",
          });
          break;
        }
        out[field.key] = value;
        break;
      }
      case "multiselect": {
        const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : null;
        if (!list || list.some((entry) => typeof entry !== "string" || !field.options?.includes(entry))) {
          issues.push({ field: field.key, code: "INVALID_OPTION", message: "Invalid option" });
          break;
        }
        out[field.key] = Array.from(new Set(list));
        break;
      }
      case "date": {
        if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
          issues.push({ field: field.key, code: "INVALID_TYPE", message: "Enter a valid date" });
          break;
        }
        out[field.key] = value;
        break;
      }
      default: {
        if (typeof value !== "string") {
          issues.push({ field: field.key, code: "INVALID_TYPE", message: "Must be text" });
          break;
        }
        const trimmed = value.trim();
        if (field.maxLength && trimmed.length > field.maxLength) {
          issues.push({ field: field.key, code: "TOO_LONG", message: `Maximum ${field.maxLength} characters` });
          break;
        }
        if (trimmed !== "") out[field.key] = trimmed;
      }
    }
  }

  return { value: out, issues };
}

/** Fields still missing before a product of this kind may be activated. */
export function missingRequiredAttributes(
  kind: ProductKind,
  scope: "product" | "variant",
  attributes: Record<string, unknown>,
  context: Record<string, unknown>,
): string[] {
  return PRODUCT_KIND_REGISTRY[kind].fields
    .filter((field) => field.scope === scope && field.required && isVisible(field, context))
    .filter((field) => {
      const value = attributes[field.key];
      return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
    })
    .map((field) => field.key);
}

/** Legacy product columns mirrored for PLANT so old filters and care UI work. */
export function derivePlantColumns(attributes: Record<string, unknown>) {
  const petSafe = attributes.petSafe;
  return {
    scientificName: typeof attributes.scientificName === "string" ? attributes.scientificName : undefined,
    lightRequirement: attributes.light as never,
    wateringFrequency: attributes.watering as never,
    careDifficulty: attributes.difficulty as never,
    careInstructions: typeof attributes.careInstructions === "string" ? attributes.careInstructions : undefined,
    isPetSafe: petSafe === "YES" ? true : petSafe === "NO" ? false : null,
  };
}
