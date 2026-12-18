// P1 component feedback loop: desensitized per-build records,
// quarantine/review queue, approved improvement -> library overlay.
import assert from "node:assert/strict";
import test from "node:test";

import {
  emptyFeedbackStore, recordBuildFeedback, decideFeedback, clearOverlay,
  componentQualitySummary, overlayScorePenalty, desensitizeText,
} from "../src/component-feedback.js";

const HERO = "payload-website--hero-high-impact";
const CTA = "hyperui--cta";

function build(store, jobId, findings = [], visualState = "passed") {
  return recordBuildFeedback(store, {
    jobId,
    libraryVersion: "component-library-v1",
    style: "modern",
    componentsUsed: [
      { id: HERO, kind: "hero", pages: ["home"] },
      { id: CTA, kind: "cta", pages: ["home", "contact"] },
    ],
    visualState,
    visualOverall: 8,
    visualScores: { trust: 8 },
    visualFindings: findings,
    reviewState: "passed",
    qaPassed: true,
    denyTerms: ["秘密客户有限公司", "secret-slug", "老板产品X"],
  });
}

test("build record is desensitized: no customer material survives", () => {
  const store = emptyFeedbackStore();
  const { build: rec } = build(store, "job_1", [{
    severity: "high", route: "/sites/secret-slug/index.html", componentId: HERO,
    message: "秘密客户有限公司 的老板产品X 标题溢出，联系 boss@secret.example 或 13812345678，见 https://secret.example/a",
  }]);
  const json = JSON.stringify(store);
  for (const leak of ["秘密客户", "secret-slug", "老板产品X", "boss@secret", "13812345678", "secret.example"]) {
    assert.ok(!json.includes(leak), `leaked: ${leak}`);
  }
  assert.equal(rec.findings[0].route, null); // slug-bearing route dropped
  assert.equal(rec.components.length, 2);
  assert.ok(!("projectId" in rec) && !("slug" in rec));
  assert.match(rec.buildRef, /^[0-9a-f]{16}$/);
});

test("desensitizeText redacts email/phone/url and deny terms", () => {
  const out = desensitizeText("Acme 电话 +86 138-1234-5678 邮箱 a@b.co", ["Acme"]);
  assert.ok(!out.includes("Acme") && !out.includes("a@b.co") && !out.includes("138"));
});

test("repeated high findings queue a quarantine; approval applies overlay", () => {
  const store = emptyFeedbackStore();
  const finding = [{ severity: "high", route: "/", componentId: HERO, message: "hero 文字与背景对比不足" }];
  assert.equal(build(store, "job_1", finding, "failed").queued.length, 0);
  const second = build(store, "job_2", finding, "failed");
  assert.equal(second.queued.length, 1);
  assert.equal(second.queued[0].type, "quarantine");
  // No duplicate open item on third build.
  assert.equal(build(store, "job_3", finding, "failed").queued.length, 0);

  const item = store.queue[0];
  const decided = decideFeedback(store, item.id, {
    approve: true, by: "admin@test.local", note: "隔离并复查对比度令牌",
  });
  assert.equal(decided.ok, true);
  assert.equal(store.overlay[HERO].quarantined, true);
  assert.equal(store.overlay[HERO].notes[0].text, "隔离并复查对比度令牌");
  assert.ok(overlayScorePenalty(store.overlay, HERO) >= 1000);
  assert.equal(overlayScorePenalty(store.overlay, CTA), 0);
  // Double-decide is refused.
  assert.equal(decideFeedback(store, item.id, { approve: true }).ok, false);
  // Undo path.
  assert.equal(clearOverlay(store, HERO, { by: "admin@test.local" }).ok, true);
  assert.equal(overlayScorePenalty(store.overlay, HERO), 0);
});

test("recurring unattributed finding queues improvement; rejection changes nothing", () => {
  const store = emptyFeedbackStore();
  const finding = [{ severity: "high", route: "/", message: "页脚与正文间距过小" }];
  build(store, "job_1", finding);
  const { queued } = build(store, "job_2", finding);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].type, "improvement");
  const rejected = decideFeedback(store, queued[0].id, { approve: false, by: "admin@test.local" });
  assert.equal(rejected.ok, true);
  assert.deepEqual(store.overlay, {});
});

test("approved improvement attaches note + quality flag to overlay metadata", () => {
  const store = emptyFeedbackStore();
  const finding = [{ severity: "high", route: "/", message: "卡片阴影过重" }];
  build(store, "job_1", finding);
  build(store, "job_2", finding);
  const item = store.queue[0];
  const decided = decideFeedback(store, item.id, {
    approve: true, by: "admin@test.local", note: "阴影令牌降一档",
    componentId: CTA, qualityFlag: "shadow-heavy",
  });
  assert.equal(decided.ok, true);
  assert.equal(store.overlay[CTA].notes[0].text, "阴影令牌降一档");
  assert.deepEqual(store.overlay[CTA].qualityFlags, ["shadow-heavy"]);
  assert.ok(overlayScorePenalty(store.overlay, CTA) > 0);
});

test("quality summary aggregates usage per component", () => {
  const store = emptyFeedbackStore();
  build(store, "job_1", [{ severity: "high", componentId: HERO, message: "x" }], "failed");
  build(store, "job_2", [], "passed");
  const summary = componentQualitySummary(store);
  const hero = summary.find((r) => r.componentId === HERO);
  assert.equal(hero.builds, 2);
  assert.equal(hero.highFindings, 1);
  assert.equal(hero.visualPassedBuilds, 1);
  assert.equal(hero.visualFailedBuilds, 1);
});
