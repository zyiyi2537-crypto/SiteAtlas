// Pilot back-half driver (local, MiMo): content phase -> content approval
// -> coding phase -> code-patch approval -> code-patch execution.
// Env: PILOT_ENV_FILE, PILOT_OUT_DIR, PILOT_RUN_ID, PILOT_CANDIDATE_ID.
import fs from "node:fs/promises";
import path from "node:path";

const cfg = JSON.parse(await fs.readFile(process.env.PILOT_ENV_FILE, "utf8"));
const OUT_DIR = process.env.PILOT_OUT_DIR;
const BASE = cfg.base;
const runId = process.env.PILOT_RUN_ID;
const candidateId = process.env.PILOT_CANDIDATE_ID;
const results = { startedAt: new Date().toISOString(), steps: [] };

async function save() {
  await fs.writeFile(path.join(OUT_DIR, "results-back.json"), JSON.stringify(results, null, 2));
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

await step("health", async () => {
  const r = await call("GET", "/health", null);
  return { http: r.status, note: JSON.stringify(r.body) };
});

// ---- content phase (MiMo) ----
const content = await step("agent-content", async () => {
  const r = await call("POST", `/runs/${runId}/agent`, api, { phase: "content", candidateId }, 1800000);
  results.contentResult = r.body;
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  return { http: r.status, note: `status=${r.body.status} artifacts=${(r.body.artifacts || []).map((a) => a.type).join(",")}` };
});
await step("content-model", async () => {
  const r = await call("GET", `/runs/${runId}`, api);
  results.contentModel = r.body?.contentModel || null;
  if (!results.contentModel) throw new Error("run has no contentModel after content phase");
  return { note: `status=${results.contentModel.status} pages=${Object.keys(results.contentModel.contentByPage || {}).join(",")} hash=${(results.contentModel.contentHash || "").slice(0, 12)}` };
});
if (!content.ok || !results.contentModel) { results.aborted = "content phase failed"; await save(); process.exit(0); }

// ---- content approval (operator/reviewer) ----
await step("content-approval", async () => {
  const r = await call("POST", `/candidates/${candidateId}/content-approval`, rev, {
    approved: true,
    expectedContentHash: results.contentModel.contentHash,
  });
  if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  return { http: r.status, note: `status=${r.body.status} by=${r.body.approvedBy}` };
});

// ---- coding phase (MiMo) ----
const coding = await step("agent-coding", async () => {
  const r = await call("POST", `/runs/${runId}/agent`, api, { phase: "coding", candidateId }, 1800000);
  results.codingResult = r.body;
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  return { http: r.status, note: `status=${r.body.status} artifacts=${(r.body.artifacts || []).map((a) => a.type).join(",")}` };
});
await step("coding-patch", async () => {
  const r = await call("GET", `/runs/${runId}`, api);
  results.codingPatch = r.body?.codingPatch || null;
  if (!results.codingPatch) throw new Error("run has no codingPatch after coding phase");
  return { note: `status=${results.codingPatch.status} files=${(results.codingPatch.files || []).map((f) => f.path).join(",")} hash=${(results.codingPatch.codePatchHash || "").slice(0, 12)}` };
});
if (!coding.ok || !results.codingPatch) { results.aborted = "coding phase failed"; await save(); process.exit(0); }

// ---- code-patch approval ----
await step("code-patch-approval", async () => {
  const r = await call("POST", `/candidates/${candidateId}/code-patch-approval`, rev, {
    approved: true,
    expectedCodePatchHash: results.codingPatch.codePatchHash,
  });
  if (r.status !== 200 && r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  return { http: r.status, note: `status=${r.body.status}` };
});

// ---- code-patch execution (L2 + grant) ----
await step("code-patch-execution", async () => {
  const g = await call("POST", `/runs/${runId}/grants`, rev, { tool: "apply_code_patch", candidateId, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() });
  if (g.status !== 201) throw new Error(`grant HTTP ${g.status}: ${JSON.stringify(g.body)?.slice(0, 8000)}`);
  const r = await call("POST", `/candidates/${candidateId}/code-patch-execution`, l2, { grantId: g.body.id }, 900000);
  if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  results.childCandidate = { id: r.body.candidate.id, hash: r.body.candidate.candidateHash, workspace: r.body.candidate.codeArtifact?.workspace };
  return { http: r.status, note: `child=${r.body.candidate.id} hash=${(r.body.candidate.candidateHash || "").slice(0, 12)}` };
});

results.finishedAt = new Date().toISOString();
await save();
console.log("BACK DRIVER DONE");
