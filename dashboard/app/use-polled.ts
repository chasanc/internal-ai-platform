import { useEffect, useState } from "react";

const MAX_BACKOFF_MS = 60_000;

/**
 * Poll a JSON route. The next poll starts after the last one ends (no overlap), backs off on failure, waits while
 * the tab is hidden, and sends a signed-out user to /login. `failedSince` is set while the latest poll failed.
 */
export function usePolled<T>(url: string, everyMs: number) {
  const [body, setBody] = useState<T | null>(null);
  const [failedSince, setFailedSince] = useState<Date | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let delay = everyMs;
    let stopped = false;
    const poll = async () => {
      if (document.hidden) return void (timer = setTimeout(poll, everyMs));
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (res.status === 401) return void (location.href = "/login");
        if (!res.ok) throw new Error(String(res.status));
        setBody(await res.json());
        setFailedSince(null);
        delay = everyMs;
      } catch {
        setFailedSince((s) => s ?? new Date());
        delay = Math.min(delay * 2, MAX_BACKOFF_MS);
      }
      if (!stopped) timer = setTimeout(poll, delay);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [url, everyMs]);

  return { body, failedSince };
}
