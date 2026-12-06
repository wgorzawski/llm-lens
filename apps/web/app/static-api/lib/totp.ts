import { randomBytes, sha256Hex, toHex } from "./crypto";

// RFC 6238 TOTP with the defaults of otplib's `authenticator` (used by the API): base32
// secrets, SHA-1, 6 digits, 30 s steps. Built on Web Crypto, so codes from any
// authenticator app work in the static demo too.

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BITS_PER_BASE32_CHAR = 5;
const BITS_PER_BYTE = 8;
const SECRET_BYTES = 10;
const STEP_SECONDS = 30;
const DIGITS = 6;
const MS_PER_SECOND = 1000;
const COUNTER_BYTES = 8;
const UINT32_RANGE = 2 ** 32;
const OFFSET_MASK = 0x0f;
const CODE_MASK = 0x7fffffff;
/** Accepts codes one step early or late, for clock drift between phone and computer */
const DRIFT_STEPS = [0, -1, 1] as const;
const ISSUER = "LLM Lens";
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_BYTES = 5;
const RECOVERY_CODE_SPLIT = 5;
const BINARY_RADIX = 2;
const DECIMAL_BASE = 10;
const LOW_WORD_OFFSET = 4;

/** Splits a bit string into fixed-size groups: chunk("0110100001", 5) -> ["01101", "00001"] */
function chunk(text: string, size: number): string[] {
  return Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));
}

export function base32Encode(bytes: Uint8Array): string {
  const bits = Array.from(bytes, (b) => b.toString(BINARY_RADIX).padStart(BITS_PER_BYTE, "0")).join("");
  const padded = bits.padEnd(Math.ceil(bits.length / BITS_PER_BASE32_CHAR) * BITS_PER_BASE32_CHAR, "0");
  return chunk(padded, BITS_PER_BASE32_CHAR).map((chunk) => BASE32_ALPHABET[parseInt(chunk, BINARY_RADIX)]).join("");
}

export function base32Decode(text: string): Uint8Array {
  const clean = text.toUpperCase().replaceAll("=", "").replaceAll(" ", "");
  const bits = Array.from(clean, (c) => {
    const index = BASE32_ALPHABET.indexOf(c);
    if (index < 0) throw new Error("Invalid base32 secret");
    return index.toString(BINARY_RADIX).padStart(BITS_PER_BASE32_CHAR, "0");
  }).join("");
  const whole = bits.slice(0, bits.length - (bits.length % BITS_PER_BYTE));
  return Uint8Array.from(chunk(whole, BITS_PER_BYTE), (byte) => parseInt(byte, BINARY_RADIX));
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(SECRET_BYTES));
}

export function totpKeyUri(email: string, secret: string): string {
  const label = `${encodeURIComponent(ISSUER)}:${encodeURIComponent(email)}`;
  const params = new URLSearchParams({ secret, period: String(STEP_SECONDS), digits: String(DIGITS), algorithm: "SHA1", issuer: ISSUER });
  return `otpauth://totp/${label}?${params.toString().replaceAll("+", "%20")}`;
}

function counterBytes(step: number): Uint8Array {
  const view = new DataView(new ArrayBuffer(COUNTER_BYTES));
  view.setUint32(0, Math.floor(step / UINT32_RANGE));
  view.setUint32(LOW_WORD_OFFSET, step % UINT32_RANGE);
  return new Uint8Array(view.buffer);
}

export async function hotp(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", base32Decode(secret) as BufferSource, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBytes(step) as BufferSource));
  const offset = (mac[mac.length - 1] ?? 0) & OFFSET_MASK;
  const binary = new DataView(mac.buffer).getUint32(offset) & CODE_MASK;
  return String(binary % DECIMAL_BASE ** DIGITS).padStart(DIGITS, "0");
}

export function currentStep(nowMs: number): number {
  return Math.floor(nowMs / MS_PER_SECOND / STEP_SECONDS);
}

/** Time-step of a valid code, or null when the code is wrong (cf. totpStepOf in the API) */
export async function totpStepOf(code: string, secret: string, nowMs: number): Promise<number | null> {
  const normalized = code.trim();
  if (normalized.length !== DIGITS) return null;
  const now = currentStep(nowMs);
  try {
    const steps = DRIFT_STEPS.map((delta) => now + delta);
    const codes = await Promise.all(steps.map((step) => hotp(secret, step)));
    return steps.find((_, i) => codes[i] === normalized) ?? null;
  } catch {
    return null;
  }
}

export function hashRecoveryCode(code: string): Promise<string> {
  return sha256Hex(code);
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const hex = toHex(randomBytes(RECOVERY_CODE_BYTES));
    return `${hex.slice(0, RECOVERY_CODE_SPLIT)}-${hex.slice(RECOVERY_CODE_SPLIT)}`;
  });
}
