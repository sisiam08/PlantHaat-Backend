import {
  APPROVED_PRODUCTION_HOST,
  isProductionDatabaseTarget,
  requireNonProductionSeedTarget,
} from "./seed-target";

const originalNodeEnv = process.env.NODE_ENV;
const originalDatabaseUrl = process.env["DATABASE_URL"];

beforeEach(() => {
  delete process.env.NODE_ENV;
  process.env["DATABASE_URL"] = "postgresql://u:p@localhost:5432/localdev";
});

afterEach(() => {
  if (originalNodeEnv === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = originalNodeEnv;
  }
  if (originalDatabaseUrl === undefined) {
    delete process.env["DATABASE_URL"];
  } else {
    process.env["DATABASE_URL"] = originalDatabaseUrl;
  }
});

describe("seed database target checks", () => {
  it("identifies the approved production host/database pair", () => {
    expect(
      isProductionDatabaseTarget({ hostname: APPROVED_PRODUCTION_HOST, database: "neondb" }),
    ).toBe(true);
    expect(
      isProductionDatabaseTarget({ hostname: APPROVED_PRODUCTION_HOST, database: "planthaat_test" }),
    ).toBe(false);
    expect(
      isProductionDatabaseTarget({ hostname: "localhost", database: "neondb" }),
    ).toBe(false);
  });

  it("refuses development/demo seeds against production even outside NODE_ENV=production", () => {
    process.env["DATABASE_URL"] = `postgresql://u:p@${APPROVED_PRODUCTION_HOST}:5432/neondb?sslmode=require`;

    expect(() => requireNonProductionSeedTarget("the demo seed")).toThrow(
      /production database/i,
    );
  });

  it("refuses seeds with NODE_ENV=production even on a local database", () => {
    process.env.NODE_ENV = "production";

    expect(() => requireNonProductionSeedTarget("the demo seed")).toThrow(
      /NODE_ENV=production/,
    );
  });

  it("allows local development and isolated test databases", () => {
    expect(requireNonProductionSeedTarget("local seed")).toEqual({
      hostname: "localhost",
      database: "localdev",
    });

    process.env["DATABASE_URL"] = `postgresql://u:p@${APPROVED_PRODUCTION_HOST}:5432/planthaat_test?sslmode=require`;
    expect(requireNonProductionSeedTarget("test seed")).toEqual({
      hostname: APPROVED_PRODUCTION_HOST,
      database: "planthaat_test",
    });
  });
});
