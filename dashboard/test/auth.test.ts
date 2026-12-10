import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_PASSWORD, USERNAME, changePassword, login, session } from "../lib/auth.ts";
import { generatePassword, hashPassword, verifyPassword } from "../lib/password.ts";
import { createLimiter } from "../lib/ratelimit.ts";
import { MAX_AGE_S, sign, verify } from "../lib/session.ts";
import type { AuthRow, AuthStore } from "../lib/store.ts";

async function fakeStore(password: string, mustChange = false) {
  let row: AuthRow = { passwordHash: await hashPassword(password), sessionSecret: "s3cret", sessionVersion: 1, mustChange };
  const store: AuthStore = {
    get: async () => row,
    setPassword: async (hash) =>
      void (row = { ...row, passwordHash: hash, mustChange: false, sessionVersion: row.sessionVersion + 1 }),
  };
  return store;
}

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const h = await hashPassword("correct horse battery");
    assert.ok(await verifyPassword("correct horse battery", h));
    assert.ok(!(await verifyPassword("correct horse batterx", h)));
  });
  it("salts, and never stores the plaintext", async () => {
    const [a, b] = await Promise.all([hashPassword("same-password-1"), hashPassword("same-password-1")]);
    assert.notEqual(a, b);
    assert.ok(!a.includes("same-password-1"));
    assert.match(a, /^scrypt\$65536\$8\$2\$/);
  });
  it("rejects a malformed stored value instead of throwing", async () => {
    assert.ok(!(await verifyPassword("x", "")));
    assert.ok(!(await verifyPassword("x", "md5$a$b")));
  });
  it("generates distinct 24-character passwords", () => {
    const [a, b] = [generatePassword(), generatePassword()];
    assert.equal(a.length, 24);
    assert.notEqual(a, b);
  });
});

describe("session tokens", () => {
  const now = 1_000_000_000_000;
  it("accepts a fresh token", () => assert.ok(verify("k", sign("k", 3, now), 3, now + 1000)));
  it("rejects an expired token", () => assert.ok(!verify("k", sign("k", 3, now), 3, now + (MAX_AGE_S + 1) * 1000)));
  it("rejects another secret, another version, a tampered body and junk", () => {
    const t = sign("k", 3, now);
    assert.ok(!verify("other", t, 3, now));
    assert.ok(!verify("k", t, 4, now));
    assert.ok(!verify("k", t.replace(/^3\./, "4."), 4, now));
    assert.ok(!verify("k", "a.b", 3, now));
    assert.ok(!verify("k", undefined, 3, now));
  });
});

const PW = "a-long-enough-password";

describe("login", () => {
  it("signs in with the right username and password", async () => {
    const store = await fakeStore(PW);
    const r = await login(store, createLimiter(), "ip", USERNAME, PW);
    assert.ok(r.ok && !r.mustChange && (await session(store, r.token)).valid);
  });
  it("rejects a wrong username even with the right password, and counts it as a failure", async () => {
    const store = await fakeStore(PW);
    const limiter = createLimiter();
    assert.deepEqual(await login(store, limiter, "ip", "root", PW), { ok: false, reason: "invalid" });
    for (let i = 0; i < 4; i++) await login(store, limiter, "ip", USERNAME, "nope");
    assert.deepEqual(await login(store, limiter, "ip", USERNAME, PW), { ok: false, reason: "locked" });
    assert.ok((await login(store, limiter, "other-ip", USERNAME, PW)).ok);
  });
  it("lets a parallel burst try only as many passwords as the limit allows", async () => {
    const store = await fakeStore(PW);
    const limiter = createLimiter();
    const results = await Promise.all(Array.from({ length: 20 }, () => login(store, limiter, "ip", USERNAME, "wrong")));
    const tried = results.filter((r) => !r.ok && r.reason === "invalid").length;
    assert.equal(tried, 5);
    assert.equal(results.filter((r) => !r.ok && r.reason === "locked").length, 15);
  });
  it("reports an uninitialised dashboard", async () => {
    const store: AuthStore = { get: async () => null, setPassword: async () => {} };
    assert.deepEqual(await login(store, createLimiter(), "ip", USERNAME, "x"), { ok: false, reason: "uninitialised" });
  });
  it("does not accept a missing or forged cookie", async () => {
    const store = await fakeStore(PW);
    assert.equal((await session(store, undefined)).valid, false);
    assert.equal((await session(store, sign("guess", 1))).valid, false);
  });
});

describe("rate limiter", () => {
  it("does not let a flood of new keys evict an existing lock", () => {
    const l = createLimiter(2, 60_000, 3);
    l.fail("victim");
    l.fail("victim");
    l.fail("a");
    l.fail("b");
    l.fail("victim"); // existing key: no eviction
    assert.ok(l.blocked("victim"));
  });
  it("drops expired keys before evicting live ones", () => {
    const l = createLimiter(2, 1000, 2);
    l.fail("old", 0);
    l.fail("live", 5000);
    l.fail("new", 5001);
    assert.ok(!l.blocked("old", 5001));
    l.fail("live", 5002);
    assert.ok(l.blocked("live", 5002));
  });
});

describe("first login with admin/admin", () => {
  it("signs in but is flagged as having to change the password", async () => {
    const store = await fakeStore(DEFAULT_PASSWORD, true);
    const r = await login(store, createLimiter(), "ip", USERNAME, DEFAULT_PASSWORD);
    assert.ok(r.ok && r.mustChange);
    assert.deepEqual(await session(store, r.token), { valid: true, mustChange: true });
  });
  it("cannot keep admin as the new password", async () => {
    const store = await fakeStore(DEFAULT_PASSWORD, true);
    assert.deepEqual(await changePassword(store, createLimiter(), "ip", DEFAULT_PASSWORD, DEFAULT_PASSWORD), {
      ok: false,
      reason: "weak",
    });
    assert.equal((await store.get())!.mustChange, true);
  });
  it("clears the flag once a real password is set, and admin/admin then stops working", async () => {
    const store = await fakeStore(DEFAULT_PASSWORD, true);
    const limiter = createLimiter();
    const first = await login(store, limiter, "ip", USERNAME, DEFAULT_PASSWORD);
    assert.ok(first.ok);
    const r = await changePassword(store, limiter, "ip", DEFAULT_PASSWORD, "a-new-real-password");
    assert.ok(r.ok);
    assert.deepEqual(await session(store, r.token), { valid: true, mustChange: false });
    assert.equal((await session(store, first.token)).valid, false, "the default-password session ends");
    assert.equal((await login(store, limiter, "ip", USERNAME, DEFAULT_PASSWORD)).ok, false);
  });
});

describe("change password", () => {
  it("ends other sessions, keeps this one, and the old password stops working", async () => {
    const store = await fakeStore("old-password-123");
    const limiter = createLimiter();
    const before = await login(store, limiter, "ip", USERNAME, "old-password-123");
    assert.ok(before.ok);
    const r = await changePassword(store, limiter, "ip", "old-password-123", "new-password-456");
    assert.ok(r.ok);
    assert.equal((await session(store, before.token)).valid, false, "old session must end");
    assert.equal((await session(store, r.token)).valid, true, "this session continues");
    assert.ok(!(await login(store, limiter, "ip", USERNAME, "old-password-123")).ok);
    assert.ok((await login(store, limiter, "ip", USERNAME, "new-password-456")).ok);
  });
  it("needs the current password, and counts wrong guesses toward the lock", async () => {
    const store = await fakeStore("old-password-123");
    const limiter = createLimiter();
    for (let i = 0; i < 5; i++) assert.equal((await changePassword(store, limiter, "ip", "bad", "new-password-456")).ok, false);
    assert.deepEqual(await changePassword(store, limiter, "ip", "old-password-123", "new-password-456"), {
      ok: false,
      reason: "locked",
    });
  });
  it("rejects a too-short new password and changes nothing", async () => {
    const store = await fakeStore("old-password-123");
    assert.deepEqual(await changePassword(store, createLimiter(), "ip", "old-password-123", "short"), {
      ok: false,
      reason: "weak",
    });
    assert.ok(await verifyPassword("old-password-123", (await store.get())!.passwordHash));
  });
});
