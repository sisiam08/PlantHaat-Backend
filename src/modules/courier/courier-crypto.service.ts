import { Injectable } from "@nestjs/common";
import { createHmac } from "node:crypto";

import {
  decryptAesGcm,
  encryptAesGcm,
  randomChars,
  randomToken,
} from "../../common/utils/crypto";
import { AppConfigService } from "../../config/app-config.service";

const WEBHOOK_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_=";

@Injectable()
export class CourierCryptoService {
  private readonly keys = new Map<string, string>();

  constructor(private readonly config: AppConfigService) {
    this.keys.set(
      config.values.COURIER_SECRET_ENC_KEY_ID,
      config.values.COURIER_SECRET_ENC_KEY,
    );
    const previous = config.values.COURIER_SECRET_ENC_PREVIOUS_KEYS;
    if (previous) {
      const parsed = JSON.parse(previous) as Record<string, string>;
      for (const [id, key] of Object.entries(parsed)) {
        if (!this.keys.has(id)) this.keys.set(id, key);
      }
    }
  }

  get keyId(): string {
    return this.config.values.COURIER_SECRET_ENC_KEY_ID;
  }

  encrypt(value: string): string {
    return encryptAesGcm(value, this.config.values.COURIER_SECRET_ENC_KEY);
  }

  decrypt(value: string, keyId?: string | null): string {
    const id = keyId || this.keyId;
    const key = this.keys.get(id) ?? this.config.values.COURIER_SECRET_ENC_KEY;
    return decryptAesGcm(value, key);
  }

  digest(value: string): string {
    return createHmac("sha256", this.config.values.COURIER_SECRET_ENC_KEY)
      .update(value)
      .digest("hex");
  }

  mask(value: string | null | undefined): string | null {
    if (!value) return null;
    const visible = value.slice(-4);
    return `\u2022\u2022\u2022\u2022${visible}`;
  }

  newWebhookPublicId(): string {
    return randomToken(24);
  }

  newWebhookToken(): string {
    return randomChars(48, WEBHOOK_ALPHABET);
  }
}
