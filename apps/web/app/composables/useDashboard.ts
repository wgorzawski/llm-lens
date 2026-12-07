export interface DailyUsage {
  day: string;
  traceCount: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface DashboardV2 {
  series: {
    labels: string[];
    cost: number[];
    reqs: number[];
    p50: number[];
    p95: number[];
    p99: number[];
    errs: number[];
    split: Array<Record<string, number>>;
  };
  kpis: {
    spend: number; spendDelta: number | null; spendSpark: number[];
    requests: number; requestsDelta: number | null; requestsSpark: number[];
    p50: number; p50Delta: number | null;
    p95: number; p95Delta: number | null; latencySpark: number[];
    errorRate: number; errorSpark: number[];
    cacheHit: number; cacheSpark: number[];
  };
  providers: Array<{ id: string; label: string; requests: number; cost: number; avgLat: number; errRate: number }>;
  models: Array<{ model: string; provider: string; requests: number; tokensK: number; p95: number; cost: number }>;
  daily: DailyUsage[];
  totals: { traceCount: number; inputTokens: number; outputTokens: number; costUsd: number; avgDurationMs: number };
}

export function useDashboard() {
  const { apiFetch } = useApiFetch();
  const stats = ref<DashboardV2 | null>(null);
  const range = ref("24h");
  const { pending, error, run } = useRequest();

  async function fetchStats() {
    await run(async () => {
      stats.value = await apiFetch<DashboardV2>(`/orgs/me/stats?range=${range.value}`);
    });
  }

  watch(range, fetchStats);

  return { stats, range, pending, error, fetchStats };
}
