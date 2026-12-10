import { NextResponse } from "next/server";
import { stats } from "../../../lib/gateway.ts";
import { authed } from "../../../lib/guard.ts";

export async function GET() {
  if (!(await authed())) return new NextResponse(null, { status: 401 });
  try {
    const s = await stats();
    return NextResponse.json(
      { ...s.value, staleSince: s.stale ? new Date(s.at).toISOString() : null },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
