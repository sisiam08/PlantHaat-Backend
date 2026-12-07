import { jest } from "@jest/globals";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

import type { AppConfigService } from "../../config/app-config.service";
import { Prisma } from "../../generated/prisma/client";
import {
  SteadfastCircuitOpenError,
  SteadfastQuoteClient,
  SteadfastRateLimitedError,
  SteadfastRequestError,
} from "./steadfast-quote.client";

const dec = (value: number) => new Prisma.Decimal(value);

function client(): SteadfastQuoteClient {
  return new SteadfastQuoteClient({
    isTest: true,
    isDevelopment: false,
    values: {
      MAIL_FROM_SUPPORT: "PlantHaat <support@example.test>",
      STEADFAST_QUOTE_URL: "http://127.0.0.1/pricing/quote",
      STEADFAST_ALLOWED_HOSTS: ["portal.packzy.com"],
    },
  } as unknown as AppConfigService);
}

async function redirectPair() {
  const stolen: { path: string; headers: IncomingHttpHeaders }[] = [];
  const target = createServer((request, res) => {
    stolen.push({ path: request.url ?? "/", headers: request.headers });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ available: false }));
  });
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  const targetPort = (target.address() as AddressInfo).port;
  const upstream = createServer((_request, res) => {
    res.writeHead(302, { Location: `http://localhost:${targetPort}/steal` });
    res.end();
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = (upstream.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${upstreamPort}/pricing/quote`,
    stolen,
    close: async () => {
      await Promise.all([
        new Promise<void>((resolve) => upstream.close(() => resolve())),
        new Promise<void>((resolve) => target.close(() => resolve())),
      ]);
    },
  };
}

function response(options: {
  status?: number;
  ok?: boolean;
  body?: unknown;
  retryAfter?: string | null;
}): Response {
  return {
    status: options.status ?? 200,
    ok: options.ok ?? true,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "retry-after" ? (options.retryAfter ?? null) : null,
    },
    json: async () => options.body,
  } as unknown as Response;
}

describe("SteadfastQuoteClient", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("uses options.home when it differs from charge", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(
      response({
        body: {
          charge: 70,
          available: true,
          lane: "inside_dhaka",
          options: { home: 65 },
        },
      }),
    );
    const quote = await client().fetch(1, 1, dec(0.5));
    expect(quote.charge?.toString()).toBe("65");
    expect(quote.available).toBe(true);
  });

  it("rejects with a rate-limit error and records Retry-After", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(
      response({ status: 429, ok: false, retryAfter: "2" }),
    );
    const service = client();
    await expect(service.fetch(1, 1, dec(0.5))).rejects.toBeInstanceOf(
      SteadfastRateLimitedError,
    );
    const health = service.health(true);
    expect(health.cooldownUntil).not.toBeNull();
    expect(health.lastError).toContain("429");
  });

  it("records a 5xx failure", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(
      response({ status: 503, ok: false }),
    );
    const service = client();
    await expect(service.fetch(1, 2, dec(0.5))).rejects.toBeInstanceOf(
      SteadfastRequestError,
    );
    expect(service.health(true).consecutiveFailures).toBe(1);
  });

  it("rejects invalid JSON", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => {
        throw new Error("bad json");
      },
    } as unknown as Response);
    const service = client();
    await expect(service.fetch(1, 2, dec(0.5))).rejects.toBeInstanceOf(
      SteadfastRequestError,
    );
    expect(service.health(true).lastError).toContain("invalid JSON");
  });

  it("treats an aborted request as a timeout", async () => {
    jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    });
    const service = client();
    await expect(service.fetch(1, 2, dec(0.5))).rejects.toBeInstanceOf(
      SteadfastRequestError,
    );
    expect(service.health(true).lastError).toBe("timeout");
  });

  it("refuses a cross-host redirect without sending quote headers", async () => {
    const pair = await redirectPair();
    try {
      const service = new SteadfastQuoteClient({
        isTest: true,
        isDevelopment: false,
        values: {
          MAIL_FROM_SUPPORT: "PlantHaat <support@example.test>",
          STEADFAST_QUOTE_URL: pair.url,
          STEADFAST_ALLOWED_HOSTS: ["portal.packzy.com"],
        },
      } as unknown as AppConfigService);
      await expect(service.fetch(1, 1, dec(0.5))).rejects.toBeInstanceOf(
        SteadfastRequestError,
      );
      expect(pair.stolen).toHaveLength(0);
    } finally {
      await pair.close();
    }
  });

  it("opens the circuit after five consecutive failures", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(
      response({ status: 500, ok: false }),
    );
    const service = client();
    for (let index = 0; index < 5; index += 1) {
      await expect(service.fetch(1, 2, dec(0.5))).rejects.toBeInstanceOf(
        SteadfastRequestError,
      );
    }
    const health = service.health(true);
    expect(health.circuitState).toBe("OPEN");
    await expect(service.fetch(1, 2, dec(0.5))).rejects.toBeInstanceOf(
      SteadfastCircuitOpenError,
    );
  }, 20_000);
});

