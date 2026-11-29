"""A helpdesk with no webhook: a poller fetches new tickets and the private note goes back through the same API.

The API shape is ASSUMED and fictional (nothing here was checked against a real product):
  GET  {base}/tickets?updated_since=<UTC ISO>&limit=N  -> {"tickets": [{"id", "text", "updated_at", "requester_email"?}]}
       oldest first; bearer token
  POST {base}/tickets/{id}/notes  {"body": ..., "internal": true}  -> 2xx
For a real platform, change PullHelpdesk only; poll_once and run stay as they are.

shortcut: one poller instance (a second one would only waste calls, the claim store stops duplicate notes), the
cursor is a plain file, no backoff after errors; upgrade when you run more than one instance.
"""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

import httpx

from app.handler import Deps, handle
from app.logs import log

MAX_TEXT = 20_000  # same bound as the webhook: it limits regex work in the PII masker
PAGE = 50


@dataclass
class Ticket:
    id: str
    text: str
    updated_at: str  # UTC ISO, same format on every ticket, so plain string comparison orders them
    requester_email: str | None = None


class PullHelpdesk:
    def __init__(self, base_url: str, token: str, timeout_s: float = 10.0, client: httpx.Client | None = None):
        self.base_url = base_url.rstrip("/")
        self.headers = {"Authorization": f"Bearer {token}"}
        self.timeout_s = timeout_s
        self.client = client or httpx.Client()

    def list_since(self, since: str, limit: int = PAGE) -> list[Ticket]:
        r = self.client.get(
            f"{self.base_url}/tickets",
            params={"updated_since": since, "limit": limit},
            headers=self.headers,
            timeout=self.timeout_s,
        )
        r.raise_for_status()
        out = []
        for t in r.json()["tickets"]:
            try:
                out.append(Ticket(str(t["id"]), str(t["text"]), str(t["updated_at"]), t.get("requester_email")))
            except (KeyError, TypeError):  # one malformed ticket must not block the ones after it
                log("poll_skip", reason="malformed_ticket")
        return out

    def post_private_note(self, ticket_id: str, body: str) -> None:
        r = self.client.post(
            f"{self.base_url}/tickets/{quote(ticket_id, safe='')}/notes",
            json={"body": body, "internal": True},
            headers=self.headers,
            timeout=self.timeout_s,
        )
        r.raise_for_status()


async def poll_once(src: PullHelpdesk, d: Deps, cursor: str) -> str:
    """Handle every ticket updated since the cursor; returns the new cursor. Our own note also bumps updated_at, so a
    ticket comes back once more: the claim store makes that a `duplicate`, not a second note."""
    while True:
        tickets = await asyncio.to_thread(src.list_since, cursor)
        for t in tickets:
            await handle(t.id, t.text[:MAX_TEXT], d, t.requester_email)
        newest = max((t.updated_at for t in tickets), default=cursor)
        if len(tickets) < PAGE or newest <= cursor:  # short page, or no progress (would loop for ever)
            return max(cursor, newest)
        cursor = newest


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


async def run(
    src: PullHelpdesk,
    d: Deps,
    interval_s: float = 30.0,
    cursor_file: str | None = None,
    refresh: Callable[[], None] = lambda: None,
) -> None:
    """Poll for ever. A first start begins at 'now' (no backfill of old tickets); with a cursor file a restart resumes."""
    path = Path(cursor_file) if cursor_file else None
    cursor = path.read_text().strip() if path and path.exists() else _now()
    while True:
        try:
            refresh()  # kill switch and shadow mode are read every round, like the webhook
            new = await poll_once(src, d, cursor)
            if new != cursor:
                cursor = new
                if path:
                    path.write_text(cursor)
        except Exception as e:  # the cursor stays put, so the next round retries from the same place
            log("poll_error", reason=type(e).__name__)
        await asyncio.sleep(interval_s)
