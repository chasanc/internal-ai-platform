# Architecture

```mermaid
flowchart TD
    H[Helpdesk] -->|webhook + secret| S[support-triage service]
    S -.->|poll, if no webhook| H
    S -->|mask PII| M[gateway/pii.py]
    M --> G[LiteLLM gateway + mask hook]
    G -->|alias, retry, one fallback| P1[Provider A]
    G --> P2[Provider B]
    S -->|private note draft| H
    R[(registry/ YAML)] -->|aliases, budgets| K[issue_keys.py]
    K -->|per-tool keys| G
    E[evals/] -->|gate on prompt or model change| G
```

## Parts

| Part | What it does |
|---|---|
| `services/support-triage/` | Webhook in (or polled from a helpdesk without one), masked text (plus an optional account line looked up by sender email) to the gateway, validated result out as a private note. One fallback path (ADR 0005). |
| `gateway/` | LiteLLM config (aliases, fallback, no message logging) and the PII and financial-id masker, which also runs in the gateway on every request (ADR 0002). |
| `registry/` | One YAML per tool; tier is derived from data class and review. CI checks it (ADR 0003). |
| `evals/` | Field-level scoring with Wilson intervals and a paired test; the gate blocks regressions (ADR 0004). `evals/tools.py` scores the department tools. |
| `tools/` | Small department tools (engineering, marketing, finance, people, supply): prompt, contract, golden set. |
| `templates/python-service/` | Starting point for a new service. |
| `dashboard/` | Read-only Next.js dashboard for gateway status, config and statistics (ADR 0006). A Compose service on `127.0.0.1:3000`. Login, status, config and statistics views exist; PII mask hits are still to come. It reads the gateway with a route-limited key, never the master key, and keeps its login in its own Postgres schema. |

## Request flow

1. The helpdesk posts a ticket to `/webhook`, or, when it has no webhook, the service polls it for updated tickets (`POLL_URL`, one instance). Both paths run the same steps below.
2. The service checks the kill switch and idempotency, then masks PII.
3. It calls the gateway with an alias, not a model name.
4. The reply is parsed against the strict contract. Anything invalid goes down the fallback path and nothing is written.
5. In shadow mode the draft is dropped; otherwise it is posted as a private note.

## Change flow

A prompt, model or dataset change needs a fresh `evals/results/candidate.json` in the PR. The gate fails if a schema or category floor is missed, or if the candidate is significantly worse than the baseline.
