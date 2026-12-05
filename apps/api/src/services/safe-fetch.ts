import { lookup } from "node:dns/promises";
import net from "node:net";

// Outbound requests to user-supplied URLs (webhooks). Every request resolves the host first and
// refuses private / loopback / link-local targets, so a webhook can't be pointed at internal
// services or the cloud metadata endpoint. Self-hosters who really want internal webhooks can set
// ALLOW_PRIVATE_WEBHOOKS=true.

const DEFAULT_TIMEOUT_MS = 5000;

function allowPrivate(): boolean {
  return process.env["ALLOW_PRIVATE_WEBHOOKS"] === "true";
}

function isPrivateV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  const [a, b] = [p[0]!, p[1]!];
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local, metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && p[2] === 0) || // 192.0.0.0/24
    a >= 224 // multicast, reserved, broadcast
  );
}

export function isPrivateAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateV4(ip);
  if (family !== 6) return true;
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  // IPv4-mapped / compatible (::ffff:a.b.c.d or ::ffff:aabb:ccdd)
  const mapped = /^(?:0{0,4}:){0,5}(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return isPrivateV4(mapped[1]!);
  const hex = /^(?:0{0,4}:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    return isPrivateV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const first = parseInt(lower.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((first & 0xff00) === 0xff00) return true; // multicast
  return false;
}

/** Throws when the URL is not a plain http(s) URL, has credentials or resolves to a non-public address */
export async function assertSafeUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("URL must be http or https");
  if (url.username || url.password) throw new Error("URL must not contain credentials");
  if (allowPrivate()) return url;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new Error("URL points to a private address");
  }
  return url;
}

/** Syntactic check used when saving a webhook URL (no DNS - that happens on every request) */
export function validateWebhookUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "URL must be http or https";
    if (url.username || url.password) return "URL must not contain credentials";
    if (raw.length > 2048) return "URL is too long";
    return null;
  } catch {
    return "Invalid URL";
  }
}

/** fetch() for user-supplied URLs: SSRF-checked, no redirects, short timeout */
export async function safeFetch(raw: string, init: RequestInit = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const url = await assertSafeUrl(raw);
  const res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  if (res.status >= 300 && res.status < 400) throw new Error(`Unexpected redirect (HTTP ${res.status})`);
  return res;
}
