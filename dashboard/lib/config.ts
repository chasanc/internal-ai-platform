export type ConfigBody = {
  models: { alias: string; model: string | null; timeout: number | null }[];
  router: {
    strategy: string | null;
    retries: number | null;
    timeout: number | null;
    cooldownSeconds: number | null;
    allowedFails: number | null;
    fallbacks: { alias: string; to: string[] }[];
  };
  callbacks: { name: string; type: string | null }[];
};

// Anything that looks like a key, a long token, or a URL with credentials is hidden even in an allowed field.
const SECRET_SHAPED = /sk-[\w-]{8,}|[A-Za-z0-9_-]{32,}|:\/\/[^/\s]*@|^bearer /i;

const text = (v: unknown): string | null =>
  typeof v === "string" ? (v.length > 100 || SECRET_SHAPED.test(v) ? "(hidden)" : v) : null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * The Config view's body, built field by field from /model/info and /get/config/callbacks. Left out on purpose:
 * the callbacks reply's `alerts` (SMTP password and webhook slots) and `available_callbacks`, every model's
 * api_key, api_base and mock_response, model_info (ids and pricing), and anything not listed here.
 */
export function buildConfig(modelInfo: unknown, callbacks: unknown): ConfigBody {
  const router = obj(obj(callbacks).router_settings);
  return {
    models: list(obj(modelInfo).data).map((m) => ({
      alias: text(obj(m).model_name) ?? "(unnamed)",
      model: text(obj(obj(m).litellm_params).model),
      timeout: num(obj(obj(m).litellm_params).timeout),
    })),
    router: {
      strategy: text(router.routing_strategy),
      retries: num(router.num_retries),
      timeout: num(router.timeout),
      cooldownSeconds: num(router.cooldown_time),
      allowedFails: num(router.allowed_fails),
      fallbacks: list(router.fallbacks).flatMap((f) =>
        Object.entries(obj(f)).map(([alias, to]) => ({ alias: text(alias) ?? "", to: list(to).flatMap((t) => text(t) ?? []) })),
      ),
    },
    callbacks: list(obj(callbacks).callbacks).map((c) => ({ name: text(obj(c).name) ?? "(unnamed)", type: text(obj(c).type) })),
  };
}
