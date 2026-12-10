# ADR 0006: A read-only dashboard for gateway status, config and usage

Status: proposed (2026-12-10). Becomes accepted when the dashboard's first version merges.

## Context

The gateway (ADR 0002) works, but the only ways to see its state are curl, the LiteLLM admin UI and raw spend logs. We want one small page that shows, live, whether the gateway and `support-triage` are up, how the aliases are configured, and how they are used (requests, errors, fallbacks, latency, tokens, spend). It runs next to the gateway and needs a login.

The risk is the dashboard itself: to read the gateway it needs a credential, and a page that holds an admin key is worth attacking.

## Decision

1. **A Next.js app in `dashboard/`, read-only.** It shows status, config and statistics. It cannot change the config: alias changes stay behind `make gate` (ADR 0001).
2. **Server-side only.** The browser talks to the dashboard's own route handlers. Those call the gateway and `support-triage` over the compose network. Neither is called from the browser.
3. **A route-limited key, not the master key.** The master key is used once, from a CLI step, to issue a key with `allowed_routes`: `/health/readiness`, `/model/info`, `/get/config/callbacks`, `/spend/logs/v2`. Every other route returns 403 (checked on the mock stack).
4. **Keys never reach the browser.** The UI shows a key's **name** (`user_api_key_alias`), never the key, its hash or a prefix. Handlers build responses from an allowlist of fields and drop `api_key`, `user_api_key`, user and team ids and raw error messages on the server. A test with realistic secrets in the fixture must find none of them in any response.
5. **Statistics come from `/spend/logs/v2` only**, aggregated on the server over a bounded window (24h by default, 1000 rows a page). The browser gets aggregates, never rows. The `/global/*` routes are not used (they fail for a key with no owner).
6. **Status avoids `/health`.** That route calls every model alias for real, which costs tokens. Per-alias status is derived from the logs (last success, last failure, error rate). Gateway status is `/health/readiness`. `support-triage` is up or down from `/healthz`.
7. **Login with one shared password**, stored as a scrypt hash with a per-password salt (Node's `crypto`, no dependency) in a `dashboard` schema of the existing Postgres, under a dedicated role that can touch that schema only. It can be changed from the UI (needs the current password, ends other sessions). New passwords are 12 to 256 characters. The first login is `admin` / `admin`, seeded by `init` with a must-change flag: until the password is changed, every page redirects to the change-password page and every other route returns 401 (checked in each handler, not only in the proxy). The default is live from `init` until someone signs in, so `init` runs only when the dashboard is not yet reachable by anyone else (decision 9 limits the window). If the password is forgotten, `make dashboard-reset-password` generates a random one, prints it once and ends all sessions. Login attempts are rate-limited per client address (5 failures in 15 minutes), counted before the password is checked so a parallel burst cannot exceed it.
8. **Session and request checks.** Signed, httpOnly, `sameSite=strict` cookie. Every non-GET route checks `Origin` against the dashboard's own host. The proxy's (`proxy.ts`, Next 16's name for middleware) public paths are `/login`, `/api/login` and static assets, and a test pins that list. The rate-limit key is the last `x-forwarded-for` entry, the one the reverse proxy appended; the proxy must also pass the original `Host`, or the Origin check rejects every POST.
9. **Network.** Compose publishes the dashboard on `127.0.0.1` only. Beyond a laptop it sits behind a TLS reverse proxy, never exposed directly.
10. **Live updates by polling.** Status every 5s, statistics every 30s. Each source has a timeout. On failure the UI keeps the last good value and marks it stale. Handlers cache for the interval and share one in-flight request between clients. The client does not overlap polls, backs off to 60s and pauses when the tab is hidden.

## Why

- **Server-side only** keeps the gateway credential out of the browser. It is the main control.
- **A limited key** means a breach of the dashboard can read usage but cannot create keys, call models or read other key data. Without it, a bug in one handler would be an admin compromise.
- **Name, not key** is what a person needs, and it removes the most sensitive field from every response by design.
- **The logs as the only stats source** needs one allowed route, works with a limited key, and carries what we want: duration, status, fallbacks and key name on every row.
- **Polling** because LiteLLM has no push channel. SSE would only move the polling to the server.
- **A shared password** fits a small trusted team and needs no identity provider. It is hashed, not encrypted, because a hash cannot be reversed. Post-quantum encryption (ML-KEM, ML-DSA) protects key exchange and signatures, not a stored password. A salted slow hash holds up against quantum search (Grover only halves the effective size). The place post-quantum matters is the TLS connection to the dashboard: use a proxy or runtime that offers hybrid X25519MLKEM768 (OpenSSL 3.5 or later). That is a deployment setting, not code.

## Why not

- **Editing config from the UI.** It would bypass the regression gate and would need real authentication and audit.
- **LiteLLM's own admin UI as the answer.** It is built for admins, needs the master key in a browser, and cannot show `support-triage` or our key-name rules.
- **Single sign-on.** The right next step when more than a small team uses this. A shared password gives no per-person audit trail.

## Consequences

- **Spend amounts are untested.** The mock alias costs 0.0, so only the shape is verified. The first real run (needs approval) is the first check of the numbers.
- **Spend against budget is not in v1.** It would need `/key/list` on the dashboard key, which exposes key hashes and budgets to the server. Revisit once spend values are verified.
- **PII mask hits are phase 2.** The mask hook has no counter, and adding one changes a security control, so it is its own PR.
- **`support-triage` shows up or down only.** Counts need a new endpoint there. Deferred.
- **Statistics stop at 10,000 rows per window.** The UI says so when the gateway reports the total as capped.
- **Rows with no key name** (gateway master-key calls, calls rejected before key lookup) are grouped as "(no key name)". Two keys with the same name would merge. Whether LiteLLM enforces unique names is unchecked, and the build must check it.
- **The gateway is published on `4000:4000`** with a known dev master key in the existing compose file. This ADR does not change that. Binding it to `127.0.0.1` is a separate change.
- **A shared password means no per-person audit trail.** Acceptable on a trusted network, weak beyond it.
- The dashboard adds a service, a database role and one issued key to operate. The CLI that issues the key and the one that resets the password both need access to the gateway's master key or the database.
