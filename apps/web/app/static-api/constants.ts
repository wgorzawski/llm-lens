// Mirrors apps/api/src/constants.ts (and the defaults of the env-driven settings the
// public demo server runs with).

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const DEMO_EMAIL = "demo@llmlens.dev";
export const DEMO_PASSWORD = "demo1234";
export const DEMO_MIN_RETENTION_DAYS = 30;
export const DEFAULT_RETENTION_DAYS = 7;

export const LATENCY_WARN_MS = 1500;
export const LATENCY_SLOW_MS = 5000;
export const LATENCY_FAST_MS = 500;
export const FTS_MATCH_LIMIT = 500;

export const TOKEN_TTL_MS = 30 * DAY_MS;
export const PENDING_2FA_TOKEN_TTL_MS = 5 * MINUTE_MS;
export const INVITE_TTL_MS = 7 * DAY_MS;
export const MIN_PASSWORD_LENGTH = 8;

/** The multipart limit of the API (@fastify/multipart fileSize) */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

export const PRIVATE_ORG_PREFIX = "org-";
export const LEGACY_PERSONAL_ORG = "personal";
