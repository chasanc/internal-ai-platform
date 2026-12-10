import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NextRequest } from "next/server.js";
import { PUBLIC_PATHS, config, proxy } from "../proxy.ts";
import { clientKey, isHttps, sameOrigin } from "../lib/request.ts";

const req = (path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(`http://localhost:3000${path}`, { method: init.method ?? "GET", headers: { host: "localhost:3000", ...init.headers } });
const status = (res: Response) => res.status;

describe("proxy: who gets through", () => {
  it("pins the public paths, so adding one is a visible test change", () => {
    assert.deepEqual(PUBLIC_PATHS, ["/login", "/api/login"]);
  });
  it("sends a page request without a session to /login", () => {
    const res = proxy(req("/"));
    assert.equal(res.status, 307);
    // Absolute on purpose: Next throws "Invalid URL" on a relative Location from a proxy.
    assert.equal(res.headers.get("location"), "http://localhost:3000/login");
  });
  it("answers an API request without a session with 401, not a redirect", () => {
    assert.equal(status(proxy(req("/api/stats"))), 401);
  });
  it("lets the login page and login post through without a session", () => {
    assert.equal(proxy(req("/login")).headers.get("x-middleware-next"), "1");
    const post = req("/api/login", { method: "POST", headers: { origin: "http://localhost:3000" } });
    assert.equal(proxy(post).headers.get("x-middleware-next"), "1");
  });
  it("lets a request with a session cookie through (the signature is checked later)", () => {
    const r = req("/", { headers: { cookie: "session=anything" } });
    assert.equal(proxy(r).headers.get("x-middleware-next"), "1");
  });
  it("does not run on static assets", () => {
    assert.deepEqual(config.matcher, ["/((?!_next/static|_next/image|favicon.ico).*)"]);
  });
});

describe("proxy: cross-site writes", () => {
  const withCookie = { cookie: "session=anything" };
  it("rejects a POST from another origin, even with a cookie", () => {
    const r = req("/api/password", { method: "POST", headers: { ...withCookie, origin: "https://evil.example" } });
    assert.equal(status(proxy(r)), 403);
  });
  it("rejects a POST with no Origin header", () => {
    assert.equal(status(proxy(req("/api/password", { method: "POST", headers: withCookie }))), 403);
  });
  it("rejects a cross-site login post too", () => {
    const r = req("/api/login", { method: "POST", headers: { origin: "https://evil.example" } });
    assert.equal(status(proxy(r)), 403);
  });
  it("accepts a same-origin POST", () => {
    const r = req("/api/password", { method: "POST", headers: { ...withCookie, origin: "http://localhost:3000" } });
    assert.equal(proxy(r).headers.get("x-middleware-next"), "1");
  });
});

describe("request helpers", () => {
  it("compares Origin to Host, not by prefix", () => {
    const h = (origin: string) => new Headers({ host: "dash.example", origin });
    assert.ok(sameOrigin(h("https://dash.example")));
    assert.ok(!sameOrigin(h("https://dash.example.evil.com")));
    assert.ok(!sameOrigin(h("not a url")));
    assert.ok(!sameOrigin(new Headers({ host: "dash.example" })));
  });
  it("rate-limits on the address the proxy appended, not the one the client claimed", () => {
    assert.equal(clientKey(new Headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4" })), "1.2.3.4");
    assert.equal(clientKey(new Headers({ "x-forwarded-for": "1.2.3.4" })), "1.2.3.4");
    assert.equal(clientKey(new Headers()), "local");
  });
  it("marks cookies Secure only over https", () => {
    assert.ok(isHttps("https://x", new Headers()));
    assert.ok(isHttps("http://x", new Headers({ "x-forwarded-proto": "https" })));
    assert.ok(!isHttps("http://localhost:3000", new Headers()));
  });
});
