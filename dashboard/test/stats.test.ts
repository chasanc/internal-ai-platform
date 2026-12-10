import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { percentile, summariseStats, type StatsRow } from "../lib/stats.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

// Fake, low-entropy values on purpose (a high-entropy fixture trips the secret scanner).
const row = (over: Partial<StatsRow> & { alias?: string | null; status?: string | null; fb?: number | null }): StatsRow => ({
  model_group: "triage-default",
  startTime: ago(10),
  request_duration_ms: 100,
  total_tokens: 10,
  spend: 0.5,
  metadata: { status: over.status ?? null, user_api_key_alias: over.alias === undefined ? "triage" : over.alias, attempted_fallbacks: over.fb ?? null },
  ...over,
});

describe("percentile", () => {
  it("uses nearest rank and handles an empty list", () => {
    assert.equal(percentile([], 0.5), null);
    assert.equal(percentile([5], 0.95), 5);
    const xs = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(percentile(xs, 0.5), 50);
    assert.equal(percentile(xs, 0.95), 95);
  });
});

describe("summariseStats", () => {
  it("counts calls, errors, fallbacks, tokens and spend per alias and per key name", () => {
    const rows = [
      row({ request_duration_ms: 100 }),
      row({ request_duration_ms: 300, fb: 1 }),
      row({ status: "failure", request_duration_ms: 5, total_tokens: 0, spend: 0 }),
      row({ model_group: "other", alias: "tool-b", total_tokens: 7, spend: 1 }),
    ];
    const s = summariseStats(rows, NOW, false);
    assert.equal(s.total.requests, 4);
    assert.equal(s.total.errors, 1);
    assert.equal(s.total.fallbacks, 1);
    assert.equal(s.total.tokens, 27);
    assert.equal(s.total.spend, 2);
    const a = s.byAlias.find((g) => g.name === "triage-default")!;
    assert.deepEqual([a.requests, a.errors, a.errorRate], [3, 1, 1 / 3]);
    // latency counts successes only: the 5 ms failure must not pull p50 down
    assert.deepEqual([a.p50Ms, a.p95Ms], [100, 300]);
    assert.deepEqual(s.byKey.map((g) => g.name), ["tool-b", "triage"]);
  });

  it("skips the health check and rows with no model group, and names a missing key name", () => {
    const rows = [
      row({ alias: "litellm-internal-health-check" }),
      row({ model_group: "" }),
      row({ model_group: null }),
      row({ alias: null }),
    ];
    const s = summariseStats(rows, NOW, false);
    assert.equal(s.total.requests, 1);
    assert.deepEqual(s.byKey.map((g) => g.name), ["(no key name)"]);
  });

  it("buckets by hour, drops rows outside the window and unreadable times, and reports the cap", () => {
    const rows = [
      row({ startTime: ago(10) }),
      row({ startTime: ago(70), status: "failure" }),
      row({ startTime: ago(24 * 60 + 1) }),
      row({ startTime: new Date(NOW + 3_600_000).toISOString() }),
      row({ startTime: "not a time" }),
      row({ startTime: null }),
    ];
    const s = summariseStats(rows, NOW, true);
    assert.equal(s.capped, true);
    assert.equal(s.total.requests, 2);
    assert.equal(s.hourly.length, 24);
    assert.deepEqual([s.hourly[23].requests, s.hourly[22].requests, s.hourly[22].errors], [1, 1, 1]);
  });

  it("returns empty groups and null rates for no rows", () => {
    const s = summariseStats([], NOW, false);
    assert.deepEqual([s.total.requests, s.total.errorRate, s.total.p50Ms, s.byAlias, s.byKey], [0, null, null, [], []]);
  });

  it("never lets a key, hash, user or error text through", () => {
    const leaky = {
      ...row({}),
      api_key: "fake-hash-aaaa",
      user: "fake-user-aaaa",
      request_id: "fake-request-aaaa",
      api_base: "http://fake-base-aaaa",
      metadata: { status: "failure", user_api_key_alias: "triage", user_api_key: "fake-key-aaaa", error_information: { error_message: "fake-error-aaaa" } },
    };
    const text = JSON.stringify(summariseStats([leaky as StatsRow], NOW, false));
    for (const secret of ["fake-hash-aaaa", "fake-user-aaaa", "fake-request-aaaa", "fake-base-aaaa", "fake-key-aaaa", "fake-error-aaaa"]) {
      assert.ok(!text.includes(secret), secret);
    }
  });

  it("copes with odd numbers in a row", () => {
    const s = summariseStats([row({ total_tokens: null, spend: NaN, request_duration_ms: null })], NOW, false);
    assert.deepEqual([s.total.tokens, s.total.spend, s.total.p50Ms], [0, 0, null]);
  });
});

describe("gateway stats requests", () => {
  it("asks for a day of rows, stops at ten pages and says so when there was more", async () => {
    const urls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ data: [row({})], total_pages: 50 }));
    }) as typeof fetch;
    process.env.GATEWAY_KEY = "fake-limited-aaaa";
    try {
      const { stats } = await import("../lib/gateway.ts");
      const s = await stats();
      assert.equal(s.value.capped, true);
      assert.equal(s.value.total.requests, 10);
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(urls.length, 10);
    assert.ok(urls.every((u) => u.includes("start_date=") && u.includes("end_date=") && u.includes("page_size=1000")));
  });
});
