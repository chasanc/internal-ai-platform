import type { NextRequest } from "next/server";
import { see } from "../../../lib/guard.ts";
import { COOKIE } from "../../../lib/session.ts";

export function POST(req: NextRequest) {
  const res = see("/login", req);
  res.cookies.delete(COOKIE);
  return res;
}
