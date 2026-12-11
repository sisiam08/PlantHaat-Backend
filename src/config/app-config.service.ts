import { Inject, Injectable } from "@nestjs/common";

import { buildAes256Keyring, type Aes256Keyring } from "../common/utils/crypto";
import { APP_CONFIG } from "./app-config.constants";
import type { AppConfig } from "./env.schema";

@Injectable()
export class AppConfigService {
  private readonly dataEncryption: Aes256Keyring;

  constructor(@Inject(APP_CONFIG) readonly values: AppConfig) {
    this.dataEncryption = buildAes256Keyring(
      values.DATA_ENCRYPTION_KEY,
      values.DATA_ENCRYPTION_PREVIOUS_KEYS,
    );
  }

  get dataEncryptionKeyring(): Aes256Keyring {
    return this.dataEncryption;
  }

  get isProduction(): boolean {
    return this.values.NODE_ENV === "production";
  }

  get isTest(): boolean {
    return this.values.NODE_ENV === "test";
  }

  get isDevelopment(): boolean {
    return this.values.NODE_ENV === "development";
  }
}
