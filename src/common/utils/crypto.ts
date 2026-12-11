import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const ENCRYPTION_KEY_LENGTH = 32;
const BASE64_KEY_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_KEY_UNPADDED_LENGTH = 43;

export interface Aes256Keyring {
  readonly primary: string;
  readonly keys: readonly string[];
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function randomToken(byteLength = 32): string {
  return randomBytes(byteLength).toString("base64url");
}

export function randomChars(length: number, alphabet: string): string {
  if (alphabet.length === 0) {
    throw new Error("randomChars requires a non-empty alphabet");
  }
  const bytes = randomBytes(length);
  let result = "";
  for (let index = 0; index < length; index += 1) {
    result += alphabet[bytes[index] % alphabet.length];
  }
  return result;
}

export function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export function safeEqualHex(leftHex: string, rightHex: string): boolean {
  const leftBuffer = Buffer.from(leftHex, "hex");
  const rightBuffer = Buffer.from(rightHex, "hex");
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export function isValidAes256Base64Key(value: string): boolean {
  const unpadded = value.replace(/=+$/, "");
  if (
    !BASE64_KEY_PATTERN.test(value) ||
    unpadded.length !== BASE64_KEY_UNPADDED_LENGTH ||
    (value.length !== unpadded.length && value.length !== unpadded.length + 1) ||
    (value.length > unpadded.length && !value.endsWith("="))
  ) {
    return false;
  }
  return Buffer.from(value, "base64").length === ENCRYPTION_KEY_LENGTH;
}

export function parseAes256PreviousKeys(raw: string | undefined): string[] {
  if (!raw?.trim()) {
    return [];
  }
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Previous encryption keys must be a JSON object");
  }
  const keys: string[] = [];
  for (const [id, value] of Object.entries(parsed)) {
    if (!id || typeof value !== "string" || !isValidAes256Base64Key(value)) {
      throw new Error(`Previous encryption key "${id}" must be base64 for exactly 32 bytes`);
    }
    keys.push(value);
  }
  return [...new Set(keys)];
}

export function buildAes256Keyring(primary: string, previousKeysRaw?: string): Aes256Keyring {
  if (!isValidAes256Base64Key(primary)) {
    throw new Error("Primary encryption key must be base64 for exactly 32 bytes");
  }
  return {
    primary,
    keys: [primary, ...parseAes256PreviousKeys(previousKeysRaw)],
  };
}

export function decryptAesGcmWithKeyring(payload: string, keyring: Aes256Keyring): string {
  for (const key of keyring.keys) {
    try {
      return decryptAesGcm(payload, key);
    } catch {
      // Try the next explicitly configured key.
    }
  }
  throw new Error("Unable to decrypt data with the configured encryption keys");
}

export function encryptAesGcm(plaintext: string, base64Key: string): string {
  const key = decodeEncryptionKey(base64Key);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]).toString("base64");
}

export function decryptAesGcm(payload: string, base64Key: string): string {
  const key = decodeEncryptionKey(base64Key);
  const data = Buffer.from(payload, "base64");
  const iv = data.subarray(0, IV_LENGTH);
  const authTag = data.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = data.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

function decodeEncryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== ENCRYPTION_KEY_LENGTH) {
    throw new Error(
      `DATA_ENCRYPTION_KEY must decode to ${ENCRYPTION_KEY_LENGTH} bytes (got ${key.length})`,
    );
  }
  return key;
}
