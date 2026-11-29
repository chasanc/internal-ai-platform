"""Pull helpdesk and poller against a fake ticket server. No network, no real model."""

import asyncio
import json

import httpx

from app.handler import Deps
from app.idempotency import InMemoryIdempotencyStore
from app.pull import MAX_TEXT, PAGE, PullHelpdesk, poll_once, run

GOOD = json.dumps({"category": "billing", "priority": "high", "needs_human": True, "draft_reply": "Sorry."})


class FakeServer:
    """Serves tickets oldest first, filtered by updated_since (inclusive, the harder case), and records notes."""

    def __init__(self, tickets=()):
        self.tickets, self.notes, self.requests, self.fail = list(tickets), [], [], False

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.fail:
            return httpx.Response(500)
        if request.method == "GET":
            since = request.url.params["updated_since"]
            limit = int(request.url.params["limit"])
            rows = sorted((t for t in self.tickets if t.get("updated_at", "") >= since), key=lambda t: t["updated_at"])
            return httpx.Response(200, json={"tickets": rows[:limit]})
        self.notes.append((request.url.path, json.loads(request.content)))
        return httpx.Response(201)

    def helpdesk(self) -> PullHelpdesk:
        return PullHelpdesk(
            "http://tickets.test/", "tok", client=httpx.Client(transport=httpx.MockTransport(self.handler))
        )


def ticket(i, at, text="my invoice is wrong"):
    return {"id": f"T{i}", "text": text, "updated_at": at}


def deps(src, seen=None):
    def complete(system, user):
        if seen is not None:
            seen.append(user)
        return GOOD

    return Deps(complete=complete, helpdesk=src, idempotency=InMemoryIdempotencyStore())


def test_posts_one_internal_note_and_advances_the_cursor():
    s = FakeServer([ticket(1, "2026-11-29T10:00:00Z"), ticket(2, "2026-11-29T10:05:00Z")])
    src = s.helpdesk()
    cursor = asyncio.run(poll_once(src, deps(src), "2026-11-29T09:00:00Z"))
    assert cursor == "2026-11-29T10:05:00Z"
    assert [(p, b["internal"]) for p, b in s.notes] == [("/tickets/T1/notes", True), ("/tickets/T2/notes", True)]
    assert s.requests[0].headers["authorization"] == "Bearer tok"


def test_a_ticket_seen_again_gets_no_second_note():  # our own note bumps updated_at, so it comes back
    s = FakeServer([ticket(1, "2026-11-29T10:00:00Z")])
    src = s.helpdesk()
    d = deps(src)
    cursor = asyncio.run(poll_once(src, d, "2026-11-29T09:00:00Z"))
    asyncio.run(poll_once(src, d, cursor))  # inclusive filter returns it again
    assert len(s.notes) == 1


def test_a_failing_list_raises_and_run_keeps_the_cursor(tmp_path):
    s = FakeServer([ticket(1, "2026-11-29T10:00:00Z")])
    src = s.helpdesk()
    cf = tmp_path / "cursor"
    cf.write_text("2026-11-29T09:00:00Z")
    s.fail = True

    async def go():
        t = asyncio.create_task(run(src, deps(src), 0.01, str(cf)))
        await asyncio.sleep(0.1)
        s.fail = False  # server recovers: the same ticket is picked up
        await asyncio.sleep(0.1)
        t.cancel()

    asyncio.run(go())
    assert len(s.notes) == 1 and cf.read_text() == "2026-11-29T10:00:00Z"


def test_a_malformed_ticket_is_skipped_not_fatal():
    s = FakeServer([{"id": "bad", "updated_at": "2026-11-29T10:00:00Z"}, ticket(2, "2026-11-29T10:01:00Z")])
    src = s.helpdesk()
    asyncio.run(poll_once(src, deps(src), "2026-11-29T09:00:00Z"))
    assert [p for p, _ in s.notes] == ["/tickets/T2/notes"]


def test_text_is_capped_and_masked_before_the_model():
    seen = []
    s = FakeServer([ticket(1, "2026-11-29T10:00:00Z", "mail jane@example.com " + "x" * 50_000)])
    src = s.helpdesk()
    asyncio.run(poll_once(src, deps(src, seen), "2026-11-29T09:00:00Z"))
    assert "jane@example.com" not in seen[0] and len(seen[0]) < MAX_TEXT + 1_000


def test_more_than_one_page_is_read_to_the_end():
    n = PAGE + 5
    s = FakeServer([ticket(i, f"2026-11-29T10:{i:02d}:00Z") for i in range(n)])
    src = s.helpdesk()
    cursor = asyncio.run(poll_once(src, deps(src), "2026-11-29T09:00:00Z"))
    assert len(s.notes) == n and cursor == f"2026-11-29T10:{n - 1:02d}:00Z"


def test_a_full_page_with_one_timestamp_does_not_loop_for_ever():
    s = FakeServer([ticket(i, "2026-11-29T10:00:00Z") for i in range(PAGE)])
    src = s.helpdesk()
    cursor = asyncio.run(poll_once(src, deps(src), "2026-11-29T10:00:00Z"))
    assert cursor == "2026-11-29T10:00:00Z" and len(s.notes) == PAGE


def test_the_app_starts_the_poller_only_when_poll_url_is_set(monkeypatch):
    import time

    from fastapi.testclient import TestClient

    from app import main

    monkeypatch.setenv("ALLOW_INSECURE_LOCAL", "1")
    monkeypatch.setenv("POLL_INTERVAL_S", "0.01")
    monkeypatch.setenv("POLL_TOKEN", "tok")
    s = FakeServer()
    orig_client = httpx.Client  # the real helpdesk_from_env builds PullHelpdesk from POLL_URL; point it at the fake
    monkeypatch.setattr(httpx, "Client", lambda: orig_client(transport=httpx.MockTransport(s.handler)))

    monkeypatch.delenv("POLL_URL", raising=False)
    with TestClient(main.create_app()):
        time.sleep(0.1)
    assert s.requests == []  # no POLL_URL: no poller

    monkeypatch.setenv("POLL_URL", "http://tickets.test")
    with TestClient(main.create_app()):
        time.sleep(0.2)
    assert any(r.method == "GET" for r in s.requests)


def test_shadow_mode_posts_nothing():
    s = FakeServer([ticket(1, "2026-11-29T10:00:00Z")])
    src = s.helpdesk()
    d = deps(src)
    d.shadow = True
    asyncio.run(poll_once(src, d, "2026-11-29T09:00:00Z"))
    assert s.notes == []
