// Prometheus text-format exporter for the traces store (#86). Hand-written
// instead of prom-client: the numbers are scrape-time aggregations over the
// SQLite store, so there is nothing to keep in process memory, and the format
// is small enough to print directly.
//
// Totals read from the store behave as counters for rate() - rows only grow
// (retention pruning is the one case where they drop, which Prometheus reads
// as a counter reset and handles).

import { client } from "../db";

const DURATION_BUCKETS_MS = [100, 250, 500, 1000, 2500, 5000, 10000];

/** Escapes a label value per the Prometheus text exposition format. */
function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function labels(parts: Array<[string, string]>): string {
  if (parts.length === 0) return "";
  const inner = parts.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(",");
  return `{${inner}}`;
}

interface ProviderRow {
  provider: string;
  model: string;
  status: string;
  count: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  durationMs: number;
  buckets: Array<{ le: string; count: number }>;
}

const num = (v: unknown): number => Number(v ?? 0) || 0;

export async function renderMetrics(): Promise<string> {
  const bucketSelect = DURATION_BUCKETS_MS.map(
    (ms) =>
      `SUM(CASE WHEN COALESCE(json_extract(metadata, '$.durationMs'), 0) <= ${ms} THEN 1 ELSE 0 END) AS le_${ms}`,
  ).join(",\n  ");
  const result = await client.execute({
    sql: `
      SELECT
        provider,
        model,
        status,
        COUNT(*) AS count,
        SUM(COALESCE(json_extract(usage, '$.inputTokens'), 0)) AS input_tokens,
        SUM(COALESCE(json_extract(usage, '$.outputTokens'), 0)) AS output_tokens,
        SUM(COALESCE(json_extract(metadata, '$.costUsd'), 0)) AS cost_usd,
        SUM(COALESCE(json_extract(metadata, '$.durationMs'), 0)) AS duration_ms,
        ${bucketSelect}
      FROM traces
      GROUP BY provider, model, status
    `,
    args: [],
  });

  const rows: ProviderRow[] = result.rows.map((r) => ({
    provider: String(r.provider ?? "unknown"),
    model: String(r.model ?? "unknown"),
    status: String(r.status ?? "ok"),
    count: num(r.count),
    inputTokens: num(r.input_tokens),
    outputTokens: num(r.output_tokens),
    costUsd: num(r.cost_usd),
    durationMs: num(r.duration_ms),
    buckets: [
      ...DURATION_BUCKETS_MS.map((ms) => ({ le: String(ms), count: num((r as Record<string, unknown>)[`le_${ms}`]) })),
      { le: "+Inf", count: num(r.count) },
    ],
  }));

  const lines: string[] = [];

  lines.push("# HELP llmlens_traces_total Traces stored, by provider, model and status.");
  lines.push("# TYPE llmlens_traces_total counter");
  for (const r of rows) lines.push(`llmlens_traces_total${labels([["provider", r.provider], ["model", r.model], ["status", r.status]])} ${r.count}`);

  lines.push("# HELP llmlens_cost_usd_total Total trace cost in USD, by provider and model.");
  lines.push("# TYPE llmlens_cost_usd_total counter");
  for (const r of rows) lines.push(`llmlens_cost_usd_total${labels([["provider", r.provider], ["model", r.model]])} ${r.costUsd}`);

  lines.push("# HELP llmlens_input_tokens_total Total input tokens, by provider and model.");
  lines.push("# TYPE llmlens_input_tokens_total counter");
  for (const r of rows) lines.push(`llmlens_input_tokens_total${labels([["provider", r.provider], ["model", r.model]])} ${r.inputTokens}`);

  lines.push("# HELP llmlens_output_tokens_total Total output tokens, by provider and model.");
  lines.push("# TYPE llmlens_output_tokens_total counter");
  for (const r of rows) lines.push(`llmlens_output_tokens_total${labels([["provider", r.provider], ["model", r.model]])} ${r.outputTokens}`);

  lines.push("# HELP llmlens_request_duration_ms Request duration in milliseconds, by provider and model.");
  lines.push("# TYPE llmlens_request_duration_ms histogram");
  for (const r of rows) {
    const base = labels([["provider", r.provider], ["model", r.model]]);
    for (const b of r.buckets) {
      lines.push(`llmlens_request_duration_ms_bucket${labels([["provider", r.provider], ["model", r.model], ["le", b.le]])} ${b.count}`);
    }
    lines.push(`llmlens_request_duration_ms_sum${base} ${r.durationMs}`);
    lines.push(`llmlens_request_duration_ms_count${base} ${r.count}`);
  }

  lines.push("");
  return lines.join("\n");
}
