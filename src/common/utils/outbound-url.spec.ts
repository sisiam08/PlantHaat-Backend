import { describe, expect, it } from "@jest/globals";

import { assertSafeOutboundUrl } from "./outbound-url";

describe("assertSafeOutboundUrl", () => {
  it("rejects localhost when local targets are not allowed", async () => {
    await expect(
      assertSafeOutboundUrl({
        url: "http://127.0.0.1:5003/test",
        allowedHosts: [],
        allowLocal: false,
      }),
    ).rejects.toThrow(/localhost/);
  });

  it("rejects non-allowlisted and non-HTTPS hosts", async () => {
    await expect(
      assertSafeOutboundUrl({
        url: "https://evil.example.com/path",
        allowedHosts: ["portal.packzy.com"],
        allowLocal: false,
      }),
    ).rejects.toThrow(/allowlisted/);
    await expect(
      assertSafeOutboundUrl({
        url: "http://portal.packzy.com/path",
        allowedHosts: ["portal.packzy.com"],
        allowLocal: false,
      }),
    ).rejects.toThrow(/HTTPS/);
  });

  it("allows a loopback fake only in local mode", async () => {
    await expect(
      assertSafeOutboundUrl({
        url: "http://127.0.0.1:5003/test",
        allowedHosts: [],
        allowLocal: true,
      }),
    ).resolves.toBeUndefined();
  });
});
