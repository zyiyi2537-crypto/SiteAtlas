import { test } from "node:test";
import assert from "node:assert/strict";
import { providersFromEnv, callWithFallback, isFailoverStatus, ModelHttpError } from "../src/model-fallback.js";
import { callVisionModel } from "../visual-review-service/server.mjs";

const env = {
  MODEL_API_URL: "https://primary.example/v1", MODEL_API_KEY: "k1", MODEL_NAME: "gpt-6.1-sol",
  FALLBACK_MODEL_API_URL: "https://costrouter.ai/v1", FALLBACK_MODEL_API_KEY: "k2",
  FALLBACK_MODEL_NAME: "fallback-model", FALLBACK_VISUAL_REVIEW_MODEL: "fallback-vision",
};

test("providers: primary first, fallback second; absent fallback = primary only", () => {
  const both = providersFromEnv(env);
  assert.deepEqual(both.map((p) => [p.label, p.model]), [["primary", "gpt-6.1-sol"], ["fallback", "fallback-model"]]);
  assert.equal(both[1].endpoint, "https://costrouter.ai/v1/chat/completions");
  const primaryOnly = providersFromEnv({ MODEL_API_URL: env.MODEL_API_URL, MODEL_API_KEY: "k", MODEL_NAME: "m" });
  assert.equal(primaryOnly.length, 1);
  assert.equal(providersFromEnv({}).length, 0);
});

test("failover statuses: funds/429/5xx yes, request errors no", () => {
  for (const s of [402, 403, 408, 429, 500, 503]) assert.equal(isFailoverStatus(s), true, s);
  for (const s of [400, 401, 404, 422]) assert.equal(isFailoverStatus(s), false, s);
});

test("callWithFallback fails over on 429 and logs provider without key", async () => {
  const logs = [];
  const { value, provider } = await callWithFallback(providersFromEnv(env), async (p) => {
    if (p.label === "primary") throw new ModelHttpError(429);
    return "ok";
  }, (line) => logs.push(line));
  assert.equal(value, "ok");
  assert.equal(provider.label, "fallback");
  assert.ok(!logs.join("").includes("k1") && !logs.join("").includes("k2"));
});

test("callWithFallback does not fail over on 400", async () => {
  let calls = 0;
  await assert.rejects(callWithFallback(providersFromEnv(env), async () => {
    calls += 1; throw new ModelHttpError(400);
  }, () => {}), /400/);
  assert.equal(calls, 1);
});

test("vision model fails over to fallback with visual model name", async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push([url, JSON.parse(opts.body).model]);
    if (seen.length === 1) return { ok: false, status: 402, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "verdict" } }] }) };
  };
  const text = await callVisionModel([{ route: "/", dataUri: "data:image/png;base64,x" }],
    { ...env, VISUAL_REVIEW_MODEL: "gpt-6.3-astra" }, fetchImpl);
  assert.equal(text, "verdict");
  assert.deepEqual(seen.map((s) => s[1]), ["gpt-6.3-astra", "fallback-vision"]);
});
