import { StaticDb } from "./db";
import { HttpError, StaticApiError } from "./http";
import { runMaintenance } from "./maintenance";
import type { DemoState } from "./records";
import { dispatch, type StaticRequest } from "./router";
import { routes } from "./handlers";
import { SNAPSHOT_FILE, isDemoSnapshot, type DemoSnapshot } from "./snapshot";
import { STORAGE_KEY, deserializeState, serializeState, stateFromSnapshot } from "./store";

// Entry point of the static demo's in-browser backend: takes the same (path, options)
// as $fetch against the API and answers like the API would, from a state kept in
// localStorage. Loaded only in the static demo build (see utils/api-transport.ts).

export interface StaticFetchOptions {
  method?: string;
  body?: unknown;
  headers?: HeadersInit;
  query?: Record<string, unknown>;
}

export interface StaticEnvironment {
  /** The app's base URL, e.g. "/llm-lens/demo/" - the snapshot file is served from there */
  baseURL: string;
  /** Absolute URL of the app without a trailing slash, for links such as invites */
  appUrl: string;
}

const INTERNAL_ERROR = 500;
const URL_BASE = "http://static.invalid";

interface Backend {
  db: StaticDb;
  snapshot: DemoSnapshot;
}

let backend: Promise<Backend> | null = null;

async function loadSnapshot(baseURL: string): Promise<DemoSnapshot> {
  const res = await fetch(`${baseURL}${SNAPSHOT_FILE}`);
  const data: unknown = res.ok ? await res.json() : null;
  if (!isDemoSnapshot(data)) throw new Error(`The demo data (${SNAPSHOT_FILE}) could not be loaded`);
  return data;
}

function readStorage(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function save(current: Backend): void {
  try {
    localStorage.setItem(STORAGE_KEY, serializeState(current.db.state, current.snapshot));
  } catch (err) {
    console.warn("Static demo: changes could not be saved in this browser", err);
  }
}

async function start(env: StaticEnvironment): Promise<Backend> {
  const snapshot = await loadSnapshot(env.baseURL);
  const now = Date.now();
  const state: DemoState = deserializeState(readStorage(), snapshot, now) ?? (await stateFromSnapshot(snapshot, now));
  const current = { db: new StaticDb(state), snapshot };
  runMaintenance(current.db);
  save(current);
  return current;
}

/** A failed start (e.g. the snapshot didn't load) is retried by the next request */
async function startOrForget(env: StaticEnvironment): Promise<Backend> {
  try {
    return await start(env);
  } catch (err) {
    backend = null;
    throw err;
  }
}

function getBackend(env: StaticEnvironment): Promise<Backend> {
  backend ??= startOrForget(env);
  return backend;
}

function toRequest(path: string, options: StaticFetchOptions): StaticRequest {
  const url = new URL(path, URL_BASE);
  Object.entries(options.query ?? {})
    .filter(([, v]) => v !== undefined && v !== null)
    .forEach(([k, v]) => url.searchParams.set(k, String(v)));
  const headers = Object.fromEntries([...new Headers(options.headers).entries()].map(([k, v]) => [k.toLowerCase(), v]));
  return { method: (options.method ?? "GET").toUpperCase(), path: url.pathname, query: url.searchParams, body: options.body, headers };
}

/** The response as it would arrive over HTTP: JSON-serialized (a copy), files as Blobs */
function asResponse<TResult>(result: unknown): TResult {
  if (result === undefined || result instanceof Blob) return result as TResult;
  return JSON.parse(JSON.stringify(result)) as TResult;
}

export async function staticFetch<TResult>(path: string, options: StaticFetchOptions, env: StaticEnvironment): Promise<TResult> {
  const request = toRequest(path, options);
  const current = await getBackend(env);
  try {
    const result = await dispatch(current.db, routes, request, { userAgent: navigator.userAgent, appUrl: env.appUrl });
    return asResponse<TResult>(result);
  } catch (err) {
    if (err instanceof HttpError) throw new StaticApiError(err.status, err.message, request.method, path);
    console.error(err);
    throw new StaticApiError(INTERNAL_ERROR, "Internal server error", request.method, path);
  } finally {
    save(current);
  }
}

/** Throws away everything this browser changed and starts again from the snapshot */
export function resetStaticDemo(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage unavailable: there is nothing saved to remove
  }
  backend = null;
}
