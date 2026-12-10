import { config } from "../../lib/gateway.ts";
import { requirePage } from "../../lib/guard.ts";

export const dynamic = "force-dynamic";

const dash = (v: string | number | null) => (v === null ? "–" : v);

export default async function Config() {
  await requirePage();
  const c = await config().catch(() => null);
  return (
    <main>
      <h1>Gateway config</h1>
      <p>
        <a href="/">← Status</a> · read-only: alias changes go through <code>make gate</code> and a deploy.
      </p>
      {!c ? (
        <p>Config unavailable (is GATEWAY_KEY set and the gateway up?).</p>
      ) : (
        <>
          {c.stale && <p>🟠 Stale since {new Date(c.at).toLocaleTimeString()}: the gateway did not answer.</p>}
          <h2>Models</h2>
          <table>
            <thead>
              <tr>
                <th align="left">Alias</th>
                <th align="left">Model</th>
                <th>Timeout (s)</th>
              </tr>
            </thead>
            <tbody>
              {c.value.models.map((m) => (
                <tr key={m.alias}>
                  <td>{m.alias}</td>
                  <td>{dash(m.model)}</td>
                  <td align="right">{dash(m.timeout)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Routing</h2>
          <ul>
            <li>Strategy: {dash(c.value.router.strategy)}</li>
            <li>Retries: {dash(c.value.router.retries)} · timeout: {dash(c.value.router.timeout)}s</li>
            <li>Cooldown: {dash(c.value.router.cooldownSeconds)}s after {dash(c.value.router.allowedFails)} failures</li>
            {c.value.router.fallbacks.map((f) => (
              <li key={f.alias}>
                Fallback: {f.alias} → {f.to.join(", ")}
              </li>
            ))}
          </ul>
          <h2>Callbacks</h2>
          <ul>
            {c.value.callbacks.map((cb) => (
              <li key={cb.name}>
                {cb.name} ({dash(cb.type)})
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
