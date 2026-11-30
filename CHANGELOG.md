# Changelog

## 0.1.0 - 2026-11-30

First release: a reference implementation, not a production-ready platform (see "Honest limits" in the README).

- Evaluation harness with field-level scoring, confidence intervals, a paired regression test and a CI gate.
- LiteLLM gateway with aliases, one fallback and a PII masker that runs in the service and again in the gateway.
- Tool registry in YAML with derived risk tiers, checked in CI.
- `support-triage` service with kill switch, shadow mode, idempotency (memory, SQLite, Postgres), webhook and polling inputs.
- Six department tools with prompts, contracts and golden sets; clients in Python, TypeScript, Go and C#.
- Gateway masking checked once against a real model (email, phone, card, IBAN) on 2026-11-30.
