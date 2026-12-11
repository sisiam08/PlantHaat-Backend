import { randomBytes } from "node:crypto";

import {
  buildAes256Keyring,
  decryptAesGcm,
  decryptAesGcmWithKeyring,
  encryptAesGcm,
  isValidAes256Base64Key,
  parseAes256PreviousKeys,
  randomToken,
  safeEqualHex,
  sha256Hex,
} from "./crypto";

describe("crypto", () => {
  const key = randomBytes(32).toString("base64");
  const previousKey = randomBytes(32).toString("base64");

  it("hashes deterministically with sha256", () => {
    expect(sha256Hex("hello")).toBe(sha256Hex("hello"));
    expect(sha256Hex("hello")).toHaveLength(64);
  });

  it("generates url-safe random tokens", () => {
    const token = randomToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token).not.toBe(randomToken());
  });

  it("round-trips AES-256-GCM encryption", () => {
    const plaintext = "01712345678";
    const payload = encryptAesGcm(plaintext, key);
    expect(payload).not.toContain(plaintext);
    expect(decryptAesGcm(payload, key)).toBe(plaintext);
  });

  it("compares hex digests in constant time", () => {
    const a = sha256Hex("value");
    expect(safeEqualHex(a, a)).toBe(true);
    expect(safeEqualHex(a, sha256Hex("other"))).toBe(false);
  });

  it("validates base64 AES-256 keys", () => {
    expect(isValidAes256Base64Key(key)).toBe(true);
    expect(isValidAes256Base64Key(key.replace(/=$/, ""))).toBe(true);
    expect(isValidAes256Base64Key("k".repeat(32))).toBe(false);
    expect(isValidAes256Base64Key(randomBytes(31).toString("base64"))).toBe(false);
    expect(isValidAes256Base64Key("!".repeat(44))).toBe(false);
  });

  it("decrypts with a previous key while encrypting with the primary", () => {
    const previousCiphertext = encryptAesGcm("legacy-value", previousKey);
    const keyring = buildAes256Keyring(key, JSON.stringify({ v1: previousKey }));

    expect(decryptAesGcmWithKeyring(previousCiphertext, keyring)).toBe("legacy-value");
    expect(encryptAesGcm("new-value", keyring.primary)).not.toBe(previousCiphertext);
  });

  it("rejects malformed previous key maps", () => {
    expect(() => parseAes256PreviousKeys('["not-an-object"]')).toThrow(/JSON object/);
    expect(() => parseAes256PreviousKeys(JSON.stringify({ v1: "k".repeat(32) }))).toThrow(/base64/);
    expect(() => buildAes256Keyring("k".repeat(32))).toThrow(/base64/);
  });
});
