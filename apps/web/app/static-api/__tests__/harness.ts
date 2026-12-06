import { StaticDb } from "../db";
import type { DemoState } from "../records";
import { HttpError } from "../http";
import { routes } from "../handlers";
import { dispatch } from "../router";
import { DEMO_EMAIL, DEMO_PASSWORD } from "../constants";
import { SNAPSHOT_FORMAT, type DemoSnapshot } from "../snapshot";
import { stateFromSnapshot } from "../store";

// A static backend over a small demo account, driven through the same dispatch() the
// browser client uses, with a clock the tests move by hand.

export const T0 = Date.parse("2026-12-01T12:00:00.000Z");
const MINUTE_MS = 60_000;

export interface CallOptions {
  body?: unknown;
  query?: Record<string, string>;
  token?: string;
}

export interface CallResult<TBody> {
  status: number;
  body: TBody;
}

export class TestBackend {
  private nowMs = T0;
  readonly db: StaticDb;

  private constructor(state: DemoState) {
    this.db = new StaticDb(state, () => this.nowMs);
  }

  static async create(): Promise<TestBackend> {
    return new TestBackend(await stateFromSnapshot(demoSnapshot(), T0));
  }

  advance(ms: number): void {
    this.nowMs += ms;
  }

  now(): number {
    return this.nowMs;
  }

  async call<TBody = unknown>(method: string, path: string, opts: CallOptions = {}): Promise<CallResult<TBody>> {
    const headers: Record<string, string> = opts.token ? { authorization: `Bearer ${opts.token}` } : {};
    try {
      const body = await dispatch(
        this.db,
        routes,
        { method, path, query: new URLSearchParams(opts.query), body: opts.body, headers },
        { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0", appUrl: "http://localhost/demo" },
      );
      return { status: 200, body: body as TBody };
    } catch (err) {
      if (err instanceof HttpError) return { status: err.status, body: { error: err.message } as TBody };
      throw err;
    }
  }

  /** Signs in as the demo account and returns the session token */
  async login(email = DEMO_EMAIL, password = DEMO_PASSWORD): Promise<string> {
    const res = await this.call<{ token: string }>("POST", "/auth/login", { body: { email, password } });
    if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
    return res.body.token;
  }

  /** Ingests an Anthropic call through POST /traces/anthropic; returns the trace id */
  async ingest(token: string, opts: AnthropicCall = {}): Promise<string> {
    const res = await this.call<{ id: string }>("POST", "/traces/anthropic", { token, body: anthropicPayload(opts, this.nowMs) });
    if (res.status !== 200) throw new Error(`ingest failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.id;
  }
}

export interface AnthropicCall {
  id?: string;
  model?: string;
  prompt?: string;
  answer?: string;
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Minutes before "now" the call happened */
  minutesAgo?: number;
}

let callCounter = 0;

export function anthropicPayload(opts: AnthropicCall, nowMs: number): Record<string, unknown> {
  callCounter += 1;
  const model = opts.model ?? "claude-haiku-4-5";
  return {
    request: { model, max_tokens: 256, messages: [{ role: "user", content: opts.prompt ?? "Say hello." }] },
    response: {
      id: opts.id ?? `msg_test_${callCounter}`,
      type: "message",
      role: "assistant",
      model,
      content: [{ type: "text", text: opts.answer ?? "Hello!" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: opts.inputTokens ?? 10, output_tokens: opts.outputTokens ?? 5 },
    },
    timestamp: new Date(nowMs - (opts.minutesAgo ?? 0) * MINUTE_MS).toISOString(),
    durationMs: opts.durationMs ?? 400,
  };
}

export function demoSnapshot(): DemoSnapshot {
  const userId = "user-demo";
  return {
    format: SNAPSHOT_FORMAT,
    seedVersion: 1,
    exportedAt: new Date(T0).toISOString(),
    user: {
      id: userId,
      email: DEMO_EMAIL,
      org: "llm-lens-demo",
      plan: "free",
      displayName: "demo",
      handle: null,
      timezone: "UTC",
      locale: "en",
      dateFormat: "iso",
      preferences: {},
    },
    org: { slug: "llm-lens-demo", name: "LLM Lens Demo", defaultEnv: "production", retentionDays: 30 },
    members: [{ id: "member-demo", userId, email: DEMO_EMAIL, role: "owner", status: "active", invitedAt: T0, joinedAt: T0 }],
    traces: [],
    notes: [],
    keys: [],
  };
}
