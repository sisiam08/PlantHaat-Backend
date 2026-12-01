import {
  PRODUCT_KINDS,
  PRODUCT_KIND_REGISTRY,
} from "./product-kind.types";
import {
  missingRequiredAttributes,
  validateAttributes,
} from "./product-kind.validation";

describe("product-kind registry", () => {
  it("defines every kind with unique field keys", () => {
    for (const kind of PRODUCT_KINDS) {
      const definition = PRODUCT_KIND_REGISTRY[kind];
      expect(definition.kind).toBe(kind);
      const keys = definition.fields.map((field) => `${field.scope}:${field.key}`);
      expect(new Set(keys).size).toBe(keys.length);
      for (const field of definition.fields) {
        expect(field.scope === "product" || field.scope === "variant").toBe(true);
        if (field.type === "select" || field.type === "multiselect") {
          expect(field.options?.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("shows care fields only for plants", () => {
    expect(PRODUCT_KIND_REGISTRY.PLANT.careGuide).toBe(true);
    for (const kind of PRODUCT_KINDS.filter((entry) => entry !== "PLANT")) {
      expect(PRODUCT_KIND_REGISTRY[kind].careGuide).toBe(false);
      const careKeys = PRODUCT_KIND_REGISTRY[kind].fields.map((field) => field.key);
      expect(careKeys).not.toContain("light");
      expect(careKeys).not.toContain("watering");
      expect(careKeys).not.toContain("careInstructions");
    }
  });
});

describe("validateAttributes", () => {
  it("accepts a valid plant and mirrors legacy values", () => {
    const { value, issues } = validateAttributes("PLANT", "product", {
      plantType: "FOLIAGE",
      light: "BRIGHT_INDIRECT",
      watering: "WEEKLY",
      difficulty: "EASY",
      careInstructions: "Water when dry.",
      petSafe: "YES",
      soldWithPot: false,
      variety: "Monstera",
    }, {});
    expect(issues).toEqual([]);
    expect(value).toMatchObject({
      plantType: "FOLIAGE",
      light: "BRIGHT_INDIRECT",
      soldWithPot: false,
    });
  });

  it("rejects unknown keys and fields from another kind", () => {
    const { issues } = validateAttributes("CONTAINER", "product", {
      shape: "ROUND",
      light: "FULL_SUN",
    }, {});
    expect(issues.map((issue) => issue.field)).toEqual(expect.arrayContaining(["light"]));
    expect(issues.every((issue) => issue.code === "UNKNOWN_FIELD")).toBe(true);
  });

  it("rejects invalid option values and out-of-range numbers", () => {
    const container = validateAttributes("CONTAINER", "product", {
      containerType: "POT",
      shape: "ROUND",
      drainageHoles: true,
      saucerIncluded: false,
    }, {});
    expect(container.issues).toEqual([]);

    const bad = validateAttributes("CONTAINER", "product", {
      containerType: "SPACESHIP",
      shape: "ROUND",
    }, {});
    expect(bad.issues.some((issue) => issue.code === "INVALID_OPTION")).toBe(true);

    const range = validateAttributes("SEED", "variant", { packSize: -1 }, {});
    expect(range.issues.some((issue) => issue.code === "OUT_OF_RANGE")).toBe(true);
  });

  it("requires pot fields only when the plant is sold with a pot", () => {
    const withoutPot = validateAttributes("PLANT", "variant", {
      potMaterial: "CLAY_TERRACOTTA",
    }, { soldWithPot: false });
    expect(withoutPot.issues.some((issue) => issue.field === "potMaterial")).toBe(true);

    const withPot = validateAttributes("PLANT", "variant", {
      potMaterial: "CLAY_TERRACOTTA",
      potColour: "Terracotta",
      potSize: 6,
      potSizeUnit: "inch",
    }, { soldWithPot: true });
    expect(withPot.issues).toEqual([]);
    expect(withPot.value.potSizeCm).toBe(15.2);
    expect(withPot.value.potSizeUnit).toBe("inch");
  });

  it("normalizes length, weight and volume units", () => {
    const length = validateAttributes("PLANT", "variant", {
      height: 12,
      heightUnit: "inch",
    }, {});
    expect(length.value.heightCm).toBe(30.5);

    const weight = validateAttributes("SOIL", "variant", {
      netWeight: 2,
      netWeightUnit: "kg",
    }, {});
    expect(weight.value.netWeightGrams).toBe(2000);

    const volume = validateAttributes("FERTILIZER", "variant", {
      netWeight: 1.5,
      netWeightUnit: "L",
    }, {});
    expect(volume.value.netWeightMl).toBe(1500);
  });

  it("reports required fields only for the requested scope", () => {
    expect(missingRequiredAttributes("PLANT", "product", {}, {})).toEqual(
      expect.arrayContaining(["plantType", "light", "watering", "difficulty", "careInstructions", "petSafe", "soldWithPot"]),
    );
    expect(missingRequiredAttributes("PLANT", "product", { soldWithPot: false }, { soldWithPot: false })).not.toContain("potMaterial");
    expect(missingRequiredAttributes("CONTAINER", "variant", { material: "PLASTIC" }, {})).toEqual(["colour"]);
  });
});
