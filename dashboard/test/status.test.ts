import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildStatus, summarise, type Row } from "../lib/status.ts";
import { shared } from "../lib/upstream.ts";

// Fake and low-entropy on purpose (a real-looking key would trip the secret scanner); only uniqueness matters here.
const SECRETS = ["fake-key-aaaa", "fake-hash-bbbb", "fake-user-cccc", "Incorrect API key provided: fake-key-aaaa"];

// A realistic row: the extra fields are what a real spend log carries and must never be echoed.
const row = (over: Partial<Row> & Record<string, unknown> = {}): Row =>
  ({
    model_group: "mock",
    startTime: "2026-12-10T10:00:00Z",
    api_key: SECRETS[1],
    user: SECRETS[2],
    metadata: { status: null, user_api_key_alias: "tool-a", user_api_key: SECRETS[1], error_information: { error_message: SECRETS[3] } },
    request_tags: [SECRETS[0]],
    ...over,
  }) as Row;
const failure = (when: string, over: Record<string, unknown> = {}) =>
  row({ startTime: when, metadata: { status: "failure", user_api_key_alias: "tool-a", error_information: { error_message: SECRETS[3] } }, ...over } as never);

describe("summarise", () => {
  it("counts a null status as success and keeps the latest success and failure", () => {
    const [s] = summarise(["mock"], [row(), row({ startTime: "2026-12-10T10:05:00Z" }), failure("2026-12-10T10:03:00Z")]);
    assert.deepEqual(s, {
      alias: "mock", requests: 3, errors: 1, errorRate: 1 / 3,
      lastSuccess: "2026-12-10T10:05:00Z", lastFailure: "2026-12-10T10:03:00Z",
    });
  });
  it("lists an alias with no calls, with no error rate rather than a zero", () => {
    assert.deepEqual(summarise(["quiet"], []), [
      { alias: "quiet", requests: 0, errors: 0, errorRate: null, lastSuccess: null, lastFailure: null },
    ]);
  });
  it("skips the gateway's own health check and rows with no model group", () => {
    const internal = row({ metadata: { status: "failure", user_api_key_alias: "litellm-internal-health-check" } });
    assert.deepEqual(summarise([], [internal, row({ model_group: "" }), row({ model_group: null })]), []);
  });
  it("shows an alias seen only in the logs and sorts by name", () => {
    assert.deepEqual(summarise(["b"], [row({ model_group: "a" })]).map((s) => s.alias), ["a", "b"]);
  });
});

describe("buildStatus", () => {
  const up = async () => true;
  const items = summarise(["mock"], [row(), failure("2026-12-10T10:03:00Z")]);
  const aliases = async () => ({ value: items, at: Date.parse("2026-12-10T10:00:00Z"), stale: false });

  it("never lets a key, hash, user id or error text from a row reach the response", () => {
    return buildStatus({ gatewayUp: up, triageUp: up, aliases }).then((body) => {
      const text = JSON.stringify(body);
      for (const secret of SECRETS) assert.ok(!text.includes(secret), `leaked ${secret}`);
      assert.ok(!text.includes("tool-a"), "key names are not part of status");
    });
  });
  it("reports a failing source as down, and a never-read alias table as null", async () => {
    const boom = async () => { throw new Error("x"); };
    const body = await buildStatus({ gatewayUp: boom, triageUp: up, aliases: boom });
    assert.deepEqual(body, { gateway: { up: false }, triage: { up: true }, aliases: null });
  });
  it("marks a stale alias table with the time of the last good read", async () => {
    const stale = async () => ({ value: items, at: Date.parse("2026-12-10T10:00:00Z"), stale: true });
    const body = await buildStatus({ gatewayUp: up, triageUp: up, aliases: stale });
    assert.equal(body.aliases?.staleSince, "2026-12-10T10:00:00.000Z");
  });
});

describe("gateway requests", () => {
  it("asks /spend/logs/v2 for both dates (the live gateway answers 400 without them) and sends the key", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
      seen.push({ url: String(url), auth: init?.headers?.authorization ?? null });
      const body = String(url).includes("/model/info") ? { data: [{ model_name: "mock" }] } : { data: [], total_pages: 1 };
      return new Response(JSON.stringify(body));
    }) as typeof fetch;
    process.env.GATEWAY_KEY = "fake-limited-aaaa";
    try {
      const { sources } = await import("../lib/gateway.ts");
      await sources().aliases();
    } finally {
      globalThis.fetch = real;
    }
    const logs = seen.find((s) => s.url.includes("/spend/logs/v2"));
    assert.ok(logs?.url.includes("start_date=") && logs.url.includes("end_date="), logs?.url);
    assert.ok(seen.every((s) => s.auth === "Bearer fake-limited-aaaa"));
  });
});

describe("shared", () => {
  it("makes one upstream call for many callers and caches it for the ttl", async () => {
    let calls = 0, t = 0;
    const read = shared(5000, async () => ++calls, () => t);
    const results = await Promise.all([read(), read(), read()]);
    assert.equal(calls, 1);
    assert.ok(results.every((r) => r.value === 1 && !r.stale));
    t = 4999;
    assert.equal((await read()).value, 1);
    t = 5000;
    assert.equal((await read()).value, 2);
  });
  it("keeps the last good value, marked stale, when a refresh fails", async () => {
    let fail = false, t = 0;
    const read = shared(10, async () => { if (fail) throw new Error("down"); return "good"; }, () => t);
    await read();
    fail = true; t = 100;
    assert.deepEqual(await read(), { value: "good", at: 0, stale: true });
  });
  it("throws when there has never been a good value", async () => {
    const read = shared(10, async () => { throw new Error("down"); });
    await assert.rejects(read());
  });
});
