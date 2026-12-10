"use client";

import type { Group, StatsBody } from "../lib/stats.ts";
import { usePolled } from "./use-polled.ts";

type Body = StatsBody & { staleSince: string | null };

const ms = (v: number | null) => (v === null ? "–" : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`);
const pct = (g: Group) => (g.errorRate === null ? "–" : `${g.errors} (${Math.round(g.errorRate * 100)}%)`);

function Table({ title, groups }: { title: string; groups: Group[] }) {
  return (
    <>
      <h2>{title}</h2>
      {groups.length === 0 ? (
        <p>No calls in this window.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th align="left">Name</th>
              <th>Calls</th>
              <th>Errors</th>
              <th>Fallbacks</th>
              <th>p50</th>
              <th>p95</th>
              <th>Tokens</th>
              <th>Spend (USD)</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.name}>
                <td>{g.name}</td>
                <td align="right">{g.requests}</td>
                <td align="right">{pct(g)}</td>
                <td align="right">{g.fallbacks}</td>
                <td align="right">{ms(g.p50Ms)}</td>
                <td align="right">{ms(g.p95Ms)}</td>
                <td align="right">{g.tokens.toLocaleString()}</td>
                <td align="right">{g.spend.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** Calls per hour, errors stacked on top. The tables carry the same numbers, so colour is not the only signal. */
function Chart({ hourly }: { hourly: StatsBody["hourly"] }) {
  const max = Math.max(1, ...hourly.map((h) => h.requests));
  const H = 60;
  const total = hourly.reduce((n, h) => n + h.requests, 0);
  return (
    <>
    <svg viewBox={`0 0 ${hourly.length * 10} ${H}`} width="100%" style={{ maxWidth: 480 }} role="img" aria-label={`Calls per hour, last ${hourly.length} hours, ${total} in total`}>
      {hourly.map((h, i) => {
        const hh = (h.requests / max) * (H - 2);
        const eh = (h.errors / max) * (H - 2);
        return (
          <g key={h.start}>
            <title>{`${new Date(h.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}: ${h.requests} calls, ${h.errors} errors`}</title>
            <rect x={i * 10 + 1} y={H - hh} width={8} height={hh - eh} fill="#4c78a8" />
            <rect x={i * 10 + 1} y={H - eh} width={8} height={eh} fill="#c0392b" />
          </g>
        );
      })}
    </svg>
    <small>Calls per hour, oldest to newest, last bar is the current hour. Tallest bar: {max} calls. Red = errors.</small>
    </>
  );
}

export default function Stats() {
  const { body, failedSince } = usePolled<Body>("/api/stats", 30_000);

  if (!body) return <p>{failedSince ? "Statistics unavailable (is GATEWAY_KEY set and the gateway up?)." : "Loading…"}</p>;
  return (
    <section>
      {failedSince && <p>🟠 Stale since {failedSince.toLocaleTimeString()}: the dashboard server did not answer.</p>}
      {body.staleSince && <p>🟠 Stale since {new Date(body.staleSince).toLocaleTimeString()}: the gateway did not answer.</p>}
      {body.capped && <p>🟠 Capped at 10,000 rows: the real numbers are higher than shown.</p>}
      <p>
        Last {body.windowHours} hours: {body.total.requests} calls, {pct(body.total)} errors, {body.total.fallbacks} via fallback,
        p95 {ms(body.total.p95Ms)}, {body.total.tokens.toLocaleString()} tokens, {body.total.spend.toFixed(4)} USD.
      </p>
      <Chart hourly={body.hourly} />
      <Table title="By alias" groups={body.byAlias} />
      <Table title="By key name" groups={body.byKey} />
      <p>
        <small>Latency covers successful calls only. Rows are read from the gateway spend log, not from the providers.</small>
      </p>
    </section>
  );
}
