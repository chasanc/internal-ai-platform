"use client";

import type { StatusBody } from "../lib/status.ts";
import { usePolled } from "./use-polled.ts";

const dot = (up: boolean) => (up ? "🟢 up" : "🔴 down");
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString() : "never");

export default function Status() {
  const { body, failedSince } = usePolled<StatusBody>("/api/status", 5000);

  if (!body) return <p>{failedSince ? "Cannot reach the dashboard server." : "Loading…"}</p>;
  return (
    <section>
      {failedSince && <p>🟠 Stale since {failedSince.toLocaleTimeString()}: the dashboard server did not answer.</p>}
      <p>
        Gateway: {dot(body.gateway.up)} · support-triage: {dot(body.triage.up)}
      </p>
      <h2>Models (last hour)</h2>
      {!body.aliases ? (
        <p>Per-model data unavailable (is GATEWAY_KEY set and the gateway up?).</p>
      ) : (
        <>
          {body.aliases.staleSince && <p>🟠 Stale since {time(body.aliases.staleSince)}: the gateway did not answer.</p>}
          <table>
            <thead>
              <tr>
                <th align="left">Alias</th>
                <th>Calls</th>
                <th>Errors</th>
                <th>Last success</th>
                <th>Last failure</th>
              </tr>
            </thead>
            <tbody>
              {body.aliases.items.map((a) => (
                <tr key={a.alias}>
                  <td>{a.alias}</td>
                  <td align="right">{a.requests}</td>
                  <td align="right">{a.errorRate === null ? "–" : `${a.errors} (${Math.round(a.errorRate * 100)}%)`}</td>
                  <td align="right">{time(a.lastSuccess)}</td>
                  <td align="right">{time(a.lastFailure)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
