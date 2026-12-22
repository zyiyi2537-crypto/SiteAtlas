import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";

import {
  assessHeroFrames,
  motionEvidenceComplete,
  MOTION_PROBE_EXPRESSION,
  selectMotionViewports,
  unverifiedMotion,
  viewportClassForWidth,
} from "../src/hero-motion.js";
import { createVisualReviewChecker } from "../src/visual-review.js";
import { QualityAdapter } from "../src/quality-adapter.js";

// Minimal PNG encoder (filter 0 rows), same approach as frame-diff tests.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
function encodePng(width, height, pixelAt) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixelAt(x, y);
      const i = row + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const gradient = (shift) => (x, y) => [(x + shift) % 256, (y * 2) % 256, 128];

test("selectMotionViewports covers both classes regardless of caller viewports", () => {
  assert.deepEqual(selectMotionViewports([{ width: 390, height: 844 }]), {
    desktop: { width: 1280, height: 800 },
    mobile: { width: 390, height: 844 },
  }, "mobile-only QA still probes desktop hero");
  assert.deepEqual(selectMotionViewports([{ width: 1440, height: 900 }, { width: 430, height: 932 }]), {
    desktop: { width: 1280, height: 800 },
    mobile: { width: 390, height: 844 },
  }, "canonical sizes regardless of caller viewports (comparable evidence)");
  assert.deepEqual(selectMotionViewports([]), {
    desktop: { width: 1280, height: 800 },
    mobile: { width: 390, height: 844 },
  });
  assert.equal(viewportClassForWidth(390), "mobile");
  assert.equal(viewportClassForWidth(1280), "desktop");
});

test("assessHeroFrames: static N/A, moving passes, frozen/blank declared motion fails", () => {
  const still = encodePng(400, 300, gradient(0));
  const moved = encodePng(400, 300, gradient(60));
  const white = encodePng(400, 300, () => [255, 255, 255]);
  const base = { viewport: "desktop", viewportWidth: 400, viewportHeight: 300 };

  const na = assessHeroFrames({ ...base, declared: { video: 0, canvas: 0, cssAnimations: 0, dataMotion: 0 }, frames: [still, still, still] });
  assert.equal(na.state, "not_applicable");
  assert.equal(na.pass, true);

  const moving = assessHeroFrames({
    ...base, declared: { video: 0, canvas: 1, cssAnimations: 0, dataMotion: 0 },
    region: { x: 0, y: 0, width: 400, height: 300 },
    frames: [still, moved, still],
  });
  assert.equal(moving.state, "moving");
  assert.equal(moving.pass, true);
  assert.equal(moving.pairs.length, 3, "all three frame pairs recorded");
  assert.equal(moving.frameHashes.length, 3);
  assert.ok(moving.frameHashes.every((h) => /^[a-f0-9]{64}$/.test(h)));

  const frozen = assessHeroFrames({
    ...base, declared: { video: 1, canvas: 0, cssAnimations: 0, dataMotion: 0 },
    region: { x: 0, y: 0, width: 400, height: 300 },
    frames: [still, still, still],
  });
  assert.equal(frozen.pass, false);
  assert.equal(frozen.state, "static");

  const blank = assessHeroFrames({
    ...base, declared: { video: 0, canvas: 1, cssAnimations: 0, dataMotion: 0 },
    region: { x: 0, y: 0, width: 400, height: 300 },
    frames: [white, white, white],
  });
  assert.equal(blank.state, "blank");
  assert.equal(blank.pass, false);
});

test("assessHeroFrames fails closed on invisible declared motion and bad frames", () => {
  const still = encodePng(400, 300, gradient(0));
  const base = { viewport: "mobile", viewportWidth: 400, viewportHeight: 300 };
  const noRegion = assessHeroFrames({ ...base, declared: { video: 1, canvas: 0, cssAnimations: 0, dataMotion: 0 }, region: null, frames: [still, still] });
  assert.equal(noRegion.pass, false, "declared motion with no visible region is invisible motion");
  assert.equal(noRegion.state, "unverified");

  const garbage = assessHeroFrames({
    ...base, declared: { video: 0, canvas: 1, cssAnimations: 0, dataMotion: 0 },
    region: { x: 0, y: 0, width: 400, height: 300 },
    frames: [Buffer.from("not a png"), still],
  });
  assert.equal(garbage.pass, false);
  assert.ok(garbage.diffError, "decode failure recorded, not swallowed");

  const missing = assessHeroFrames({ ...base, declared: { video: 0, canvas: 0, cssAnimations: 0, dataMotion: 0 }, frames: [] });
  assert.equal(missing.pass, false, "missing frames never read as static");

  assert.equal(motionEvidenceComplete([unverifiedMotion("desktop", "x"), unverifiedMotion("mobile", "y")]), true,
    "explicit unverified entries are complete evidence (that fails)");
  assert.equal(motionEvidenceComplete([unverifiedMotion("desktop", "x")]), false);
  assert.match(MOTION_PROBE_EXPRESSION, /data-motion/);
});

const goodVerdict = JSON.stringify({
  scores: { trust: 8, hero: 8, hierarchy: 8, whitespace: 7, repetition: 9, placeholder: 7, mobile: 8, form: 8 },
  overall: 8, deliverable: true, findings: [],
});
const naMotion = [
  { viewport: "desktop", state: "not_applicable", pass: true, message: "static" },
  { viewport: "mobile", state: "not_applicable", pass: true, message: "static" },
];

test("checker wired with no static motion passes on per-run evidence (round-1 QA bug)", async () => {
  const seen = [];
  const checker = createVisualReviewChecker({
    chat: async ({ prompt, images }) => { seen.push({ prompt, images }); return goodVerdict; },
    readScreenshot: async () => "data:image/png;base64,AAAA",
  });
  const observations = [{ route: "/", viewport: { width: 1280, height: 800 }, screenshot: "/tmp/full.png" }];
  const heroShots = [{ route: "/", viewport: "mobile", kind: "hero-first-viewport", screenshot: "/tmp/hero.png" }];

  const without = await checker({ observations, routes: ["/"] });
  assert.equal(without.passed, false, "no evidence anywhere still fails closed");

  const withRun = await checker({ observations, routes: ["/"], motion: naMotion, heroShots });
  assert.equal(withRun.passed, true, "per-run motion + hero shots satisfy the gate");
  assert.equal(withRun.motion.length, 2);
  const last = seen.at(-1);
  assert.match(last.prompt, /1280x800 full-page/, "viewport object labeled, not [object Object]");
  assert.match(last.prompt, /mobile hero-first-viewport/, "hero shot in manifest");
  assert.equal(last.images.length, 2);
});

test("quality adapter forwards motion/heroShots, signs them into the report, checker throw fails closed", async () => {
  const checks = { links: { passed: true }, locale: { passed: true }, responsive: { passed: true }, form: { passed: true }, seo: { passed: true }, visual: { passed: true, details: "structural ok" } };
  const preview = {
    inspect: async () => ({
      checks,
      observations: [{ route: "/", viewport: { width: 1280, height: 800 }, screenshot: "/tmp/x.png" }],
      motion: naMotion,
      heroShots: [{ route: "/", viewport: "desktop", kind: "hero-first-viewport", screenshot: "/tmp/h.png" }],
    }),
  };
  const adapter = new QualityAdapter({
    preview,
    checkers: {
      visual: createVisualReviewChecker({
        chat: async () => goodVerdict,
        readScreenshot: async () => "data:image/png;base64,AAAA",
      }),
    },
  });
  const report = await adapter.run({ candidateId: "c1", candidateHash: "h1", qaPreviewId: "q1", checkProfile: "website" });
  assert.equal(report.passed, true, "env-gated QA path can now pass visual review");
  const visual = report.results.find((r) => r.check === "visual");
  assert.equal(visual.motion.length, 2, "motion evidence in signed report");
  assert.ok(visual.rubricVersion);
  assert.match(report.reportHash, /^[a-f0-9]{64}$/);

  const throwing = new QualityAdapter({
    preview,
    checkers: { visual: async () => { throw new Error("boom"); } },
  });
  const failed = await throwing.run({ candidateId: "c1", candidateHash: "h1", qaPreviewId: "q1", checkProfile: "website" });
  assert.equal(failed.passed, false, "throwing checker fails the check, not the QA run");
  assert.match(failed.results.find((r) => r.check === "visual").details, /fail closed/);
});

test("assessHeroFrames: malformed declaration probe is unverified, never static", () => {
  const still = encodePng(200, 120, gradient(0));
  for (const declared of [null, undefined, {}, { canvas: 1 }, { video: -1, canvas: 0, cssAnimations: 0, dataMotion: 0 }]) {
    const entry = assessHeroFrames({ viewport: "desktop", declared, frames: [still, still], viewportWidth: 200, viewportHeight: 120 });
    assert.equal(entry.state, "unverified", JSON.stringify(declared));
    assert.equal(entry.pass, false);
  }
});
