import asyncio
import hmac
import os
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from app.customer import PostgresCustomerLookup
from app.gateway import Gateway
from app.handler import Deps, handle, record_action
from app.helpdesk import Helpdesk, InMemoryHelpdesk, RestHelpdesk
from app.idempotency import (
    InMemoryIdempotencyStore,
    PostgresIdempotencyStore,
    SQLiteIdempotencyStore,
)
from app.pull import PullHelpdesk, run
from evals.schema import CATEGORIES, PRIORITIES


class Webhook(BaseModel):
    ticket_id: str = Field(max_length=128)
    text: str = Field(max_length=20_000)  # bounds regex work in the PII masker
    requester_email: str | None = Field(default=None, max_length=320)  # lookup key only; never logged or sent on


class AgentAction(BaseModel):
    ticket_id: str = Field(max_length=128)
    action: str = Field(max_length=32)
    # what the agent changed the model's answer to; labels only, never ticket text
    category: Literal[*CATEGORIES] | None = None
    priority: Literal[*PRIORITIES] | None = None
    needs_human: bool | None = None


def flag(name: str) -> bool:
    return os.environ.get(name, "").lower() in {"1", "true", "yes"}


def helpdesk_from_env() -> Helpdesk:
    """POLL_URL selects the pull helpdesk (it also starts the poller). HELPDESK_URL selects the push adapter and then
    needs the user and token too; neither set means the in-memory fake."""
    if os.environ.get("POLL_URL"):
        return PullHelpdesk(os.environ["POLL_URL"], os.environ["POLL_TOKEN"])
    if not os.environ.get("HELPDESK_URL"):
        return InMemoryHelpdesk()
    return RestHelpdesk(os.environ["HELPDESK_URL"], os.environ["HELPDESK_USER"], os.environ["HELPDESK_TOKEN"])


def idempotency_from_env():
    """IDEMPOTENCY_DB_URL (Postgres) is for several instances behind a load balancer; IDEMPOTENCY_DB (a file) for
    workers on one machine; neither means one process only."""
    if os.environ.get("IDEMPOTENCY_DB_URL"):
        return PostgresIdempotencyStore(os.environ["IDEMPOTENCY_DB_URL"])
    if os.environ.get("IDEMPOTENCY_DB"):
        return SQLiteIdempotencyStore(os.environ["IDEMPOTENCY_DB"])
    return InMemoryIdempotencyStore()


def create_app(deps: Deps | None = None) -> FastAPI:
    d = deps or Deps(
        complete=Gateway(
            os.environ.get("GATEWAY_URL", "http://gateway:4000"),
            os.environ.get("MODEL_ALIAS", "triage-default"),
            os.environ.get("GATEWAY_KEY", ""),
        ).complete,
        helpdesk=helpdesk_from_env(),
        lookup=PostgresCustomerLookup(os.environ["CUSTOMER_DB_URL"]) if os.environ.get("CUSTOMER_DB_URL") else None,
        model=os.environ.get("MODEL_ALIAS", "triage-default"),
        idempotency=idempotency_from_env(),
    )
    secret = os.environ.get("WEBHOOK_SECRET", "")  # shortcut: shared secret, no body signature or replay window
    if not secret and not flag("ALLOW_INSECURE_LOCAL"):  # fail closed: no secret means no service, not an open one
        raise RuntimeError(
            "WEBHOOK_SECRET is not set; set it, or set ALLOW_INSECURE_LOCAL=1 for local development only"
        )

    def require_secret(x_webhook_secret: str = Header(default="")) -> None:
        if secret and not hmac.compare_digest(x_webhook_secret, secret):
            raise HTTPException(401, "bad or missing X-Webhook-Secret")

    def refresh_flags() -> None:  # env flags are read per request so the kill switch works without a restart
        if deps is None:
            d.kill_switch, d.shadow = flag("KILL_SWITCH"), flag("SHADOW_MODE")

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        poller = None
        if deps is None and isinstance(d.helpdesk, PullHelpdesk):  # one instance only; see app/pull.py
            poller = asyncio.create_task(
                run(
                    d.helpdesk,
                    d,
                    float(os.environ.get("POLL_INTERVAL_S", "30")),
                    os.environ.get("POLL_CURSOR_FILE"),
                    refresh_flags,
                )
            )
        yield
        if poller:
            poller.cancel()

    app = FastAPI(title="support-triage", lifespan=lifespan)

    @app.get("/healthz")
    def healthz():
        return {"ok": True}

    @app.post("/webhook", dependencies=[Depends(require_secret)])
    async def webhook(w: Webhook):
        refresh_flags()
        return {"outcome": await handle(w.ticket_id, w.text, d, w.requester_email)}

    @app.post("/agent-action", dependencies=[Depends(require_secret)])
    def agent_action(a: AgentAction):
        corrected = a.model_dump(include={"category", "priority", "needs_human"}, exclude_none=True)
        if not record_action(a.ticket_id, a.action, corrected):
            raise HTTPException(422, "action must be sent, edited or discarded")
        return {"ok": True}

    return app
