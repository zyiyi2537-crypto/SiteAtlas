import test from "node:test";
import assert from "node:assert/strict";

// Dependency-free rubric tests: this file imports only
// src/visual-review.js so the visual-review-image workflow can run it
// in CI without npm install (test/visual-review.test.js pulls the
// full QA stack and is for the local/full suite).
import {
  createVisualReviewChecker, parseVisualVerdict, visualVerdictPassed, visualReviewPrompt,
} from "../src/visual-review.js";

const goodVerdict = JSON.stringify({
  scores: { trust: 8, hero: 8, hierarchy: 8, whitespace: 7, repetition: 9, placeholder: 7, mobile: 8, form: 8 },
  overall: 8, deliverable: true, findings: [],
});

test("rubric v2: hero/mobile/repetition/placeholder floors and consistency", () => {
  const base = {
    scores: { trust: 8, hero: 8, hierarchy: 8, whitespace: 8, repetition: 8, placeholder: 8, mobile: 8, form: 8 },
    overall: 8, deliverable: true, findings: [],
  };
  const verdict = (patch) => parseVisualVerdict(JSON.stringify({ ...base, ...patch,
    scores: { ...base.scores, ...(patch.scores || {}) } }));
  assert.equal(visualVerdictPassed(verdict({})), true);
  // Known failure modes at 5 cannot pass even with a glowing overall.
  for (const dim of ["repetition", "placeholder"]) {
    assert.equal(visualVerdictPassed(verdict({ scores: { [dim]: 6 } })), false, `${dim}=6 blocks (anchors: noticeable reuse / several empty states)`);
    assert.equal(visualVerdictPassed(verdict({ scores: { [dim]: 7 } })), true, `${dim}=7 passes floor`);
  }
  for (const dim of ["hero", "mobile"]) {
    assert.equal(visualVerdictPassed(verdict({ scores: { [dim]: 5 } })), false, `${dim}=5 blocks`);
    assert.equal(visualVerdictPassed(verdict({ scores: { [dim]: 6 } })), true, `${dim}=6 passes floor`);
  }
  // High-severity finding blocks regardless of scores.
  assert.equal(visualVerdictPassed(verdict({
    findings: [{ severity: "high", route: "/", message: "Hero is a blank white panel." }],
  })), false);
  // Inconsistent / malformed verdicts are unparsable, never passes.
  assert.equal(verdict({ overall: 10, scores: { trust: 2, hero: 2, hierarchy: 2, whitespace: 2, repetition: 2, placeholder: 2, mobile: 2, form: 2 } }), null,
    "overall contradicting dimensions rejected");
  assert.equal(parseVisualVerdict(JSON.stringify({ ...base, deliverable: "yes" })), null);
  assert.equal(parseVisualVerdict(JSON.stringify({ ...base, findings: undefined })), null);
  assert.equal(verdict({ scores: { hero: 7.5 } }), null, "fractional scores rejected");
  const thirteen = Array.from({ length: 13 }, (_, i) => ({
    severity: i === 12 ? "high" : "low", route: "/", message: `finding ${i}`,
  }));
  assert.equal(parseVisualVerdict(JSON.stringify({ ...base, findings: thirteen })), null,
    "13 findings rejected, high at position 13 never truncated away");
  assert.equal(verdict({ findings: [{ severity: "critical", route: "/", message: "x" }] }), null);
  assert.equal(verdict({ findings: [{ severity: "low", message: "no route" }] }), null);
  // Old 6-dimension verdict shape no longer parses (fail closed).
  assert.equal(parseVisualVerdict(JSON.stringify({
    scores: { trust: 8, hierarchy: 8, whitespace: 8, repetition: 8, placeholder: 9, form: 8 },
    overall: 8, deliverable: true, findings: [],
  })), null);
  const prompt = visualReviewPrompt({ routes: ["/"], motion: [{ viewport: "desktop", state: "static", message: "frames identical" }] });
  assert.match(prompt, /占位感/);
  assert.match(prompt, /待补充/);
  assert.match(prompt, /frame-difference/);
  assert.match(prompt, /"hero":0/);
  assert.match(prompt, /"mobile":0/);
});

test("visual checker: motion evidence and unreadable screenshots fail closed", async () => {
  const obs = [{ route: "/", viewport: "desktop", screenshot: "/tmp/x.png" }];
  const motionFailed = createVisualReviewChecker({
    chat: async () => goodVerdict,
    readScreenshot: async () => "data:image/png;base64,AAAA",
    motion: [
      { viewport: "desktop", state: "blank", pass: false, message: "blank hero" },
      { viewport: "mobile", state: "not_applicable", pass: true, message: "static" },
    ],
  });
  const failed = await motionFailed({ observations: obs, routes: ["/"] });
  assert.equal(failed.passed, false, "model pass cannot override blank hero motion");
  assert.match(failed.findings[0].message, /Hero motion/);

  const unreadable = createVisualReviewChecker({
    chat: async () => goodVerdict,
    readScreenshot: async () => { throw new Error("disk gone"); },
    motion: [
      { viewport: "desktop", state: "not_applicable", pass: true, message: "static" },
      { viewport: "mobile", state: "not_applicable", pass: true, message: "static" },
    ],
  });
  assert.equal((await unreadable({ observations: obs, routes: ["/"] })).passed, false);

  const noMotion = createVisualReviewChecker({
    chat: async () => goodVerdict,
    readScreenshot: async () => "data:image/png;base64,AAAA",
  });
  assert.equal((await noMotion({ observations: obs, routes: ["/"] })).passed, false,
    "checker without motion evidence cannot pass");
});
