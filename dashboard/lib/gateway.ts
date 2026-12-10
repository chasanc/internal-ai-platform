import { buildStatus, summarise, type Row, type Sources } from "./status.ts";
import { buildConfig, type ConfigBody } from "./config.ts";
import { summariseStats, WINDOW_HOURS, type StatsBody, type StatsRow } from "./stats.ts";
import { getJson, shared, type Shared } from "./upstream.ts";

const gateway = () => process.env.GATEWAY_URL ?? "http://127.0.0.1:4000";
const triage = () => process.env.TRIAGE_URL ?? "http://127.0.0.1:8000";
// The route-limited key (ADR 0006 decision 3), never the master key. Without it only the alias table is unavailable.
const key = () => process.env.GATEWAY_KEY;

const WINDOW_MS = 60 * 60 * 1000;
const PAGE = 1000;
const MAX_PAGES = 5; // shortcut: 5000 rows an hour, past that a busy alias looks quieter; upgrade with the stats view

const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

/** Spend-log rows of the last `windowMs`, newest pages first, at most `maxPages` of 1000. `capped`: there was more. */
async function fetchRows<T>(k: string, windowMs: number, maxPages: number): Promise<{ rows: T[]; capped: boolean }> {
  // The route rejects a request without both dates (checked on the live gateway); UTC, end a minute ahead of now.
  const range = `start_date=${encodeURIComponent(sqlTime(Date.now() - windowMs))}&end_date=${encodeURIComponent(sqlTime(Date.now() + 60_000))}`;
  const rows: T[] = [];
  let capped = false;
  for (let page = 1; page <= maxPages; page++) {
    const url = `${gateway()}/spend/logs/v2?${range}&page=${page}&page_size=${PAGE}`;
    const body = (await getJson(url, k, 10_000)) as { data?: T[]; total_pages?: number; total_is_capped?: boolean };
    rows.push(...(body.data ?? []));
    capped ||= body.total_is_capped === true;
    if (page >= (body.total_pages ?? 1)) return { rows, capped };
  }
  return { rows, capped: true };
}

async function aliasStatus() {
  const k = key();
  if (!k) throw new Error("GATEWAY_KEY is not set");
  const info = (await getJson(`${gateway()}/model/info`, k)) as { data?: { model_name?: string }[] };
  const models = (info.data ?? []).flatMap((m) => (m.model_name ? [m.model_name] : []));
  return summarise(models, (await fetchRows<Row>(k, WINDOW_MS, MAX_PAGES)).rows);
}

const STATS_WINDOW_MS = WINDOW_HOURS * 3_600_000;
const STATS_MAX_PAGES = 10; // shortcut: 10,000 rows a day, past that the numbers are a lower bound and say so; upgrade to a SQL aggregate

async function statsBody() {
  const k = key();
  if (!k) throw new Error("GATEWAY_KEY is not set");
  const { rows, capped } = await fetchRows<StatsRow>(k, STATS_WINDOW_MS, STATS_MAX_PAGES);
  return summariseStats(rows, Date.now(), capped);
}

const g = globalThis as { __dashboardSources?: Sources };

// A failed probe is the answer "down", so it is cached as false rather than kept as a stale "up".
const up = (url: () => string, k?: () => string | undefined) => {
  const read = shared(5000, () => getJson(url(), k?.()).then(() => true, () => false));
  return async () => (await read()).value;
};

/** One set of cached sources per server process (survives dev hot reloads like the login limiter). */
export function sources(): Sources {
  const read = shared(5000, aliasStatus);
  return (g.__dashboardSources ??= {
    gatewayUp: up(() => `${gateway()}/health/readiness`, key),
    triageUp: up(() => `${triage()}/healthz`),
    aliases: read,
  });
}

export const status = () => buildStatus(sources());

async function configBody() {
  const k = key();
  if (!k) throw new Error("GATEWAY_KEY is not set");
  const [info, callbacks] = await Promise.all([
    getJson(`${gateway()}/model/info`, k),
    getJson(`${gateway()}/get/config/callbacks`, k),
  ]);
  return buildConfig(info, callbacks);
}

const gs = globalThis as { __dashboardStats?: () => Promise<Shared<StatsBody>> };
/** A day of rows is up to ten calls, so it is read at most every 30s however many tabs are open. Throws if never read. */
export const stats = () => (gs.__dashboardStats ??= shared(30_000, statsBody))();

const gc = globalThis as { __dashboardConfig?: () => Promise<Shared<ConfigBody>> };
/** The config changes only on a deploy, so 30s is plenty. Throws if it has never been read. */
export const config = () => (gc.__dashboardConfig ??= shared(30_000, configBody))();
