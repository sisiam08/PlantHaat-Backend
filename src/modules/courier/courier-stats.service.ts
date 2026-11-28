import { Injectable, Logger } from "@nestjs/common";

import { CourierConnectionService } from "./courier-connection.service";
import { SteadfastCourierClient } from "./steadfast-courier.client";

export interface CourierStats {
  totalCount: number;
  totalCod: number;
  successRate: number;
  cancelRate: number;
  deliveredCount: number;
  partialCount: number;
  cancelledCount: number;
  pendingCount: number;
}

interface CacheEntry {
  fetchedAt: number;
  stats: CourierStats;
}

const CACHE_MS = 10 * 60_000;

@Injectable()
export class CourierStatsService {
  private readonly logger = new Logger(CourierStatsService.name);
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Set<string>();

  constructor(
    private readonly connections: CourierConnectionService,
    private readonly client: SteadfastCourierClient,
  ) {}

  forShop(shopId: string) {
    const entry = this.cache.get(shopId);
    const fresh = entry && Date.now() - entry.fetchedAt < CACHE_MS;
    if (!fresh) {
      void this.refresh(shopId);
    }
    return {
      available: Boolean(entry),
      stale: Boolean(entry && !fresh),
      fetchedAt: entry ? new Date(entry.fetchedAt).toISOString() : null,
      stats: entry?.stats ?? null,
    };
  }

  peek(shopId: string) {
    const entry = this.cache.get(shopId);
    if (!entry || Date.now() - entry.fetchedAt >= CACHE_MS) {
      void this.refresh(shopId);
    }
    return {
      available: Boolean(entry),
      stale: Boolean(entry && Date.now() - entry.fetchedAt >= CACHE_MS),
      fetchedAt: entry ? new Date(entry.fetchedAt).toISOString() : null,
      stats: entry?.stats ?? null,
    };
  }

  async refresh(shopId: string): Promise<void> {
    if (this.inflight.has(shopId)) return;
    this.inflight.add(shopId);
    try {
      const connection = await this.connections.activeForShop(shopId);
      if (!connection) return;
      const today = dhakaDate();
      const from = new Date(Date.now() - 29 * 86_400_000);
      const raw = await this.client.getStats(
        connection.credentials,
        dhakaDate(from),
        today,
      );
      const stats = parseStats(raw);
      if (stats) {
        this.cache.set(shopId, { fetchedAt: Date.now(), stats });
      }
    } catch (error) {
      this.logger.debug(
        `Steadfast stats unavailable for ${shopId}: ${
          error instanceof Error ? error.message : "unknown"
        }`,
      );
    } finally {
      this.inflight.delete(shopId);
    }
  }
}

function parseStats(raw: Record<string, unknown>): CourierStats | null {
  const total = asObject(raw.total);
  if (!total) return null;
  return {
    totalCount: numberOrZero(total.count),
    totalCod: numberOrZero(total.cod_amount),
    successRate: numberOrZero(raw.success_rate),
    cancelRate: numberOrZero(raw.cancel_rate),
    deliveredCount: numberOrZero(asObject(raw.delivered)?.count),
    partialCount: numberOrZero(asObject(raw.partial)?.count),
    cancelledCount: numberOrZero(asObject(raw.cancelled)?.count),
    pendingCount: numberOrZero(asObject(raw.pending)?.count),
  };
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function numberOrZero(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function dhakaDate(value = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}


