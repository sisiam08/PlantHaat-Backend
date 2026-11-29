import { describe, expect, it } from "@jest/globals";

import { encryptAesGcm } from "../../common/utils/crypto";
import type { AppConfigService } from "../../config/app-config.service";
import { CourierCryptoService } from "./courier-crypto.service";

function config(previous?: Record<string, string>): AppConfigService {
  return {
    values: {
      COURIER_SECRET_ENC_KEY: Buffer.alloc(32, 1).toString("base64"),
      COURIER_SECRET_ENC_KEY_ID: "v2",
      COURIER_SECRET_ENC_PREVIOUS_KEYS: previous ? JSON.stringify(previous) : undefined,
    },
  } as unknown as AppConfigService;
}

describe("CourierCryptoService key ring", () => {
  it("decrypts data encrypted with a previous key by key id", () => {
    const previous = Buffer.alloc(32, 2).toString("base64");
    const service = new CourierCryptoService(config({ v1: previous }));
    const ciphertext = encryptAesGcm("secret-value", previous);
    expect(service.decrypt(ciphertext, "v1")).toBe("secret-value");
    expect(service.keyId).toBe("v2");
  });

  it("hashes values without storing the plaintext", () => {
    const service = new CourierCryptoService(config());
    const digest = service.digest("01712345678");
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toContain("01712345678");
  });
});
