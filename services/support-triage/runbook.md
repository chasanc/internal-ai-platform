# support-triage runbook

Classifies a ticket and writes an AI draft as a **private note**. It never replies to the customer. If anything fails it writes nothing and the ticket stays in the normal queue, so an outage costs speed, not correctness.

## Flow

webhook (`ticket_id`, `text`) -> kill switch? -> duplicate? -> gateway call -> strict parse -> private note.

| Outcome | Meaning | Ticket effect |
|---|---|---|
| `posted` | draft written | note added |
| `shadow` | ran and logged, nothing posted | none |
| `killed` | kill switch on | none |
| `duplicate` | same ticket id and prompt version already done | none |
| `fallback` | timeout, provider error, invalid output, or helpdesk error (see `reason` in the log) | none |

## Controls

- **Kill switch:** set `KILL_SWITCH=1`. Read on every request, so it works without a restart. Use it first when drafts look wrong.
- **Shadow mode:** `SHADOW_MODE=1` runs the model and logs results without posting. Use it to trial a new prompt or model on live traffic.
- **Model:** `MODEL_ALIAS` is a gateway alias. Change the model behind the alias in the gateway, after `make gate` passes.

## Real helpdesk and account context (both optional, off by default)

### Helpdesk

Set `HELPDESK_URL`, `HELPDESK_USER` and `HELPDESK_TOKEN` to post the note as a non-public comment through `RestHelpdesk`. Without these settings, the service uses the in-memory fake.

The adapter has not been checked against a live helpdesk. Replace `RestHelpdesk` if your helpdesk uses a different API.

### Account context

Install the Postgres driver:

```sh
pip install "psycopg[binary]"
```

Set `CUSTOMER_DB_URL` to a Postgres URL for a read-only role. The database owner must create a `support_customer_context` view with one row per lower-cased email and these columns:

- `email`
- `plan`
- `order_status`
- `invoice_number`
- `invoice_date`
- `invoice_amount`
- `invoice_status`

When the webhook includes `requester_email`, the service looks up that customer's plan, order status and last invoice. The email is never sent to the model or written to logs or notes.

The service uses the ticket text alone when the lookup returns no match, several matches or an error. When account data is available, the draft tells the agent to verify the sender first. Prompt v3 allows account data to affect `priority` and `needs_human`, but never to appear in `draft_reply`.

The `triage` log event records the lookup result as `account`: `off`, `found`, `none` or `error`.

### Evaluate before enabling it

Prompt v3 was evaluated on 2026-11-27:

- the golden dataset was run on four models
- Haiku was run on the account dataset, with 0 of 12 account leaks and one invalid reply
- Haiku was also run on the held-out dataset

Those calls went directly to the providers. They did not pass through the gateway or account lookup, so trial the lookup with `SHADOW_MODE=1` before enabling writes.

Re-run the main and account evaluations with:

```sh
make eval MODEL=...
uv run python -m evals.run MODEL \
  --dataset evals/datasets/support-triage.account.jsonl \
  --out ...
```

`account_leaks` must remain 0. Moving from prompt v2 to v3 also allows each ticket to be processed once more because the idempotency key includes the prompt version.

## A helpdesk with no webhook (pull)

Set `POLL_URL` and `POLL_TOKEN` and the service polls for tickets updated since the last round, runs each through the normal flow, and writes the note back through the same API (`app/pull.py`). `POLL_INTERVAL_S` (default 30) sets the pause; `POLL_CURSOR_FILE` keeps the position across restarts (without it a restart begins at "now", so tickets that arrived while it was down are skipped). Run **one instance only**: a second poller would fetch the same tickets (the claim store still stops duplicate notes, so this wastes calls, not correctness). The kill switch and shadow mode apply every round. Log events: `poll_error` (reason; the cursor stays, so the next round retries) and `poll_skip` (a malformed ticket).

The API shape in `app/pull.py` is assumed and fictional; it has only run against a fake server in the tests. Before pointing it at a real helpdesk, check that the notes endpoint can write an internal note the customer cannot see, then trial with `SHADOW_MODE=1`.

## Logs

JSON lines. `triage` events carry `ticket_id`, `prompt_version`, `model`, `outcome`, and for posted or shadow the category, priority and needs_human. `agent_action` events (`sent`, `edited`, `discarded`) come from `POST /agent-action`; the body may also carry the labels the agent changed (`category`, `priority`, `needs_human`), logged as `corrected_*` (ADR 0001). Ticket text is never logged. `triage` events also carry `duration_ms` (whole request). To read them: `docker compose logs --no-log-prefix support-triage > triage.log`, then `python scripts/telemetry_report.py triage.log [--since-minutes 60] [--spend spend.json]`. It prints agent action rates and report coverage per prompt version, fallback rate and reasons, latency p50/p95, and cost per tool key; it exits 1 when the fallback rate is above 5% (over at least 20 tickets) or the kill switch was used.

## Alerts to set up in deployment

- `fallback` rate above 5% over 15 minutes: gateway or model problem. Check `reason`.
- `discarded` rate rising week on week: draft quality is slipping. Re-run the evals.

## Changing the prompt or model

1. Edit the prompt or gateway alias.
2. Run `make eval MODEL=...`.
3. Commit `evals/results/candidate.json` with the change. CI blocks the PR when this file is missing.
4. Run `make gate`.
5. Trial the change with `SHADOW_MODE=1`.
6. Review the results before enabling writes.

## Known limits

- Idempotency is in memory by default and resets on restart, so a redelivery after a restart can post a second note. Set `IDEMPOTENCY_DB=/path/claims.db` for the SQLite store (restart-safe, shared by workers on one machine). That claim never expires: if a worker dies mid-call, delete that row. Across machines or behind a load balancer set `IDEMPOTENCY_DB_URL` (Postgres, a database of its own); claims older than 10 minutes are taken over. See [`docs/load-balancing.md`](../../docs/load-balancing.md).
- The service will not start without `WEBHOOK_SECRET` (set `ALLOW_INSECURE_LOCAL=1` for local development only).
- The helpdesk adapter is an in-memory fake. Implement `post_private_note` for the real helpdesk.
