import { Injectable, Logger } from "@nestjs/common";

import { AppConfigService } from "../../config/app-config.service";

export type MailAudience = "support" | "sellers";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailIdentity {
  from: string;
  replyTo?: string;
}

export interface MailProvider {
  send(message: MailMessage, identity: MailIdentity): Promise<void>;
}

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const DELIVERY_TIMEOUT_MS = 10_000;

export class MailDeliveryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "MailDeliveryError";
  }
}

/** Minimal Resend REST client. Secrets and response bodies are never logged. */
export class ResendMailProvider implements MailProvider {
  constructor(
    private readonly options: {
      apiKey: string;
      endpoint?: string;
      timeoutMs?: number;
    },
  ) {}

  async send(message: MailMessage, identity: MailIdentity): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      this.options.timeoutMs ?? DELIVERY_TIMEOUT_MS,
    );
    try {
      const response = await fetch(this.options.endpoint ?? RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: identity.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
          ...(identity.replyTo ? { reply_to: identity.replyTo } : {}),
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new MailDeliveryError(response.status, `Resend returned ${response.status}`);
      }
    } catch (error) {
      if (error instanceof MailDeliveryError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new MailDeliveryError(0, "Resend request timed out");
      }
      throw new MailDeliveryError(0, "Resend request failed");
    } finally {
      clearTimeout(timeout);
    }
  }
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly provider: MailProvider | null;
  private readonly identities: Record<MailAudience, MailIdentity>;

  constructor(private readonly config: AppConfigService) {
    const values = config.values;
    this.identities = {
      support: {
        from: values.MAIL_FROM_SUPPORT ?? "PlantHaat <support@planthaat.local>",
        replyTo: values.MAIL_REPLY_TO_SUPPORT,
      },
      sellers: {
        from: values.MAIL_FROM_SELLERS ?? "PlantHaat <sellers@planthaat.local>",
        replyTo: values.MAIL_REPLY_TO_SELLERS,
      },
    };
    this.provider =
      values.MAIL_PROVIDER === "resend" && values.RESEND_API_KEY
        ? new ResendMailProvider({
            apiKey: values.RESEND_API_KEY,
            endpoint: `${(values.RESEND_API_BASE_URL ?? "https://api.resend.com").replace(/\/+$/, "")}/emails`,
          })
        : null;
  }

  /** Fire-and-forget: mail failures must never fail the main request. */
  queue(message: MailMessage, audience: MailAudience = "support"): void {
    void this.sendNow(message, audience).then((sent) => {
      if (!sent) {
        this.logger.error(`Failed to send email to ${message.to}`);
      }
    });
  }

  /** Await a delivery and report whether it succeeded. Never throws. */
  async sendNow(message: MailMessage, audience: MailAudience = "support"): Promise<boolean> {
    if (!this.provider) {
      this.logger.log(
        `[mail:log:${audience}] to=${message.to} subject="${message.subject}"\n${message.text}`,
      );
      return true;
    }
    try {
      await this.provider.send(message, this.identities[audience]);
      return true;
    } catch (error) {
      const status = error instanceof MailDeliveryError ? error.status : 0;
      this.logger.error(
        `Mail delivery failed for ${message.to} via ${this.config.values.MAIL_PROVIDER} (status=${status})`,
      );
      return false;
    }
  }
}
