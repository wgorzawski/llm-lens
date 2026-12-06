import type { StaticDb } from "../db";
import type { ApiKeyRecord } from "../records";
import { randomBase64Url, randomId, sha256Hex } from "../lib/crypto";

// Port of apps/api/src/db/api-keys.repository.ts

const KEY_BYTES = 24;
const WEBHOOK_SECRET_BYTES = 20;
const TAIL_LENGTH = 4;
const WEBHOOK_PREFIX = "whsec_";

export interface ApiKeyPublic {
  id: string;
  name: string;
  env: string;
  scopes: string[];
  status: string;
  prefix: string;
  tail: string;
  lastUsedAt: number | null;
  createdAt: number;
}

export interface CreateApiKeyResult extends ApiKeyPublic {
  key: string;
}

const ENV_SHORT = { production: "prod", staging: "stg", ci: "ci" } as const satisfies Record<string, string>;

function envShort(env: string): string {
  return Object.prototype.hasOwnProperty.call(ENV_SHORT, env) ? ENV_SHORT[env as keyof typeof ENV_SHORT] : "dev";
}

async function newKeyMaterial(prefix: string): Promise<{ raw: string; keyHash: string; tail: string }> {
  const raw = `${prefix}${randomBase64Url(KEY_BYTES)}`;
  return { raw, keyHash: await sha256Hex(raw), tail: raw.slice(-TAIL_LENGTH) };
}

export function toPublicKey(r: ApiKeyRecord): ApiKeyPublic {
  return {
    id: r.id,
    name: r.name,
    env: r.env,
    scopes: r.scopes,
    status: r.status,
    prefix: r.prefix,
    tail: r.tail,
    lastUsedAt: r.lastUsedAt,
    createdAt: r.createdAt,
  };
}

function findKey(db: StaticDb, id: string, userId: string): ApiKeyRecord | null {
  return db.state.apiKeys.find((k) => k.id === id && k.userId === userId) ?? null;
}

export async function createApiKey(db: StaticDb, userId: string, name: string, env: string, scopes: string[]): Promise<CreateApiKeyResult> {
  const prefix = `llmlens_sk_${envShort(env)}_`;
  const { raw, keyHash, tail } = await newKeyMaterial(prefix);
  const row = db.insert("apiKeys", {
    id: randomId(), userId, name, keyHash, env, scopes, status: "active", prefix, tail, lastUsedAt: null, createdAt: db.now(),
  });
  return { ...toPublicKey(row), key: raw };
}

export function listApiKeys(db: StaticDb, userId: string): ApiKeyPublic[] {
  return db.state.apiKeys
    .filter((k) => k.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(toPublicKey);
}

export function updateApiKey(
  db: StaticDb,
  id: string,
  userId: string,
  patch: { name?: string; scopes?: string[]; status?: string },
): ApiKeyPublic | null {
  const update: Partial<ApiKeyRecord> = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  db.update("apiKeys", (k) => k.id === id && k.userId === userId, update);
  const key = findKey(db, id, userId);
  return key ? toPublicKey(key) : null;
}

export async function rotateApiKey(db: StaticDb, id: string, userId: string): Promise<CreateApiKeyResult | null> {
  const existing = findKey(db, id, userId);
  if (!existing) return null;
  const { raw, keyHash, tail } = await newKeyMaterial(existing.prefix);
  db.update("apiKeys", (k) => k.id === id, { keyHash, tail });
  return { ...toPublicKey({ ...existing, tail }), key: raw };
}

export function deleteApiKey(db: StaticDb, id: string, userId: string): boolean {
  return !!db.remove("apiKeys", (k) => k.id === id && k.userId === userId).length;
}

export async function findApiKeyByRawKey(db: StaticDb, raw: string): Promise<ApiKeyRecord | null> {
  const hash = await sha256Hex(raw);
  return db.state.apiKeys.find((k) => k.keyHash === hash) ?? null;
}

export function rotateWebhookSecret(db: StaticDb, orgSlug: string): string {
  const secret = `${WEBHOOK_PREFIX}${randomBase64Url(WEBHOOK_SECRET_BYTES)}`;
  db.update("orgs", (o) => o.slug === orgSlug, { webhookSecret: secret });
  return secret;
}

export function getOrCreateWebhookSecret(db: StaticDb, orgSlug: string): string {
  const existing = db.state.orgs.find((o) => o.slug === orgSlug)?.webhookSecret;
  return existing ?? rotateWebhookSecret(db, orgSlug);
}
