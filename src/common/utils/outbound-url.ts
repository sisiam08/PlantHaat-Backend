import { promises as dns } from "node:dns";
import { isIP } from "node:net";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isPrivateIp(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) {
      return true;
    }
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(normalized);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }
  return false;
}

export async function assertSafeOutboundUrl(input: {
  url: string;
  allowedHosts: string[];
  allowLocal: boolean;
}): Promise<void> {
  const url = new URL(input.url);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const local = LOOPBACK_HOSTS.has(url.hostname) || LOOPBACK_HOSTS.has(hostname);
  if (local) {
    if (!input.allowLocal) throw new Error("Outbound URL cannot target localhost");
  } else {
    if (!input.allowedHosts.includes(hostname)) {
      throw new Error("Outbound URL host is not allowlisted");
    }
    if (url.protocol !== "https:") {
      throw new Error("Outbound URL must use HTTPS");
    }
  }
  if (local && input.allowLocal) return;

  const addresses = await dns.lookup(hostname, { all: true });
  if (addresses.length === 0 || addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error("Outbound URL resolved to a private or link-local address");
  }
}
