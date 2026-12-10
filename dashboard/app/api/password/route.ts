import type { NextRequest } from "next/server";
import { changePassword } from "../../../lib/auth.ts";
import { authed, limiter, see } from "../../../lib/guard.ts";
import { clientKey } from "../../../lib/request.ts";
import { getStore } from "../../../lib/store.ts";

export async function POST(req: NextRequest) {
  if (!(await authed(true))) return new Response(null, { status: 401 }); // the one route open while the default password is active
  const form = await req.formData();
  const [current, next, again] = ["current", "next", "again"].map((k) => String(form.get(k) ?? ""));
  if (next !== again) return see("/password?error=mismatch", req);
  const r = await changePassword(getStore(), limiter, clientKey(req.headers), current, next);
  return r.ok ? see("/password?ok=1", req, r.token) : see(`/password?error=${r.reason}`, req);
}
