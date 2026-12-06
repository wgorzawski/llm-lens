import { maskPIIDeep, type ParseResult } from "@llm-lens/parsers";
import type { UnifiedTrace } from "@llm-lens/types";
import type { StaticDb } from "../db";
import { fail, STATUS } from "../http";
import { findUserById } from "../repo/users";
import { insertTrace } from "../repo/traces";

// Port of the shared ingest path in apps/api/src/controllers/traces.controller.ts. The
// outbound webhook (preferences.outboundWebhookUrl) is not called: a static page can't
// make server-side requests, and the demo must not send data anywhere.

function maskTrace(trace: UnifiedTrace): UnifiedTrace {
  return {
    ...trace,
    messages: maskPIIDeep(trace.messages),
    metadata: {
      ...trace.metadata,
      systemPrompt: trace.metadata.systemPrompt && maskPIIDeep(trace.metadata.systemPrompt),
      reasoning: trace.metadata.reasoning && maskPIIDeep(trace.metadata.reasoning),
      error: trace.metadata.error && maskPIIDeep(trace.metadata.error),
    },
    raw: maskPIIDeep(trace.raw),
  };
}

export function ingest(db: StaticDb, userId: string, apiKeyEnv: string | undefined, result: ParseResult): UnifiedTrace {
  if (!result.success) fail(STATUS.unprocessable, result.error);
  const withEnv = !result.trace.metadata.env && apiKeyEnv
    ? { ...result.trace, metadata: { ...result.trace.metadata, env: apiKeyEnv } }
    : result.trace;
  const trace = findUserById(db, userId)?.preferences["maskPII"] === true ? maskTrace(withEnv) : withEnv;
  try {
    return insertTrace(db, trace, userId);
  } catch {
    return fail(STATUS.conflict, "Trace could not be stored");
  }
}
