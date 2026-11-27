import { Injectable } from "@nestjs/common";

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
  constructor(private readonly config: AppConfigService) {}

  get keyId(): string {
    return this.config.values.COURIER_SECRET_ENC_KEY_ID;
  }

  encrypt(value: string): string {
    return encryptAesGcm(value, this.config.values.COURIER_SECRET_ENC_KEY);
  }

  decrypt(value: string): string {
    return decryptAesGcm(value, this.config.values.COURIER_SECRET_ENC_KEY);
  }

  mask(value: string | null | undefined): string | null {
    if (!value) return null;
    const visible = value.slice(-4);
    return `••••${visible}`;
  }

  newWebhookPublicId(): string {
    return randomToken(24);
  }

  newWebhookToken(): string {
    return randomChars(48, WEBHOOK_ALPHABET);
  }
}
