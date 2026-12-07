// Pilot front-half follow-up: register+approve the TechnicalProof block
// (its research evidence collided with ContactForm's on the same file,
// and planComponents' byPath map dropped it -> missing_evidence), retry
// the creation supervisor with the server request timeout lifted, then
// page plan + design draft.
// Env: PILOT_ENV_FILE, PILOT_OUT_DIR, PILOT_RUN_ID.
import fs from "node:fs/promises";
import path from "node:path";

const cfg = JSON.parse(await fs.readFile(process.env.PILOT_ENV_FILE, "utf8"));
const OUT_DIR = process.env.PILOT_OUT_DIR;
const BASE = cfg.base;
const runId = process.env.PILOT_RUN_ID;
const LOCK_COMMIT = "31ba7ee8271998ad7aa8963111764cbacf37b157";
const results = { startedAt: new Date().toISOString(), steps: [] };

async function save() {
  await fs.writeFile(path.join(OUT_DIR, "results-front2.json"), JSON.stringify(results, null, 2));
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
    const rec = { name, ok: false, ms: Date.now() - t0, error: String(error?.message || error).slice(0, 1000) };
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
  return { status: resp.status, body: json, raw: json ? undefined : text.slice(0, 400) };
}
const api = cfg.apiToken, rev = cfg.reviewerToken;

await step("technicalproof-register", async () => {
  const r = await call("POST", "/components", api, {
    name: "TechnicalProof",
    kind: "technical-proof",
    repository: "payloadcms-payload",
    commit: LOCK_COMMIT,
    path: "templates/website/src/blocks/Content/Component.tsx",
    license: "MIT",
    supportedLocales: ["en", "zh-CN"],
    targetStacks: ["nextjs-payload"],
    sourceRefs: ["pilot-operator-registration"],
  });
  if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  results.technicalProofBlockId = r.body.id;
  return { http: r.status, note: `block=${r.body.id} state=${r.body.state}` };
});
await step("technicalproof-approve", async () => {
  const r = await call("POST", `/components/${results.technicalProofBlockId}/review`, rev, {
    approved: true, licenseVerified: true, testsPassed: true,
    notes: "Pilot operator registration after research evidence collision (planComponents byPath dedup dropped TechnicalProof's evidence when its top hit equaled ContactForm's). Source is the component-library seed entry payload-website--content (MIT, license-verified in the library review; build-proven by component-library-build). The Content block is the template's rich-content block and the fit for a technical-proof section.",
  });
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  return { http: r.status, note: `state=${r.body.state}` };
});

await step("agent-creation-retry", async () => {
  const r = await call("POST", `/runs/${runId}/agent`, api, { repository: "payloadcms-payload", expectedCommit: LOCK_COMMIT }, 1800000);
  results.creationResult = r.body;
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 500)}`);
  return { http: r.status, note: `status=${r.body.status} artifacts=${(r.body.artifacts || []).map((a) => a.type).join(",")}` };
});
await step("agent-state", async () => {
  const r = await call("GET", `/runs/${runId}/agent`, api);
  results.agentState = r.body?.agentState;
  results.decisions = r.body?.decisions;
  results.artifacts = r.body?.artifacts;
  return { http: r.status, note: `checkpoint=${r.body?.checkpoint} decisions=${(r.body?.decisions || []).length} artifacts=${(r.body?.artifacts || []).length}` };
});

await step("page-plan", async () => {
  const r = await call("POST", `/runs/${runId}/page-plan`, api, {});
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  results.pagePlan = r.body;
  return { http: r.status, note: `routes=${(r.body.routes || []).map((x) => x.route).join(",")} manifest=${(r.body.sourceManifestHash || "").slice(0, 12)}` };
});
await step("design-draft", async () => {
  const r = await call("POST", `/runs/${runId}/design-drafts`, api, {});
  if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  results.designDraftId = r.body.id;
  results.designDraft = r.body;
  return { http: r.status, note: `design=${r.body.id} hash=${(r.body.designHash || "").slice(0, 12)}` };
});

results.finishedAt = new Date().toISOString();
await save();
console.log("FRONT2 DRIVER DONE");
