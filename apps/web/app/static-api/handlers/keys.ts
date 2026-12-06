import type { AuthedContext, Route } from "../router";
import { fail, STATUS } from "../http";
import {
  createApiKey, deleteApiKey, getOrCreateWebhookSecret, listApiKeys, rotateApiKey, rotateWebhookSecret, updateApiKey,
  type ApiKeyPublic, type CreateApiKeyResult,
} from "../repo/keys";
import { bodyOf, NO_CONTENT, param, requireUser, stringField } from "./common";

// Port of apps/api/src/controllers/api-keys.controller.ts

const VALID_ENVS: readonly string[] = ["production", "staging", "ci", "dev"];
const VALID_SCOPES: readonly string[] = ["read", "write", "replay", "export", "delete"];
const VALID_STATUSES: readonly string[] = ["active", "disabled"];
const DEFAULT_SCOPES = ["read", "write"];
const KEY_NOT_FOUND = "Key not found";
const SECRET_TAIL = 4;
const MASK_LENGTH = 20;
const WEBHOOK_PREFIX = "whsec_";

function isScopeList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((s) => typeof s === "string" && VALID_SCOPES.includes(s));
}

function list(ctx: AuthedContext): ApiKeyPublic[] {
  return listApiKeys(ctx.db, ctx.user.userId);
}

function create(ctx: AuthedContext): Promise<CreateApiKeyResult> {
  const body = bodyOf(ctx);
  const name = stringField(body, "name")?.trim();
  const env = body["env"] ?? "production";
  const scopes = body["scopes"] ?? DEFAULT_SCOPES;
  if (!name) return fail(STATUS.badRequest, "name is required");
  if (typeof env !== "string" || !VALID_ENVS.includes(env)) return fail(STATUS.badRequest, `env must be one of: ${VALID_ENVS.join(", ")}`);
  if (!isScopeList(scopes) || !scopes.length) return fail(STATUS.badRequest, `scopes must be a non-empty array of: ${VALID_SCOPES.join(", ")}`);
  return createApiKey(ctx.db, ctx.user.userId, name, env, scopes);
}

function update(ctx: AuthedContext): ApiKeyPublic {
  const body = bodyOf(ctx);
  const { name, scopes, status } = body;
  if (status !== undefined && (typeof status !== "string" || !VALID_STATUSES.includes(status))) {
    fail(STATUS.badRequest, `status must be one of: ${VALID_STATUSES.join(", ")}`);
  }
  if (scopes !== undefined && !isScopeList(scopes)) fail(STATUS.badRequest, "invalid scopes");
  const patch = {
    name: typeof name === "string" ? name : undefined,
    scopes: isScopeList(scopes) ? scopes : undefined,
    status: typeof status === "string" ? status : undefined,
  };
  return updateApiKey(ctx.db, param(ctx, "id"), ctx.user.userId, patch) ?? fail(STATUS.notFound, KEY_NOT_FOUND);
}

async function rotate(ctx: AuthedContext): Promise<CreateApiKeyResult> {
  return (await rotateApiKey(ctx.db, param(ctx, "id"), ctx.user.userId)) ?? fail(STATUS.notFound, KEY_NOT_FOUND);
}

function revoke(ctx: AuthedContext): undefined {
  if (!deleteApiKey(ctx.db, param(ctx, "id"), ctx.user.userId)) fail(STATUS.notFound, KEY_NOT_FOUND);
  return NO_CONTENT;
}

function getWebhookSecret(ctx: AuthedContext): { prefix: string; tail: string; masked: string } {
  const secret = getOrCreateWebhookSecret(ctx.db, requireUser(ctx).org);
  const tail = secret.slice(-SECRET_TAIL);
  return { prefix: WEBHOOK_PREFIX, tail, masked: `${WEBHOOK_PREFIX}${"•".repeat(MASK_LENGTH)}${tail}` };
}

function rotateWebhook(ctx: AuthedContext): { key: string } {
  return { key: rotateWebhookSecret(ctx.db, requireUser(ctx).org) };
}

function revealWebhook(ctx: AuthedContext): { key: string } {
  return { key: getOrCreateWebhookSecret(ctx.db, requireUser(ctx).org) };
}

const ONE_KEY = "/keys/:id";
const WEBHOOK = "/keys/webhook-secret";

export const keyRoutes: Route[] = [
  { method: "GET", path: "/keys", handler: list },
  { method: "POST", path: "/keys", handler: create },
  { method: "PATCH", path: ONE_KEY, handler: update },
  { method: "POST", path: `${ONE_KEY}/rotate`, handler: rotate },
  { method: "DELETE", path: ONE_KEY, handler: revoke },
  { method: "GET", path: WEBHOOK, handler: getWebhookSecret },
  { method: "POST", path: `${WEBHOOK}/rotate`, handler: rotateWebhook },
  { method: "POST", path: `${WEBHOOK}/reveal`, handler: revealWebhook },
];
