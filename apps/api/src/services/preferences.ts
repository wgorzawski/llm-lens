import { validateWebhookUrl } from "./safe-fetch";

const BOOLEAN_KEYS = ["signinAlerts", "maskPII"] as const;
const URL_KEYS = ["slackWebhookUrl", "outboundWebhookUrl"] as const;
const THRESHOLD_KEYS = ["errorRatePct", "latencyP95Ms", "dailyCostUsd"] as const;

/** Validates a PATCH /me/preferences payload. Returns the clean object or an error message. */
export function validatePreferences(body: unknown): Record<string, unknown> | string {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return "Preferences must be an object";
  const input = body as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if ((BOOLEAN_KEYS as readonly string[]).includes(key)) {
      if (typeof value !== "boolean") return `${key} must be a boolean`;
      out[key] = value;
    } else if ((URL_KEYS as readonly string[]).includes(key)) {
      if (typeof value !== "string") return `${key} must be a string`;
      const v = value.trim();
      if (v) {
        const err = validateWebhookUrl(v);
        if (err) return `${key}: ${err}`;
      }
      out[key] = v;
    } else if (key === "pagerdutyKey") {
      if (typeof value !== "string" || value.length > 256) return "pagerdutyKey must be a string";
      out[key] = value.trim();
    } else if (key === "notifications") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return "notifications must be an object";
      const n: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(value)) {
        if (typeof v !== "boolean" || k.length > 64) return "notifications values must be booleans";
        n[k] = v;
      }
      if (Object.keys(n).length > 32) return "too many notification settings";
      out[key] = n;
    } else if (key === "alertThresholds") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return "alertThresholds must be an object";
      const t: Record<string, number> = {};
      for (const [k, v] of Object.entries(value)) {
        if (!(THRESHOLD_KEYS as readonly string[]).includes(k)) return `Unknown threshold: ${k}`;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return `${k} must be a non-negative number`;
        t[k] = v;
      }
      out[key] = t;
    } else {
      return `Unknown preference: ${key}`;
    }
  }
  return out;
}
