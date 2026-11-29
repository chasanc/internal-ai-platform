# Deploying to AWS or GCP

**Nothing here has been run on AWS or GCP.** The repo ships container images and two local compose stacks, and no Terraform, Helm or Kubernetes files. This page lists what you would run and which setting each piece maps to. Treat the cloud column as a plan to check, not a tested recipe.

## What runs

| Piece | Image | Port | Health check | State |
|---|---|---|---|---|
| Gateway (LiteLLM) | `gateway/Dockerfile` | 4000 | `/health/liveliness` | Postgres, and Redis if you run several |
| Support triage | `services/support-triage/Dockerfile` | 8000 | `/healthz` | Postgres (claims), optional cursor file |
| Tool runner | `services/tool-runner/Dockerfile` | 8000 | `/healthz` | none |

`docker-compose.ha.yml` and [load-balancing.md](load-balancing.md) show the multi-instance shape: one Postgres, one Redis, a balancer in front. The nginx file is a local stand-in.

## What you provide

| Need | AWS | GCP | Setting |
|---|---|---|---|
| Container runtime | ECS on Fargate, or EKS | Cloud Run, or GKE | the three images above |
| Postgres 16 | RDS | Cloud SQL | gateway `DATABASE_URL`; triage `IDEMPOTENCY_DB_URL` (a separate database, `triage`) |
| Redis (only for several gateways) | ElastiCache | Memorystore | gateway `REDIS_URL` (`rediss://` for TLS) |
| Load balancer | ALB | external HTTPS load balancer | health paths from the table above |
| Secrets | Secrets Manager | Secret Manager | injected as environment variables; the code reads nothing else |
| Container registry | ECR | Artifact Registry | build and push the three images |

Both clouds can inject a secret as an environment variable at start-up (ECS task definition `secrets`, Cloud Run secret env vars), so no code change is needed for that. [Likely]

## Settings that must be real

Compose fills these with dev-only defaults. Do not carry them over.

- `LITELLM_MASTER_KEY`: a fresh key starting with `sk-`.
- `WEBHOOK_SECRET`: `openssl rand -hex 32`. The triage service refuses to start without it, unless `ALLOW_INSECURE_LOCAL=1`, which is for laptops only.
- `GATEWAY_KEY` on the services: the per-tool key from `registry/issue_keys.py`, not the master key.
- Database passwords, and `RUN_SECRET` for the tool runner.
- `SHADOW_MODE`: the compose file sets `1`, so the service logs and posts nothing. Leave it on until you have read the first real outputs.

## The model

`gateway/litellm.config.yaml` lists Anthropic and OpenAI models and reads `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`. That works from any cloud. To use Bedrock or Vertex instead, add entries to `model_list` with LiteLLM's `bedrock/...` or `vertex_ai/...` model names and use the cloud's role credentials instead of a key. LiteLLM supports both, but this repo has not tried it. The evals must be re-run on the new model, since a changed model needs a fresh `evals/results/candidate.json`.

## Rules that break if you ignore them

- **One poller only.** `POLL_URL` starts a poller in every instance that has it set, and two would answer each ticket twice. Run the polling instance as a separate service with exactly one replica and `POLL_CURSOR_FILE` on a volume (EFS or a Cloud Run volume mount), and leave `POLL_URL` unset on the instances behind the balancer. Autoscaling it above one breaks this.
- **Shared claims.** Several triage instances need `IDEMPOTENCY_DB_URL`. Without it each instance has its own memory and answers the same ticket once per instance.
- **Shared rate limits.** Several gateways need `REDIS_URL`, or each instance enforces a key's limit on its own.
- **Run the gateway migration once.** Compose uses a `migrate` job, and the instances run with `DISABLE_SCHEMA_UPDATE=true`. Use a one-off task before the rollout.
- **Cloud Run scales to zero** by default. Keep at least one instance for the poller, and expect cold starts on the gateway.

## Not covered or not tested

- Any deployment on AWS or GCP: no infrastructure code exists, and none of the mappings above has been tried.
- A managed Postgres or Redis. Local Redis was tested with and without a password; `rediss://` was not.
- Bedrock and Vertex models.
- Network setup: VPC, private subnets, and the webhook reaching the service from your helpdesk.
- Backups, alarms and log shipping. The services write JSON logs to stdout, which both clouds collect, but nothing reads them.
