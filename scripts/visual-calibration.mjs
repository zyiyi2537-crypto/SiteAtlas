#!/usr/bin/env node
// Visual-review rubric calibration harness (burn2/qa-motion).
//
// Compares rubric scores (model verdicts captured from QA / the
// visual-review service) against blind human labels for a 20-site
// protocol set (calibration/visual-review/README.md). The point is
// measuring whether VISUAL_PASS thresholds separate sites a human
// would ship from sites they would reject — above all the false-pass
// rate, which is the failure mode that reached a customer.
//
// Hard rule: this script NEVER fabricates labels and never emits
// agreement metrics from incomplete labeling. With fewer than
// --min-sites (default 20) fully labeled sites it prints a coverage
// report and exits 2. A smaller --min-sites is allowed for pipeline
// smoke tests only; the report is stamped provisional and must not be
// quoted as calibration evidence. Threshold tuning on the same sites
// used to claim validation is likewise out of scope: tune on one set,
// validate on a fresh holdout (see README).

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  VISUAL_RUBRIC,
  VISUAL_RUBRIC_VERSION,
  visualVerdictPassed,
} from "../src/visual-review.js";

export const CALIBRATION_PROTOCOL_SITES = 20;
export const HERO_TYPES = Object.freeze(["static", "video", "canvas", "css-animation"]);
export const EXPECTED_BANDS = Object.freeze(["ship", "borderline", "reject"]);
const DIMENSIONS = VISUAL_RUBRIC.map(({ id }) => id);

function isScore(value) {
  return Number.isInteger(value) && value >= 0 && value <= 10;
}

function checkScoreBlock(block, where, errors) {
  if (!block || typeof block !== "object") {
    errors.push(`${where}: missing score block`);
    return false;
  }
  let ok = true;
  for (const dim of DIMENSIONS) {
    if (!isScore(block.scores?.[dim])) {
      errors.push(`${where}: scores.${dim} must be an integer 0-10`);
      ok = false;
    }
  }
  if (!isScore(block.overall)) {
    errors.push(`${where}: overall must be an integer 0-10`);
    ok = false;
  }
  if (typeof block.deliverable !== "boolean") {
    errors.push(`${where}: deliverable must be a boolean`);
    ok = false;
  }
  return ok;
}

// Structural validation vs completeness: a template manifest is
// structurally valid but incomplete (unlabeled). Errors mean the file
// is malformed; incomplete entries mean labeling has not happened yet.
export function validateManifest(manifest) {
  const errors = [];
  const incomplete = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { errors: ["manifest must be a JSON object"], incomplete, labeled: [] };
  }
  if (manifest.rubricVersion !== VISUAL_RUBRIC_VERSION) {
    errors.push(`manifest rubricVersion ${JSON.stringify(manifest.rubricVersion)} != current ${VISUAL_RUBRIC_VERSION}; labels collected under another rubric cannot calibrate this one`);
  }
  if (!Array.isArray(manifest.sites) || !manifest.sites.length) {
    errors.push("manifest.sites must be a non-empty array");
    return { errors, incomplete, labeled: [] };
  }
  const seen = new Set();
  const labeled = [];
  for (const site of manifest.sites) {
    const where = `site ${site?.id || "<no id>"}`;
    if (!site || typeof site.id !== "string" || !site.id) {
      errors.push(`${where}: id is required`);
      continue;
    }
    if (seen.has(site.id)) errors.push(`${where}: duplicate id`);
    seen.add(site.id);
    if (!HERO_TYPES.includes(site.strata?.heroType)) {
      errors.push(`${where}: strata.heroType must be one of ${HERO_TYPES.join("/")}`);
    }
    if (!EXPECTED_BANDS.includes(site.strata?.expectedBand)) {
      errors.push(`${where}: strata.expectedBand must be one of ${EXPECTED_BANDS.join("/")}`);
    }
    if (typeof site.strata?.industry !== "string" || !site.strata.industry) {
      errors.push(`${where}: strata.industry is required`);
    }
    const hasScreenshots = Array.isArray(site.screenshots) && site.screenshots.length > 0;
    if (!hasScreenshots) {
      incomplete.push(`${where}: no screenshots recorded yet`);
    } else {
      for (const shot of site.screenshots) {
        if (!shot?.route || !shot?.viewport || !/^[a-f0-9]{64}$/.test(shot?.sha256 || "")) {
          errors.push(`${where}: every screenshot needs route, viewport and sha256 (labels must bind to exact frames)`);
          break;
        }
      }
    }
    const label = site.humanLabel;
    if (label == null) {
      incomplete.push(`${where}: unlabeled`);
      continue;
    }
    const before = errors.length;
    const raters = Array.isArray(label.raters) ? label.raters : [];
    if (raters.length < 2) errors.push(`${where}: at least two independent raters required`);
    const raterIds = new Set();
    for (const rater of raters) {
      if (!rater?.id || raterIds.has(rater.id)) errors.push(`${where}: rater ids must be present and distinct`);
      raterIds.add(rater?.id);
      // Blind means the rater scored the screenshots without seeing
      // the model verdict; unblinded labels calibrate nothing.
      if (rater?.blind !== true) errors.push(`${where}: rater ${rater?.id || "?"} must attest blind=true`);
      if (!rater?.labeledAt || Number.isNaN(Date.parse(rater.labeledAt))) {
        errors.push(`${where}: rater ${rater?.id || "?"} needs a labeledAt timestamp`);
      }
      checkScoreBlock(rater, `${where} rater ${rater?.id || "?"}`, errors);
    }
    if (!label.adjudicated) {
      incomplete.push(`${where}: raters present but no adjudicated label`);
    } else {
      checkScoreBlock(label.adjudicated, `${where} adjudicated`, errors);
      if (!label.adjudicator) errors.push(`${where}: adjudicator is required`);
    }
    if (errors.length === before && label.adjudicated && hasScreenshots) labeled.push(site);
  }
  return { errors, incomplete, labeled };
}

export function validateResults(results, manifest) {
  const errors = [];
  if (!results || typeof results !== "object" || Array.isArray(results)) {
    return { errors: ["results must be a JSON object"], byId: new Map() };
  }
  if (results.rubricVersion !== VISUAL_RUBRIC_VERSION) {
    errors.push(`results rubricVersion ${JSON.stringify(results.rubricVersion)} != current ${VISUAL_RUBRIC_VERSION}`);
  }
  if (typeof results.model !== "string" || !results.model) {
    errors.push("results.model is required (which model produced these verdicts)");
  }
  const known = new Set((manifest?.sites || []).map((site) => site.id));
  const byId = new Map();
  if (!Array.isArray(results.sites)) {
    errors.push("results.sites must be an array");
    return { errors, byId };
  }
  for (const entry of results.sites) {
    const where = `result ${entry?.id || "<no id>"}`;
    if (!entry?.id || !known.has(entry.id)) {
      errors.push(`${where}: id not in manifest`);
      continue;
    }
    if (byId.has(entry.id)) errors.push(`${where}: duplicate result`);
    checkScoreBlock(entry, where, errors);
    if (typeof entry.passed !== "boolean") {
      errors.push(`${where}: passed (full gate incl. motion) must be a boolean`);
    }
    byId.set(entry.id, entry);
  }
  return { errors, byId };
}

function ranks(values) {
  const sorted = values.map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value);
  const out = new Array(values.length);
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1].value === sorted[i].value) j += 1;
    const rank = (i + j) / 2 + 1; // average rank for ties
    for (let k = i; k <= j; k += 1) out[sorted[k].index] = rank;
    i = j + 1;
  }
  return out;
}

export function spearman(xs, ys) {
  if (xs.length < 3 || xs.length !== ys.length) return null;
  const rx = ranks(xs);
  const ry = ranks(ys);
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const mx = mean(rx);
  const my = mean(ry);
  let cov = 0; let vx = 0; let vy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    cov += (rx[i] - mx) * (ry[i] - my);
    vx += (rx[i] - mx) ** 2;
    vy += (ry[i] - my) ** 2;
  }
  if (!vx || !vy) return null; // constant series: correlation undefined, not 0 or 1
  return Math.round((cov / Math.sqrt(vx * vy)) * 1000) / 1000;
}

const round3 = (v) => Math.round(v * 1000) / 1000;

// Exact one-sided 95% upper bound (Clopper-Pearson) by bisection on
// the binomial CDF: the safety claim number. 0/10 still allows 25.9%,
// 0/20 allows 13.9% — a clean pilot does not prove a low rate.
export function binomialUpperBound95(successes, total) {
  if (!total) return null;
  if (successes >= total) return 1;
  const cdf = (p) => {
    let term = (1 - p) ** total;
    let sum = term;
    for (let k = 1; k <= successes; k += 1) {
      term *= ((total - k + 1) / k) * (p / (1 - p));
      sum += term;
    }
    return sum;
  };
  let lo = successes / total;
  let hi = 1;
  for (let i = 0; i < 80; i += 1) {
    const mid = (lo + hi) / 2;
    if (cdf(mid) > 0.05) lo = mid; else hi = mid;
  }
  return round3((lo + hi) / 2);
}

// Wilson score interval: with ~10 human-reject sites, 0 false passes
// is compatible with a true rate above 25% — the report must carry
// that uncertainty instead of a bare 0.
export function wilsonInterval(successes, total, z = 1.96) {
  if (!total) return null;
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const centre = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denom;
  return {
    low: round3(Math.max(0, centre - margin)),
    high: round3(Math.min(1, centre + margin)),
    confidence: 0.95,
  };
}

// Human pass uses the same VISUAL_PASS thresholds on adjudicated
// scores (findings severity is not labeled, so this is the
// threshold-only pass; noted in the report).
function humanPassed(site) {
  const label = site.humanLabel.adjudicated;
  return visualVerdictPassed({ ...label, findings: [] });
}

export function compareCalibration({ manifest, results, minSites = CALIBRATION_PROTOCOL_SITES } = {}) {
  const manifestCheck = validateManifest(manifest);
  const resultsCheck = validateResults(results, manifest);
  const errors = [...manifestCheck.errors, ...resultsCheck.errors];
  if (errors.length) return { status: "invalid", errors, incomplete: manifestCheck.incomplete };
  const paired = manifestCheck.labeled.filter((site) => resultsCheck.byId.has(site.id));
  const coverage = {
    protocolSites: CALIBRATION_PROTOCOL_SITES,
    manifestSites: manifest.sites.length,
    labeledSites: manifestCheck.labeled.length,
    pairedSites: paired.length,
    minSites,
    incomplete: manifestCheck.incomplete,
    labeledWithoutResult: manifestCheck.labeled
      .filter((site) => !resultsCheck.byId.has(site.id)).map((site) => site.id),
  };
  if (minSites >= CALIBRATION_PROTOCOL_SITES && paired.length >= minSites) {
    // Protocol composition, not just count: 20 sites from one hero
    // type/band is not the protocol. Screenshot binding: results
    // must reference the exact labeled frame hashes.
    const strataMissing = [];
    for (const heroType of HERO_TYPES) {
      if (paired.filter((site) => site.strata.heroType === heroType).length < 2) strataMissing.push(`heroType ${heroType} <2 sites`);
    }
    for (const band of EXPECTED_BANDS) {
      if (paired.filter((site) => site.strata.expectedBand === band).length < 3) strataMissing.push(`expectedBand ${band} <3 sites`);
    }
    const unbound = paired.filter((site) => {
      const hashes = resultsCheck.byId.get(site.id).screenshotHashes;
      const expected = site.screenshots.map((shot) => shot.sha256).sort();
      return !Array.isArray(hashes) || JSON.stringify([...hashes].sort()) !== JSON.stringify(expected);
    }).map((site) => site.id);
    if (strataMissing.length || unbound.length) {
      return { status: "insufficient_labels", coverage: { ...coverage, strataMissing, resultsWithoutScreenshotBinding: unbound } };
    }
  }
  if (paired.length < minSites) {
    // No metrics: agreement numbers from partial labeling would be
    // quoted as calibration evidence they are not.
    return { status: "insufficient_labels", coverage };
  }
  const dimensions = {};
  for (const dim of DIMENSIONS) {
    const human = paired.map((site) => site.humanLabel.adjudicated.scores[dim]);
    const model = paired.map((site) => resultsCheck.byId.get(site.id).scores[dim]);
    const diffs = model.map((value, i) => value - human[i]);
    dimensions[dim] = {
      mae: round3(diffs.reduce((a, d) => a + Math.abs(d), 0) / diffs.length),
      bias: round3(diffs.reduce((a, d) => a + d, 0) / diffs.length),
      withinOne: round3(diffs.filter((d) => Math.abs(d) <= 1).length / diffs.length),
      spearman: spearman(human, model),
    };
  }
  const humanOverall = paired.map((site) => site.humanLabel.adjudicated.overall);
  const modelOverall = paired.map((site) => resultsCheck.byId.get(site.id).overall);
  // Inter-rater agreement bounds how much model agreement is even
  // meaningful; report it next to the model numbers.
  let raterMaeSum = 0; let raterPairs = 0;
  for (const site of paired) {
    const raters = site.humanLabel.raters;
    for (let i = 0; i < raters.length; i += 1) {
      for (let j = i + 1; j < raters.length; j += 1) {
        for (const dim of DIMENSIONS) {
          raterMaeSum += Math.abs(raters[i].scores[dim] - raters[j].scores[dim]);
          raterPairs += 1;
        }
      }
    }
  }
  // Primary confusion compares like with like: human threshold pass
  // vs model rubric pass (scores/deliverable/findings, no motion).
  // The full gate (incl. motion) is reported separately below.
  const rubricPassed = (entry) => visualVerdictPassed({
    ...entry, findings: Array.isArray(entry.findings) ? entry.findings : [],
  });
  const confusion = { truePass: 0, falsePass: 0, falseFail: 0, trueFail: 0 };
  const fullGateConfusion = { truePass: 0, falsePass: 0, falseFail: 0, trueFail: 0 };
  const falsePassSites = [];
  const falseFailSites = [];
  for (const site of paired) {
    const human = humanPassed(site);
    const entry = resultsCheck.byId.get(site.id);
    const model = rubricPassed(entry);
    if (human && entry.passed) fullGateConfusion.truePass += 1;
    else if (!human && entry.passed) fullGateConfusion.falsePass += 1;
    else if (human && !entry.passed) fullGateConfusion.falseFail += 1;
    else fullGateConfusion.trueFail += 1;
    if (human && model) confusion.truePass += 1;
    else if (!human && model) { confusion.falsePass += 1; falsePassSites.push(site.id); }
    else if (human && !model) { confusion.falseFail += 1; falseFailSites.push(site.id); }
    else confusion.trueFail += 1;
  }
  // Stratified/enriched sample: report per expected-band counts and
  // never present the pooled rate as a production-population rate.
  const byExpectedBand = {};
  for (const site of paired) {
    const band = site.strata.expectedBand;
    byExpectedBand[band] ||= { sites: 0, humanPass: 0, modelPass: 0, falsePass: 0 };
    byExpectedBand[band].sites += 1;
    if (humanPassed(site)) byExpectedBand[band].humanPass += 1;
    if (rubricPassed(resultsCheck.byId.get(site.id))) byExpectedBand[band].modelPass += 1;
    if (!humanPassed(site) && rubricPassed(resultsCheck.byId.get(site.id))) byExpectedBand[band].falsePass += 1;
  }
  const deliverableAgreement = round3(paired.filter((site) =>
    site.humanLabel.adjudicated.deliverable === resultsCheck.byId.get(site.id).deliverable).length / paired.length);
  const humanFailures = confusion.falsePass + confusion.trueFail;
  const humanPasses = confusion.truePass + confusion.falseFail;
  return {
    status: "ok",
    provisional: minSites < CALIBRATION_PROTOCOL_SITES,
    rubricVersion: VISUAL_RUBRIC_VERSION,
    model: results.model,
    coverage,
    dimensions,
    overall: {
      mae: round3(modelOverall.reduce((a, v, i) => a + Math.abs(v - humanOverall[i]), 0) / paired.length),
      bias: round3(modelOverall.reduce((a, v, i) => a + (v - humanOverall[i]), 0) / paired.length),
      spearman: spearman(humanOverall, modelOverall),
    },
    interRater: { dimensionMae: raterPairs ? round3(raterMaeSum / raterPairs) : null },
    deliverableAgreement,
    byExpectedBand,
    interpretation: [
      "20 stratified sites is a smoke alarm, not a deployment false-pass rate; pooled rates are not production-population rates.",
      "Spearman at n=20 needs |rho|~0.45 for two-sided 5% significance and says nothing about systematic leniency; read MAE/bias first.",
      "Protocol completion is not model validation; quote false-pass counts with the one-sided upper bound.",
    ],
    passConfusion: {
      ...confusion,
      // Primary safety metric: of sites humans would reject, how many
      // the gate ships anyway.
      falsePassRate: humanFailures ? round3(confusion.falsePass / humanFailures) : null,
      falsePassRateCi95: wilsonInterval(confusion.falsePass, humanFailures),
      falsePassOneSidedUpper95: binomialUpperBound95(confusion.falsePass, humanFailures),
      falsePassCounts: `${confusion.falsePass}/${humanFailures} human-rejected sites`,
      falseFailRate: humanPasses ? round3(confusion.falseFail / humanPasses) : null,
      falsePassSites,
      falseFailSites,
      note: "primary: human VISUAL_PASS thresholds on adjudicated scores vs model rubric pass (scores/deliverable/findings); fullGateConfusion uses results.passed incl. motion evidence",
      fullGateConfusion,
    },
  };
}

async function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? true : argv[++i];
  }
  if (!args.manifest || !args.results) {
    console.error("usage: visual-calibration.mjs --manifest <manifest.json> --results <results.json> [--min-sites 20] [--out report.json]");
    return 1;
  }
  const minSites = args["min-sites"] ? Number(args["min-sites"]) : CALIBRATION_PROTOCOL_SITES;
  if (!Number.isInteger(minSites) || minSites < 1) {
    console.error("--min-sites must be a positive integer");
    return 1;
  }
  const manifest = JSON.parse(await fs.readFile(args.manifest, "utf8"));
  const results = JSON.parse(await fs.readFile(args.results, "utf8"));
  const report = compareCalibration({ manifest, results, minSites });
  const text = JSON.stringify(report, null, 2);
  if (args.out) await fs.writeFile(args.out, `${text}\n`);
  console.log(text);
  return report.status === "ok" ? (report.provisional ? 3 : 0) : report.status === "insufficient_labels" ? 2 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
