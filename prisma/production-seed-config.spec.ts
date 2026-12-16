import {
  assertProductionBootstrapTarget,
  readProductionBootstrapConfig,
} from "./production-seed-config";
import { APPROVED_PRODUCTION_HOST } from "./seed-target";

const PRODUCTION_URL = `postgresql://u:p@${APPROVED_PRODUCTION_HOST}:5432/neondb?sslmode=require`;

function validEnv(): NodeJS.ProcessEnv {
  return {
    ADMIN_EMAIL: "owner@planthaat.app",
    ADMIN_PASSWORD: "Str0ngProdPass1!",
    ADMIN_NAME: "Owner",
    ALLOW_PRODUCTION_DB_WRITE: "YES_I_UNDERSTAND",
    DATABASE_URL: PRODUCTION_URL,
  };
}

describe("production bootstrap configuration", () => {
  it("accepts a valid production admin and target", () => {
    const env = validEnv();

    expect(readProductionBootstrapConfig(env)).toEqual({
      admin: {
        email: "owner@planthaat.app",
        password: "Str0ngProdPass1!",
        name: "Owner",
      },
    });
    expect(() => assertProductionBootstrapTarget(env)).not.toThrow();
  });

  it("rejects weak/placeholder production admin credentials without echoing them", () => {
    const env = validEnv();
    env.ADMIN_EMAIL = "admin@example.com";
    expect(() => readProductionBootstrapConfig(env)).toThrow(/ADMIN_EMAIL/);

    env.ADMIN_EMAIL = "owner@planthaat.app";
    env.ADMIN_PASSWORD = "TestAdmin123!";
    const error = (() => {
      try {
        readProductionBootstrapConfig(env);
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/ADMIN_PASSWORD/);
    expect((error as Error).message).not.toContain("TestAdmin123!");
  });

  it("requires the explicit override and approved production target", () => {
    const env = validEnv();
    delete env.ALLOW_PRODUCTION_DB_WRITE;
    expect(() => assertProductionBootstrapTarget(env)).toThrow(
      /ALLOW_PRODUCTION_DB_WRITE/,
    );

    const wrongTarget = validEnv();
    wrongTarget.DATABASE_URL = PRODUCTION_URL.replace("/neondb", "/planthaat_test");
    expect(() => assertProductionBootstrapTarget(wrongTarget)).toThrow(
      /not the approved production database/,
    );
  });
});
