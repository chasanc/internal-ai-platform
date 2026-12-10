import { llmRow, type Row } from "./status.ts";

/** The few spend-log fields the statistics read. Everything else in a row (keys, hashes, errors, ids, bodies) is never read. */
export type StatsRow = Row & {
  request_duration_ms?: number | null;
  total_tokens?: number | null;
  spend?: number | null;
  metadata?: (NonNullable<Row["metadata"]> & { attempted_fallbacks?: number | null }) | null;
};

export type Group = {
  name: string;
  requests: number;
  errors: number;
  errorRate: number | null;
  /** Calls the gateway answered from a fallback target (metadata.attempted_fallbacks > 0). */
  fallbacks: number;
  /** Latency of successful calls only: a failed auth answers in milliseconds and would drag the numbers down. */
  p50Ms: number | null;
  p95Ms: number | null;
  tokens: number;
  spend: number;
};

export type StatsBody = {
  windowHours: number;
  /** True when the gateway or the row cap cut the window short: the numbers are then a lower bound. */
  capped: boolean;
  total: Group;
  byAlias: Group[];
  byKey: Group[];
  /** Oldest first, one bucket per hour of the window. */
  hourly: { start: string; requests: number; errors: number }[];
};

export const WINDOW_HOURS = 24;
const HOUR = 3_600_000;
export const NO_KEY_NAME = "(no key name)";

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Nearest-rank percentile of an ascending list. */
export function percentile(sorted: number[], p: number): number | null {
  return sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] : null;
}

type Acc = { g: Group; ok: number[] };
const blank = (name: string): Acc => ({
  g: { name, requests: 0, errors: 0, errorRate: null, fallbacks: 0, p50Ms: null, p95Ms: null, tokens: 0, spend: 0 },
  ok: [],
});

function add(a: Acc, r: StatsRow) {
  a.g.requests++;
  a.g.tokens += num(r.total_tokens);
  a.g.spend += num(r.spend);
  if (num(r.metadata?.attempted_fallbacks) > 0) a.g.fallbacks++;
  if (r.metadata?.status === "failure") a.g.errors++;
  else if (typeof r.request_duration_ms === "number") a.ok.push(r.request_duration_ms);
}

function finish({ g, ok }: Acc): Group {
  ok.sort((x, y) => x - y);
  return { ...g, errorRate: g.requests ? g.errors / g.requests : null, p50Ms: percentile(ok, 0.5), p95Ms: percentile(ok, 0.95) };
}

const groups = (m: Map<string, Acc>) => [...m.values()].map(finish).sort((a, b) => a.name.localeCompare(b.name));

/**
 * Totals, per alias, per key name and per hour for the last 24 hours. Rows of the gateway's own health check and rows
 * with no model group are skipped (same rule as the status view). A null status is a success. A row with no key name
 * is grouped as "(no key name)". Only key NAMES appear, never a key or its hash.
 */
export function summariseStats(rows: StatsRow[], now: number, capped: boolean): StatsBody {
  const total = blank("all");
  const byAlias = new Map<string, Acc>();
  const byKey = new Map<string, Acc>();
  const hourly = Array.from({ length: WINDOW_HOURS }, (_, i) => ({
    start: new Date(now - (WINDOW_HOURS - i) * HOUR).toISOString(),
    requests: 0,
    errors: 0,
  }));
  const get = (m: Map<string, Acc>, name: string) => m.get(name) ?? (m.set(name, blank(name)), m.get(name)!);
  for (const r of rows) {
    if (!llmRow(r)) continue;
    const ago = Math.floor((now - Date.parse(r.startTime ?? "")) / HOUR); // 0 = the latest hour
    if (!Number.isFinite(ago) || ago < 0 || ago >= WINDOW_HOURS) continue;
    add(total, r);
    add(get(byAlias, r.model_group!), r);
    add(get(byKey, r.metadata?.user_api_key_alias || NO_KEY_NAME), r);
    const h = hourly[WINDOW_HOURS - 1 - ago];
    h.requests++;
    if (r.metadata?.status === "failure") h.errors++;
  }
  return { windowHours: WINDOW_HOURS, capped, total: finish(total), byAlias: groups(byAlias), byKey: groups(byKey), hourly };
}
