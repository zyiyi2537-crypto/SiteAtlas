// Pilot CI driver (HTTP): payload-prepare -> generate -> candidate
// payload-build -> payload preview -> QA (industrial profile, then
// website profile) -> preview stop. Round 1 runs prepare+generate;
// round 2 builds the already-generated patched child candidate.
// Env: PILOT_ENV_FILE (driver-env.json), PILOT_OUT_DIR, PILOT_CI_STATE.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
async function docker(args, timeoutMs = 120000) {
  const { stdout } = await execFileP("docker", args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 });
  return String(stdout || "").trim();
}

const cfg = JSON.parse(await fs.readFile(process.env.PILOT_ENV_FILE, "utf8"));
const state = JSON.parse(await fs.readFile(process.env.PILOT_CI_STATE, "utf8"));
const OUT_DIR = process.env.PILOT_OUT_DIR;
const BASE = cfg.base;
const results = { startedAt: new Date().toISOString(), round: state.round, steps: [] };

async function save() {
  await fs.writeFile(path.join(OUT_DIR, "results-ci.json"), JSON.stringify(results, null, 2));
}
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const out = await fn();
    const rec = { name, ok: true, ms: Date.now() - t0, ...out };
    results.steps.push(rec);
    console.log(`STEP ${name}: OK (${rec.ms}ms) ${out?.note || ""}`);
    await save();
    return rec;
  } catch (error) {
    const rec = { name, ok: false, ms: Date.now() - t0, error: String(error?.message || error).slice(0, 8000) };
    results.steps.push(rec);
    console.log(`STEP ${name}: FAILED (${rec.ms}ms) ${rec.error}`);
    await save();
    return rec;
  }
}
async function call(method, url, token, body, timeoutMs = 120000) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep raw */ }
  return { status: resp.status, body: json, raw: json ? undefined : text.slice(0, 600) };
}
const api = cfg.apiToken, rev = cfg.reviewerToken, l2 = cfg.l2Token;
const runId = state.runId;
let candidateId = state.round === 2 ? state.latestCandidateId : null;

async function grant(tool, extra = {}) {
  // The grant endpoint requires a client-supplied expiresAt (server.js
  // derives resource/planHash itself per tool) AND rejects expiry more
  // than 15 minutes out (round-1 attempt 4 finding) — use +10 minutes.
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const r = await call("POST", `/runs/${runId}/grants`, rev, { tool, expiresAt, ...extra });
  if (r.status !== 201) throw new Error(`grant ${tool} HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  return r.body.id;
}

await step("health", async () => {
  const r = await call("GET", "/health", null);
  return { http: r.status, note: JSON.stringify(r.body) };
});
await step("run-state", async () => {
  const r = await call("GET", `/runs/${runId}`, api);
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  results.runCheckpoint = r.body.checkpoint;
  results.runWorktreeRef = r.body.payloadWorktree?.repositoryPathRef || null;
  return { http: r.status, note: `checkpoint=${r.body.checkpoint} hasPlan=${Boolean(r.body.pagePlan)} hasDesign=${Boolean(r.body.designDraftId)} hasWorktree=${Boolean(r.body.payloadWorktree)}` };
});

if (state.round === 1) {
  const prepared = await step("payload-prepare", async () => {
    const grantId = await grant("prepare_payload_template");
    const r = await call("POST", `/runs/${runId}/payload-prepare`, l2, { grantId }, 600000);
    if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
    return { http: r.status, note: `worktree=${r.body.worktreeId} commit=${(r.body.baseCommit || "").slice(0, 12)}` };
  });
  if (!prepared.ok) { results.aborted = "payload-prepare failed"; await save(); process.exit(0); }
  const generated = await step("generate", async () => {
    const grantId = await grant("generate_candidate");
    const r = await call("POST", `/runs/${runId}/generate`, l2, { grantId }, 900000);
    if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
    candidateId = r.body.candidate.id;
    results.candidate = { id: r.body.candidate.id, hash: r.body.candidate.candidateHash, files: r.body.generated?.files?.length, buildMode: r.body.build?.mode };
    return { http: r.status, note: `candidate=${candidateId} files=${r.body.generated?.files?.length} buildPassed=${r.body.build?.passed}` };
  });
  if (!generated.ok) { results.aborted = "generate failed"; await save(); process.exit(0); }
} else {
  results.candidate = { id: candidateId };
  await step("candidate-state", async () => {
    const r = await call("GET", "/candidates", api);
    const cand = (r.body?.candidates || []).find((c) => c.id === candidateId);
    if (!cand) throw new Error("child candidate not found");
    results.candidate.hash = cand.candidateHash;
    return { note: `candidate=${candidateId} hash=${(cand.candidateHash || "").slice(0, 12)} hasPayloadWorktree=${Boolean(cand.codeArtifact?.payloadWorktree)}` };
  });
}

const built = await step("payload-build", async () => {
  const grantId = await grant("build_payload_candidate", { candidateId });
  const r = await call("POST", `/candidates/${candidateId}/payload-build`, l2, { grantId }, 3600000);
  if (r.status !== 200 && r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  results.build = { passed: r.body.build?.passed, reportHash: r.body.build?.reportHash, buildState: r.body.build?.buildState };
  return { http: r.status, note: `passed=${r.body.build?.passed} state=${r.body.build?.buildState}` };
});
if (!built.ok) { results.aborted = "payload-build failed"; await save(); process.exit(0); }

// Serve the SAME built worktree through the pilot harness and register
// it with the product server as a QA preview (SITEPILOT_QA_PREVIEWS,
// the QA-006 mechanism: fixed localhost origin bound to the candidate
// hash). The product's own Docker preview is still attempted below and
// its result recorded as-is; this serving exists because that preview
// has never become ready (pilot finding F-preview, see run log).
const served = await step("serve-site-for-qa", async () => {
  const ref = state.worktreeRef || results.runWorktreeRef;
  const image = process.env.SITEPILOT_SANDBOX_IMAGE;
  if (!ref || !image) throw new Error("worktreeRef or sandbox image missing");
  const wt = path.join(process.env.SITEPILOT_WORKTREE_ROOT, ref);
  await docker(["network", "create", "pilot-qa-net"]).catch(() => "");
  await docker(["rm", "-f", "pilot-qa-site", "pilot-qa-mongo"]).catch(() => "");
  await docker(["run", "-d", "--name", "pilot-qa-mongo", "--network", "pilot-qa-net", "mongo:7"]);
  let mongoReady = false;
  for (let i = 0; i < 30 && !mongoReady; i++) {
    const out = await docker(["exec", "pilot-qa-mongo", "mongosh", "--quiet", "--eval", "db.runCommand({ping:1}).ok"]).catch(() => "");
    mongoReady = out.endsWith("1");
    if (!mongoReady) await new Promise((r) => setTimeout(r, 2000));
  }
  const uid = process.getuid(), gid = process.getgid();
  await docker(["run", "-d", "--name", "pilot-qa-site", "--network", "pilot-qa-net", "--publish", "127.0.0.1:39993:3000", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "128", "--memory", "768m", "--cpus", "1", "--user", `${uid}:${gid}`, "--workdir", "/workspace", "--mount", `type=bind,src=${wt},dst=/workspace,readonly`, "--tmpfs", "/tmp:rw,nosuid,nodev,size=128m", "--tmpfs", "/workspace/templates/website/.next/cache:rw,nosuid,nodev,size=128m", "--env", "HOME=/tmp", "--env", "CI=1", "--env", "NEXT_TELEMETRY_DISABLED=1", "--env", "DATABASE_URL=mongodb://pilot-qa-mongo:27017/lanfeng_qa", "--env", "PAYLOAD_SECRET=ci-pilot-only-secret-32-characters", "--env", "NEXT_PUBLIC_SERVER_URL=http://127.0.0.1:3000", image, "pnpm", "--filter", "website", "exec", "next", "start", "--hostname", "0.0.0.0", "--port", "3000"]);
  let status = 0;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try { const r = await fetch("http://127.0.0.1:39993/api/users/me", { redirect: "manual" }); status = r.status; break; } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!status) {
    let logs = "";
    try { logs = await docker(["logs", "--tail", "50", "pilot-qa-site"]); } catch (e) { logs = String(e?.stdout || "") + String(e?.stderr || ""); }
    throw new Error(`site did not answer on 127.0.0.1:39993 within 120s; logs tail: ${logs.slice(-1500)}`);
  }
  return { note: `serving ${ref} at http://127.0.0.1:39993/ (api/users/me -> ${status}, mongoReady=${mongoReady})` };
});
if (!served.ok) { results.aborted = "serve-site-for-qa failed"; await save(); process.exit(0); }

const preview = await step("payload-preview-start", async () => {
  const grantId = await grant("start_payload_preview", { candidateId });
  const r = await call("POST", `/candidates/${candidateId}/payload-preview/start`, l2, { grantId }, 600000);
  if (r.status !== 201 && r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  results.previewId = r.body.previewId;
  return { http: r.status, note: `preview=${r.body.previewId} expires=${r.body.expiresAt}` };
});
let qaPreviewId = null;
if (preview.ok) {
  qaPreviewId = results.previewId;
} else {
  results.previewFallback = { qaPreviewId: "lanfeng-built-site", reason: "product payload preview did not become ready (pilot finding F-preview); QA runs against the same built worktree served by the pilot harness and registered through the product's own SITEPILOT_QA_PREVIEWS mechanism" };
  qaPreviewId = "lanfeng-built-site";
}

const routes = state.routes?.length ? state.routes : ["/"];
for (const profile of ["industrial", "website"]) {
  await step(`qa-${profile}`, async () => {
    const r = await call("POST", `/candidates/${candidateId}/qa`, api, {
      qaPreviewId,
      routes,
      locales: ["en", "zh-CN"],
      viewports: [{ width: 1440, height: 900 }, { width: 390, height: 844 }],
      checkProfile: profile,
      testMode: "read-only",
    }, 1800000);
    if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
    results[`qa_${profile}`] = r.body;
    const checks = (r.body.results || []).map((c) => `${c.check}:${c.passed ? "pass" : "FAIL"}`).join(" ");
    return { http: r.status, note: `passed=${r.body.passed} ${checks}` };
  });
}

await step("payload-preview-stop", async () => {
  const r = await call("DELETE", `/candidates/${candidateId}/payload-preview`, api);
  return { http: r.status, note: JSON.stringify(r.body)?.slice(0, 8000) };
});
await step("serve-cleanup", async () => {
  await docker(["rm", "-f", "pilot-qa-site", "pilot-qa-mongo"]).catch(() => "");
  return { note: "pilot-qa containers removed" };
});

results.finishedAt = new Date().toISOString();
await save();
console.log("CI DRIVER DONE");
