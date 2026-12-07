import { createServer, type Server } from "node:http";

import { Logger } from "@nestjs/common";
import { jest } from "@jest/globals";

import type { AppConfigService } from "../../config/app-config.service";
import {
  MailDeliveryError,
  MailService,
  ResendMailProvider,
  type MailMessage,
} from "./mail.service";
import { buildPasswordResetEmail, buildVerificationEmail } from "./mail.templates";

function message(overrides: Partial<MailMessage> = {}): MailMessage {
  return {
    to: "customer@example.com",
    subject: "Test",
    text: "Plain text",
    html: "<p>Plain text</p>",
    ...overrides,
  };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test server address");
  return `http://127.0.0.1:${address.port}/emails`;
}

describe("Resend mail provider", () => {
  it("posts the expected payload with the bearer key", async () => {
    let authorization = "";
    let body: Record<string, unknown> = {};
    const server = createServer((request, response) => {
      authorization = String(request.headers.authorization);
      let raw = "";
      request.on("data", (chunk) => {
        raw += String(chunk);
      });
      request.on("end", () => {
        body = JSON.parse(raw) as Record<string, unknown>;
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end("{}");
      });
    });
    const endpoint = await listen(server);
    try {
      const provider = new ResendMailProvider({
        apiKey: "re_test_key",
        endpoint,
      });
      await provider.send(message(), {
        from: "PlantHaat <no-reply@example.com>",
        replyTo: "support@example.com",
      });
      expect(authorization).toBe("Bearer re_test_key");
      expect(body).toMatchObject({
        from: "PlantHaat <no-reply@example.com>",
        to: ["customer@example.com"],
        subject: "Test",
        text: "Plain text",
        reply_to: "support@example.com",
      });
    } finally {
      server.close();
    }
  });

  it("reports 4xx, 5xx and invalid-key failures without leaking the key", async () => {
    for (const status of [400, 401, 500]) {
      const server = createServer((_request, response) => {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ message: "provider failure" }));
      });
      const endpoint = await listen(server);
      try {
        const provider = new ResendMailProvider({
          apiKey: "re_test_key",
          endpoint,
        });
        const identity = { from: "PlantHaat <no-reply@example.com>" };
        await expect(provider.send(message(), identity)).rejects.toMatchObject({
          name: "MailDeliveryError",
          status,
        });
        const failure = await provider.send(message(), identity).catch((error: unknown) => error);
        expect(String(failure)).not.toContain("re_test_key");
      } finally {
        server.close();
      }
    }
  });

  it("times out a stalled provider", async () => {
    const server = createServer(() => undefined);
    const endpoint = await listen(server);
    try {
      const provider = new ResendMailProvider({
        apiKey: "re_test_key",
        endpoint,
        timeoutMs: 25,
      });
      const failure = await provider
        .send(message(), { from: "PlantHaat <no-reply@example.com>" })
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(MailDeliveryError);
      expect(String(failure)).not.toContain("re_test_key");
    } finally {
      server.close();
    }
  });
});

describe("MailService provider switch", () => {
  function config(values: Record<string, unknown>): AppConfigService {
    return { values } as unknown as AppConfigService;
  }

  it("uses the log provider by default and does not call the network", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch");
    const service = new MailService(
      config({
        MAIL_PROVIDER: "log",
        MAIL_FROM_SUPPORT: "PlantHaat <support@example.com>",
        MAIL_FROM_SELLERS: "PlantHaat <sellers@example.com>",
      }),
    );
    await expect(service.sendNow(message())).resolves.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("writes the verification link to the log for local delivery", async () => {
    const log = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const service = new MailService(
      config({
        MAIL_PROVIDER: "log",
        MAIL_FROM_SUPPORT: "PlantHaat <support@example.com>",
        MAIL_FROM_SELLERS: "PlantHaat <sellers@example.com>",
      }),
    );
    const url = "https://planthaat.example.com/verify-email?token=local_token";
    await expect(service.sendNow(message({ text: `Verify: ${url}` }))).resolves.toBe(true);
    expect(String(log.mock.calls.at(-1)?.[0])).toContain(url);
    log.mockRestore();
  });

  it("uses Resend when configured", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", { status: 200 }),
    );
    const service = new MailService(
      config({
        MAIL_PROVIDER: "resend",
        RESEND_API_KEY: "re_test_key",
        MAIL_FROM_SUPPORT: "PlantHaat <support@example.com>",
        MAIL_FROM_SELLERS: "PlantHaat <sellers@example.com>",
      }),
    );
    await expect(service.sendNow(message())).resolves.toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" }),
    );
    fetchSpy.mockRestore();
  });

  it("selects the support or seller From and Reply-To identity", async () => {
    const fetchSpy = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("{}", { status: 200 }));
    const service = new MailService(
      config({
        MAIL_PROVIDER: "resend",
        RESEND_API_KEY: "re_test_key",
        MAIL_FROM_SUPPORT: "PlantHaat <support@planthaat.app>",
        MAIL_FROM_SELLERS: "PlantHaat <sellers@planthaat.app>",
        MAIL_REPLY_TO_SUPPORT: "support@planthaat.app",
        MAIL_REPLY_TO_SELLERS: "sellers@planthaat.app",
      }),
    );
    await expect(service.sendNow(message(), "support")).resolves.toBe(true);
    await expect(service.sendNow(message(), "sellers")).resolves.toBe(true);
    const supportInit = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const sellerInit = fetchSpy.mock.calls[1]?.[1] as RequestInit;
    expect(typeof supportInit.body).toBe("string");
    expect(typeof sellerInit.body).toBe("string");
    const supportBody = JSON.parse(supportInit.body as string) as Record<string, unknown>;
    const sellerBody = JSON.parse(sellerInit.body as string) as Record<string, unknown>;
    expect(supportBody).toMatchObject({
      from: "PlantHaat <support@planthaat.app>",
      reply_to: "support@planthaat.app",
    });
    expect(sellerBody).toMatchObject({
      from: "PlantHaat <sellers@planthaat.app>",
      reply_to: "sellers@planthaat.app",
    });
    fetchSpy.mockRestore();
  });

  it("returns false instead of throwing when delivery fails", async () => {
    jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("{}", { status: 503 }));
    const service = new MailService(
      config({
        MAIL_PROVIDER: "resend",
        RESEND_API_KEY: "re_test_key",
        MAIL_FROM_SUPPORT: "PlantHaat <support@example.com>",
        MAIL_FROM_SELLERS: "PlantHaat <sellers@example.com>",
      }),
    );
    await expect(service.sendNow(message())).resolves.toBe(false);
    jest.restoreAllMocks();
  });
});

describe("transactional templates", () => {
  for (const locale of ["bn", "en"] as const) {
    it(`builds ${locale} verification and reset mail with text and HTML`, () => {
      const verification = buildVerificationEmail({
        name: "Rahim",
        url: "https://planthaat.example.com/verify-email?token=abc",
        locale,
      });
      const reset = buildPasswordResetEmail({
        name: "Rahim",
        url: "https://planthaat.example.com/reset-password?token=xyz",
        locale,
      });
      for (const mail of [verification, reset]) {
        expect(mail.text.length).toBeGreaterThan(0);
        expect(mail.html).toContain("<html");
        expect(mail.html).not.toMatch(/tracking|pixel/i);
        expect(mail.text).toContain("planthaat.example.com");
      }
      expect(verification.text).toContain(locale === "bn" ? "২৪ ঘণ্টা" : "24 hours");
      expect(reset.text).toContain(locale === "bn" ? "১ ঘণ্টা" : "1 hour");
    });
  }
});
