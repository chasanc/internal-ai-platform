import { MAX_LENGTH, MIN_LENGTH, hashPassword, verifyPassword } from "./password.ts";
import { sign, verify } from "./session.ts";
import type { Limiter } from "./ratelimit.ts";
import type { AuthStore } from "./store.ts";

/** One shared account. The first login uses admin/admin and must change the password (see `session`). */
export const USERNAME = "admin";
export const DEFAULT_PASSWORD = "admin";

export type LoginResult =
  | { ok: true; token: string; mustChange: boolean }
  | { ok: false; reason: "locked" | "invalid" | "uninitialised" };

export async function login(
  store: AuthStore,
  limiter: Limiter,
  who: string,
  username: string,
  password: string,
): Promise<LoginResult> {
  if (limiter.blocked(who)) return { ok: false, reason: "locked" };
  // Count the attempt before any await, so parallel requests cannot all pass the check; a success clears it.
  limiter.fail(who);
  const row = await store.get();
  if (!row) return { ok: false, reason: "uninitialised" };
  // Always run the hash, so a wrong username takes as long as a wrong password.
  const passwordOk = await verifyPassword(password, row.passwordHash);
  if (username !== USERNAME || !passwordOk) return { ok: false, reason: "invalid" };
  limiter.clear(who);
  return { ok: true, token: sign(row.sessionSecret, row.sessionVersion), mustChange: row.mustChange };
}

export type SessionState = { valid: false } | { valid: true; mustChange: boolean };

/** Is this cookie a live session, and is the account still on the default password? */
export async function session(store: AuthStore, token: string | undefined): Promise<SessionState> {
  if (!token) return { valid: false };
  const row = await store.get();
  if (!row || !verify(row.sessionSecret, token, row.sessionVersion)) return { valid: false };
  return { valid: true, mustChange: row.mustChange };
}

export type ChangeResult = { ok: true; token: string } | { ok: false; reason: "invalid" | "weak" | "locked" };

/** Needs the current password. Ends every other session and returns a token for this one. */
export async function changePassword(
  store: AuthStore,
  limiter: Limiter,
  who: string,
  current: string,
  next: string,
): Promise<ChangeResult> {
  if (limiter.blocked(who)) return { ok: false, reason: "locked" };
  limiter.fail(who); // counted before any await, see login()
  const row = await store.get();
  if (!row || !(await verifyPassword(current, row.passwordHash))) {
    return { ok: false, reason: "invalid" };
  }
  limiter.clear(who);
  // "admin" is below MIN_LENGTH, so the floor also keeps the default password out.
  if (next.length < MIN_LENGTH || next.length > MAX_LENGTH) return { ok: false, reason: "weak" };
  await store.setPassword(await hashPassword(next));
  const fresh = (await store.get())!;
  return { ok: true, token: sign(fresh.sessionSecret, fresh.sessionVersion) };
}
