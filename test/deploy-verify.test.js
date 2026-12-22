// burn8 deploy verifiability: releaseId injection, probe gate
// semantics (fail -> rollback, unverifiable -> red light without
// last-good promotion), nginx sync idempotency/rollback, state-file
// injection resistance, and probe --expect-release exit codes.
// All shell pieces run against stubs; no production is touched.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const deployPull = path.join(repoRoot, "ops/deploy-pull.sh");
const syncNginx = path.join(repoRoot, "ops/sync-nginx.sh");
const redeploy = path.join(repoRoot, "console/deploy/redeploy.sh");
const probeScript = path.join(repoRoot, "scripts/prod-readiness-probe.mjs");

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-verify-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function stub(dir, name, body) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return p;
}

// deploy-pull fixture: stub docker/redeploy/probe/sync, probe exit
// code read from a file so a test can flip it between deploys.
function pullFixture(t) {
  const dir = tmp(t);
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  stub(bin, "docker",
    `echo "docker $*" >> "${dir}/calls.log"\n`
    + `if [ -f "${dir}/docker-pull-fail" ]; then case "$*" in pull*) exit 1;; esac; fi\n`
    + `exit 0`);
  const redeployStub = stub(dir, "redeploy.sh",
    `echo "redeploy $CONSOLE_IMAGE releaseId=$SITEATLAS_RELEASE_ID" >> "${dir}/calls.log"\n`
    + `case "$CONSOLE_IMAGE" in *bad*) exit 1;; *) exit 0;; esac`);
  const probeStub = stub(dir, "probe.sh",
    `echo "probe $*" >> "${dir}/calls.log"\nexit "$(cat "${dir}/probe-rc" 2>/dev/null || echo 0)"`);
  const syncStub = stub(dir, "sync.sh",
    `echo "sync $*" >> "${dir}/calls.log"\n`
    + `if [ "$1" = "--restore" ]; then echo "NGINX_SYNC=restored"; else echo "NGINX_SYNC=updated backup=${dir}/wildcard.conf.bak-test"; fi\n`
    + `exit 0`);
  const state = path.join(dir, "state.env");
  const run = (tag, extraEnv = {}) => spawnSync("sh", [deployPull, tag], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      SITEATLAS_DEPLOY_STATE: state,
      SITEATLAS_REDEPLOY_SCRIPT: redeployStub,
      SITEATLAS_SYNC_NGINX_SCRIPT: syncStub,
      SITEATLAS_PROBE_CMD: probeStub,
      SITEATLAS_PROBE_RETRY_SLEEP: "0",
      ...extraEnv,
    },
  });
  const calls = () => (fs.existsSync(path.join(dir, "calls.log"))
    ? fs.readFileSync(path.join(dir, "calls.log"), "utf8") : "");
  const setProbe = (rc) => fs.writeFileSync(path.join(dir, "probe-rc"), String(rc));
  const readState = () => fs.readFileSync(state, "utf8");
  return { dir, state, run, calls, setProbe, readState };
}

test("releaseId = tag is injected into redeploy and probe --expect-release", (t) => {
  const f = pullFixture(t);
  const r = f.run("sha-abc123");
  assert.equal(r.status, 0, r.stderr);
  assert.match(f.calls(), /redeploy .*sha-abc123 releaseId=sha-abc123/);
  assert.match(f.calls(), /probe --expect-release sha-abc123 --unreachable-as-unverifiable/);
  assert.match(f.readState(), /ACTIVE_TAG=sha-abc123/);
  assert.match(f.readState(), /LAST_GOOD_TAG=sha-abc123/);
  assert.match(f.readState(), /ACTIVE_PROBE_VERDICT=ready/);
});

test("probe unverifiable: exit 3, ACTIVE moves, LAST_GOOD does not", (t) => {
  const f = pullFixture(t);
  assert.equal(f.run("sha-good1").status, 0);
  f.setProbe(3);
  const r = f.run("sha-new2");
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /UNVERIFIABLE/);
  assert.match(r.stderr, /NOT recorded as last-good/);
  const state = f.readState();
  assert.match(state, /ACTIVE_TAG=sha-new2/);
  assert.match(state, /ACTIVE_PROBE_VERDICT=unverifiable/);
  assert.match(state, /LAST_GOOD_TAG=sha-good1/);
});

test("probe unverifiable with gate=warn exits 0 but stays labelled", (t) => {
  const f = pullFixture(t);
  f.setProbe(3);
  const r = f.run("sha-new2", { SITEATLAS_PROBE_GATE: "warn" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /UNVERIFIABLE/);
  assert.match(f.readState(), /ACTIVE_PROBE_VERDICT=unverifiable/);
  assert.doesNotMatch(f.readState(), /LAST_GOOD_TAG=/);
});

test("probe gate=off: verdict skipped, never promoted to last-good", (t) => {
  const f = pullFixture(t);
  const r = f.run("sha-new2", { SITEATLAS_PROBE_GATE: "off" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /NOT externally verified/);
  assert.match(f.readState(), /ACTIVE_PROBE_VERDICT=skipped/);
  assert.doesNotMatch(f.readState(), /LAST_GOOD_TAG=/);
  assert.doesNotMatch(f.calls(), /^probe /m);
});

test("probe blocker fail rolls back containers + nginx, exit 1", (t) => {
  const f = pullFixture(t);
  assert.equal(f.run("sha-good1").status, 0);
  f.setProbe(1);
  const r = f.run("sha-new2");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /rolling back to last-good/);
  const redeploys = f.calls().split("\n").filter((l) => l.startsWith("redeploy"));
  assert.match(redeploys.at(-1), /sha-good1 releaseId=sha-good1/);
  assert.match(f.calls(), /sync --restore .*wildcard\.conf\.bak-test/);
  const state = f.readState();
  assert.match(state, /ACTIVE_TAG=sha-good1/);
  assert.match(state, /LAST_GOOD_TAG=sha-good1/);
});

test("probe command missing is unverifiable, never a pass", (t) => {
  const f = pullFixture(t);
  const r = f.run("sha-new2", { SITEATLAS_PROBE_CMD: "/nonexistent/probe" });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(f.readState(), /ACTIVE_PROBE_VERDICT=unverifiable/);
  assert.doesNotMatch(f.readState(), /LAST_GOOD_TAG=/);
});

test("mutable latest and unsafe tags are refused before touching anything", (t) => {
  const f = pullFixture(t);
  assert.equal(f.run("latest").status, 2);
  assert.equal(f.run("sha-x;rm").status, 2);
  assert.equal(f.run("sha-$(id)").status, 2);
  assert.equal(f.calls(), "");
  assert.ok(!fs.existsSync(f.state));
});

test("state file is parsed strictly, never sourced (injection inert)", (t) => {
  const f = pullFixture(t);
  const pwn = path.join(f.dir, "pwned");
  fs.writeFileSync(f.state,
    `LAST_GOOD_TAG=$(touch ${pwn})\nEVIL=touch ${pwn}\nACTIVE_TAG=sha-old1\n`);
  const r = f.run("sha-new2");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(pwn));
});

test("nginx sync skipped only via explicit emergency opt-out, loudly", (t) => {
  const f = pullFixture(t);
  const r = f.run("sha-new2", { SITEATLAS_SYNC_NGINX: "0" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /nginx sync SKIPPED/);
  assert.doesNotMatch(f.calls(), /^sync /m);
});

// --- sync-nginx.sh directly -------------------------------------------
function nginxFixture(t) {
  const dir = tmp(t);
  const src = path.join(dir, "src.conf");
  const dest = path.join(dir, "conf.d", "wildcard.conf");
  fs.writeFileSync(src, "# new conf with HSTS\n");
  const testCmd = stub(dir, "nginx-test.sh",
    `echo "nginx-test" >> "${dir}/calls.log"\nexit "$(cat "${dir}/test-rc" 2>/dev/null || echo 0)"`);
  const reloadCmd = stub(dir, "nginx-reload.sh",
    `echo "nginx-reload" >> "${dir}/calls.log"\nexit "$(cat "${dir}/reload-rc" 2>/dev/null || echo 0)"`);
  const run = (args = []) => spawnSync("sh", [syncNginx, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      SITEATLAS_NGINX_SRC: src,
      SITEATLAS_NGINX_DEST: dest,
      NGINX_TEST_CMD: testCmd,
      NGINX_RELOAD_CMD: reloadCmd,
    },
  });
  const calls = () => (fs.existsSync(path.join(dir, "calls.log"))
    ? fs.readFileSync(path.join(dir, "calls.log"), "utf8") : "");
  return { dir, src, dest, run, calls };
}

test("sync-nginx: create, then idempotent no-op without reload", (t) => {
  const f = nginxFixture(t);
  const r1 = f.run();
  assert.equal(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /NGINX_SYNC=created backup=none/);
  assert.equal(fs.readFileSync(f.dest, "utf8"), "# new conf with HSTS\n");
  const r2 = f.run();
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /NGINX_SYNC=unchanged/);
  assert.equal(f.calls().split("\n").filter((l) => l === "nginx-reload").length, 1);
});

test("sync-nginx: update backs up; nginx -t failure restores old conf", (t) => {
  const f = nginxFixture(t);
  fs.mkdirSync(path.dirname(f.dest), { recursive: true });
  fs.writeFileSync(f.dest, "# old conf\n");
  fs.writeFileSync(path.join(f.dir, "test-rc"), "1");
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nginx -t FAILED/);
  // Bad conf never stays live: dest is back to old content. (The
  // restore path also runs nginx -t, which the stub keeps failing,
  // so state-unknown is reported — dest content is what matters.)
  assert.equal(fs.readFileSync(f.dest, "utf8"), "# old conf\n");
});

test("sync-nginx: reload failure restores previous conf", (t) => {
  const f = nginxFixture(t);
  fs.mkdirSync(path.dirname(f.dest), { recursive: true });
  fs.writeFileSync(f.dest, "# old conf\n");
  // Fail only the first reload (new conf), succeed on restore reload.
  const reloadCmd = path.join(f.dir, "nginx-reload.sh");
  fs.writeFileSync(reloadCmd,
    `#!/bin/sh\necho reload >> "${f.dir}/calls.log"\n`
    + `n=$(grep -c '^reload$' "${f.dir}/calls.log"); [ "$n" -ge 2 ] && exit 0; exit 1\n`, { mode: 0o755 });
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /reload FAILED/);
  assert.equal(fs.readFileSync(f.dest, "utf8"), "# old conf\n");
});

test("sync-nginx --restore none removes a created conf", (t) => {
  const f = nginxFixture(t);
  assert.equal(f.run().status, 0);
  assert.ok(fs.existsSync(f.dest));
  const r = f.run(["--restore", "none"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /NGINX_SYNC=restored/);
  assert.ok(!fs.existsSync(f.dest));
});

// --- redeploy.sh directly ---------------------------------------------
function redeployFixture(t, healthzReleaseId) {
  const dir = tmp(t);
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  stub(bin, "docker",
    `echo "docker $*" >> "${dir}/calls.log"\n`
    + `if [ -f "${dir}/docker-pull-fail" ]; then case "$*" in pull*) exit 1;; esac; fi\n`
    + `exit 0`);
  stub(bin, "curl",
    `echo '{"ok":true,"service":"siteatlas-console","releaseId":"${healthzReleaseId}"}'`);
  stub(bin, "sleep", "exit 0");
  const envFile = path.join(dir, "console.env");
  fs.writeFileSync(envFile, "SITEATLAS_RELEASE_ID=sha-stale0\nMODEL_API_KEY=stub\n");
  const run = (extraEnv = {}) => spawnSync("sh", [redeploy], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      SITEATLAS_ENV_FILE: envFile,
      CONSOLE_IMAGE: "ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-console:sha-abc123",
      VISUAL_IMAGE: "ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-visual-review:sha-abc123",
      ...extraEnv,
    },
  });
  const calls = () => (fs.existsSync(path.join(dir, "calls.log"))
    ? fs.readFileSync(path.join(dir, "calls.log"), "utf8") : "");
  return { dir, run, calls };
}

test("redeploy injects -e SITEATLAS_RELEASE_ID after --env-file (overrides stale)", (t) => {
  const f = redeployFixture(t, "sha-abc123");
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  const runLine = f.calls().split("\n").find((l) => l.includes("--name siteatlas-console"));
  assert.ok(runLine, f.calls());
  assert.ok(runLine.indexOf("--env-file") < runLine.indexOf("-e SITEATLAS_RELEASE_ID=sha-abc123"), runLine);
  assert.match(r.stdout, /releaseId=sha-abc123 confirmed/);
});

test("redeploy refuses latest identity without explicit override", (t) => {
  const f = redeployFixture(t, "latest");
  const r = f.run({ CONSOLE_IMAGE: "ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-console:latest" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot derive an immutable releaseId/);
  assert.doesNotMatch(f.calls(), /docker run/);
});

test("redeploy health fails when healthz reports a different releaseId", (t) => {
  const f = redeployFixture(t, "sha-other9");
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /health check FAILED \(expected releaseId=sha-abc123/);
});

// --- probe --expect-release against a local stub surface --------------
async function probeAgainst(t, releaseId, extraArgs) {
  const pad = "衡图岚峰".repeat(400);
  const server = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ ok: true, service: "siteatlas-console", releaseId }));
    } else if (req.url === "/api/auth/me") {
      res.writeHead(401); res.end("{}");
    } else if (req.url === "/api/platform/metrics") {
      res.writeHead(403); res.end("{}");
    } else {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<title>衡图</title>${pad}`);
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const env = { ...process.env };
  delete env.HTTPS_PROXY; delete env.https_proxy;
  // Async spawn: spawnSync would block this process's event loop and
  // the stub server above could never answer the probe.
  return await new Promise((resolve, reject) => {
    const child = spawn("node", [probeScript,
      "--base", base, "--lanfeng", base, "--timeout", "3000",
      "--unreachable-as-unverifiable", "--json", ...extraArgs], { env });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("probe --expect-release match + no gates = unverifiable, not pass", async (t) => {
  const r = await probeAgainst(t, "sha-abc123", ["--expect-release", "sha-abc123"]);
  // Exit 3 normally; in sandboxes where the unknown-slug TLS check
  // hits a proxy artifact (non-TLS answer on 443 = observed fail by
  // design) it is 1. Either way: never 0/ready without gates.
  assert.ok(r.status === 3 || r.status === 1, `status=${r.status}`);
  const report = JSON.parse(r.stdout);
  assert.notEqual(report.gateOutcome, "ready");
  assert.ok(report.summary.unverifiable > 0);
  const identity = report.checks.find((c) => c.id === "deploy-identity");
  assert.equal(identity.status, "pass");
  assert.equal(identity.severity, "blocker");
});

test("probe --expect-release mismatch = blocker fail, exit 1", async (t) => {
  const r = await probeAgainst(t, "sha-old999", ["--expect-release", "sha-abc123"]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.gateOutcome, "failed");
  const identity = report.checks.find((c) => c.id === "deploy-identity");
  assert.equal(identity.status, "fail");
  assert.equal(identity.severity, "blocker");
});

test("image pull failure after nginx sync restores nginx, containers untouched", (t) => {
  const f = pullFixture(t);
  fs.writeFileSync(path.join(f.dir, "docker-pull-fail"), "1");
  const r = f.run("sha-new2");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /image pull failed/);
  assert.match(f.calls(), /sync --restore/);
  assert.doesNotMatch(f.calls(), /^redeploy /m);
});

test("probe FAIL then unverifiable retry still rolls back (fail not erased)", (t) => {
  const f = pullFixture(t);
  assert.equal(f.run("sha-good1").status, 0);
  const seq = stub(f.dir, "probe-seq.sh",
    `n=$(cat "${f.dir}/probe-n" 2>/dev/null || echo 0); n=$((n+1)); echo "$n" > "${f.dir}/probe-n"\n`
    + `[ "$n" = "1" ] && exit 1; exit 3`);
  const r = f.run("sha-new2", { SITEATLAS_PROBE_CMD: seq });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /rolling back/);
  assert.match(f.readState(), /ACTIVE_TAG=sha-good1/);
});

test("incomplete last-good record is not used as rollback target", (t) => {
  const f = pullFixture(t);
  fs.writeFileSync(f.state, "STATE_SCHEMA=2\nLAST_GOOD_TAG=sha-ghost1\n");
  f.setProbe(1);
  const r = f.run("sha-new2");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no distinct rollback target/);
  assert.doesNotMatch(f.calls(), /redeploy .*sha-ghost1/);
  assert.match(f.readState(), /ACTIVE_PROBE_VERDICT=failed-no-rollback-target/);
});

test("emergency latest deploy is never promoted to last-good", (t) => {
  const f = pullFixture(t);
  const r = f.run("latest", { SITEATLAS_ALLOW_MUTABLE_TAG: "1" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(f.readState(), /ACTIVE_PROBE_VERDICT=ready-mutable-not-last-good/);
  assert.doesNotMatch(f.readState(), /LAST_GOOD_TAG=/);
});

test("redeploy refuses explicit releaseId that relabels another image", (t) => {
  const f = redeployFixture(t, "sha-new999");
  const r = f.run({ SITEATLAS_RELEASE_ID: "sha-new999" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /does not match image tag/);
  assert.doesNotMatch(f.calls(), /docker run/);
});

test("redeploy fail-closed: missing env file refuses before touching containers", (t) => {
  const f = redeployFixture(t, "sha-abc123");
  const r = f.run({ SITEATLAS_ENV_FILE: path.join(f.dir, "does-not-exist.env") });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /refusing to start containers without it/);
  assert.doesNotMatch(f.calls(), /docker (rm|run|pull)/);
});

test("redeploy fail-closed: env path not a regular file refuses (2026-12-23 incident mode)", (t) => {
  const f = redeployFixture(t, "sha-abc123");
  // A directory stands in for the unreadable-by-non-root case
  // (root-run tests bypass chmod 000); both hit the same refusal.
  const r = f.run({ SITEATLAS_ENV_FILE: f.dir });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /refusing to start containers without it/);
  assert.doesNotMatch(f.calls(), /docker (rm|run|pull)/);
});

test("redeploy supports SITEATLAS_DOCKER_CMD wrapper (sudo docker path)", (t) => {
  const f = redeployFixture(t, "sha-abc123");
  const wrapper = stub(f.dir, "sudo-docker.sh",
    `echo "sudo-docker $*" >> "${f.dir}/calls.log"\nexit 0`);
  const r = f.run({ SITEATLAS_DOCKER_CMD: wrapper });
  assert.equal(r.status, 0, r.stderr);
  assert.match(f.calls(), /sudo-docker run -d --name siteatlas-console/);
  assert.match(f.calls(), /--env-file .* -e SITEATLAS_RELEASE_ID=sha-abc123/);
});

test("redeploy fail-closed: docker unreachable refuses before touching containers", (t) => {
  const f = redeployFixture(t, "sha-abc123");
  const broken = stub(f.dir, "broken-docker.sh", "exit 1");
  const r = f.run({ SITEATLAS_DOCKER_CMD: broken });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /docker unreachable or permission denied/);
});
