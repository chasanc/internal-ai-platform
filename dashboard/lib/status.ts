import type { Shared } from "./upstream.ts";

/** The few spend-log fields status needs. Everything else in a row (keys, hashes, errors, ids) is never read. */
export type Row = {
  model_group?: string | null;
  startTime?: string | null;
  metadata?: { status?: string | null; user_api_key_alias?: string | null } | null;
};

export type AliasStatus = {
  alias: string;
  requests: number;
  errors: number;
  errorRate: number | null;
  lastSuccess: string | null;
  lastFailure: string | null;
};

const INTERNAL_KEY = "litellm-internal-health-check";

/** A row that is a real model call: it has a model group and is not the gateway's own health check. */
export const llmRow = (r: Row) => !!r.model_group && r.metadata?.user_api_key_alias !== INTERNAL_KEY;

const later =(a: string | null, b: string | null | undefined) => (b && (!a || Date.parse(b) > Date.parse(a)) ? b : a);

/**
 * Per alias: calls, failures, last success and last failure, from spend-log rows. An alias in `models` with no rows
 * still appears (no recent calls). A null status is a success. Rows of the gateway's own health check and rows with
 * no model group (a bad model name) are skipped.
 */
export function summarise(models: string[], rows: Row[]): AliasStatus[] {
  const by = new Map<string, AliasStatus>(models.map((alias) => [alias, blank(alias)]));
  for (const r of rows) {
    if (!llmRow(r)) continue;
    const alias = r.model_group!;
    const s = by.get(alias) ?? blank(alias);
    by.set(alias, s);
    s.requests++;
    if (r.metadata?.status === "failure") {
      s.errors++;
      s.lastFailure = later(s.lastFailure, r.startTime);
    } else {
      s.lastSuccess = later(s.lastSuccess, r.startTime);
    }
  }
  for (const s of by.values()) s.errorRate = s.requests ? s.errors / s.requests : null;
  return [...by.values()].sort((a, b) => a.alias.localeCompare(b.alias));
}

function blank(alias: string): AliasStatus {
  return { alias, requests: 0, errors: 0, errorRate: null, lastSuccess: null, lastFailure: null };
}

export type Sources = {
  gatewayUp: () => Promise<boolean>;
  triageUp: () => Promise<boolean>;
  aliases: () => Promise<Shared<AliasStatus[]>>;
};

export type StatusBody = {
  gateway: { up: boolean };
  triage: { up: boolean };
  /** null: never read. `staleSince` set: the last refresh failed and these are older values. */
  aliases: { items: AliasStatus[]; staleSince: string | null } | null;
};

/** The response body, built field by field so nothing from an upstream reply passes through unlisted. */
export async function buildStatus(src: Sources): Promise<StatusBody> {
  const [gatewayUp, triageUp, aliases] = await Promise.all([
    src.gatewayUp().catch(() => false),
    src.triageUp().catch(() => false),
    src.aliases().catch(() => null),
  ]);
  return {
    gateway: { up: gatewayUp },
    triage: { up: triageUp },
    aliases: aliases && {
      items: aliases.value,
      staleSince: aliases.stale ? new Date(aliases.at).toISOString() : null,
    },
  };
}
