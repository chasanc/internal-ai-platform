"use client";

import { useEffect, useState } from "react";
import type { StatusBody } from "../lib/status.ts";

const EVERY_MS = 5000;
const MAX_BACKOFF_MS = 60_000;

const dot = (up: boolean) => (up ? "🟢 up" : "🔴 down");
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString() : "never");

export default function Status() {
  const [body, setBody] = useState<StatusBody | null>(null);
  const [failedSince, setFailedSince] = useState<Date | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let delay = EVERY_MS;
    let stopped = false;
    // The next poll starts after this one ends (no overlap), backs off on failure, and waits while the tab is hidden.
    const poll = async () => {
      if (document.hidden) return void (timer = setTimeout(poll, EVERY_MS));
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        if (res.status === 401) return void (location.href = "/login");
        if (!res.ok) throw new Error(String(res.status));
        setBody(await res.json());
        setFailedSince(null);
        delay = EVERY_MS;
      } catch {
        setFailedSince((s) => s ?? new Date());
        delay = Math.min(delay * 2, MAX_BACKOFF_MS);
      }
      if (!stopped) timer = setTimeout(poll, delay);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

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
