// Builds the data for the static demo (GitHub Pages): starts the real API in DEMO_MODE
// on a throwaway SQLite database, lets it seed the demo account exactly like the public
// demo server does (services/demo-maintenance.ts), then reads the account back through
// the API and writes it to .demo-snapshot/demo-snapshot.json.
//
// Usage: tsx apps/web/scripts/build-demo-snapshot.ts [outFile]
// Needs @llm-lens/types and @llm-lens/parsers to be built (the API imports their dist).

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { UnifiedTrace } from "@llm-lens/types";
import {
  SNAPSHOT_FILE,
  SNAPSHOT_FORMAT,
  type DemoSnapshot,
  type SnapshotApiKey,
  type SnapshotMember,
  type SnapshotNote,
  type SnapshotOrg,
  type SnapshotUser,
} from "../app/static-api/snapshot";

// Must match apps/api/src/constants.ts
const DEMO_EMAIL = "demo@llmlens.dev";
const DEMO_PASSWORD = "demo1234";
const SEED_TIMEOUT_MS = 180_000;
const PAGE_SIZE = 500;
const POLL_MS = 500;
const SHUTDOWN_GRACE_MS = 300;

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, "../../api");
const defaultOut = path.resolve(here, "../.demo-snapshot", SNAPSHOT_FILE);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Api {
  private token: string | null = null;

  constructor(private readonly base: string) {}

  get signedIn(): boolean {
    return !!this.token;
  }

  async login(email: string, password: string): Promise<void> {
    this.token = (await this.call<{ token: string }>("POST", "/auth/login", { email, password })).token;
  }

  async call<T>(method: string, route: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${route}`, {
      method,
      headers: {
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${await res.text()}`);
    return (await res.json()) as T;
  }
}

function startApi(port: number, workDir: string): ChildProcess {
  const child = spawn(process.execPath, ["--import", "tsx/esm", "src/index.ts"], {
    cwd: apiDir,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: process.env["HOME"] ?? "",
      DEMO_MODE: "true",
      DATABASE_URL: `file:${path.join(workDir, "demo.db")}`,
      UPLOADS_DIR: path.join(workDir, "uploads"),
      JWT_SECRET: "static-demo-snapshot",
      PORT: String(port),
      AUTH_RATE_LIMIT_MAX: "100000",
    },
  });
  child.stderr?.on("data", (chunk: Buffer) => process.stderr.write(chunk));
  return child;
}

/** Signs in as the demo account and waits until the API has finished seeding it */
async function seededVersion(api: Api): Promise<number | null> {
  try {
    if (!api.signedIn) await api.login(DEMO_EMAIL, DEMO_PASSWORD);
    const me = await api.call<{ preferences: { demoSeedVersion?: number } }>("GET", "/users/me");
    return typeof me.preferences.demoSeedVersion === "number" ? me.preferences.demoSeedVersion : null;
  } catch {
    return null; // the API is still starting or seeding
  }
}

async function waitForSeed(api: Api, deadline = Date.now() + SEED_TIMEOUT_MS): Promise<number> {
  const version = await seededVersion(api);
  if (version !== null) return version;
  if (Date.now() > deadline) throw new Error("The demo seed did not finish in time");
  await sleep(POLL_MS);
  return waitForSeed(api, deadline);
}

async function readAllTraces(api: Api, offset = 0): Promise<UnifiedTrace[]> {
  const page = await api.call<{ traces: UnifiedTrace[]; total: number }>(
    "GET", `/traces?include=raw&limit=${PAGE_SIZE}&offset=${offset}`,
  );
  const next = offset + page.traces.length;
  if (!page.traces.length || next >= page.total) return page.traces;
  return [...page.traces, ...(await readAllTraces(api, next))];
}

async function readNotes(api: Api, traces: UnifiedTrace[]): Promise<SnapshotNote[]> {
  const perTrace = await Promise.all(traces.map((t) => api.call<SnapshotNote[]>("GET", `/traces/${t.id}/notes`)));
  return perTrace.flat();
}

async function exportSnapshot(api: Api, seedVersion: number): Promise<DemoSnapshot> {
  const me = await api.call<SnapshotUser>("GET", "/users/me");
  const org = await api.call<SnapshotOrg>("GET", "/orgs/me");
  const members = await api.call<SnapshotMember[]>("GET", "/orgs/me/members");
  const keys = await api.call<SnapshotApiKey[]>("GET", "/keys");
  const traces = await readAllTraces(api);
  const notes = await readNotes(api, traces);
  return {
    format: SNAPSHOT_FORMAT,
    seedVersion,
    exportedAt: new Date().toISOString(),
    user: {
      id: me.id, email: me.email, org: me.org, plan: me.plan, displayName: me.displayName, handle: me.handle,
      timezone: me.timezone, locale: me.locale, dateFormat: me.dateFormat, preferences: me.preferences,
    },
    org: { slug: org.slug, name: org.name, defaultEnv: org.defaultEnv, retentionDays: org.retentionDays },
    members: members.map((m) => ({
      id: m.id, userId: m.userId, email: m.email, role: m.role, status: m.status, invitedAt: m.invitedAt, joinedAt: m.joinedAt,
    })),
    traces,
    notes,
    keys,
  };
}

async function main(): Promise<void> {
  const outFile = path.resolve(process.argv[2] ?? defaultOut);
  const workDir = mkdtempSync(path.join(tmpdir(), "llm-lens-demo-"));
  const port = await freePort();
  const child = startApi(port, workDir);
  try {
    const api = new Api(`http://127.0.0.1:${port}/api`);
    const seedVersion = await waitForSeed(api);
    const snapshot = await exportSnapshot(api, seedVersion);
    mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(snapshot));
    console.log(`demo snapshot: ${snapshot.traces.length} traces, ${snapshot.notes.length} notes, ${snapshot.keys.length} keys -> ${outFile}`);
  } finally {
    child.kill("SIGTERM");
    await sleep(SHUTDOWN_GRACE_MS);
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
