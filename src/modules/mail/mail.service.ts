import { Injectable, Logger } from "@nestjs/common";

import { AppConfigService } from "../../config/app-config.service";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailProvider {
  send(message: MailMessage): Promise<void>;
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
      from: string;
      replyTo?: string;
      endpoint?: string;
      timeoutMs?: number;
    },
  ) {}

  async send(message: MailMessage): Promise<void> {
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
          from: this.options.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
          ...(this.options.replyTo ? { reply_to: this.options.replyTo } : {}),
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

  constructor(private readonly config: AppConfigService) {
    const values = config.values;
    this.provider =
      values.MAIL_PROVIDER === "resend" && values.RESEND_API_KEY
        ? new ResendMailProvider({
            apiKey: values.RESEND_API_KEY,
            from: values.MAIL_FROM,
            replyTo: values.MAIL_REPLY_TO,
            endpoint: `${(values.RESEND_API_BASE_URL ?? "https://api.resend.com").replace(/\/+$/, "")}/emails`,
          })
        : null;
  }

  /** Fire-and-forget: mail failures must never fail the main request. */
  queue(message: MailMessage): void {
    void this.sendNow(message).then((sent) => {
      if (!sent) {
        this.logger.error(`Failed to send email to ${message.to}`);
      }
    });
  }

  /** Await a delivery and report whether it succeeded. Never throws. */
  async sendNow(message: MailMessage): Promise<boolean> {
    if (!this.provider) {
      this.logger.log(`[mail:log] to=${message.to} subject="${message.subject}"\n${message.text}`);
      return true;
    }
    try {
      await this.provider.send(message);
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
