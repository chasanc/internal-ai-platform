/** GET a JSON document with a timeout. The error carries the status only: never the URL, key or body. */
export async function getJson(url: string, key?: string, timeoutMs = 3000): Promise<unknown> {
  const res = await fetch(url, {
    headers: key ? { authorization: `Bearer ${key}` } : {},
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  return res.json();
}

export type Shared<T> = { value: T; at: number; stale: boolean };

/**
 * Cache `load` for `ttlMs` and share one in-flight call between all callers (ten tabs, one upstream call).
 * When a refresh fails the last good value is returned with `stale: true` and `at` of the good read;
 * it throws only if there has never been a good value.
 */
export function shared<T>(ttlMs: number, load: () => Promise<T>, now: () => number = Date.now): () => Promise<Shared<T>> {
  let good: { value: T; at: number } | undefined;
  let failed = false;
  let inflight: Promise<void> | undefined;
  return async () => {
    if (!good || now() - good.at >= ttlMs) {
      inflight ??= load()
        .then(
          (value) => {
            good = { value, at: now() };
            failed = false;
          },
          () => {
            failed = true;
          },
        )
        .finally(() => {
          inflight = undefined;
        });
      await inflight;
    }
    if (!good) throw new Error("unavailable");
    return { ...good, stale: failed };
  };
}
