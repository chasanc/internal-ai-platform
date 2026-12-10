import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildConfig } from "../lib/config.ts";

// Fake and low-entropy on purpose (a real-looking key would trip the secret scanner); only uniqueness matters.
const SECRETS = ["sk-fake-aaaaaaaaaaaa", "fake-smtp-password-bbbb", "https://hooks.example/fake-webhook-cccc", "postgres-fake-dddd", "fake-model-id-eeee"];

// Shaped like the live replies (captured from the mock stack), plus secrets in the places a real config can carry them.
const modelInfo = {
  data: [
    {
      model_name: "triage-default",
      litellm_params: { model: "anthropic/claude-haiku-5-5", timeout: 30, api_key: SECRETS[0], api_base: `https://user:${SECRETS[3]}@gw.example/v1`, mock_response: SECRETS[0] },
      model_info: { id: SECRETS[4], mode: "chat", input_cost_per_token: 1e-6 },
    },
    { model_name: "mock", litellm_params: { model: "openai/mock", mock_response: "{}" }, model_info: { id: SECRETS[4] } },
  ],
};
const callbacks = {
  status: "success",
  callbacks: [{ name: "mask_hook.guard", type: "success_and_failure" }],
  alerts: [{ name: "email", variables: { SMTP_PASSWORD: SECRETS[1] } }, { name: "ms_teams", variables: { MS_TEAMS_WEBHOOK_URL: SECRETS[2] } }],
  router_settings: {
    routing_strategy: "simple-shuffle", allowed_fails: 3, cooldown_time: 5, num_retries: 1, timeout: 30,
    redis_url: `redis://:${SECRETS[3]}@redis:6379`,
    fallbacks: [{ "triage-default": ["triage-fallback"] }, { "drafts-default": ["drafts-fallback"] }],
  },
  available_callbacks: { datadog: { litellm_callback_params: ["DD_API_KEY"] } },
};

describe("buildConfig", () => {
  it("returns the fields the view shows", () => {
    assert.deepEqual(buildConfig(modelInfo, callbacks), {
      models: [
        { alias: "triage-default", model: "anthropic/claude-haiku-5-5", timeout: 30 },
        { alias: "mock", model: "openai/mock", timeout: null },
      ],
      router: {
        strategy: "simple-shuffle", retries: 1, timeout: 30, cooldownSeconds: 5, allowedFails: 3,
        fallbacks: [{ alias: "triage-default", to: ["triage-fallback"] }, { alias: "drafts-default", to: ["drafts-fallback"] }],
      },
      callbacks: [{ name: "mask_hook.guard", type: "success_and_failure" }],
    });
  });
  it("lets no secret from either reply into the body, whatever field it sits in", () => {
    const text = JSON.stringify(buildConfig(modelInfo, callbacks));
    for (const s of SECRETS) assert.ok(!text.includes(s), `leaked ${s}`);
    for (const word of ["api_key", "api_base", "redis", "SMTP", "WEBHOOK", "alerts", "available_callbacks"]) {
      assert.ok(!text.includes(word), `mentions ${word}`);
    }
  });
  it("hides a secret-shaped value even in a field that is allowed", () => {
    const body = buildConfig({ data: [{ model_name: "a", litellm_params: { model: SECRETS[0] } }] }, { router_settings: { routing_strategy: "x".repeat(40) } });
    assert.equal(body.models[0].model, "(hidden)");
    assert.equal(body.router.strategy, "(hidden)");
  });
  it("copes with empty or malformed replies instead of throwing", () => {
    for (const bad of [null, undefined, "x", [], { data: "x" }]) {
      const body = buildConfig(bad, bad);
      assert.deepEqual(body.models, []);
      assert.deepEqual(body.callbacks, []);
    }
  });
});
