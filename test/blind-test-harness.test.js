// Blind-test harness smoke: stub mode completes the full stranger
// journey locally; nogates mode proves publish fails closed. Both
// run against a spawned local console with temp data (no production).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function runHarness(mode) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "blind-harness-test-"));
  return new Promise((resolve, reject) => {
    execFile(process.execPath,
      [path.join(repoRoot, "scripts", "blind-test-harness.mjs"), "--mode", mode, "--out", out],
      { cwd: repoRoot, timeout: 120000 },
      (err, stdout, stderr) => {
        try {
          const report = JSON.parse(fs.readFileSync(path.join(out, "blind-test-report.json"), "utf8"));
          resolve({ err, stdout, stderr, report });
        } catch (e) { reject(new Error(`${e.message}\n${stdout}\n${stderr}`)); }
        finally { fs.rmSync(out, { recursive: true, force: true }); }
      });
  });
}

test("blind harness stub mode: full journey, zero interventions, cleanup", async () => {
  const { err, report } = await runHarness("stub");
  assert.equal(err, null, JSON.stringify(report.steps.filter((s) => s.status !== "pass")));
  assert.equal(report.verdict, "journey-complete");
  assert.equal(report.evidenceGrade, "STUB_GATES");
  assert.deepEqual(report.interventions, []);
  assert.equal(report.gateStates.visualReview, "passed");
  assert.equal(report.gateStates.modelCopy, "passed");
  assert.equal(report.cleanup.siteOffline, 404);
  assert.equal(report.cleanup.dataDirRemoved, true);
  // Cleanup deletes fresh + stranger orgs via account-deletion API.
  assert.equal(report.cleanup.accountDeleted, 200);
  assert.equal(report.cleanup.strangerDeleted, 200);
  assert.equal(report.cleanup.accountGone, 401);
  assert.equal(report.cleanup.strangerGone, 401);
  for (const name of ["register fresh account", "generate (job to ready, gate states recorded)",
    "publish", "public inquiry lands in leads", "admin regenerate -> confirm -> republish",
    // burn8 negative probes (2026-12-23): all four run in stub mode.
    "probe: insufficient-materials guidance actionable",
    "probe: pending-placeholder materials surfaced in guidance",
    "probe: stale confirm invalidated after materials change",
    "probe: non-draft materials change also invalidates confirm",
    "probe: honeypot inquiry silently dropped",
    "probe: multi-value productLine preserved (form + JSON)"]) {
    assert.equal(report.steps.find((s) => s.name === name)?.status, "pass", name);
  }
  // No probe may silently fail behind a green verdict.
  assert.deepEqual(report.steps.filter((s) => s.status !== "pass"), []);
});

test("blind harness nogates mode: publish fails closed with gate reasons", async () => {
  const { err, report } = await runHarness("nogates");
  assert.equal(err, null);
  assert.equal(report.verdict, "blocked-by-gates-as-designed");
  assert.equal(report.gateStates.visualReview, "not_configured");
  assert.equal(report.gateStates.modelCopy, "not_configured");
  assert.equal(report.cleanup.siteOffline, 404);
  assert.equal(report.cleanup.accountDeleted, 200);
  assert.equal(report.cleanup.accountGone, 401);
  // Material-guidance + stale-confirm probes run without gates;
  // honeypot/multi-value need a published site and must be marked
  // not-applicable, never passed (astra design review 2026-12-23).
  for (const name of ["probe: insufficient-materials guidance actionable",
    "probe: pending-placeholder materials surfaced in guidance",
    "probe: stale confirm invalidated after materials change",
    "probe: non-draft materials change also invalidates confirm"]) {
    assert.equal(report.steps.find((s) => s.name === name)?.status, "pass", name);
  }
  assert.deepEqual(report.notApplicable, [
    "probe: honeypot inquiry silently dropped",
    "probe: multi-value productLine preserved (form + JSON)"]);
  assert.deepEqual(report.steps.filter((s) => s.status !== "pass"), []);
});
