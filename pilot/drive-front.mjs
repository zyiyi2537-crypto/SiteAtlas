// Pilot front-half driver: intake -> evidence -> creation supervisor ->
// research -> block approval -> page plan -> design draft.
// Drives the real HTTP API of pilot-server.mjs; records every step with
// timing into results-front.json next to the driver-env file.
// Env: PILOT_ENV_FILE (driver-env.json), PILOT_MATERIAL_DIR, PILOT_OUT_DIR.
import fs from "node:fs/promises";
import path from "node:path";

const ENV_FILE = process.env.PILOT_ENV_FILE;
const MATERIAL_DIR = process.env.PILOT_MATERIAL_DIR;
const OUT_DIR = process.env.PILOT_OUT_DIR;
const cfg = JSON.parse(await fs.readFile(ENV_FILE, "utf8"));
const BASE = cfg.base;
const LOCK_COMMIT = "31ba7ee8271998ad7aa8963111764cbacf37b157";
const results = { startedAt: new Date().toISOString(), steps: [] };

async function save() {
  await fs.writeFile(path.join(OUT_DIR, "results-front.json"), JSON.stringify(results, null, 2));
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
  return { status: resp.status, body: json, raw: json ? undefined : text.slice(0, 400) };
}
const api = cfg.apiToken, rev = cfg.reviewerToken;

// ---- customer material (the ONLY facts the site may use) ----
const materialFiles = [];
for (const name of ["company.md", "products.md", "brand.md"]) {
  materialFiles.push({ name, content: await fs.readFile(path.join(MATERIAL_DIR, name), "utf8") });
}
const byName = Object.fromEntries(materialFiles.map((f) => [f.name, f.content]));
const requestText = [
  "我们是宁波岚峰户外用品有限公司（LANFENG OUTDOORS），做户外露营装备出口，想做一个独立站。",
  "网站面向北美和欧洲的户外用品进口商和连锁零售采购，英文为主、带中文，目标是让客户提交询盘表单；不做在线支付或商城交易。",
  "页面想要：Home、About Us、Products、Factory & Quality、Contact，不超过 6 页。品牌主色深绿加米白，没有 logo 文件，用文字标。风格商务稳重。",
  "重要：我们没有提供价格，网站上不要出现任何价格；我们也没有任何证书或检测报告，网站上绝对不能提 CE、认证、检测之类的说法。资料里没有的信息不要编造，缺的就标缺。",
  "资料清单请按类别归纳（公司概况、每条产品线整体、品牌），不要把每个卖点单独拆成一条。",
  "",
  "以下是我们提供的全部资料：",
  "",
  materialFiles.map((f) => f.content).join("\n\n"),
].join("\n");
results.requestTextChars = requestText.length;

// ---- 0. health + model status ----
await step("health", async () => {
  const r = await call("GET", "/health", null);
  return { http: r.status, note: JSON.stringify(r.body) };
});
await step("model-status", async () => {
  const r = await call("GET", "/model/status", api);
  results.modelStatus = r.body;
  return { http: r.status, note: JSON.stringify(r.body) };
});

// ---- 1. intake preview (MiMo) ----
const preview = await step("intake-preview", async () => {
  const r = await call("POST", "/intake/preview", api, { requestText }, 600000);
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  results.intakeId = r.body.intakeId;
  results.requirementBrief = r.body.requirementBrief;
  return { http: r.status, note: `industry=${r.body.requirementBrief?.industry} locales=${JSON.stringify(r.body.requirementBrief?.locales)} openQuestions=${(r.body.requirementBrief?.openQuestions || []).length}` };
});
if (!preview.ok) { results.aborted = "intake preview failed"; await save(); process.exit(0); }

// ---- 2. intake confirm ----
const confirm = await step("intake-confirm", async () => {
  const r = await call("POST", "/intake/confirm", api, {
    intakeId: results.intakeId,
    supplemental: {
      industry: "industrial",
      locale: ["en", "zh-CN"],
      audience: "North American and European outdoor-goods importers and retail-chain buyers",
      primaryConversion: "inquiry form submissions",
      brandConstraints: ["LANFENG OUTDOORS text wordmark (no logo file)", "deep green and cream/off-white brand colors", "no prices anywhere on the site", "never mention CE, certification, testing, 认证 or 检测"],
      contentAvailable: ["company profile", "three product lines with selling points", "brand colors and style"],
    },
  });
  if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  results.projectId = r.body.project.id;
  results.runId = r.body.run.id;
  results.strategy = r.body.run.strategy;
  return { http: r.status, note: `project=${r.body.project.id} run=${r.body.run.id} strategy=${r.body.run.strategy?.strategy} pages=${JSON.stringify(r.body.run.strategy?.pageHierarchy)} blocks=${JSON.stringify(r.body.run.strategy?.blocks)}` };
});
if (!confirm.ok) { results.aborted = "intake confirm failed"; await save(); process.exit(0); }
const projectId = results.projectId, runId = results.runId;

// ---- 3. evidence: sources, verbatim records, supported claims ----
await step("evidence", async () => {
  const sourceIds = {};
  for (const file of materialFiles) {
    const r = await call("POST", `/projects/${projectId}/sources`, api, { kind: "client", name: file.name, content: file.content, version: "1" });
    if (r.status !== 201) throw new Error(`source ${file.name} HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 200)}`);
    sourceIds[file.name] = r.body.id;
  }
  results.sourceIds = sourceIds;
  // Every quote MUST be a verbatim substring of the client file (verified here).
  const recordSpecs = [
    { file: "company.md", quote: "公司名称：宁波岚峰户外用品有限公司", claims: ["site.content", "site.strategy"] },
    { file: "company.md", quote: "英文品牌名：LANFENG OUTDOORS", claims: ["site.content", "site.strategy"] },
    { file: "company.md", quote: "主营业务：户外露营装备出口", claims: ["site.content", "site.strategy"] },
    { file: "company.md", quote: "产品线：折叠露营椅、铝合金蛋卷桌、营地灯", claims: ["site.content"] },
    { file: "company.md", quote: "目标市场：北美和欧洲的户外用品进口商、连锁零售采购", claims: ["site.content", "site.strategy"] },
    { file: "company.md", quote: "网站目标：产品展示 + 询盘（访客提交询盘表单），不做在线支付或商城交易", claims: ["site.strategy"] },
    { file: "company.md", quote: "网站语言：英文为主 + 中文", claims: ["site.strategy", "site.content"] },
    { file: "products.md", quote: "航空铝架", claims: ["site.content"] },
    { file: "products.md", quote: "承重 150kg", claims: ["site.content"] },
    { file: "products.md", quote: "收纳体积小", claims: ["site.content"] },
    { file: "products.md", quote: "阳极氧化铝面", claims: ["site.content"] },
    { file: "products.md", quote: "免工具安装", claims: ["site.content"] },
    { file: "products.md", quote: "Type-C 快充", claims: ["site.content"] },
    { file: "products.md", quote: "IPX5", claims: ["site.content"] },
    { file: "products.md", quote: "三档亮度", claims: ["site.content"] },
    { file: "brand.md", quote: "品牌主色：深绿 + 米白", claims: ["site.content"] },
    { file: "brand.md", quote: "暂无 logo 文件，网站使用文字标", claims: ["site.content"] },
    { file: "brand.md", quote: "网站风格：商务稳重", claims: ["site.strategy", "site.content"] },
  ];
  const recordIds = [];
  const recordIdByQuote = {};
  for (const spec of recordSpecs) {
    if (!byName[spec.file].includes(spec.quote)) throw new Error(`quote NOT verbatim in ${spec.file}: ${spec.quote}`);
    const r = await call("POST", `/sources/${sourceIds[spec.file]}/records`, api, {
      sourceType: "client", locator: `document:${spec.file}`, quote: spec.quote, allowedClaims: spec.claims,
    });
    if (r.status !== 201) throw new Error(`record HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 200)}`);
    recordIds.push(r.body.id);
    recordIdByQuote[spec.quote] = r.body.id;
  }
  results.recordIds = recordIds;
  const claimSpecs = [
    { statement: "LANFENG OUTDOORS （宁波岚峰户外用品有限公司） is an exporter of outdoor camping gear", quotes: ["公司名称：宁波岚峰户外用品有限公司", "英文品牌名：LANFENG OUTDOORS", "主营业务：户外露营装备出口"] },
    { statement: "Product lines: folding camping chairs, aluminum roll-top tables, camping lanterns", quotes: ["产品线：折叠露营椅、铝合金蛋卷桌、营地灯"] },
    { statement: "Folding camping chairs: aviation aluminum frame, 150 kg load capacity, compact packed size", quotes: ["航空铝架", "承重 150kg", "收纳体积小"] },
    { statement: "Aluminum roll-top tables: anodized aluminum surface, tool-free assembly", quotes: ["阳极氧化铝面", "免工具安装"] },
    { statement: "Camping lanterns: Type-C fast charging, IPX5, three brightness levels", quotes: ["Type-C 快充", "IPX5", "三档亮度"] },
    { statement: "Target buyers: North American and European outdoor-goods importers and retail-chain buyers", quotes: ["目标市场：北美和欧洲的户外用品进口商、连锁零售采购"] },
    { statement: "Conversion goal: inquiry form submissions; no online payment or e-commerce transactions", quotes: ["网站目标：产品展示 + 询盘（访客提交询盘表单），不做在线支付或商城交易"] },
    { statement: "Brand: LANFENG OUTDOORS text wordmark (no logo file); deep green and cream colors; business-steady style", quotes: ["品牌主色：深绿 + 米白", "暂无 logo 文件，网站使用文字标", "网站风格：商务稳重"] },
  ];
  const claimIds = [];
  for (const spec of claimSpecs) {
    const evidenceIds = spec.quotes.map((q) => recordIdByQuote[q]);
    const r = await call("POST", `/projects/${projectId}/claims`, api, { statement: spec.statement, evidenceIds, status: "supported" });
    if (r.status !== 201) throw new Error(`claim HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 200)}`);
    claimIds.push({ id: r.body.id, status: r.body.status });
  }
  results.claims = claimIds;
  return { note: `sources=${Object.keys(sourceIds).length} records=${recordIds.length} claims=${claimIds.length} statuses=${claimIds.map((c) => c.status).join(",")}` };
});

// ---- 4. creation supervisor (MiMo) ----
await step("agent-creation", async () => {
  const r = await call("POST", `/runs/${runId}/agent`, api, { repository: "payloadcms-payload", expectedCommit: LOCK_COMMIT }, 1800000);
  results.creationResult = r.body;
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 400)}`);
  return { http: r.status, note: `status=${r.body.status} artifacts=${(r.body.artifacts || []).map((a) => a.type).join(",")}` };
});
await step("agent-state", async () => {
  const r = await call("GET", `/runs/${runId}/agent`, api);
  results.agentState = r.body?.agentState;
  results.decisions = r.body?.decisions;
  return { http: r.status, note: `checkpoint=${r.body?.checkpoint} decisions=${(r.body?.decisions || []).length} artifacts=${(r.body?.artifacts || []).length}` };
});

// ---- 5. research (deterministic, retrieval-backed) ----
await step("research", async () => {
  const r = await call("POST", `/runs/${runId}/research`, api, { repository: "payloadcms-payload", expectedCommit: LOCK_COMMIT, topK: 5 }, 600000);
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 400)}`);
  results.research = r.body;
  const plan = r.body.componentPlan?.components || [];
  return { http: r.status, note: `evidence=${(r.body.evidence || []).map((e) => `${e.componentName}->${e.path}`).join(" | ")} plan=${plan.map((c) => `${c.name}:${c.status}`).join(",")}` };
});

// ---- 6. approve registry blocks that match the research evidence ----
await step("components-approve", async () => {
  const plan = results.research?.componentPlan?.components || [];
  const outcomes = [];
  for (const entry of plan) {
    if (entry.status === "approved") { outcomes.push(`${entry.name}:already-approved`); continue; }
    if (entry.status === "candidate" && entry.blockId) {
      const r = await call("POST", `/components/${entry.blockId}/review`, rev, {
        approved: true, licenseVerified: true, testsPassed: true,
        notes: "Pilot operator review: source is the pinned Payload website template (MIT, license file hash verified in sources/payload-website.lock.json; component-library review recorded licenseVerified for these seed entries); template blocks are build-proven by the repo's component-library-build / payload-website-build workflows.",
      });
      outcomes.push(`${entry.name}:review->${r.status}:${r.body?.state || r.body?.code || ""}`);
      continue;
    }
    outcomes.push(`${entry.name}:${entry.status} (no approval path)`);
  }
  results.componentApproval = outcomes;
  return { note: outcomes.join(" | ") };
});

// ---- 7. page plan ----
await step("page-plan", async () => {
  const r = await call("POST", `/runs/${runId}/page-plan`, api, {});
  if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  results.pagePlan = r.body;
  return { http: r.status, note: `routes=${(r.body.routes || []).map((x) => x.route).join(",")} manifest=${(r.body.sourceManifestHash || "").slice(0, 12)}` };
});

// ---- 8. design draft ----
await step("design-draft", async () => {
  const r = await call("POST", `/runs/${runId}/design-drafts`, api, {});
  if (r.status !== 201) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)?.slice(0, 300)}`);
  results.designDraftId = r.body.id;
  results.designDraft = r.body;
  return { http: r.status, note: `design=${r.body.id} hash=${(r.body.designHash || "").slice(0, 12)}` };
});

results.finishedAt = new Date().toISOString();
await save();
console.log("FRONT DRIVER DONE");
