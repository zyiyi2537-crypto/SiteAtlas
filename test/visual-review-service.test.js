import assert from "node:assert/strict";
import test from "node:test";

import { createVisualReviewServer } from "../visual-review-service/server.mjs";

const PAGES_HTML = Object.fromEntries(
  ["home", "about", "products", "factory-quality", "contact"]
    .map((page) => [page, `<!doctype html><html><head><title>${page}</title></head><body>${page}</body></html>`]),
);
const PASS_VERDICT = JSON.stringify({
  scores: { trust: 8, hierarchy: 8, whitespace: 8, repetition: 8, placeholder: 9, form: 8 },
  overall: 8,
  deliverable: true,
  findings: [],
});

async function boot(t, options) {
  const server = createVisualReviewServer({
    env: { VISUAL_REVIEW_TOKEN: "test-token" },
    capture: async () => [{ route: "/", viewport: "desktop", dataUri: "data:image/png;base64,iVBORw0KGgo=" }],
    chat: async () => PASS_VERDICT,
    ...options,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function review(base, { token = "test-token", body = { pagesHtml: PAGES_HTML } } = {}) {
  const response = await fetch(`${base}/review`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

test("visual review service passes only on a valid above-threshold verdict", async (t) => {
  const base = await boot(t);
  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 200);
  const result = await review(base);
  assert.equal(result.status, 200);
  assert.equal(result.json.pass, true);
  assert.equal(result.json.overall, 8);
  assert.equal(result.json.scores.trust, 8);
});

test("visual review service fails closed on auth, capture, and malformed verdict", async (t) => {
  const base = await boot(t);
  assert.equal((await review(base, { token: "wrong" })).json.pass, false);
  assert.equal((await review(base, { token: "" })).status, 401);
  assert.equal((await review(base, { body: { pagesHtml: { home: "<html></html>" } } })).json.pass, false);

  const captureBase = await boot(t, {
    capture: async () => { throw new Error("chromium missing"); },
  });
  const captureResult = await review(captureBase);
  assert.equal(captureResult.status, 502);
  assert.equal(captureResult.json.pass, false);

  const malformedBase = await boot(t, { chat: async () => "not json" });
  const malformed = await review(malformedBase);
  assert.equal(malformed.status, 502);
  assert.equal(malformed.json.pass, false);

  const belowBase = await boot(t, {
    chat: async () => JSON.stringify({
      scores: { trust: 3, hierarchy: 5, whitespace: 5, repetition: 5, placeholder: 5, form: 5 },
      overall: 4, deliverable: false,
      findings: [{ severity: "high", route: "/", message: "not credible" }],
    }),
  });
  const below = await review(belowBase);
  assert.equal(below.status, 200);
  assert.equal(below.json.pass, false);
  assert.equal(below.json.overall, 4);
});
