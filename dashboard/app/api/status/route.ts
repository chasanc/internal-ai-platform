import { NextResponse } from "next/server";
import { status } from "../../../lib/gateway.ts";
import { authed } from "../../../lib/guard.ts";

export async function GET() {
  if (!(await authed())) return new NextResponse(null, { status: 401 });
  return NextResponse.json(await status(), { headers: { "cache-control": "no-store" } });
}
