import { Injectable } from "@nestjs/common";

import { assertSafeOutboundUrl } from "../../common/utils/outbound-url";
import { AppConfigService } from "../../config/app-config.service";

export interface SteadfastCredentials {
  apiKey: string;
  secretKey: string;
}

export type SteadfastErrorKind = "HTTP" | "NETWORK" | "TIMEOUT" | "INVALID_RESPONSE";

export class SteadfastError extends Error {
  constructor(
    message: string,
    readonly kind: SteadfastErrorKind,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "SteadfastError";
  }
}

export interface SteadfastBookingEntry {
  invoice?: string;
  consignment_id?: number | null;
  tracking_code?: string | null;
  tracking_link?: string | null;
  status?: string | null;
  error?: string[] | string | null;
}

@Injectable()
export class SteadfastCourierClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly allowedHosts: string[];
  private readonly allowLocal: boolean;

  constructor(config: AppConfigService) {
    this.baseUrl = config.values.STEADFAST_BASE_URL.replace(/\/+$/, "");
    this.timeoutMs = config.values.STEADFAST_HTTP_TIMEOUT_MS;
    this.allowedHosts = config.values.STEADFAST_ALLOWED_HOSTS;
    this.allowLocal = config.isDevelopment || config.isTest;
  }

  async getBalance(credentials: SteadfastCredentials): Promise<Record<string, unknown>> {
    return this.get(credentials, "/get_balance");
  }

  async getStats(
    credentials: SteadfastCredentials,
    from: string,
    to: string,
  ): Promise<Record<string, unknown>> {
    return this.get(
      credentials,
      `/stats?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
  }

  async createBulkOrderExtended(
    credentials: SteadfastCredentials,
    payload: Record<string, unknown>,
  ): Promise<{ data?: SteadfastBookingEntry[]; [key: string]: unknown }> {
    return this.post(credentials, "/create_order/bulk-order/extended", {
      data: [payload],
    });
  }

  async createReturnRequest(
    credentials: SteadfastCredentials,
    payload: { consignment_id?: number | string; invoice?: string; reason: string },
  ): Promise<Record<string, unknown>> {
    return this.post(credentials, "/create_return_request", payload);
  }

  async listPayments(
    credentials: SteadfastCredentials,
    page: number,
  ): Promise<Record<string, unknown>> {
    return this.get(
      credentials,
      `/payments?sort=desc&page=${encodeURIComponent(String(page))}`,
    );
  }

  async getPayment(
    credentials: SteadfastCredentials,
    paymentId: string,
  ): Promise<Record<string, unknown>> {
    return this.get(credentials, `/payments/${encodeURIComponent(paymentId)}`);
  }

  async statusByCid(
    credentials: SteadfastCredentials,
    consignmentId: string | number,
  ): Promise<Record<string, unknown>> {
    return this.get(credentials, `/status_by_cid/${encodeURIComponent(String(consignmentId))}`);
  }

  async statusWithReturnByCid(
    credentials: SteadfastCredentials,
    consignmentId: string | number,
  ): Promise<Record<string, unknown>> {
    return this.get(
      credentials,
      `/status_with_return_status_by_cid/${encodeURIComponent(String(consignmentId))}`,
    );
  }

  async trackingsByInvoice(
    credentials: SteadfastCredentials,
    invoice: string,
  ): Promise<Record<string, unknown>> {
    return this.get(
      credentials,
      `/trackings_by_invoice/${encodeURIComponent(invoice)}`,
    );
  }

  async statusByInvoice(
    credentials: SteadfastCredentials,
    invoice: string,
  ): Promise<Record<string, unknown>> {
    return this.get(credentials, `/status_by_invoice/${encodeURIComponent(invoice)}`);
  }

  private async get(
    credentials: SteadfastCredentials,
    path: string,
  ): Promise<Record<string, unknown>> {
    return this.request(credentials, path, { method: "GET" });
  }

  private async post(
    credentials: SteadfastCredentials,
    path: string,
    body: unknown,
  ): Promise<Record<string, unknown>> {
    return this.request(credentials, path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  private async request(
    credentials: SteadfastCredentials,
    path: string,
    init: RequestInit,
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      await assertSafeOutboundUrl({
        url: `${this.baseUrl}${path}`,
        allowedHosts: this.allowedHosts,
        allowLocal: this.allowLocal,
      });
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        redirect: "error",
        headers: {
          "api-key": credentials.apiKey,
          "Secret-Key": credentials.secretKey,
          Accept: "application/json",
          "User-Agent": "PlantHaat/1.0",
          ...(init.headers ?? {}),
        },
        signal: controller.signal,
      });
      const text = await response.text();
      let body: unknown = null;
      if (text.length > 0) {
        try {
          body = JSON.parse(text);
        } catch {
          throw new SteadfastError(
            "Steadfast returned invalid JSON",
            "INVALID_RESPONSE",
            response.status,
          );
        }
      }
      if (!response.ok) {
        throw new SteadfastError(
          `Steadfast returned HTTP ${response.status}`,
          "HTTP",
          response.status,
          body,
        );
      }
      return (body ?? {}) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof SteadfastError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new SteadfastError("Steadfast request timed out", "TIMEOUT");
      }
      throw new SteadfastError(
        "Steadfast request failed",
        "NETWORK",
        undefined,
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
