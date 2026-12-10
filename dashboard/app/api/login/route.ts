import type { NextRequest } from "next/server";
import { login } from "../../../lib/auth.ts";
import { limiter, see } from "../../../lib/guard.ts";
import { clientKey } from "../../../lib/request.ts";
import { getStore } from "../../../lib/store.ts";

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const [username, password] = ["username", "password"].map((k) => String(form.get(k) ?? ""));
  const r = await login(getStore(), limiter, clientKey(req.headers), username, password);
  if (!r.ok) return see(`/login?error=${r.reason}`, req);
  return see(r.mustChange ? "/password" : "/", req, r.token);
}
