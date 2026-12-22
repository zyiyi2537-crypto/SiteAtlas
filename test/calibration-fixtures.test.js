import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

import { validateManifest } from "../scripts/visual-calibration.mjs";
import { VISUAL_RUBRIC_VERSION } from "../src/visual-review.js";

// Guards for the burn4 fixture set: 20 fictional sites, no fake labels,
// hashes bound, astra pre-scores quarantined as model-vs-model only.
const readJson = async (name) => JSON.parse(await fs.readFile(
  new URL(`../calibration/visual-review/${name}`, import.meta.url), "utf8"));

test("fixture spec covers 10 industries x2, 13 presets, balanced bands", async () => {
  const spec = await readJson("fixture-spec.json");
  assert.equal(spec.sites.length, 20);
  const industries = new Map();
  const bands = new Map();
  for (const site of spec.sites) {
    industries.set(site.industry, (industries.get(site.industry) || 0) + 1);
    bands.set(site.expectedBand, (bands.get(site.expectedBand) || 0) + 1);
  }
  assert.equal(industries.size, 10);
  assert.ok([...industries.values()].every((n) => n === 2));
  assert.ok(bands.get("ship") >= 3 && bands.get("borderline") >= 3 && bands.get("reject") >= 3);
  assert.equal(new Set(spec.sites.map((s) => s.preset)).size, 13, "all console presets represented");
});

test("fixtures are fictional-labeled and carry no price/cert claims", async () => {
  const spec = await readJson("fixture-spec.json");
  const fixtures = await readJson("fixtures.json");
  assert.equal(Object.keys(fixtures.sites).length, 20);
  for (const site of spec.sites) {
    const materials = fixtures.sites[site.id].materials;
    assert.match(materials.company.name, /虚构校准样本|fictional calibration sample/, site.id);
    const blob = JSON.stringify(materials);
    assert.doesNotMatch(blob, /价格|报价|认证|证书|资质|\b(iso\s?\d+|certified|certification)\b/i, site.id);
    if (materials.company.contactEmail) {
      assert.match(materials.company.contactEmail, /@([\w-]+\.)?example\.com$/, site.id);
    }
    if (site.tier !== "full") {
      assert.equal(materials.factory.intro, "", `${site.id} tier emptiness enforced`);
      assert.deepEqual(materials.history.milestones, [], site.id);
    }
  }
});

test("manifest: 20 sites, hashes bound, humanLabel null everywhere", async () => {
  const manifest = await readJson("manifest.json");
  assert.equal(manifest.rubricVersion, VISUAL_RUBRIC_VERSION);
  assert.equal(manifest.sites.length, 20);
  const check = validateManifest(manifest);
  assert.deepEqual(check.errors, []);
  assert.equal(check.labeled.length, 0, "no labels may ship with the fixture set");
  for (const site of manifest.sites) {
    assert.equal(site.humanLabel, null, site.id);
    assert.equal(site.source.fictional, true, site.id);
    assert.match(site.source.candidateHash, /^[a-f0-9]{64}$/, site.id);
    // 5 routes x desktop/mobile full-page + 2 hero first-viewport frames.
    assert.equal(site.screenshots.length, 12, site.id);
    for (const shot of site.screenshots) {
      assert.match(shot.sha256, /^[a-f0-9]{64}$/, `${site.id} ${shot.route}`);
    }
    assert.equal(site.motion.length, 2, `${site.id} desktop+mobile motion evidence`);
  }
});

test("astra pre-scores are quarantined as model-vs-model, never labels", async () => {
  const prescores = await readJson("astra-prescores.json");
  const manifest = await readJson("manifest.json");
  assert.equal(prescores.modelVsModelOnly, true);
  assert.match(prescores.notForCalibration, /NOT human labels/);
  assert.equal(prescores.sites.length, 20);
  const byId = new Map(manifest.sites.map((s) => [s.id, s]));
  for (const entry of prescores.sites) {
    if (!entry.scores) continue;
    assert.equal(entry.hashesMatchManifest, true, entry.id);
    assert.deepEqual([...entry.screenshotHashes].sort(),
      byId.get(entry.id).screenshots.map((s) => s.sha256).sort(), entry.id);
  }
  // The harness input name must not exist: pre-scores cannot be fed to
  // the calibration comparison as if they were gate results.
  await assert.rejects(fs.access(
    new URL("../calibration/visual-review/results.json", import.meta.url)));
});

test("token ledger records streaming max-reasoning astra calls", async () => {
  const ledger = await readJson("token-ledger.json");
  assert.equal(ledger.model, "gpt-6.3-astra");
  assert.equal(ledger.reasoningEffort, "max");
  assert.equal(ledger.streaming, true);
  assert.ok(ledger.calls.length >= 24, "4 authoring + 20 prescore calls");
  assert.ok(ledger.totals.totalTokens > 0);
  assert.equal(ledger.totals.calls, ledger.calls.length);
});
