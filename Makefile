BASELINE  ?= evals/baselines/support-triage.json
CANDIDATE ?= evals/results/candidate.json
REGRESSION ?= evals/results/regression.json
MODEL     ?=
MAX_SPEND ?= 0.50

COMPOSE      = docker compose
REAL_COMPOSE = docker compose -f docker-compose.yml -f docker-compose.real.yml
REAL_GUARD   = @test "$(CONFIRM_REAL_AI)" = yes || (echo "refusing: this makes real, paid model calls. Add CONFIRM_REAL_AI=yes"; exit 2)

.PHONY: test eval gate up smoke down up-real smoke-real up-ha smoke-ha dashboard-test dashboard-init dashboard-reset-password dashboard-compose-init dashboard-compose-key dashboard-compose-reset-password

test:
	uv run pytest -q

# Gateway dashboard (dashboard/, ADR 0006). Values come from dashboard/.env.local if it exists, else from the shell.
# init needs DATABASE_URL (admin) and DASHBOARD_DB_PASSWORD; reset needs DASHBOARD_DATABASE_URL.
dashboard-test:
	cd dashboard && pnpm test

dashboard-init:
	cd dashboard && node --env-file-if-exists=.env.local scripts/cli.ts init

# The same two steps for the compose stack (docker-compose.yml, dashboard service); run after `make up`.
dashboard-compose-init:
	docker compose run --rm dashboard-init

dashboard-compose-key:
	docker compose run --rm dashboard-key

dashboard-compose-reset-password:
	docker compose run --rm dashboard-reset-password

dashboard-reset-password:
	cd dashboard && node --env-file-if-exists=.env.local scripts/cli.ts reset-password

# Real-model run (needs keys in .env): make eval MODEL=anthropic/<dated-model>
eval:
	@test -n "$(MODEL)" || (echo "usage: make eval MODEL=<litellm model>"; exit 2)
	uv run python -m evals.run $(MODEL) --max-spend $(MAX_SPEND) --out $(CANDIDATE)

# Local stack with real AI OFF (mock alias, no provider keys in the containers).
up:
	$(COMPOSE) up -d --build

smoke:
	uv run python scripts/smoke.py http://localhost:8000

down:
	$(COMPOSE) -f docker-compose.yml -f docker-compose.ha.yml down -v  # also removes the ha services, if up

# Two gateways + two triage services behind a load balancer, shared Postgres and Redis. Mock model, no cost.
up-ha:
	$(COMPOSE) -f docker-compose.yml -f docker-compose.ha.yml up -d --build

smoke-ha:
	uv run python scripts/smoke_ha.py http://localhost:8000

# The ONE real check before a release: one ticket, one real call. Needs keys in .env.
# Usage: make down up-real smoke-real CONFIRM_REAL_AI=yes
up-real:
	$(REAL_GUARD)
	$(REAL_COMPOSE) up -d --build

smoke-real:
	$(REAL_GUARD)
	uv run python scripts/smoke.py http://localhost:8000

# Gate a candidate against the baseline. With no candidate, the baseline is checked against its own floors.
# If evals/results/regression.json exists it is checked too: every ticket in the regression slice must still pass.
# A file from another model, prompt or dataset than the candidate fails the gate: re-run the slice after any change.
# Produce it with: uv run python -m evals.run MODEL --dataset evals/datasets/support-triage.regression.jsonl --out $(REGRESSION)
gate:
	uv run python -m evals.gate $(if $(wildcard $(CANDIDATE)),$(CANDIDATE),$(BASELINE)) $(BASELINE) $(if $(wildcard $(REGRESSION)),--regression $(REGRESSION))
