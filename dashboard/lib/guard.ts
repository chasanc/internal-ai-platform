import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import { session, type SessionState } from "./auth.ts";
import { createLimiter, type Limiter } from "./ratelimit.ts";
import { isHttps } from "./request.ts";
import { COOKIE, MAX_AGE_S } from "./session.ts";
import { getStore } from "./store.ts";

const g = globalThis as { __dashboardLimiter?: Limiter };
export const limiter: Limiter = (g.__dashboardLimiter ??= createLimiter());

async function sessionState(): Promise<SessionState> {
  return session(getStore(), (await cookies()).get(COOKIE)?.value);
}

/**
 * The one rule: no valid session goes to /login; an account still on the default password may only use the
 * change-password route (`allowMustChange`), and goes to /password otherwise.
 */
async function decide(allowMustChange: boolean): Promise<"ok" | "login" | "password"> {
  const s = await sessionState();
  if (!s.valid) return "login";
  return s.mustChange && !allowMustChange ? "password" : "ok";
}

/** The real session check: signature, expiry and session version. Call it in every handler. */
export async function authed(allowMustChange = false): Promise<boolean> {
  return (await decide(allowMustChange)) === "ok";
}

/** Same rule for pages: redirects instead of answering false. */
export async function requirePage(allowMustChange = false): Promise<void> {
  const d = await decide(allowMustChange);
  if (d === "login") redirect("/login");
  if (d === "password") redirect("/password");
}

/** True while the account still uses the default password (for the change-password page's notice). */
export async function mustChangePassword(): Promise<boolean> {
  const s = await sessionState();
  return s.valid && s.mustChange;
}

/** 303 to a relative path (the app may sit behind a proxy, so it never builds an absolute URL). */
export function see(path: string, req: NextRequest, token?: string): NextResponse {
  const res = new NextResponse(null, { status: 303, headers: { Location: path } });
  if (token) {
    res.cookies.set(COOKIE, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: isHttps(req.url, req.headers),
      maxAge: MAX_AGE_S,
      path: "/",
    });
  }
  return res;
}
