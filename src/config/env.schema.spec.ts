import { envSchema } from "./env.schema";

const base = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  APP_URL: "https://planthaat.example.com",
  API_URL: "https://api.planthaat.example.com",
  CORS_ORIGINS: "https://planthaat.example.com",
  JWT_ACCESS_SECRET: "a".repeat(32),
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  COURIER_SECRET_ENC_KEY: Buffer.alloc(32, 7).toString("base64"),
  PUBLIC_API_BASE_URL: "https://api.planthaat.example.com",
  ADMIN_EMAIL: "owner@planthaat.example.com",
  ADMIN_PASSWORD: "Str0ngAdminPass1!",
};

function parsed(overrides: Record<string, string>) {
  return envSchema.safeParse({ ...base, ...overrides });
}

function productionBaseline(): Record<string, string> {
  return {
    ...base,
    NODE_ENV: "production",
    STORAGE_DRIVER: "cloudinary",
    CLOUDINARY_CLOUD_NAME: "demo",
    CLOUDINARY_API_KEY: "key",
    CLOUDINARY_API_SECRET: "secret",
    CLOUDINARY_FOLDER: "planthaat/prod",
    BFF_SHARED_SECRET: "b".repeat(32),
    MAIL_PROVIDER: "resend",
    RESEND_API_KEY: "re_test_key",
    MAIL_FROM_SUPPORT: "PlantHaat <support@planthaat.example.com>",
    MAIL_FROM_SELLERS: "PlantHaat <sellers@planthaat.example.com>",
    MAIL_REPLY_TO_SUPPORT: "support@planthaat.example.com",
    MAIL_REPLY_TO_SELLERS: "sellers@planthaat.example.com",
    REALTIME_PUBLIC_URL: "https://api.planthaat.example.com",
  };
}

describe("mail env validation", () => {
  it("defaults to the log provider in development and test", () => {
    for (const NODE_ENV of ["development", "test"] as const) {
      const result = parsed({ NODE_ENV });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.MAIL_PROVIDER).toBe("log");
        expect(result.data.RESEND_API_BASE_URL).toBe("https://api.resend.com");
        expect(result.data.MAIL_FROM_SUPPORT).toContain("support@planthaat.app");
        expect(result.data.MAIL_FROM_SELLERS).toContain("sellers@planthaat.app");
      }
    }
  });

  it("rejects log mode and missing Resend values in production", () => {
    const logMode = envSchema.safeParse({ ...productionBaseline(), MAIL_PROVIDER: "log" });
    expect(logMode.success).toBe(false);
    if (!logMode.success) {
      expect(logMode.error.issues.some((issue) => issue.path.includes("MAIL_PROVIDER"))).toBe(
        true,
      );
    }

    const missingProvider = envSchema.safeParse({
      ...productionBaseline(),
      MAIL_PROVIDER: undefined,
    });
    expect(missingProvider.success).toBe(false);
    if (!missingProvider.success) {
      expect(
        missingProvider.error.issues.some((issue) => issue.path.includes("MAIL_PROVIDER")),
      ).toBe(true);
    }

    const missingKey = envSchema.safeParse({ ...productionBaseline(), RESEND_API_KEY: "" });
    expect(missingKey.success).toBe(false);
    if (!missingKey.success) {
      expect(missingKey.error.issues.some((issue) => issue.path.includes("RESEND_API_KEY"))).toBe(
        true,
      );
    }

    for (const key of ["MAIL_FROM_SUPPORT", "MAIL_FROM_SELLERS"] as const) {
      const localFrom = envSchema.safeParse({
        ...productionBaseline(),
        [key]: "PlantHaat <no-reply@planthaat.local>",
      });
      expect(localFrom.success).toBe(false);
      if (!localFrom.success) {
        expect(localFrom.error.issues.some((issue) => issue.path.includes(key))).toBe(true);
      }

      const emptyFrom = envSchema.safeParse({ ...productionBaseline(), [key]: "" });
      expect(emptyFrom.success).toBe(false);
      if (!emptyFrom.success) {
        expect(emptyFrom.error.issues.some((issue) => issue.path.includes(key))).toBe(true);
      }
    }

    for (const key of ["MAIL_REPLY_TO_SUPPORT", "MAIL_REPLY_TO_SELLERS"] as const) {
      const missingReplyTo = envSchema.safeParse({ ...productionBaseline(), [key]: "" });
      expect(missingReplyTo.success).toBe(false);
      if (!missingReplyTo.success) {
        expect(missingReplyTo.error.issues.some((issue) => issue.path.includes(key))).toBe(true);
      }
    }
  });

  it("requires a Resend key whenever the provider is resend outside production", () => {
    const missingKey = parsed({ MAIL_PROVIDER: "resend" });
    expect(missingKey.success).toBe(false);
    if (!missingKey.success) {
      expect(missingKey.error.issues.some((issue) => issue.path.includes("RESEND_API_KEY"))).toBe(
        true,
      );
    }
  });
});

describe("storage env validation", () => {
  it("requires a strong JWT access secret with no random fallback", () => {
    const result = envSchema.safeParse({
      ...base,
      JWT_ACCESS_SECRET: undefined,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("JWT_ACCESS_SECRET"))).toBe(
        true,
      );
    }
  });

  it("rejects dev-looking production values", () => {
    const cases: Array<[string, Record<string, string>]> = [
      ["APP_URL", { APP_URL: "http://localhost:3000" }],
      ["CORS_ORIGINS", { CORS_ORIGINS: "https://localhost:3002" }],
      ["ADMIN_EMAIL", { ADMIN_EMAIL: "admin@teststack.local" }],
      ["ADMIN_PASSWORD", { ADMIN_PASSWORD: "TestAdmin123!" }],
      ["DATA_ENCRYPTION_KEY", { DATA_ENCRYPTION_KEY: "k" }],
      ["JWT_ACCESS_SECRET", { JWT_ACCESS_SECRET: "changeme" }],
      ["STEADFAST_BASE_URL", { STEADFAST_BASE_URL: "http://portal.packzy.com/api/v1" }],
      [
        "STEADFAST_QUOTE_URL",
        { STEADFAST_QUOTE_URL: "https://evil.example.com/pricing/quote" },
      ],
    ];
    for (const [path, override] of cases) {
      const result = envSchema.safeParse({ ...base, NODE_ENV: "production", ...override });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path.includes(path))).toBe(true);
      }
    }
  });

  it("accepts a fully public production baseline", () => {
    const result = envSchema.safeParse({
      ...base,
      NODE_ENV: "production",
      STORAGE_DRIVER: "cloudinary",
      CLOUDINARY_CLOUD_NAME: "demo",
      CLOUDINARY_API_KEY: "key",
      CLOUDINARY_API_SECRET: "secret",
      CLOUDINARY_FOLDER: "planthaat/prod",
      BFF_SHARED_SECRET: "b".repeat(32),
      MAIL_PROVIDER: "resend",
      RESEND_API_KEY: "re_test_key",
      MAIL_FROM_SUPPORT: "PlantHaat <support@planthaat.example.com>",
      MAIL_FROM_SELLERS: "PlantHaat <sellers@planthaat.example.com>",
      MAIL_REPLY_TO_SUPPORT: "support@planthaat.example.com",
      MAIL_REPLY_TO_SELLERS: "sellers@planthaat.example.com",
      REALTIME_PUBLIC_URL: "https://api.planthaat.example.com",
    });
    expect(result.success).toBe(true);
  });

  it("requires Resend in production and a key whenever Resend is selected", () => {
    const missingProvider = parsed({
      NODE_ENV: "production",
      STORAGE_DRIVER: "cloudinary",
      CLOUDINARY_CLOUD_NAME: "demo",
      CLOUDINARY_API_KEY: "key",
      CLOUDINARY_API_SECRET: "secret",
      CLOUDINARY_FOLDER: "planthaat/prod",
      BFF_SHARED_SECRET: "b".repeat(32),
    });
    expect(missingProvider.success).toBe(false);
    if (!missingProvider.success) {
      expect(missingProvider.error.issues.some((issue) => issue.path.includes("MAIL_PROVIDER"))).toBe(
        true,
      );
    }

    const missingKey = parsed({ MAIL_PROVIDER: "resend" });
    expect(missingKey.success).toBe(false);
    if (!missingKey.success) {
      expect(missingKey.error.issues.some((issue) => issue.path.includes("RESEND_API_KEY"))).toBe(
        true,
      );
    }
  });

  it("defaults to the auto driver", () => {
    const result = parsed({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.STORAGE_DRIVER).toBe("auto");
    }
  });

  it("refuses the local driver in production", () => {
    const result = parsed({
      NODE_ENV: "production",
      STORAGE_DRIVER: "local",
      BFF_SHARED_SECRET: "b".repeat(32),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("STORAGE_DRIVER"))).toBe(true);
    }
  });

  it("requires all Cloudinary keys when the driver is cloudinary", () => {
    const result = parsed({ STORAGE_DRIVER: "cloudinary", CLOUDINARY_CLOUD_NAME: "demo" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("CLOUDINARY_API_KEY");
      expect(paths).toContain("CLOUDINARY_API_SECRET");
    }
  });

  it("requires all keys when any partial Cloudinary key is set", () => {
    const result = parsed({ CLOUDINARY_API_SECRET: "secret" });
    expect(result.success).toBe(false);
  });

  it("accepts Cloudinary auto mode with full keys", () => {
    const result = parsed({
      CLOUDINARY_CLOUD_NAME: "demo",
      CLOUDINARY_API_KEY: "key",
      CLOUDINARY_API_SECRET: "secret",
    });
    expect(result.success).toBe(true);
  });

  it("requires an explicit production Cloudinary folder", () => {
    const baseProduction = {
      NODE_ENV: "production",
      STORAGE_DRIVER: "cloudinary",
      CLOUDINARY_CLOUD_NAME: "demo",
      CLOUDINARY_API_KEY: "key",
      CLOUDINARY_API_SECRET: "secret",
      BFF_SHARED_SECRET: "b".repeat(32),
      MAIL_PROVIDER: "resend",
      RESEND_API_KEY: "re_test_key",
      MAIL_FROM_SUPPORT: "PlantHaat <support@planthaat.example.com>",
      MAIL_FROM_SELLERS: "PlantHaat <sellers@planthaat.example.com>",
      MAIL_REPLY_TO_SUPPORT: "support@planthaat.example.com",
      MAIL_REPLY_TO_SELLERS: "sellers@planthaat.example.com",
      REALTIME_PUBLIC_URL: "https://api.planthaat.example.com",
    };
    const missing = parsed(baseProduction);
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues.some((issue) => issue.path.includes("CLOUDINARY_FOLDER"))).toBe(
        true,
      );
    }
    const wrong = parsed({ ...baseProduction, CLOUDINARY_FOLDER: "planthaat/dev" });
    expect(wrong.success).toBe(false);
    const good = parsed({ ...baseProduction, CLOUDINARY_FOLDER: "planthaat/prod" });
    expect(good.success).toBe(true);
  });
});

describe("realtime env validation", () => {
  it("keeps the localhost default in development and test", () => {
    for (const NODE_ENV of ["development", "test"] as const) {
      const result = parsed({ NODE_ENV });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.REALTIME_PUBLIC_URL).toBe("http://localhost:5000");
      }
    }
  });

  it("rejects local or non-https realtime origins in production", () => {
    const values = [
      "http://localhost:5000",
      "http://127.0.0.1:5000",
      "http://[::1]:5000",
      "https://localhost:5000",
      "http://planthaat.local",
      "http://backend.planthaat.example.com",
    ];
    for (const value of values) {
      const result = envSchema.safeParse({
        ...productionBaseline(),
        REALTIME_PUBLIC_URL: value,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(
          result.error.issues.some((issue) => issue.path.includes("REALTIME_PUBLIC_URL")),
        ).toBe(true);
      }
    }
  });

  it("accepts a public https realtime origin in production", () => {
    const result = envSchema.safeParse(productionBaseline());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.REALTIME_PUBLIC_URL).toBe("https://api.planthaat.example.com");
    }
  });
});

describe("data encryption env validation", () => {
  const validKey = Buffer.alloc(32, 3).toString("base64");
  const previousKey = Buffer.alloc(32, 4).toString("base64");

  it("accepts a valid primary key and previous-key map", () => {
    const result = parsed({
      DATA_ENCRYPTION_KEY: validKey,
      DATA_ENCRYPTION_PREVIOUS_KEYS: JSON.stringify({ v1: previousKey }),
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid base64", () => {
    const result = parsed({ DATA_ENCRYPTION_KEY: "!".repeat(44) });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("DATA_ENCRYPTION_KEY"))).toBe(
        true,
      );
    }
  });

  it("rejects a base64 key with the wrong decoded length", () => {
    const result = parsed({
      DATA_ENCRYPTION_KEY: Buffer.alloc(31, 1).toString("base64"),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("DATA_ENCRYPTION_KEY"))).toBe(
        true,
      );
    }
  });

  it("rejects a missing production key", () => {
    const result = envSchema.safeParse({
      ...productionBaseline(),
      DATA_ENCRYPTION_KEY: undefined,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("DATA_ENCRYPTION_KEY"))).toBe(
        true,
      );
    }
  });

  it("rejects malformed previous keys", () => {
    const result = parsed({
      DATA_ENCRYPTION_PREVIOUS_KEYS: JSON.stringify({ v1: "k".repeat(32) }),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) => issue.path.includes("DATA_ENCRYPTION_PREVIOUS_KEYS")),
      ).toBe(true);
    }
  });
});