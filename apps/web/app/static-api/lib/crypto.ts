// Web Crypto helpers for the static demo. Everything here also runs in Node 20+
// (globalThis.crypto), so the unit tests exercise the same code as the browser.

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH_BITS = 256;
const SALT_BYTES = 16;
const HEX_RADIX = 16;
const HEX_PAD = 2;
const PASSWORD_HASH_SCHEME = "pbkdf2";

const encoder = new TextEncoder();

export function randomId(): string {
  return crypto.randomUUID();
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function toBase64Url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function fromBase64Url(text: string): Uint8Array {
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

/** `randomBytes(n).toString("base64url")` from node:crypto */
export function randomBase64Url(length: number): string {
  return toBase64Url(randomBytes(length));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(HEX_RADIX).padStart(HEX_PAD, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return toHex(new Uint8Array(digest));
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    PBKDF2_HASH_BITS,
  );
  return new Uint8Array(bits);
}

/** Password hash in the form `pbkdf2$<iterations>$<salt>$<hash>` (the API uses bcrypt) */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return [PASSWORD_HASH_SCHEME, String(PBKDF2_ITERATIONS), toBase64Url(salt), toBase64Url(hash)].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterations, salt, expected] = stored.split("$");
  if (scheme !== PASSWORD_HASH_SCHEME || !iterations || !salt || !expected) return false;
  const hash = await pbkdf2(password, fromBase64Url(salt), Number(iterations));
  return toBase64Url(hash) === expected;
}
