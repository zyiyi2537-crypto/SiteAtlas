import assert from "node:assert/strict";
import test from "node:test";

import {
  callVisionModel, createVisualReviewServer, sandboxHtml,
  CAPTURE_TIERS, MODEL_PAYLOAD_BUDGET_BYTES,
  captureModelImage, captureWithPayloadBudget, modelScreenshotParams, reducedShotSet,
} from "../visual-review-service/server.mjs";
import { visualVerdictImagesUnseen } from "../src/visual-review.js";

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

function fakeJpeg(width, height) {
  const sof = Buffer.alloc(2 + 2 + 15);
  sof[0] = 0xff; sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.alloc(1024, 7)]);
}

const UNSEEN_VERDICT = JSON.stringify({
  scores: { trust: 5, hero: 5, hierarchy: 5, whitespace: 5, repetition: 5, placeholder: 5, mobile: 5, form: 5 },
  overall: 5,
  deliverable: false,
  findings: [{
    severity: "medium",
    route: "/",
    message: "The screenshot images were not available to inspect, so the hero layout, site content, mobile rendering, and inquiry form cannot be verified.",
  }],
});

test("model screenshot params: JPEG q72 with capped output size", () => {
  const desktop = modelScreenshotParams({
    width: 1440, height: 5000, viewport: "desktop", deviceScaleFactor: 0.5, tier: CAPTURE_TIERS[0],
  });
  assert.equal(desktop.format, "jpeg");
  assert.equal(desktop.quality, 72);
  assert.ok(desktop.outputWidth <= 1024, `desktop width ${desktop.outputWidth}`);
  assert.equal(desktop.outputHeight, 2400);
  // Clip scale composes with deviceScaleFactor 0.5.
  assert.ok(Math.abs(desktop.clip.scale - desktop.outputScale / 0.5) < 1e-9);

  const hero = modelScreenshotParams({
    width: 1440, height: 1000, viewport: "desktop", deviceScaleFactor: 0.5, tier: CAPTURE_TIERS[0],
  });
  assert.equal(hero.outputWidth, 1024);
  assert.ok(hero.outputHeight <= 2400);

  // Mobile: tall page keeps the 240px readable width floor instead
  // of shrinking to a sliver; short page is not upscaled past 1:1.
  const mobileTall = modelScreenshotParams({
    width: 390, height: 6000, viewport: "mobile", deviceScaleFactor: 0.75, tier: CAPTURE_TIERS[0],
  });
  assert.equal(mobileTall.outputWidth, 240);
  assert.ok(mobileTall.outputHeight <= 4096);
  const mobileHero = modelScreenshotParams({
    width: 390, height: 844, viewport: "mobile", deviceScaleFactor: 0.75, tier: CAPTURE_TIERS[0],
  });
  assert.equal(mobileHero.outputWidth, 390);
  assert.equal(mobileHero.outputHeight, 844);
});

test("captureModelImage sends JPEG params over CDP and validates magic bytes", async () => {
  const calls = [];
  const jpeg = fakeJpeg(691, 2400);
  const cdp = {
    call: async (method, params) => {
      calls.push({ method, params });
      return { data: jpeg.toString("base64") };
    },
  };
  const image = await captureModelImage(cdp, {
    width: 1440, height: 5000, viewport: "desktop", deviceScaleFactor: 0.5, tier: CAPTURE_TIERS[0],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "Page.captureScreenshot");
  assert.equal(calls[0].params.format, "jpeg");
  assert.equal(calls[0].params.quality, 72);
  assert.equal(calls[0].params.captureBeyondViewport, true);
  assert.ok(calls[0].params.clip.width * calls[0].params.clip.scale * 0.5 <= 1024);
  assert.equal(image.format, "jpeg");
  assert.equal(image.bytes, jpeg.length);
  assert.equal(image.height, 2400);

  assert.equal(image.width, 691, "measured JPEG dimensions, not requested");

  // Wrong-size first capture (DSF composition surprise) re-captures
  // once with a corrected clip scale.
  const scales = [];
  const wrongThenRight = {
    call: async (method, params) => {
      scales.push(params.clip.scale);
      return { data: fakeJpeg(scales.length === 1 ? 1382 : 691, scales.length === 1 ? 4800 : 2400).toString("base64") };
    },
  };
  const corrected = await captureModelImage(wrongThenRight, {
    width: 1440, height: 5000, viewport: "desktop", deviceScaleFactor: 0.5, tier: CAPTURE_TIERS[0],
  });
  assert.equal(scales.length, 2);
  assert.ok(Math.abs(scales[1] - scales[0] / 2) < 1e-9);
  assert.equal(corrected.width, 691);

  const alwaysWrong = { call: async () => ({ data: fakeJpeg(100, 100).toString("base64") }) };
  await assert.rejects(
    captureModelImage(alwaysWrong, {
      width: 1440, height: 5000, viewport: "desktop", deviceScaleFactor: 0.5, tier: CAPTURE_TIERS[0],
    }),
    /do not match requested/,
    "still-wrong dimensions after correction fail closed",
  );

  const pngCdp = { call: async () => ({ data: Buffer.alloc(1024, 1).toString("base64") }) };
  await assert.rejects(
    captureModelImage(pngCdp, {
      width: 390, height: 844, viewport: "mobile", deviceScaleFactor: 0.75, tier: CAPTURE_TIERS[0],
    }),
    /not a valid JPEG/,
  );
});

test("payload budget degrades capture tier instead of failing", async () => {
  const tiersSeen = [];
  const sizedShots = (chars) => [{ route: "/", viewport: "desktop", kind: "full-page", dataUri: "x".repeat(chars) }];
  const result = await captureWithPayloadBudget({
    budgetBytes: 1000,
    captureTier: async (tier, tierIndex) => {
      tiersSeen.push(tierIndex);
      return sizedShots(tierIndex === 0 ? 5000 : 800);
    },
  });
  assert.deepEqual(tiersSeen, [0, 1]);
  assert.equal(result.tierIndex, 1);
  assert.equal(result.attempts, 2);
  assert.ok(result.totalBase64Bytes <= 1000);

  // Lowest tier still over budget returns its shots (handler hard
  // cap decides); it does not throw away the review here.
  const exhausted = await captureWithPayloadBudget({
    budgetBytes: 10,
    captureTier: async () => sizedShots(5000),
  });
  assert.equal(exhausted.tierIndex, CAPTURE_TIERS.length - 1);
  assert.equal(exhausted.attempts, CAPTURE_TIERS.length);
  assert.ok(MODEL_PAYLOAD_BUDGET_BYTES <= 6 * 1024 * 1024);
});

test("images-unseen detector: admission and default scorecard, not uniform-with-findings", () => {
  assert.equal(visualVerdictImagesUnseen(JSON.parse(UNSEEN_VERDICT)), true);
  assert.equal(visualVerdictImagesUnseen({
    scores: { trust: 5, hero: 5, hierarchy: 5, whitespace: 5, repetition: 5, placeholder: 5, mobile: 5, form: 5 },
    overall: 5, deliverable: false, findings: [],
  }), true, "all-equal with no findings is a default scorecard");
  assert.equal(visualVerdictImagesUnseen({
    scores: { trust: 5, hero: 5, hierarchy: 5, whitespace: 5, repetition: 5, placeholder: 5, mobile: 5, form: 5 },
    overall: 5, deliverable: false,
    findings: [{ severity: "medium", route: "/contact", message: "Form labels overlap the inputs on mobile." }],
  }), false, "uniform scores with a specific visible defect are a real verdict");
  assert.equal(visualVerdictImagesUnseen(JSON.parse(PASS_VERDICT)), false);
  assert.equal(visualVerdictImagesUnseen({
    scores: { trust: 10, hero: 10, hierarchy: 10, whitespace: 10, repetition: 10, placeholder: 10, mobile: 10, form: 10 },
    overall: 10, deliverable: true, findings: [],
  }), false, "uniform clean scorecard is legitimate");
  assert.equal(visualVerdictImagesUnseen({
    scores: { trust: 4, hero: 6, hierarchy: 6, whitespace: 6, repetition: 6, placeholder: 6, mobile: 6, form: 6 },
    overall: 6, deliverable: false,
    findings: [{ severity: "medium", route: "/", message: "The company identity cannot be verified from the page." }],
  }), false, "identity unverifiable is a quality finding, not unseen images");
  assert.equal(visualVerdictImagesUnseen({
    scores: { trust: 5, hero: 5, hierarchy: 5, whitespace: 5, repetition: 5, placeholder: 5, mobile: 5, form: 5 },
    overall: 5, deliverable: false,
    findings: [{ severity: "medium", route: "/", message: "I can't see the screenshots." }],
  }), true);
  assert.deepEqual(
    reducedShotSet(SHOTS).map((s) => `${s.route}|${s.viewport}|${s.kind}`).sort(),
    [
      "/about|desktop|full-page", "/contact|desktop|full-page",
      "/factory-quality|desktop|full-page", "/products|desktop|full-page",
      "/|desktop|full-page", "/|desktop|hero-first-viewport",
      "/|mobile|full-page", "/|mobile|hero-first-viewport",
    ].sort(),
  );
});

test("images unseen: reduced-set retry verdict disclosed but cannot pass the gate", async (t) => {
  const calls = [];
  const base = await boot(t, {
    chat: async (shots, motion, options) => {
      calls.push({ count: shots.length, options });
      return calls.length === 1 ? UNSEEN_VERDICT : PASS_VERDICT;
    },
  });
  const result = await review(base);
  assert.equal(result.status, 200);
  assert.equal(result.json.pass, false, "partial evidence must not publish, even above threshold");
  assert.equal(result.json.overall, 8, "real retry scores are reported");
  assert.equal(result.json.submittedShotManifest.length, 8);
  assert.equal(result.json.shotManifest.length, 12);
  assert.ok(result.json.findings.some((f) => /Reduced-evidence/.test(f.message)));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].count, 12);
  assert.equal(calls[1].count, 8, "retry uses the reduced set");
  assert.ok(calls[1].options.timeoutMs > 0, "retry fits the remaining deadline");
  assert.equal(result.json.diagnostics.retries, 1);
  assert.equal(result.json.diagnostics.reducedEvidence, true);
  assert.equal(result.json.diagnostics.shots.length, 12);
  assert.ok(result.json.diagnostics.totalBase64Bytes > 0);
  assert.match(result.json.message, /证据不完整，不放行/);
});

test("images unseen twice: infrastructure failure, no default scores reported", async (t) => {
  let calls = 0;
  const base = await boot(t, {
    chat: async () => { calls += 1; return UNSEEN_VERDICT; },
  });
  const result = await review(base);
  assert.equal(result.status, 502);
  assert.equal(result.json.pass, false);
  assert.equal(calls, 2, "exactly one retry");
  assert.match(result.json.message, /基础设施问题/);
  assert.match(result.json.message, /不作质量结论/);
  assert.equal(result.json.scores, undefined, "default 5s must not pose as a quality verdict");
  assert.equal(result.json.overall, undefined);
  assert.equal(result.json.diagnostics.retries, 1);
});

test("normal verdict does not retry; diagnostics present", async (t) => {
  let calls = 0;
  const base = await boot(t, {
    chat: async () => { calls += 1; return PASS_VERDICT; },
  });
  const result = await review(base);
  assert.equal(result.json.pass, true);
  assert.equal(calls, 1);
  assert.equal(result.json.diagnostics.retries, 0);
  assert.equal(result.json.diagnostics.reducedEvidence, false);
  assert.equal(result.json.diagnostics.budgetBytes, MODEL_PAYLOAD_BUDGET_BYTES);
});

test("images unseen in raw non-JSON reply still retries; retry quality fail stands", async (t) => {
  const calls = [];
  const base = await boot(t, {
    chat: async (shots) => {
      calls.push(shots.length);
      return calls.length === 1
        ? "Sorry, the screenshot images were not available to inspect."
        : JSON.stringify({
          scores: { trust: 4, hero: 5, hierarchy: 5, whitespace: 6, repetition: 5, placeholder: 5, mobile: 5, form: 5 },
          overall: 5, deliverable: false,
          findings: [{ severity: "medium", route: "/contact", message: "Form labels overlap inputs." }],
        });
    },
  });
  const result = await review(base);
  assert.equal(result.status, 200);
  assert.equal(result.json.pass, false);
  assert.deepEqual(calls, [12, 8]);
  assert.equal(result.json.overall, 5, "specific retry findings are a quality verdict");
  assert.equal(result.json.diagnostics.retryOutcome, "usable");
});
