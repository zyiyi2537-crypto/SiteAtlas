// P1 auto-deploy logic: ops/deploy-pull.sh with stub docker + stub
// redeploy (real server deploy cannot run here; see docs/AUTO-DEPLOY.md).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repoRoot, "ops/deploy-pull.sh");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-deploy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  // Stub docker: log pulls, always succeed.
  fs.writeFileSync(path.join(bin, "docker"),
    `#!/bin/sh\necho "docker $*" >> "${dir}/calls.log"\nexit 0\n`, { mode: 0o755 });
  // Stub redeploy: fail health check for the "bad" tag only.
  const redeploy = path.join(dir, "redeploy.sh");
  fs.writeFileSync(redeploy,
    `#!/bin/sh\necho "redeploy $CONSOLE_IMAGE $VISUAL_IMAGE releaseId=$SITEATLAS_RELEASE_ID" >> "${dir}/calls.log"\n`
    + `case "$CONSOLE_IMAGE" in *bad*) exit 1;; *) exit 0;; esac\n`, { mode: 0o755 });
  // Stub probe: ready (exit 0). burn8 gate semantics are covered in
  // test/deploy-verify.test.js; here last-good promotion needs a pass.
  const probe = path.join(dir, "probe.sh");
  fs.writeFileSync(probe,
    `#!/bin/sh\necho "probe $*" >> "${dir}/calls.log"\nexit 0\n`, { mode: 0o755 });
  const state = path.join(dir, "last-good.env");
  const run = (tag, extraEnv = {}) => spawnSync("sh", [script, tag], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      SITEATLAS_DEPLOY_STATE: state,
      SITEATLAS_REDEPLOY_SCRIPT: redeploy,
      SITEATLAS_SYNC_NGINX: "0",
      SITEATLAS_PROBE_CMD: probe,
      SITEATLAS_PROBE_RETRY_SLEEP: "0",
      ...extraEnv,
    },
  });
  const calls = () => (fs.existsSync(path.join(dir, "calls.log"))
    ? fs.readFileSync(path.join(dir, "calls.log"), "utf8") : "");
  return { dir, state, run, calls };
}

test("successful deploy records last-good state", (t) => {
  const f = fixture(t);
  const r = f.run("sha-good1");
  assert.equal(r.status, 0, r.stderr);
  const state = fs.readFileSync(f.state, "utf8");
  assert.match(state, /LAST_GOOD_TAG=sha-good1/);
  assert.match(f.calls(), /docker pull .*siteatlas-console:sha-good1/);
  assert.match(f.calls(), /redeploy .*sha-good1/);
});

test("health failure rolls back to last-good and exits nonzero", (t) => {
  const f = fixture(t);
  assert.equal(f.run("sha-good1").status, 0);
  const r = f.run("sha-bad2");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /rolling back/);
  const redeploys = f.calls().split("\n").filter((l) => l.startsWith("redeploy"));
  assert.equal(redeploys.length, 3); // good, bad attempt, rollback to good
  assert.match(redeploys[2], /sha-good1/);
  // State still points at the good version.
  assert.match(fs.readFileSync(f.state, "utf8"), /LAST_GOOD_TAG=sha-good1/);
});

test("failure with no last-good exits nonzero without fake rollback", (t) => {
  const f = fixture(t);
  const r = f.run("sha-bad1");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no distinct rollback target/);
  // burn8: the failed candidate is recorded as ACTIVE (reality),
  // never as last-good.
  const state = fs.readFileSync(f.state, "utf8");
  assert.match(state, /ACTIVE_TAG=sha-bad1/);
  assert.match(state, /ACTIVE_PROBE_VERDICT=failed-no-rollback-target/);
  assert.doesNotMatch(state, /LAST_GOOD_TAG=/);
});

test("dry-run touches nothing", (t) => {
  const f = fixture(t);
  const r = f.run("sha-whatever", { SITEATLAS_DEPLOY_DRY_RUN: "1" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /dry-run/);
  assert.equal(f.calls(), "");
  assert.ok(!fs.existsSync(f.state));
});

test("workflow + docs exist and never claim deploy without secrets", () => {
  const wf = fs.readFileSync(path.join(repoRoot, ".github/workflows/main-auto-deploy.yml"), "utf8");
  assert.match(wf, /DEPLOY_SSH_HOST/);
  assert.match(wf, /未配置 DEPLOY_SSH_\* Secrets/);
  assert.match(wf, /ops\/deploy-pull\.sh/);
  execFileSync("sh", ["-n", script]);
});
