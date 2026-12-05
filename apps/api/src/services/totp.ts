import crypto from "node:crypto";
import { authenticator } from "otplib";
import { DEFAULT_RECOVERY_CODE_COUNT } from "../constants";

export function generateTotpSecret(): string {
  return authenticator.generateSecret();
}

export function totpKeyUri(email: string, secret: string): string {
  return authenticator.keyuri(email, "LLM Lens", secret);
}

export function verifyTotpCode(code: string, secret: string): boolean {
  try {
    return authenticator.verify({ token: code, secret });
  } catch {
    return false;
  }
}

export function hashRecoveryCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

export function generateRecoveryCodes(count = DEFAULT_RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const hex = crypto.randomBytes(5).toString("hex");
    return `${hex.slice(0, 5)}-${hex.slice(5)}`;
  });
}

/** Time-step of a valid code, or null when the code is wrong */
export function totpStepOf(code: string, secret: string): number | null {
  try {
    const delta = authenticator.checkDelta(code, secret);
    if (delta === null || delta === undefined) return null;
    const stepSec = authenticator.allOptions().step ?? 30;
    return Math.floor(Date.now() / 1000 / stepSec) + delta;
  } catch {
    return null;
  }
}
