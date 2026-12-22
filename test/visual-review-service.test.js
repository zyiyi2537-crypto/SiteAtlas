import assert from "node:assert/strict";
import test from "node:test";

import { callVisionModel, createVisualReviewServer, sandboxHtml } from "../visual-review-service/server.mjs";

const MOTION_OK = [
  { viewport: "desktop", state: "not_applicable", required: false, pass: true, declared: {}, message: "static" },
  { viewport: "mobile", state: "not_applicable", required: false, pass: true, declared: {}, message: "static" },
];
const SHOTS = [
  ...["/", "/about", "/products", "/factory-quality", "/contact"].flatMap((route) => [
    { route, viewport: "desktop", kind: "full-page", dataUri: "data:image/png;base64,iVBORw0KGgo=" },
    { route, viewport: "mobile", kind: "full-page", dataUri: "data:image/png;base64,iVBORw0KGgo=" },
  ]),
  { route: "/", viewport: "desktop", kind: "hero-first-viewport", dataUri: "data:image/png;base64,iVBORw0KGgo=" },
  { route: "/", viewport: "mobile", kind: "hero-first-viewport", dataUri: "data:image/png;base64,iVBORw0KGgo=" },
];

const PAGES_HTML = Object.fromEntries(
  ["home", "about", "products", "factory-quality", "contact"]
    .map((page) => [page, `<!doctype html><html><head><title>${page}</title></head><body>${page}</body></html>`]),
);
const PASS_VERDICT = JSON.stringify({
  scores: { trust: 8, hero: 8, hierarchy: 8, whitespace: 8, repetition: 8, placeholder: 9, mobile: 8, form: 8 },
  overall: 8,
  deliverable: true,
  findings: [],
});

async function boot(t, options) {
  const server = createVisualReviewServer({
    env: {
      VISUAL_REVIEW_TOKEN: "test-token",
      MODEL_API_URL: "https://relay.example/v1",
      MODEL_API_KEY: "test-key",
      CHROMIUM_BIN: "/bin/true",
    },
    capture: async () => ({ shots: SHOTS, motion: MOTION_OK }),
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
      scores: { trust: 3, hero: 5, hierarchy: 5, whitespace: 5, repetition: 5, placeholder: 5, mobile: 5, form: 5 },
      overall: 4, deliverable: false,
      findings: [{ severity: "high", route: "/", message: "not credible" }],
    }),
  });
  const below = await review(belowBase);
  assert.equal(below.status, 200);
  assert.equal(below.json.pass, false);
  assert.equal(below.json.overall, 4);
});

test("visual review service: motion failure and incomplete evidence fail closed", async (t) => {
  const motionBase = await boot(t, {
    capture: async () => ({
      shots: SHOTS,
      motion: [
        { viewport: "desktop", state: "static", required: true, pass: false, declared: { video: 1 }, message: "frames identical" },
        MOTION_OK[1],
      ],
    }),
  });
  const motionResult = await review(motionBase);
  assert.equal(motionResult.status, 200);
  assert.equal(motionResult.json.pass, false, "model pass cannot override frozen hero motion");
  assert.equal(motionResult.json.motion[0].state, "static");
  assert.ok(motionResult.json.rubricVersion);
  assert.equal(motionResult.json.shotManifest.length, 12);

  const partialBase = await boot(t, {
    capture: async () => ({ shots: SHOTS.slice(0, 4), motion: MOTION_OK }),
  });
  const partial = await review(partialBase);
  assert.equal(partial.status, 502);
  assert.equal(partial.json.pass, false);
  assert.match(partial.json.message, /incomplete/);

  const noMotionBase = await boot(t, { capture: async () => SHOTS });
  const noMotion = await review(noMotionBase);
  assert.equal(noMotion.status, 502);
  assert.equal(noMotion.json.pass, false, "missing motion evidence fails closed");

  const slowBase = await boot(t, {
    env: {
      VISUAL_REVIEW_TOKEN: "test-token", MODEL_API_URL: "https://relay.example/v1",
      MODEL_API_KEY: "test-key", CHROMIUM_BIN: "/bin/true",
      VISUAL_REVIEW_CAPTURE_TIMEOUT_MS: "1500",
    },
    capture: () => new Promise(() => {}),
  });
  // While capture hangs, a concurrent request is 429 pass:false, and
  // the capture deadline then fails the first request closed.
  const pending = review(slowBase).catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const concurrent = await review(slowBase);
  assert.equal(concurrent.status, 429);
  assert.equal(concurrent.json.pass, false);
  const timedOut = await pending;
  assert.equal(timedOut.status, 502);
  assert.equal(timedOut.json.pass, false);
  assert.match(timedOut.json.message, /timed out/);
});

test("healthz is honest about configuration", async (t) => {
  const base = await boot(t);
  const ok = await fetch(`${base}/healthz`);
  assert.equal(ok.status, 200);
  const okJson = await ok.json();
  assert.equal(okJson.modelConfigured, true);
  assert.ok(okJson.rubricVersion);

  const bare = await boot(t, { env: { VISUAL_REVIEW_TOKEN: "test-token" } });
  const notReady = await fetch(`${bare}/healthz`);
  assert.equal(notReady.status, 503, "no model configured is not healthy");
  assert.equal((await notReady.json()).ok, false);
});

test("sandboxHtml: strict full-page CSP, contained motion-probe CSP", () => {
  const html = "<html><head></head><body><img src=\"assets/a.png\"></body></html>";
  const assets = { "a.png": "data:image/png;base64,AAAA", "evil.js": "data:text/javascript,alert(1)" };
  const strict = sandboxHtml(html, assets);
  assert.match(strict, /default-src 'none'/);
  assert.doesNotMatch(strict, /script-src/);
  assert.match(strict, /data:image\/png;base64,AAAA/);
  const probe = sandboxHtml(html, assets, { motionProbe: true });
  assert.match(probe, /script-src 'unsafe-inline'/);
  assert.match(probe, /media-src data: blob:/);
  assert.match(probe, /connect-src 'none'/);
  assert.match(probe, /form-action 'none'/);
});

test("callVisionModel labels every screenshot for the model", async () => {
  let sent = null;
  const fetchImpl = async (url, options) => {
    sent = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: PASS_VERDICT } }] }),
    };
  };
  const text = await callVisionModel(SHOTS, {
    MODEL_API_URL: "https://relay.example/v1", MODEL_API_KEY: "k",
  }, fetchImpl, MOTION_OK);
  assert.equal(text, PASS_VERDICT);
  const content = sent.messages[0].content;
  const labels = content.filter((part) => part.type === "text").map((part) => part.text);
  assert.ok(labels.some((label) => label.includes("route=/products viewport=mobile kind=full-page")));
  assert.ok(labels.some((label) => label.includes("kind=hero-first-viewport")));
  assert.match(labels[0], /motion evidence/);
  assert.equal(content.filter((part) => part.type === "image_url").length, 12);
});
