<script setup lang="ts">
import type { Ref } from "vue";
import { PROVIDERS } from "@llm-lens/types";
import type { UnifiedTrace, TraceProvider } from "@llm-lens/types";

const SEARCH_DEBOUNCE_MS = 300;

definePageMeta({ layout: "app" });

const RANGE_MS: Record<string, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function rangeToFrom(range: string): string | undefined {
  const ms = RANGE_MS[range];
  return ms ? new Date(Date.now() - ms).toISOString() : undefined;
}

const variant = useCookie<"list" | "table" | "cards">("llm-lens:traces-variant", {
  default: () => "cards",
  sameSite: "lax",
});
const route = useRoute();
const router = useRouter();
// Filter state lives in the URL: every param below is read on load, written
// back on change, and re-read on back/forward, so reload, shared links and
// history navigation all restore the same view (#101).
function queryStr(key: string, fallback = ""): string {
  const v = route.query[key];
  return typeof v === "string" ? v : fallback;
}
const filterProvider = ref<TraceProvider | "all">((queryStr("provider") as TraceProvider) || "all");
const filterModel = ref(queryStr("model", "all"));
const filterStatus = ref(queryStr("status", "all"));
const filterLatency = ref(queryStr("latency", "any"));
const filterRange = ref(queryStr("range", "30d"));
const customFrom = ref(queryStr("from"));
const customTo = ref(queryStr("to"));
const sort = ref(queryStr("sort", "recent"));
const filterName = ref(queryStr("name", "all"));
const filterEnv = ref(queryStr("env", "all"));
const filterSession = ref(queryStr("sessionId"));
const selected = ref<Set<string>>(new Set());
const showTip = ref(true);
const searchQuery = ref("");
const { theme } = useAppearance();

onKeyStroke("Escape", () => { selected.value = new Set(); });
onMounted(() => {
  const presel = route.query.select;
  if (typeof presel === "string") selected.value = new Set([presel]);
});

const settledQuery = refDebounced(searchQuery, SEARCH_DEBOUNCE_MS);
const debouncedQuery = computed(() => settledQuery.value.trim());

const { page, pending, error, fetchTraces, deleteOne, deleteMany, setStarred } = useTraces({
  get provider() { return filterProvider.value === "all" ? undefined : filterProvider.value; },
  get model() { return filterModel.value === "all" ? undefined : filterModel.value; },
  get status() { return filterStatus.value === "all" ? undefined : filterStatus.value; },
  get latency() { return filterLatency.value === "any" ? undefined : filterLatency.value; },
  get from() {
    if (filterRange.value !== "custom") return rangeToFrom(filterRange.value);
    return customFrom.value ? new Date(customFrom.value).toISOString() : undefined;
  },
  get to() {
    return filterRange.value === "custom" && customTo.value
      ? new Date(customTo.value).toISOString()
      : undefined;
  },
  get q() { return debouncedQuery.value || undefined; },
  get sort() { return sort.value; },
  get name() { return filterName.value === "all" ? undefined : filterName.value; },
  get env() { return filterEnv.value === "all" ? undefined : filterEnv.value; },
  get sessionId() { return filterSession.value || undefined; },
});

const { facets, fetchFacets } = useTraceFacets();
const initialPage = Math.max(1, Number.parseInt(queryStr("page", "1"), 10) || 1);
await Promise.all([fetchTraces((initialPage - 1) * 50), fetchFacets()]);
// A shared link can point past the last page (data changed since) — fall back
// to the last page that exists.
if (page.value.traces.length === 0 && page.value.total > 0) {
  await fetchTraces(Math.floor((page.value.total - 1) / page.value.limit) * page.value.limit);
}

const traceCount = useState("trace-count", () => 0);
watch(page, () => { traceCount.value = page.value.total; }, { immediate: true });
watch(
  [filterProvider, filterModel, filterStatus, filterLatency, sort, filterName, filterEnv, filterSession, debouncedQuery],
  () => fetchTraces(0),
);
watch(filterRange, () => { if (filterRange.value !== "custom") void fetchTraces(0); });
watch([customFrom, customTo], () => { if (filterRange.value === "custom") void fetchTraces(0); });
function clearSession() {
  filterSession.value = "";
}

const traces = computed(() => page.value.traces);

const stats = computed(() => {
  const ts = traces.value;
  const valid = ts.filter(t => t.metadata.durationMs);
  return {
    count: ts.length,
    totalCost: ts.reduce((s, t) => s + (t.metadata.costUsd ?? 0), 0),
    avgLat: valid.length
      ? Math.round(valid.reduce((s, t) => s + (t.metadata.durationMs ?? 0), 0) / valid.length)
      : 0,
    tokensIn: ts.reduce((s, t) => s + t.usage.inputTokens, 0),
    tokensOut: ts.reduce((s, t) => s + t.usage.outputTokens, 0),
  };
});

const totalPages = computed(() => Math.max(1, Math.ceil(page.value.total / page.value.limit)));
const currentPage = computed(() => Math.floor(page.value.offset / page.value.limit) + 1);

const pageNumbers = computed<Array<number | null>>(() => {
  const total = totalPages.value;
  const cur = currentPage.value;
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: Array<number | null> = [1];
  if (cur > 3) pages.push(null);
  for (let i = Math.max(2, cur - 1); i <= Math.min(total - 1, cur + 1); i++) pages.push(i);
  if (cur < total - 2) pages.push(null);
  pages.push(total);
  return pages;
});

function goToPage(p: number) {
  // The page lives in the URL; the query watcher performs the fetch, so
  // back/forward restores the same page.
  void router.replace({ query: p > 1 ? { ...queryFromState(), page: String(p) } : queryFromState() });
}

/** The URL query that represents the current filter state; managed params are
 * owned entirely by this page, defaults are omitted. */
function queryFromState(): Record<string, string> {
  const q: Record<string, string> = {};
  if (filterProvider.value !== "all") q.provider = filterProvider.value;
  if (filterModel.value !== "all") q.model = filterModel.value;
  if (filterStatus.value !== "all") q.status = filterStatus.value;
  if (filterLatency.value !== "any") q.latency = filterLatency.value;
  if (sort.value !== "recent") q.sort = sort.value;
  if (filterName.value !== "all") q.name = filterName.value;
  if (filterEnv.value !== "all") q.env = filterEnv.value;
  if (filterSession.value) q.sessionId = filterSession.value;
  if (debouncedQuery.value) q.q = debouncedQuery.value;
  if (filterRange.value !== "30d") q.range = filterRange.value;
  if (filterRange.value === "custom" && customFrom.value) q.from = customFrom.value;
  if (filterRange.value === "custom" && customTo.value) q.to = customTo.value;
  if (currentPage.value > 1) q.page = String(currentPage.value);
  return q;
}
watch(
  [filterProvider, filterModel, filterStatus, filterLatency, sort, filterName, filterEnv, filterSession, debouncedQuery, filterRange, customFrom, customTo, currentPage],
  () => { void router.replace({ query: queryFromState() }); },
);
// Back/forward and shared links: write the query back into the state. The ref
// comparisons make our own replace a no-op, and the existing filter watchers
// refetch only when a value actually changed.
watch(
  () => route.query,
  (q) => {
    const set = (r: Ref<string>, v: string, fallback: string) => { if (r.value !== v) r.value = v || fallback; };
    set(filterModel, typeof q.model === "string" ? q.model : "", "all");
    set(filterStatus, typeof q.status === "string" ? q.status : "", "all");
    set(filterLatency, typeof q.latency === "string" ? q.latency : "", "any");
    set(sort, typeof q.sort === "string" ? q.sort : "", "recent");
    set(filterName, typeof q.name === "string" ? q.name : "", "all");
    set(filterEnv, typeof q.env === "string" ? q.env : "", "all");
    set(filterSession, typeof q.sessionId === "string" ? q.sessionId : "", "");
    const provider = typeof q.provider === "string" ? (q.provider as TraceProvider) : "all";
    if (filterProvider.value !== provider) filterProvider.value = provider;
    const range = typeof q.range === "string" ? q.range : "30d";
    if (filterRange.value !== range) filterRange.value = range;
    set(customFrom, typeof q.from === "string" ? q.from : "", "");
    set(customTo, typeof q.to === "string" ? q.to : "", "");
    if (searchQuery.value !== (typeof q.q === "string" ? q.q : "")) searchQuery.value = typeof q.q === "string" ? q.q : "";
    const p = Math.max(1, Number.parseInt(String(q.page ?? "1"), 10) || 1);
    const targetOffset = (p - 1) * page.value.limit;
    if (page.value.offset !== targetOffset) void fetchTraces(targetOffset);
  },
);

function toggleSelect(id: string) {
  selected.value = toggleInSet(selected.value, id);
}

function openTrace(id: string) {
  void navigateTo(`/traces/${id}`);
}

const toast = useToast();

async function onRowMenuSelect(t: UnifiedTrace, action: string) {
  if (action === "delete") {
    try { await deleteOne(t.id); await fetchTraces(page.value.offset); toast.success("Trace deleted"); }
    catch (err) { toast.error(err); }
  } else if (action === "star") {
    try { await setStarred(t.id, !t.starred); await fetchTraces(page.value.offset); toast.success(t.starred ? "Removed from starred" : "Added to starred"); }
    catch (err) { toast.error(err); }
  } else if (action === "copy-link") {
    void copyWithToast(`${window.location.origin}/traces/${t.id}`, "Link copied");
  }
}

async function deleteSelected() {
  const count = selected.value.size;
  try {
    await deleteMany([...selected.value]);
    selected.value = new Set();
    await fetchTraces(0);
    toast.success(`${count} ${count === 1 ? "trace" : "traces"} deleted`);
  } catch (err) {
    toast.error(err);
  }
}

function exportSelected() {
  const rows = traces.value.filter(t => selected.value.has(t.id));
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
  downloadBlob(blob, `traces-export-${Date.now()}.json`);
  toast.success(`Exported ${rows.length} ${rows.length === 1 ? "trace" : "traces"}`);
}

function compareDiff() {
  const [a, b] = [...selected.value];
  if (a && b) void navigateTo(`/traces/diff?a=${a}&b=${b}`);
}

const providerOptions = [
  { id: "all", label: "All providers" },
  ...(Object.keys(PROVIDERS) as TraceProvider[]).map((id) => ({ id, label: PROVIDERS[id].label, swatch: id })),
];
const modelOptions = computed(() => [
  { id: "all", label: "All models" },
  ...facets.value.models.map((m) => ({ id: m.model, label: m.model, hint: String(m.count) })),
]);
const nameOptions = computed(() => [
  { id: "all", label: "All features" },
  ...facets.value.names.map((n) => ({ id: n.name, label: n.name, hint: String(n.count) })),
]);
const envOptions = computed(() => [
  { id: "all", label: "All environments" },
  ...facets.value.envs.map((e) => ({ id: e.env, label: e.env, hint: String(e.count) })),
]);
const statusOptions = [
  { id: "all",  label: "All statuses" },
  { id: "ok",   label: "OK",      dot: "ok"   as const },
  { id: "warn", label: "Warning", dot: "warn" as const },
  { id: "err",  label: "Error",   dot: "err"  as const },
];
const latencyOptions = [
  { id: "any",      label: "Any" },
  { id: "fast",     label: "Fast",      hint: "< 500ms" },
  { id: "med",      label: "Medium",    hint: "0.5–1.5s" },
  { id: "slow",     label: "Slow",      hint: "> 1.5s" },
  { id: "verySlow", label: "Very slow", hint: "> 5s" },
];
const rangeOptions = [
  { id: "15m",    label: "Last 15m" },
  { id: "1h",     label: "Last 1h" },
  { id: "24h",    label: "Last 24h" },
  { id: "7d",     label: "Last 7 days" },
  { id: "30d",    label: "Last 30 days" },
  { id: "all",    label: "All time" },
  { id: "_div",   label: "",  divider: true },
  { id: "custom", label: "Custom range…" },
];
const sortOptions = [
  { id: "recent",  label: "Most recent" },
  { id: "latency", label: "Latency (desc)" },
  { id: "cost",    label: "Cost (desc)" },
  { id: "tokens",  label: "Tokens (desc)" },
];

</script>

<template>
      <!-- topbar -->
      <div class="topbar">
        <div class="crumbs">
          <span class="here">Traces</span>
        </div>
        <div class="search">
          <AppIcon name="search" :size="12" />
          <input v-model="searchQuery" placeholder="Search traces, models, prompts…" >
          <span v-if="!searchQuery" class="kbd">⌘K</span>
          <span v-else class="kbd" style="cursor:pointer" @click="searchQuery = ''">✕</span>
        </div>
        <div class="tb-actions">
          <button class="icon-btn" title="Refresh" :disabled="pending" @click="fetchTraces(page.offset)">
            <AppIcon name="refresh" :size="14" />
          </button>
          <div class="vsep" />
          <button class="icon-btn" title="Toggle theme" @click="theme = theme === 'dark' ? 'light' : 'dark'">
            <AppIcon :name="theme === 'dark' ? 'sun' : 'moon'" :size="14" />
          </button>
          <button class="icon-btn" title="Settings" @click="navigateTo('/settings')">
            <AppIcon name="settings" :size="14" />
          </button>
        </div>
      </div>

      <!-- subbar -->
      <div class="subbar">
        <FilterChip
          icon="filter"
          :value="filterProvider"
          default-value="all"
          :options="providerOptions"
          :width="170"
          @change="filterProvider = $event as TraceProvider | 'all'"
        />
        <FilterChip
          label="Model"
          :value="filterModel"
          default-value="all"
          :options="modelOptions"
          :width="230"
          @change="filterModel = $event"
        />
        <FilterChip
          v-if="facets.names.length"
          label="Feature"
          :value="filterName"
          default-value="all"
          :options="nameOptions"
          :width="230"
          @change="filterName = $event"
        />
        <FilterChip
          v-if="facets.envs.length > 1"
          label="Env"
          :value="filterEnv"
          default-value="all"
          :options="envOptions"
          :width="190"
          @change="filterEnv = $event"
        />
        <button v-if="filterSession" class="session-chip" title="Clear session filter" @click="clearSession">
          session {{ filterSession.slice(0, 12) }} <AppIcon name="x" :size="10" />
        </button>
        <FilterChip
          label="Status"
          :value="filterStatus"
          default-value="all"
          :options="statusOptions"
          :width="170"
          @change="filterStatus = $event"
        />
        <FilterChip
          label="Latency"
          :value="filterLatency"
          default-value="any"
          :options="latencyOptions"
          :width="200"
          @change="filterLatency = $event"
        />
        <FilterChip
          label="Range"
          :value="filterRange"
          default-value="30d"
          :options="rangeOptions"
          :width="180"
          @change="filterRange = $event"
        />
        <div v-if="filterRange === 'custom'" class="custom-range">
          <input v-model="customFrom" type="date" >
          <span style="color:var(--text-3)">→</span>
          <input v-model="customTo" type="date" >
        </div>
        <button class="chip-plain" style="color:var(--text-2)">
          <AppIcon name="plus" :size="11" /> filter
        </button>

        <div style="flex:1" />

        <FilterChip
          icon="sort"
          label="Sort"
          :value="sort"
          default-value="recent"
          :options="sortOptions"
          align="right"
          :width="180"
          @change="sort = $event"
        />
        <div class="segmented" role="tablist" aria-label="View">
          <button :class="{ active: variant === 'list' }" @click="variant = 'list'">
            <AppIcon name="list" :size="12" /> List
          </button>
          <button :class="{ active: variant === 'table' }" @click="variant = 'table'">
            <AppIcon name="table" :size="12" /> Table
          </button>
          <button :class="{ active: variant === 'cards' }" @click="variant = 'cards'">
            <AppIcon name="grid" :size="12" /> Cards
          </button>
        </div>
      </div>

      <!-- content -->
      <div class="content">

        <!-- content header -->
        <div class="content-header">
          <div class="content-title-row">
            <div class="content-title">Traces</div>
            <div class="content-sub">
              <template v-if="pending">Loading traces…</template>
              <template v-else>{{ stats.count }} traces · auto-refresh</template>
            </div>
          </div>
          <div class="content-stats">
            <div class="stat-box">
              <div class="label">Cost · 24h</div>
              <div class="val">{{ pending ? "—" : fmtUsd(stats.totalCost) }}</div>
            </div>
            <div class="stat-box">
              <div class="label">Avg latency</div>
              <div class="val">{{ pending ? "—" : fmtMs(stats.avgLat) }}</div>
            </div>
            <div class="stat-box">
              <div class="label">Tokens · in / out</div>
              <div class="val">
                {{ pending ? "—" : fmtN(stats.tokensIn) }}
                <span class="unit">/</span>
                {{ pending ? "—" : fmtN(stats.tokensOut) }}
              </div>
            </div>
          </div>
        </div>

        <!-- tip strip -->
        <div v-if="showTip && !pending" class="tip-strip">
          <span class="dot" style="background:var(--accent)" />
          <span class="label">tip</span>
          <span>Click a row to open trace detail. Use checkboxes to select traces for bulk actions.</span>
          <span class="x" @click="showTip = false"><AppIcon name="x" :size="11" /></span>
        </div>

        <!-- error -->
        <div v-if="error" class="error-strip">{{ error }}</div>

        <TracesListView
          v-if="variant === 'list'"
          :traces="traces"
          :selected="selected"
          :pending="pending"
          @toggle-select="toggleSelect"
          @row-click="openTrace"
          @row-menu-select="onRowMenuSelect"
        />

        <TracesTableView
          v-else-if="variant === 'table'"
          :traces="traces"
          :selected="selected"
          :pending="pending"
          @toggle-select="toggleSelect"
          @row-click="openTrace"
          @row-menu-select="onRowMenuSelect"
        />

        <TracesCardsView
          v-else-if="variant === 'cards'"
          :traces="traces"
          :selected="selected"
          :pending="pending"
          @toggle-select="toggleSelect"
          @row-click="openTrace"
          @row-menu-select="onRowMenuSelect"
        />

        <!-- empty state -->
        <div v-if="!pending && traces.length === 0 && !error" class="empty-state">
          <div class="empty-icon"><AppIcon name="activity" :size="28" /></div>
          <div class="empty-title">No traces yet</div>
          <div class="empty-sub">
            POST a trace to <code>/api/traces/anthropic</code> to get started.
          </div>
        </div>

        <!-- pager -->
        <div v-if="!pending && totalPages > 1" class="pager">
          <div style="color:var(--text-2);font-size:12px">
            Showing <span class="mono" style="color:var(--text-0)">{{ (currentPage - 1) * page.limit + 1 }}–{{ Math.min(currentPage * page.limit, page.total) }}</span>
            of <span class="mono" style="color:var(--text-0)">{{ page.total.toLocaleString() }}</span>
          </div>
          <div class="controls">
            <button class="pager-btn" :class="{ disabled: currentPage === 1 }" :disabled="currentPage === 1" @click="goToPage(currentPage - 1)">‹</button>
            <template v-for="(p, i) in pageNumbers" :key="i">
              <button
                v-if="p !== null"
                class="pager-btn"
                :class="{ active: p === currentPage }"
                @click="goToPage(p)"
              >{{ p }}</button>
              <button v-else class="pager-btn" style="color:var(--text-3);cursor:default">…</button>
            </template>
            <button class="pager-btn" :class="{ disabled: currentPage === totalPages }" :disabled="currentPage === totalPages" @click="goToPage(currentPage + 1)">›</button>
          </div>
        </div>

      </div><!-- /content -->

    <div v-if="selected.size > 0" class="bulkbar">
      <span class="count">{{ selected.size }}</span>
      <span style="color:var(--text-1)">selected</span>
      <span class="sep" />
      <button class="primary" :disabled="selected.size !== 2" @click="compareDiff">
        <AppIcon name="diff" :size="12" /> Compare diff
        <span v-if="selected.size !== 2" style="color:var(--text-3);margin-left:4px;font-size:10px">(need 2)</span>
      </button>
      <button><AppIcon name="replay" :size="12" /> Replay</button>
      <button><AppIcon name="note" :size="12" /> Annotate</button>
      <button @click="exportSelected"><AppIcon name="export" :size="12" /> Export</button>
      <span class="sep" />
      <button title="Delete selected" @click="deleteSelected"><AppIcon name="trash" :size="12" /></button>
      <span class="sep" />
      <button @click="selected = new Set()">
        Clear <span class="kbd">esc</span>
      </button>
    </div>

</template>

<style scoped>
/* Topbar */
.topbar {
  height: var(--topbar-h);
  border-bottom: 1px solid var(--border-0);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 16px;
  background: var(--bg-1);
  flex-shrink: 0;
}
.crumbs {
  display: flex; align-items: center; gap: 6px;
  font-size: 13px; color: var(--text-1);
  white-space: nowrap;
}
.crumbs .sep { color: var(--text-3); }
.crumbs .here { color: var(--text-0); font-weight: 500; }
.search {
  flex: 1; max-width: 480px; margin: 0 auto;
  display: flex; align-items: center; gap: 8px;
  background: var(--bg-2);
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  padding: 5px 10px;
  color: var(--text-2);
  height: 28px;
}
.search input { flex: 1; font-size: 12px; background: transparent; border: 0; outline: 0; color: var(--text-0); }
.search input::placeholder { color: var(--text-2); }
.search .kbd {
  font-family: var(--font-mono); font-size: 10px; color: var(--text-2);
  background: var(--bg-3); border: 1px solid var(--border-1);
  padding: 1px 5px; border-radius: 3px;
}
.tb-actions { display: flex; gap: 4px; align-items: center; margin-left: auto; }
.icon-btn {
  width: 28px; height: 28px;
  display: grid; place-items: center;
  border-radius: var(--radius-sm);
  color: var(--text-1);
}
.icon-btn:hover { background: var(--bg-2); color: var(--text-0); }
.vsep { width: 1px; height: 20px; background: var(--border-1); margin: 0 4px; }

/* Subbar */
.subbar {
  height: 42px;
  border-bottom: 1px solid var(--border-0);
  display: flex; align-items: center; gap: 8px;
  padding: 0 16px;
  background: var(--bg-1);
  font-size: 12px;
  flex-shrink: 0;
}
.chip-plain {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  background: var(--bg-2);
  border: 1px solid var(--border-1);
  color: var(--text-1);
  font-size: 12px;
  cursor: pointer;
  height: 24px;
  white-space: nowrap;
}
.chip-plain:hover { color: var(--text-0); border-color: var(--border-2); }
.session-chip {
  display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px;
  border: 1px solid var(--accent-border); border-radius: 6px; background: transparent;
  color: var(--accent); font-family: var(--font-mono); font-size: 11px; cursor: pointer;
}
.custom-range {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 0 6px; height: 24px;
  background: var(--bg-2); border: 1px solid var(--border-1);
  border-radius: 4px;
}
.custom-range input[type="date"] {
  background: transparent; border: 0; outline: 0;
  color: var(--text-0); font-size: 11px; font-family: var(--font-mono);
  width: 92px;
}
.segmented {
  display: inline-flex;
  background: var(--bg-2);
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  padding: 2px;
  height: 28px;
}
.segmented button {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 0 10px;
  font-size: 12px;
  border-radius: 4px;
  color: var(--text-1);
  height: 22px;
}
.segmented button:hover { color: var(--text-0); }
.segmented button.active {
  background: var(--bg-3);
  color: var(--text-0);
  box-shadow: 0 0 0 1px var(--border-1);
}

/* Content */
.content {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--bg-1);
}
.content::-webkit-scrollbar { width: 8px; height: 8px; }
.content::-webkit-scrollbar-thumb { background: var(--border-1); border-radius: 4px; }
.content::-webkit-scrollbar-track { background: transparent; }

.content-header {
  padding: 18px 20px 14px;
  display: flex; align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
}
.content-title-row { display: flex; flex-direction: column; gap: 4px; }
.content-title { font-size: 18px; font-weight: 600; letter-spacing: -0.02em; }
.content-sub { font-size: 12px; color: var(--text-2); }
.content-stats { display: flex; gap: 18px; }
.stat-box .label {
  font-size: 10px; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-2); font-weight: 500;
}
.stat-box .val {
  font-family: var(--font-mono);
  font-size: 16px; color: var(--text-0);
  font-weight: 500; margin-top: 2px;
  font-feature-settings: "tnum";
}
.stat-box .val .unit { color: var(--text-2); font-size: 12px; margin: 0 2px; }

/* Tip strip */
.tip-strip {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 12px;
  margin: 0 20px 12px;
  background: var(--bg-2);
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  font-size: 12px; color: var(--text-1);
}
.tip-strip .label {
  color: var(--text-2); font-family: var(--font-mono);
  font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em;
}
.tip-strip .x { margin-left: auto; color: var(--text-3); cursor: pointer; }
.tip-strip .x:hover { color: var(--text-0); }

/* Error strip */
.error-strip {
  margin: 0 20px 12px;
  padding: 10px 14px;
  background: oklch(0.68 0.20 25 / 0.08);
  border: 1px solid oklch(0.68 0.20 25 / 0.35);
  border-radius: var(--radius-md);
  font-size: 12px; color: var(--danger);
}

/* Pager */
.pager {
  padding: 12px 20px 20px;
  display: flex; align-items: center;
  justify-content: space-between;
  color: var(--text-2); font-size: 12px;
}
.pager .controls { display: flex; gap: 4px; align-items: center; }
.pager-btn {
  height: 26px; min-width: 26px; padding: 0 8px;
  border: 1px solid var(--border-1); border-radius: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 12px; font-family: var(--font-mono);
  color: var(--text-1); background: var(--bg-2);
}
.pager-btn:hover { color: var(--text-0); border-color: var(--border-2); }
.pager-btn.disabled { color: var(--text-3); cursor: not-allowed; }
.pager-btn.active { background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent); }

/* Empty state */
.empty-state {
  display: flex; flex-direction: column; align-items: center;
  padding: 80px 20px; text-align: center;
  color: var(--text-2);
}
.empty-icon { color: var(--text-3); margin-bottom: 14px; }
.empty-title { font-size: 15px; font-weight: 500; color: var(--text-1); margin-bottom: 6px; }
.empty-sub { font-size: 12px; color: var(--text-2); }
.empty-sub code {
  font-family: var(--font-mono); font-size: 11px;
  background: var(--bg-3); border: 1px solid var(--border-1);
  padding: 1px 4px; border-radius: 3px; color: var(--text-0);
}

/* Bulk bar */
.bulkbar {
  position: fixed;
  bottom: 12px; left: calc(var(--sidebar-w) + 50%);
  transform: translateX(-50%);
  width: max-content;
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: var(--radius-lg);
  padding: 6px 8px 6px 12px;
  display: flex; align-items: center; gap: 8px;
  font-size: 12px;
  box-shadow: 0 8px 24px rgba(0,0,0,.4), 0 0 0 1px rgba(255,255,255,.02);
  z-index: 10;
}
.bulkbar .count {
  color: var(--text-0); font-weight: 500;
  font-feature-settings: "tnum"; font-family: var(--font-mono);
}
.bulkbar .sep { width: 1px; height: 16px; background: var(--border-1); }
.bulkbar button {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 8px; border-radius: 4px; color: var(--text-1);
}
.bulkbar button:hover { background: var(--bg-4); color: var(--text-0); }
.bulkbar button.primary { color: var(--accent); }
.bulkbar .kbd {
  font-family: var(--font-mono); font-size: 10px;
  color: var(--text-3); background: var(--bg-2);
  border: 1px solid var(--border-1);
  padding: 0 4px; border-radius: 3px; margin-left: 2px;
}

</style>
