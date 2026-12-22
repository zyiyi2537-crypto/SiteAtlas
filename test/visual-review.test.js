import test from "node:test";
import assert from "node:assert/strict";

import { createVisualReviewChecker, parseVisualVerdict, visualVerdictPassed, visualReviewPrompt } from "../src/visual-review.js";
import { QualityAdapter } from "../src/quality-adapter.js";
import { blocksForPage } from "../src/page-composer.js";
import { findRepeatedCopy } from "../src/agent-supervisor.js";
import { themeCss } from "../src/code-generator.js";

const goodVerdict = JSON.stringify({
  scores: { trust: 8, hero: 8, hierarchy: 8, whitespace: 7, repetition: 9, placeholder: 7, mobile: 8, form: 8 },
  overall: 8, deliverable: true, findings: [],
});
const badVerdict = JSON.stringify({
  scores: { trust: 2, hero: 2, hierarchy: 3, whitespace: 4, repetition: 2, placeholder: 3, mobile: 3, form: 4 },
  overall: 3, deliverable: false,
  findings: [{ severity: "high", route: "/", message: "Hero sentence repeats inside the products card." }],
});

test("visual verdict parsing is strict and threshold-bound", () => {
  assert.equal(visualVerdictPassed(parseVisualVerdict(goodVerdict)), true);
  assert.equal(visualVerdictPassed(parseVisualVerdict(badVerdict)), false);
  assert.equal(parseVisualVerdict("not json"), null);
  assert.equal(parseVisualVerdict('{"scores":{"trust":8},"overall":8}'), null, "missing dimensions rejected");
  assert.match(visualReviewPrompt({ routes: ["/"] }), /trust/);
});

test("visual checker fails closed and carries findings", async () => {
  const checker = createVisualReviewChecker({
    motion: [
      { viewport: "desktop", state: "not_applicable", pass: true, message: "static" },
      { viewport: "mobile", state: "not_applicable", pass: true, message: "static" },
    ],
    chat: async () => badVerdict,
    readScreenshot: async () => "data:image/png;base64,AAAA",
  });
  const result = await checker({ observations: [{ route: "/", viewport: { width: 1440, height: 900 }, screenshot: "/tmp/x.png" }], routes: ["/"] });
  assert.equal(result.passed, false);
  assert.equal(result.findings[0].route, "/");
  assert.equal(result.scores.trust, 2);

  const broken = createVisualReviewChecker({ motion: [ { viewport: "desktop", state: "not_applicable", pass: true, message: "static" }, { viewport: "mobile", state: "not_applicable", pass: true, message: "static" },
    ],
    chat: async () => { throw new Error("down"); }, readScreenshot: async () => "data:image/png;base64,AAAA" });
  const failed = await broken({ observations: [{ route: "/", viewport: { width: 1440, height: 900 }, screenshot: "/tmp/x.png" }], routes: ["/"] });
  assert.equal(failed.passed, false, "model failure fails closed");
});

test("quality adapter merges structural + judged visual and preserves findings", async () => {
  const checks = { links: { passed: true }, locale: { passed: true }, responsive: { passed: true }, form: { passed: true }, seo: { passed: true }, visual: { passed: true, details: "structural ok" } };
  const adapter = new QualityAdapter({
    // Motion evidence is per-run from inspect(); constructor motion
    // must not substitute for a run that produced none.
    preview: { inspect: async () => ({ checks, observations: [{ route: "/", viewport: { width: 1440, height: 900 }, screenshot: "/tmp/x.png" }], motion: [ { viewport: "desktop", state: "not_applicable", pass: true, message: "static" }, { viewport: "mobile", state: "not_applicable", pass: true, message: "static" } ] }) },
    checkers: { visual: createVisualReviewChecker({
    chat: async () => badVerdict, readScreenshot: async () => "data:image/png;base64,AAAA" }) },
  });
  const report = await adapter.run({ candidateId: "c1", candidateHash: "h1", qaPreviewId: "q1", checkProfile: "website" });
  assert.equal(report.passed, false, "judged failure fails QA even when structural passes");
  const visual = report.results.find((result) => result.check === "visual");
  assert.match(visual.details, /structural ok/);
  assert.equal(visual.findings.length, 1);
  assert.equal(visual.scores.trust, 2);
});

test("per-page block selection differentiates page roles", () => {
  const all = ["Hero", "ProductGrid", "TechnicalProof", "ContactForm"];
  assert.deepEqual(blocksForPage("home", all), all);
  assert.deepEqual(blocksForPage("contact", all), ["Hero", "ContactForm"]);
  assert.deepEqual(blocksForPage("about-us", all), ["Hero", "TechnicalProof"]);
  assert.deepEqual(blocksForPage("factory-quality", all), ["Hero", "TechnicalProof"]);
  assert.deepEqual(blocksForPage("products", all), all);
});

test("content repetition finder catches hero copy reused in a card", () => {
  const sentence = "LANFENG OUTDOORS exports outdoor camping gear for importers and retail buyers.";
  const repeats = findRepeatedCopy({
    home: { heroTitle: "Outdoor gear", description: sentence, blocks: { b1: { title: "Products", description: sentence } } },
    products: { heroTitle: "Products", description: "Folding chairs with aviation aluminum frames and 150 kg load capacity." },
  });
  assert.equal(repeats.length, 1);
  assert.equal(repeats[0].again, "home.blocks.b1.description");
  assert.deepEqual(findRepeatedCopy({ home: { description: "Short." }, contact: { description: "Short." } }), []);
});

test("theme carries the designed system, not flat rules", () => {
  const css = themeCss({ color: { primary: "#14532d", surface: "#faf5eb", text: "#1c2a21" } });
  for (const hook of [".sp-hero-panel", ".sp-media", ".sp-spec-table", ".sp-pending-panel", ".sp-consent", ".sp-footer-legal", "backdrop-filter", "@media (max-width: 860px)"]) {
    assert.ok(css.includes(hook), `theme includes ${hook}`);
  }
});

