/**
 * A state-changing request must come from this site: its Origin has to match the Host it was sent to.
 * The reverse proxy must pass the original Host (nginx: `proxy_set_header Host $host`), or every POST gets a 403.
 */
export function sameOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  const host = headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Who to rate-limit: the LAST x-forwarded-for entry, which is the one the reverse proxy appended. Earlier entries
 * are whatever the client sent, so they must not pick the key.
 * shortcut: assumes exactly one proxy hop that appends (or overwrites) the header; without the header every
 * caller shares the key "local". Count hops from the right if a second proxy is added.
 */
export const clientKey = (headers: Headers): string =>
  headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";

/** Secure cookies only over HTTPS, direct or behind the proxy, so plain http://localhost still works. */
export const isHttps = (url: string, headers: Headers): boolean =>
  url.startsWith("https:") || headers.get("x-forwarded-proto") === "https";
