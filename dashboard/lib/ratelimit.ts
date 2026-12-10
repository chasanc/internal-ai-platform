/**
 * Failed-login limiter, in memory.
 * shortcut: per instance and keyed on a header the reverse proxy sets, so run one dashboard instance
 * and let only the proxy reach it; move to Postgres if that changes.
 */
export function createLimiter(max = 5, windowMs = 15 * 60_000, maxKeys = 10_000) {
  const fails = new Map<string, number[]>();
  const recent = (key: string, now: number) => (fails.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    blocked: (key: string, now = Date.now()) => recent(key, now).length >= max,
    fail(key: string, now = Date.now()) {
      if (!fails.has(key) && fails.size >= maxKeys) {
        for (const k of fails.keys()) if (recent(k, now).length === 0) fails.delete(k);
        if (fails.size >= maxKeys) fails.delete(fails.keys().next().value!);
      }
      fails.set(key, [...recent(key, now), now]);
    },
    clear: (key: string) => void fails.delete(key),
  };
}
export type Limiter = ReturnType<typeof createLimiter>;
