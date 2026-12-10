import { createHmac, timingSafeEqual } from "node:crypto";

export const COOKIE = "session";
export const MAX_AGE_S = 8 * 60 * 60;

const mac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("base64url");

/** Token: `version.expiry.mac`. The version is the password's session version, so a password change ends every session. */
export function sign(secret: string, version: number, now = Date.now()): string {
  const body = `${version}.${Math.floor(now / 1000) + MAX_AGE_S}`;
  return `${body}.${mac(secret, body)}`;
}

export function verify(secret: string, token: string | undefined, version: number, now = Date.now()): boolean {
  const parts = token?.split(".");
  if (!parts || parts.length !== 3) return false;
  const [v, exp, sig] = parts;
  const expected = Buffer.from(mac(secret, `${v}.${exp}`));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  return Number(v) === version && Number(exp) > now / 1000;
}
