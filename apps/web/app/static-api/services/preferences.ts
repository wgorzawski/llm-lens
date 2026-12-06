// Port of apps/api/src/services/preferences.ts (and validateWebhookUrl from safe-fetch.ts)

const BOOLEAN_KEYS: readonly string[] = ["signinAlerts", "maskPII"];
const URL_KEYS: readonly string[] = ["slackWebhookUrl", "outboundWebhookUrl"];
const THRESHOLD_KEYS: readonly string[] = ["errorRatePct", "latencyP95Ms", "dailyCostUsd"];
const MAX_URL_LENGTH = 2048;
const MAX_PAGERDUTY_KEY_LENGTH = 256;
const MAX_NOTIFICATION_KEY_LENGTH = 64;
const MAX_NOTIFICATION_SETTINGS = 32;

type Checked = { ok: true; value: unknown } | { ok: false; error: string };

/** Syntactic check used when saving a webhook URL */
export function validateWebhookUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "URL must be http or https";
    if (url.username || url.password) return "URL must not contain credentials";
    if (raw.length > MAX_URL_LENGTH) return "URL is too long";
    return null;
  } catch {
    return "Invalid URL";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkUrl(key: string, value: unknown): Checked {
  if (typeof value !== "string") return { ok: false, error: `${key} must be a string` };
  const v = value.trim();
  const err = v ? validateWebhookUrl(v) : null;
  return err ? { ok: false, error: `${key}: ${err}` } : { ok: true, value: v };
}

function checkNotifications(value: unknown): Checked {
  if (!isPlainObject(value)) return { ok: false, error: "notifications must be an object" };
  const entries = Object.entries(value);
  if (entries.some(([k, v]) => typeof v !== "boolean" || k.length > MAX_NOTIFICATION_KEY_LENGTH)) {
    return { ok: false, error: "notifications values must be booleans" };
  }
  if (entries.length > MAX_NOTIFICATION_SETTINGS) return { ok: false, error: "too many notification settings" };
  return { ok: true, value: Object.fromEntries(entries) };
}

function checkThresholds(value: unknown): Checked {
  if (!isPlainObject(value)) return { ok: false, error: "alertThresholds must be an object" };
  const entries = Object.entries(value);
  const unknown = entries.find(([k]) => !THRESHOLD_KEYS.includes(k));
  if (unknown) return { ok: false, error: `Unknown threshold: ${unknown[0]}` };
  const invalid = entries.find(([, v]) => typeof v !== "number" || !Number.isFinite(v) || v < 0);
  if (invalid) return { ok: false, error: `${invalid[0]} must be a non-negative number` };
  return { ok: true, value: Object.fromEntries(entries) };
}

function checkEntry(key: string, value: unknown): Checked {
  if (BOOLEAN_KEYS.includes(key)) {
    return typeof value === "boolean" ? { ok: true, value } : { ok: false, error: `${key} must be a boolean` };
  }
  if (URL_KEYS.includes(key)) return checkUrl(key, value);
  if (key === "pagerdutyKey") {
    return typeof value === "string" && value.length <= MAX_PAGERDUTY_KEY_LENGTH
      ? { ok: true, value: value.trim() }
      : { ok: false, error: "pagerdutyKey must be a string" };
  }
  if (key === "notifications") return checkNotifications(value);
  if (key === "alertThresholds") return checkThresholds(value);
  return { ok: false, error: `Unknown preference: ${key}` };
}

/** Validates a PATCH /me/preferences payload. Returns the clean object or an error message. */
export function validatePreferences(body: unknown): Record<string, unknown> | string {
  if (!isPlainObject(body)) return "Preferences must be an object";
  const checked = Object.entries(body).map(([key, value]) => [key, checkEntry(key, value)] as const);
  const failed = checked.find(([, c]) => !c.ok);
  if (failed && !failed[1].ok) return failed[1].error;
  return Object.fromEntries(checked.map(([key, c]) => [key, c.ok ? c.value : undefined]));
}
