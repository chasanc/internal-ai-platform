import { NextResponse, type NextRequest } from "next/server.js";
import { COOKIE } from "./lib/session.ts";
import { sameOrigin } from "./lib/request.ts";

// Paths reachable without a session. Everything else needs the cookie here and is verified again in the page or handler.
export const PUBLIC_PATHS = ["/login", "/api/login"];

const status = (code: number) => new NextResponse(null, { status: code });

// Next parses a proxy redirect's Location as a URL, so a bare "/login" throws; build it from the request's own URL.
const toLogin = (req: NextRequest) => {
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url, 307);
};

/** Optimistic check only (cookie present, same origin). The signature and session version are checked by `authed()`. */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!["GET", "HEAD"].includes(req.method) && !sameOrigin(req.headers)) return status(403);
  if (PUBLIC_PATHS.includes(pathname) || req.cookies.has(COOKIE)) return NextResponse.next();
  return pathname.startsWith("/api/") ? status(401) : toLogin(req);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
