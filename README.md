# internal-ai-platform

[![ci](https://github.com/chasanc/internal-ai-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/chasanc/internal-ai-platform/actions/workflows/ci.yml)

A reference implementation of an internal AI platform: how to choose a model, prove a change is safe, and keep tools governed. Everything is synthetic and fictional.

**The problem:** teams adopt AI tools quickly, and nobody can say which model to use, whether a prompt or model change made things worse, or which tools touch sensitive data. This repo answers those three questions with working code instead of slides.

**Headline result:** on 50 synthetic support tickets, the cheapest model (Claude Haiku) matched the larger models on category at about 5% of Sonnet's cost per ticket. The numbers, intervals and caveats are below and in ADR 0001.

## What you get

- **Model and prompt changes are tested, not guessed.** A CI gate blocks a change that is significantly worse than the baseline (paired exact test, not an eyeball comparison), and the results carry confidence intervals. Proven on 50 synthetic tickets; see Results below for how small that is.
- **Sensitive data is masked before it leaves.** Ticket text is masked in the service and again inside the gateway on every request. The masker is regex only, and Honest limits says what it misses.
- **One governed list of AI tools.** Each tool is a YAML file in the registry; its risk tier is derived from the data it touches and whether a human reviews it, and CI enforces the rule. Each tool gets its own gateway key, alias and budget.
- **It fails safe.** A kill switch, a shadow mode that drafts but posts nothing, and a single fallback path that writes nothing and leaves the ticket in the normal queue. A retried ticket never gets a second note, including behind a load balancer (Postgres claim store, tested in a local two-instance stack).
- **It fits the helpdesk you have.** A webhook in, or a poller for a helpdesk without one, and a private note out. Both adapters are tested against fakes only, never a live helpdesk.
- **Cheap by default.** The smallest model that passes the gate is the baseline; on the synthetic set that is about 5% of Sonnet's cost per ticket.

Everything here runs on synthetic data with a mock model unless you opt in to real calls.

## What is here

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

More detail on each part is in [`docs/architecture.md`](docs/architecture.md).

- **`evals/`**: field-level evaluation with confidence intervals, a paired regression test and a CI gate. See ADR 0001 for a four-model comparison and ADR 0004 for why not an LLM judge.
- **`services/support-triage/`**: a service that drafts private notes from a helpdesk webhook, or by polling a helpdesk that has none, with a kill switch, shadow mode, idempotency and one fallback path.
- **`gateway/`**: LiteLLM config with aliases and one fallback, plus a PII and financial-id masker that also runs inside the gateway on every request.
- **`registry/`**: tool registry in YAML. Tier is derived from data class and human review; CI enforces it.
- **`tools/`**: six small tools (engineering, two for marketing, finance, people, supply), each with a prompt, a contract and a golden set. `competitor-digest` summarises crawled public page text; the crawl and the delivery stay outside this repo.
- **`examples/`** and [`docs/using-the-gateway.md`](docs/using-the-gateway.md): a client in Python, TypeScript, Go and C# and example calls for each department, with the rules every caller follows.
- **`docs/`**: architecture and decision records, and [`docs/load-balancing.md`](docs/load-balancing.md) for running several instances (`make up-ha smoke-ha`), and [`docs/deploying.md`](docs/deploying.md) for what AWS or GCP would need (untested there).

## Results

Four models on the same 50 synthetic support tickets, prompt v3 (the current service prompt), one run each (raw files in `evals/results/v3-*.json`; the earlier v2 runs are in `evals/results/v2-*.json`; reasoning and caveats in ADR 0001):

| model | category | priority | needs_human | schema | p95 latency | $/ticket |
|---|---|---|---|---|---|---|
| claude-haiku-5-5 | 0.98 | 0.90 | 0.90 | 1.00 | 2.1 s | 0.000156 |
| claude-sonnet-5-5 | 0.96 | 0.84 | 0.86 | 0.96 | 3.4 s | 0.002976 |
| gpt-5.4-mini-2026-03-17 | 0.92 | 0.84 | 0.84 | 1.00 | 1.2 s | 0.000671 |
| gpt-5.5-2026-04-23 | 0.96 | 0.86 | 0.92 | 1.00 | 3.5 s | 0.006159 |

At n = 50 a 2-point gap is one ticket, so differences of a few points are within noise. v3 against v2: no model changed significantly on category (paired test, all p = 1.0). The cheapest model that passes the gate (haiku) is the baseline. Latency is from one run, so treat it as rough. On the 12-case account set (haiku only) category, priority and needs_human were each 0.83, one reply failed the schema, and no draft repeated an account value (0 of 12); that set is small and not gated.

## Run it

```
uv sync
make test                 # no real model calls: tests block them
make gate                 # compare candidate to baseline
make up smoke             # local stack, mock model, no provider keys
```

To change the demo webhook secret, set `WEBHOOK_SECRET` in your shell or in `.env` (`openssl rand -hex 32`); the stack and `make smoke` both read it.

Real model calls are off by default. `make eval`, `make up-real` and `make smoke-real` spend money and need keys in `.env`; the last two also need `CONFIRM_REAL_AI=yes`.

## Honest limits

This is a reference implementation, not a production-ready platform.

### Evaluation

The main evaluation uses 50 tickets and one run per model. The priority rubric was tuned using the same labels included in the evaluation.

A separate 20-ticket held-out run of Haiku scored 0.90 on priority, with an interval from 0.70 to 0.97. That result is encouraging, but the dataset is small and the same author labelled it.

Each department tool has a 16-item golden dataset. Those datasets have only been run against a stub that returns the expected answer. They test the evaluation pipeline, not model quality.

Prompt v3 adds an optional account line. It was run once per model on the main golden dataset. Haiku was also run on the 12-ticket account dataset and the 20-ticket held-out dataset. The baseline and `candidate.json` contain the Haiku v3 results.

These evaluations call models directly. They do not exercise the gateway, account lookup, or full service path.

### Data masking

The masker uses regular expressions for email addresses, payment cards, phone numbers, addresses, IBANs, keyword-led account numbers, and tax IDs.

It does not reliably catch names, free-form addresses, or account numbers without a nearby keyword. Model replies are not masked.

The gateway applies the masker to every request as a second layer. That hook has unit tests and loads in the mock stack. The mock model ignores its input, so it cannot show masking working. On 2026-11-30 one real call (Haiku, sent straight to the gateway with fake PII) came back with `[EMAIL]`, `[PHONE]`, `[CARD]` and `[IBAN]` in place of the values, so the hook masks those four types before text reaches a provider. That was a single call. It did not cover names, free-form addresses or the service path.

### Helpdesk and storage adapters

Idempotency uses memory by default. It catches a retry while the first request is still running, but a restart clears its history.

Set `IDEMPOTENCY_DB` to use SQLite. This survives restarts and can be shared by workers on one machine.

Set `IDEMPOTENCY_DB_URL` to use Postgres across multiple instances. The Postgres path has been tested with a fake connection and in the local two-instance stack, not against a managed database.

The default helpdesk is a fake. The repo also includes:

- a REST adapter configured with `HELPDESK_URL`
- a polling adapter configured with `POLL_URL` and `POLL_TOKEN`
- an optional Postgres account lookup configured with `CUSTOMER_DB_URL`

The polling adapter assumes an API shape and should run as a single instance. See the runbook for details.

These adapters have only been tested against fakes. They have not been used with a live helpdesk or database.

### Security

The webhook uses a shared secret from `WEBHOOK_SECRET`. It does not verify a body signature and has no replay window.

The service refuses to start when the secret is missing. `ALLOW_INSECURE_LOCAL=1` provides a local-only opt-out. The demo Compose stack sets a development default, and `make smoke` verifies that requests without the secret receive a `401`.

Put the service behind a private network or gateway before using it outside a local environment.

Ticket text is limited to 20,000 characters and model output must match a strict schema. The service does not have a rate limit.

### Operations

Telemetry consists of logs and `scripts/telemetry_report.py`, which reports action rates, fallback rate, latency, and cost per tool. There are no alerts. `dashboard/` (ADR 0006) is a read-only gateway dashboard that is still being built: it has a login, status, config and statistics views (calls, errors, fallbacks, p50/p95 latency, tokens and spend per alias and per key name over 24 hours, read from the gateway spend log and capped at 10,000 rows). PII mask hits are not shown yet. It runs in the Compose stack on `127.0.0.1:3000`. First run, after `make up`: `make dashboard-compose-init` (login `admin` / `admin`, changed at first sign-in), then `make dashboard-compose-key`, put the printed key in `.env` as `DASHBOARD_GATEWAY_KEY` and run `make up` again. Forgot the password: `make dashboard-compose-reset-password` (prints a new random one; `make dashboard-reset-password` does the same for a host `pnpm dev` using `dashboard/.env.local`). The expected cost input format has not been checked against a live gateway.

GitHub Actions runs the tests and evaluation gate with mock models. No provider keys are stored in GitHub.

Real-model runs are local and manual. The mock Docker stack has been tested end to end.

The real path was run once on 2026-11-27 using `make up-real smoke-real`. One ticket passed through the service and gateway to a real model in shadow mode. The result was `shadow`, and the call took about 1.4 seconds.

That ticket contained no personal data, so it did not test masking (see the separate 2026-11-30 call under Data masking). It also did not exercise the account lookup or helpdesk adapter.

Registry owners using `@example.com` addresses and the CODEOWNERS teams are placeholders for the fictional organisation.
