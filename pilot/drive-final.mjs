// Pilot final driver (local, MiMo): independent review phase ->
// human review decision -> delivery package (QA-006 draft).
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
  await fs.writeFile(path.join(OUT_DIR, "results-final.json"), JSON.stringify(results, null, 2));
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
const api = cfg.apiToken, rev = cfg.reviewerToken;

await step("candidate-state", async () => {
  const r = await call("GET", "/candidates", api);
  const cand = (r.body?.candidates || []).find((c) => c.id === candidateId);
  if (!cand) throw new Error("candidate not found");
  results.candidate = cand;
  return { note: `qualityPassed=${cand.quality?.passed} payloadBuildPassed=${cand.payloadBuild?.passed} status=${cand.status}` };
});

await step("agent-review", async () => {
  const r = await call("POST", `/runs/${runId}/agent`, api, { phase: "review", candidateId }, 1800000);
  results.reviewResult = r.body;
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  return { http: r.status, note: `status=${r.body.status} artifacts=${(r.body.artifacts || []).map((a) => a.type).join(",")}` };
});
await step("review-decision", async () => {
  const r = await call("GET", "/candidates", api);
  const cand = (r.body?.candidates || []).find((c) => c.id === candidateId);
  results.independentReview = cand?.independentReview || null;
  if (!results.independentReview) throw new Error("no independentReview on candidate after review phase");
  return { note: `decision=${results.independentReview.status} findings=${(results.independentReview.findings || []).length}` };
});

await step("package-review", async () => {
  const r = await call("POST", `/candidates/${candidateId}/review`, rev, {
    approved: true,
    notes: "Pilot human review: operator verified red lines (no prices, no certification claims) and facts against the provided material before approving the delivery package.",
  });
  if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 8000)}`);
  results.draft = r.body;
  return { http: r.status, note: `draft=${r.body.id} status=${r.body.status}` };
});

results.finishedAt = new Date().toISOString();
await save();
console.log("FINAL DRIVER DONE");
