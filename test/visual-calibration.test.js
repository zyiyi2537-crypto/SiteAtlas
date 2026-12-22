import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

import {
  compareCalibration,
  spearman,
  validateManifest,
} from "../scripts/visual-calibration.mjs";
import { VISUAL_RUBRIC_VERSION } from "../src/visual-review.js";

// Synthetic fixtures for harness mechanics ONLY. These are not human
// labels and must never be copied into calibration/ as evidence.
const dims = ["trust", "hero", "hierarchy", "whitespace", "repetition", "placeholder", "mobile", "form"];
const block = (value, deliverable = value >= 7) => ({
  scores: Object.fromEntries(dims.map((d) => [d, value])),
  overall: value,
  deliverable,
});
function site(id, human, modelPassed) {
  return {
    manifest: {
      id,
      strata: { industry: "machinery", heroType: "static", expectedBand: "borderline" },
      screenshots: [{ route: "/", viewport: "desktop", kind: "full-page", sha256: "a".repeat(64) }],
      humanLabel: {
        raters: [
          { id: "r1", blind: true, labeledAt: "2026-12-22T00:00:00Z", ...block(human) },
          { id: "r2", blind: true, labeledAt: "2026-12-22T01:00:00Z", ...block(human) },
        ],
        adjudicator: "adj",
        adjudicated: block(human),
      },
    },
    result: { id, ...block(human), passed: modelPassed },
  };
}
function fixture(pairs) {
  return {
    manifest: { rubricVersion: VISUAL_RUBRIC_VERSION, sites: pairs.map((p) => p.manifest) },
    results: { rubricVersion: VISUAL_RUBRIC_VERSION, model: "synthetic-test", sites: pairs.map((p) => p.result) },
  };
}

test("shipped template is structurally valid, fully unlabeled, and yields no metrics", async () => {
  const manifest = JSON.parse(await fs.readFile(
    new URL("../calibration/visual-review/manifest.template.json", import.meta.url), "utf8"));
  assert.equal(manifest.sites.length, 20);
  assert.ok(manifest.sites.every((s) => s.humanLabel === null), "no fake labels shipped");
  const check = validateManifest(manifest);
  assert.deepEqual(check.errors, []);
  assert.equal(check.labeled.length, 0);

  const report = compareCalibration({
    manifest,
    results: { rubricVersion: VISUAL_RUBRIC_VERSION, model: "x", sites: [] },
  });
  assert.equal(report.status, "insufficient_labels");
  assert.equal(report.dimensions, undefined, "no agreement metrics from unlabeled sites");
  assert.equal(report.coverage.pairedSites, 0);
});

test("partial labeling refuses metrics; complete set computes confusion + false-pass rate", () => {
  const pairs = [
    site("s1", 8, true),   // true pass
    site("s2", 3, true),   // false pass — the dangerous one
    site("s3", 8, false),  // false fail
    site("s4", 3, false),  // true fail
  ];
  const { manifest, results } = fixture(pairs);
  const partial = compareCalibration({ manifest, results });
  assert.equal(partial.status, "insufficient_labels", "4 labeled < 20 protocol sites");
  assert.equal(partial.coverage.labeledSites, 4);

  const report = compareCalibration({ manifest, results, minSites: 4 });
  assert.equal(report.status, "ok");
  assert.equal(report.provisional, true, "sub-protocol runs are stamped provisional");
  // Primary confusion is rubric-vs-rubric: model scores match human
  // scores in this fixture, so no rubric false pass; the full gate
  // (passed=true on s2) is where the false pass lives.
  assert.deepEqual(
    (({ truePass, falsePass, falseFail, trueFail }) => ({ truePass, falsePass, falseFail, trueFail }))(report.passConfusion),
    { truePass: 2, falsePass: 0, falseFail: 0, trueFail: 2 },
  );
  assert.equal(report.passConfusion.fullGateConfusion.falsePass, 1);
  assert.equal(report.passConfusion.falsePassRate, 0);
  assert.ok(report.passConfusion.falsePassOneSidedUpper95 > 0.5, "0/2 still allows a high true rate");
  assert.equal(report.deliverableAgreement, 1);
  assert.equal(report.byExpectedBand.borderline.sites, 4);
  assert.deepEqual(report.passConfusion.falsePassSites, []);
  assert.equal(report.dimensions.trust.mae, 0);
  assert.equal(report.interRater.dimensionMae, 0);
});

test("unblinded, single-rater, and version-mismatched labels are invalid, not metrics", () => {
  const pairs = [site("s1", 8, true)];
  const { manifest, results } = fixture(pairs);
  manifest.sites[0].humanLabel.raters[0].blind = false;
  const unblinded = compareCalibration({ manifest, results, minSites: 1 });
  assert.equal(unblinded.status, "invalid");
  assert.match(unblinded.errors.join(" "), /blind/);

  const one = fixture([site("s1", 8, true)]);
  one.manifest.sites[0].humanLabel.raters.pop();
  assert.equal(compareCalibration({ ...one, minSites: 1 }).status, "invalid");

  const stale = fixture([site("s1", 8, true)]);
  stale.results.rubricVersion = "1999-01-01.1";
  const mismatch = compareCalibration({ ...stale, minSites: 1 });
  assert.equal(mismatch.status, "invalid");
  assert.match(mismatch.errors.join(" "), /rubricVersion/);
});

test("spearman handles ties and constant series honestly", () => {
  assert.equal(spearman([1, 2, 3], [1, 2, 3]), 1);
  assert.equal(spearman([1, 2, 3], [3, 2, 1]), -1);
  assert.equal(spearman([5, 5, 5], [1, 2, 3]), null, "constant series is undefined, not 0/1");
  assert.equal(spearman([1, 2], [1, 2]), null, "too few points");
});
