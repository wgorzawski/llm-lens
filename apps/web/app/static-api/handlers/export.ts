import type { AuthedContext, Route } from "../router";
import { allTraces } from "../repo/traces";
import { usageByDay } from "../repo/dashboard";

// Port of apps/api/src/controllers/export.controller.ts: the same files, built in the
// browser - traces as gzip-compressed JSON lines, daily usage as CSV.

const COST_DECIMALS = 6;

async function exportTraces(ctx: AuthedContext): Promise<Blob> {
  const lines = allTraces(ctx.db, ctx.user.userId).map((trace) => `${JSON.stringify(trace)}\n`);
  const gzip = new Blob(lines).stream().pipeThrough(new CompressionStream("gzip"));
  return new Blob([await new Response(gzip).arrayBuffer()], { type: "application/gzip" });
}

function exportUsage(ctx: AuthedContext): Blob {
  const header = "day,traces,input_tokens,output_tokens,cost_usd";
  const body = usageByDay(ctx.db, ctx.user.userId)
    .map((r) => `${r.day},${r.traceCount},${r.inputTokens},${r.outputTokens},${r.costUsd.toFixed(COST_DECIMALS)}`)
    .join("\n");
  return new Blob([`${header}\n${body}\n`], { type: "text/csv" });
}

export const exportRoutes: Route[] = [
  { method: "GET", path: "/export/traces", handler: exportTraces },
  { method: "GET", path: "/export/usage", handler: exportUsage },
];
