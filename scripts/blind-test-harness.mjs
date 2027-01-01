#!/usr/bin/env node
// SiteAtlas stranger blind-test harness (burn round 3, worker D).
//
// Drives a FRESH account through the full self-serve journey over the
// console HTTP API, exactly as a stranger customer would experience it
// (minus the browser UI): register -> project -> materials -> generate
// -> visual/model gates -> preview -> confirm -> publish -> public
// site -> inquiry -> leads -> site-admin edit -> republish, plus
// negative probes (unconfirmed publish, consent, cross-tenant,
// agent-not-live, gates-unconfigured, insufficient-materials
// guidance, stale-confirm invalidation, honeypot drop, multi-value
// inquiry preservation). Every step is timed; anything that would need a
// human operator beyond the scripted customer actions is recorded as
// an intervention. Cleanup unpublishes and (in local mode) deletes
// the temp data dir.
//
// Modes:
//   --mode stub     (default) spawn a local console on an ephemeral
//                   port with a temp data dir; model copy + visual
//                   review are LOCAL STUBS that always pass. Evidence
//                   grade: STUB — proves wiring/gates/journey, NOT
//                   real model quality or real visual review.
//   --mode nogates  spawn local console with NO model/visual config:
//                   publish must fail closed with explicit gate
//                   reasons. Journey stops at the gate by design.
//   --mode external --base https://host  run against an already
//                   running console (real gates). Refuses
//                   *.atcode.asia unless BLIND_ALLOW_PROD=1 is set.
//                   Cleanup unpublishes and deletes the fresh (and
//                   stranger) org via the account-deletion API; a
//                   failed deletion is a residual-account intervention.
//
// Usage:
//   node scripts/blind-test-harness.mjs [--mode stub|nogates|external]
//        [--base URL] [--out DIR] [--keep] [--slug-prefix blind]
// Exit code 0 = all required steps passed, 1 = failure/blocked.
// Report: <out>/blind-test-report.json + .md (default out: ./blind-test-out)

import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const MODE = opt("mode", "stub");
const OUT_DIR = path.resolve(opt("out", path.join(process.cwd(), "blind-test-out")));
const KEEP = args.includes("--keep");
if (!["stub", "nogates", "external"].includes(MODE)) {
  console.error(`unknown --mode ${MODE}`); process.exit(2);
}

const runId = crypto.randomBytes(4).toString("hex");
const slug = `${opt("slug-prefix", "blind")}-${runId}`;
const email = `blind-${runId}@example.com`;
const password = `blind-${crypto.randomBytes(8).toString("hex")}`;
// Letters-only markers: digit-bearing markers get sliced by slot
// truncation into unsourced numbers and the copy validator (rightly)
// rejects them — observed in the first harness run.
const letters = runId.replace(/[0-9]/g, (d) => "abcdefghij"[Number(d)]).toUpperCase();
// Marker reads as a product model series in the intro: prod run
// 2027-01-01 visual gate failed trust on the conspicuous BLINDMARK
// token — again fixture, not journey.
const MARKER1 = `HL${letters}系列`;
const MARKER2 = `盲测后台改版${letters}`;
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

let targetSha = "unknown";
try {
  const { execFileSync } = await import("node:child_process");
  targetSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot }).toString().trim();
} catch { /* external mode / no git */ }
const report = {
  harness: "blind-test-harness", version: 1, mode: MODE, runId, slug,
  manifest: { targetSha, node: process.version, platform: process.platform,
    stub: MODE === "stub", environment: MODE === "external" ? "external" : "local-nonprod",
    interventionScale: "H0 none / H1 in-product guidance / H2 harness retry / H3 operator hint / H4 operator action" },
  evidenceGrade: MODE === "stub" ? "STUB_GATES" : MODE === "nogates" ? "NO_GATES_FAIL_CLOSED" : "EXTERNAL_REAL_GATES",
  startedAt: new Date().toISOString(), steps: [], interventions: [],
  gateStates: {}, timingsMs: {}, verdict: "running",
};
let stepNo = 0;
async function step(name, fn, { required = true } = {}) {
  const t0 = Date.now();
  const entry = { n: ++stepNo, name, required, status: "running" };
  report.steps.push(entry);
  try {
    const detail = await fn();
    entry.status = "pass";
    if (detail !== undefined) entry.detail = detail;
  } catch (err) {
    entry.status = required ? "fail" : "probe-fail";
    entry.error = String(err?.message || err).slice(0, 600);
    if (required) report.interventions.push({ step: name, kind: "blocked", note: entry.error });
  }
  entry.ms = Date.now() - t0;
  report.timingsMs[name] = entry.ms;
  console.log(`${entry.status === "pass" ? "PASS" : "FAIL"} [${entry.n}] ${name} (${entry.ms}ms)${entry.error ? " — " + entry.error : ""}`);
  return entry;
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function assertStatus(res, want, what) {
  assert(res.status === want, `${what}: HTTP ${res.status} (want ${want}) ${res.text?.slice(0, 200) || ""}`);
}

// Cookie + CSRF aware client (same contract as test/console.test.js).
function client(base) {
  let cookie = "", csrf = "";
  async function request(method, pathname, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      headers.accept = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${base}${pathname}`, { method, headers, body: payload, redirect: "manual" });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json, text, headers: res.headers };
  }
  // Browser-form shape (application/x-www-form-urlencoded) with a raw
  // body so repeated keys (multi-value fields) can be expressed.
  async function postForm(pathname, rawBody) {
    const headers = { "content-type": "application/x-www-form-urlencoded",
      accept: "application/json" };
    if (cookie) headers.cookie = cookie;
    if (csrf) headers["x-csrf-token"] = csrf;
    const res = await fetch(`${base}${pathname}`,
      { method: "POST", headers, body: rawBody, redirect: "manual" });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    postForm,
    put: (p, b) => request("PUT", p, b),
  };
}

// Local stubs (stub mode only): OpenAI-compatible model that echoes
// evidence text into slots (no invented facts), visual review pass.
function startStubs() {
  const model = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const prompt = (body.messages || []).map((m) => m.content).join("\n");
    let content;
    if (prompt.includes("TASK: SITE-ADMIN-AGENT")) {
      content = JSON.stringify({ summary: "盲测 stub 提案", needsMaterial: [],
        operations: [{ type: "content.set", path: "pages.home.heroTitle", value: "盲测提案标题" }] });
    } else if (prompt.startsWith("TASK: REVIEW")) {
      content = JSON.stringify({ findings: [] });
    } else {
      const evidence = JSON.parse(prompt.match(/Evidence:\n(\[[\s\S]*?\])\nSlots:/)[1]);
      const byId = new Map(evidence.map((r) => [r.id, r]));
      const slots = {};
      let slotIdx = 0;
      for (const line of prompt.split("\n")) {
        const m = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
        if (!m) continue;
        const ids = m[2].split(", ");
        // Echoing the same evidence into heroLede + aboutIntro trips
        // the near-duplicate copy guard (round-1 repetition work) —
        // observed in harness runs. heroLede takes audience evidence,
        // other slots rotate.
        const bySource = (frag) => ids.find((id) => (byId.get(id).source || "").includes(frag));
        const pick = (m[1] === "heroLede" && bySource("audience"))
          || ids[slotIdx++ % ids.length];
        slots[m[1]] = { text: byId.get(pick).text.slice(0, 300), evidenceIds: [pick] };
      }
      if (slots.heroLede) slots.heroLede.text = slots.heroLede.text.slice(0, 50);
      content = JSON.stringify({ slots });
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }));
  });
  const visual = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ pass: true, message: "stub pass (not a real visual review)" }));
  });
  return Promise.all([model, visual].map((s) =>
    new Promise((r) => s.listen(0, "127.0.0.1", () => r(s)))));
}

async function bootLocalConsole(extraEnv) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-blind-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      FALLBACK_MODEL_API_URL: "", FALLBACK_MODEL_API_KEY: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`console did not start: ${log}`)), 15000);
    child.stdout.on("data", (c) => {
      log += c;
      const line = log.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (c) => { log += c; });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`console exited ${code}: ${log}`)); });
  });
  return { base: `http://127.0.0.1:${port}`, child, dataDir };
}

async function waitJob(user, jobId, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let job = (await user.get(`/api/jobs/${jobId}`)).json?.job;
  while (job && !["ready", "failed"].includes(job.state) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    job = (await user.get(`/api/jobs/${jobId}`)).json?.job;
  }
  assert(job, "job not found");
  assert(["ready", "failed"].includes(job.state), `job stuck in state ${job.state}`);
  return job;
}

async function main() {
  let base, child = null, dataDir = null, stubs = [];
  if (MODE === "external") {
    base = opt("base", "");
    assert(base, "--base required in external mode");
    const host = new URL(base).hostname;
    if (/(^|\.)atcode\.asia$/.test(host) && process.env.BLIND_ALLOW_PROD !== "1") {
      console.error("refusing production host without BLIND_ALLOW_PROD=1"); process.exit(2);
    }
    // Account-deletion API is deployed: cleanup deletes the fresh
    // org (and the cross-tenant stranger org) instead of leaving
    // residual accounts; failure is recorded as an intervention.
  } else {
    let extraEnv = {};
    if (MODE === "stub") {
      stubs = await startStubs();
      extraEnv = {
        MODEL_API_URL: `http://127.0.0.1:${stubs[0].address().port}/v1`,
        MODEL_API_KEY: "blind-stub-key", MODEL_NAME: "blind-stub-model",
        VISUAL_REVIEW_URL: `http://127.0.0.1:${stubs[1].address().port}/review`,
      };
    }
    ({ base, child, dataDir } = await bootLocalConsole(extraEnv));
  }
  report.base = base;
  const anon = client(base);
  const user = client(base);
  const stranger = client(base);
  let projectId = null;
  let strangerRegistered = false;
  // Fixture = a prepared SMB customer with realistic (fictional)
  // materials, per the blind-test protocol (participant brings real
  // small-business materials). Prod run 2027-01-01: the old fixture's
  // visibly-sample contacts (sales@example.com / 0512-00000000 /
  // 示例 naming) were correctly failed by the visual gate on trust —
  // that measured the fixture, not the journey. Account email stays
  // example.com (never published); published contacts are plausible
  // fictional values, no credentials/certifications invented.
  const materials = (marker) => ({
    company: { name: "苏州恒力连接件有限公司",
      intro: `苏州恒力连接件有限公司专注精密连接件与线束组件的研发制造，服务装备制造企业的采购与工程团队。公司按客户图纸组织生产与检验，关键工序留存记录，出货前逐批复核，主打${marker}连接件，支持小批量定制与稳定交付。`,
      contactEmail: "sales@hengli-connect.cn", phone: "0512-6688-1234", address: "苏州市工业园区星湖街 328 号" },
    brand: { logoText: "恒力连接" },
    products: [
      { name: "精密连接件", description: "用于装备装配的精密连接件，按客户图纸加工，关键尺寸逐批抽检。",
        specs: [{ label: "材质", value: "不锈钢" }, { label: "交期", value: "按订单确认" }] },
      { name: "线束组件", description: "按设备布线图定制的线束组件，出厂前逐根通断测试。",
        specs: [{ label: "线材", value: "阻燃线材" }, { label: "测试", value: "通断全检" }] },
      { name: "定制转接件", description: "面向非标接口的定制转接件，支持小批量快速打样后量产。",
        specs: [{ label: "打样", value: "小批量支持" }, { label: "材质", value: "铝合金" }] },
    ],
    audience: "装备制造企业的采购与工程团队，需要按图纸定制的连接件与线束组件",
    sellingPoints: ["按图纸生产", "出厂检验记录齐全", "小批量定制", "逐批复核交付"],
    forbiddenContent: "无",
    // burn9: realistic history/factory (still fictional blind-test
    // material). Without
    // these, about/factory-quality rendered Pending panels and the
    // real visual gate failed generate on prod external runs
    // (2026-12-23), so publish could never complete.
    history: {
      intro: "苏州恒力连接件有限公司从小型机加工车间起步，逐步扩展为按图纸组织生产与检验的连接件供应商。",
      founded: "2015 年",
      milestones: [
        { period: "2015 年", title: "公司成立，开始承接连接件加工订单", description: "" },
        { period: "2019 年", title: "扩建生产车间并建立出厂检验记录流程", description: "" },
        { period: "2023 年", title: "检验记录实现逐批归档", description: "" },
      ],
      team: [
        { name: "张工", role: "生产负责人", description: "负责按图纸排产与交付进度。", visibility: "public" },
        { name: "李工", role: "质量负责人", description: "负责出厂检验与记录归档。", visibility: "public" },
      ],
    },
    factory: {
      intro: "自有加工车间按客户图纸组织生产，关键工序留存检验记录，出货前逐批复核。",
      location: "苏州市工业园区盲测路 1 号",
      processes: [
        { name: "CNC 加工", description: "按图纸编程加工并首件确认" },
        { name: "表面处理", description: "按订单要求安排处理并复检" },
      ],
      equipment: [
        { name: "CNC 加工中心", description: "" },
        { name: "三坐标测量机", description: "用于关键尺寸抽检" },
      ],
      qualityChecks: [
        { name: "首件确认", description: "量产前核对图纸与首件尺寸" },
        { name: "出厂检验", description: "逐批检验并归档记录" },
      ],
      // No certifications claimed: fictional fixture must not
      // invent credentials (evidence red line).
      certifications: [],
    },
  });

  try {
    await step("healthz + console page", async () => {
      assertStatus(await anon.get("/healthz"), 200, "healthz");
      // /console without trailing slash 301s on production nginx;
      // the canonical entry is /console/ (prod run 2026-12-23).
      const page = await anon.get("/console/");
      assertStatus(page, 200, "console page");
      assert(/衡图/.test(page.text), "console page missing brand");
    });
    await step("register fresh account", async () => {
      const r = await user.post("/api/auth/register",
        { email, password, companyName: "苏州恒力连接件有限公司", identityDeclaration: true });
      assertStatus(r, 201, "register");
      assert(r.json.csrfToken, "no csrf token");
      return { orderPriceStatus: r.json.order?.priceStatus,
        activationGate: r.json.order?.activationGate?.status };
    });
    await step("create project", async () => {
      const r = await user.post("/api/projects",
        { name: "公司官网", slug, language: "zh", style: "modern" });
      assertStatus(r, 201, "create project");
      projectId = r.json.project.id;
      return { projectId, siteAdminUrl: r.json.project.siteAdminUrl };
    });
    await step("completeness gaps explicit before materials", async () => {
      const r = await user.get(`/api/projects/${projectId}/completeness`);
      assertStatus(r, 200, "completeness");
      assert(r.json.requiredComplete === false, "should be incomplete");
      return { gaps: r.json.gaps.map((g) => g.label) };
    });
    await step("probe: insufficient-materials guidance actionable", async () => {
      // A stranger with no materials must be told exactly what to
      // supply and where — not just that something is missing.
      const r = await user.get(`/api/projects/${projectId}/completeness`);
      assertStatus(r, 200, "completeness (guidance probe)");
      assert(r.json.requiredComplete === false, "should be incomplete");
      const requiredCodes = r.json.gaps.filter((g) => g.severity === "required").map((g) => g.code);
      // Company name is prefilled from registration, so the required
      // gaps for a fresh project are intro/contact/products.
      // Exact set, not subset: a new required gap without checklist
      // guidance must fail here, not slip through (diff review).
      assert(JSON.stringify([...requiredCodes].sort())
        === JSON.stringify(["company_intro", "contact", "products"]),
        `required gaps ${requiredCodes}, want exactly company_intro/contact/products`);
      for (const g of r.json.gaps) assert(g.label?.trim(), `gap ${g.code} has empty label`);
      // Each required gap must map to a checklist item that is
      // missing AND names a concrete action/place (gap code
      // "products" is checklist code "product_list" — explicit map,
      // the two namespaces are not identical).
      const checklistItems = (r.json.checklist || []).flatMap((s) => s.items || []);
      const expectedHint = {
        company_intro: ["company_intro", "填写公司简介"],
        contact: ["contact", "填写邮箱或电话"],
        products: ["product_list", "逐项添加"],
      };
      for (const [gapCode, [itemCode, hintPart]] of Object.entries(expectedHint)) {
        const item = checklistItems.find((i) => i.code === itemCode);
        assert(item, `checklist item ${itemCode} for gap ${gapCode} missing`);
        assert(item.status === "missing", `checklist ${itemCode} status ${item.status}, want missing`);
        assert((item.hint || "").includes(hintPart),
          `checklist ${itemCode} hint not actionable: ${item.hint}`);
      }
      const rec = await user.get(`/api/projects/${projectId}/recovery`);
      assertStatus(rec, 200, "recovery");
      const action = (rec.json.recovery?.actions || [])
        .find((a) => a.code === "fill_required_materials");
      assert(action, "recovery lacks fill_required_materials action");
      const actionCodes = (action.gaps || []).map((g) => g.code);
      for (const code of requiredCodes) {
        assert(actionCodes.includes(code), `recovery action gaps miss ${code}: ${actionCodes}`);
      }
      return { requiredCodes, recoveryAction: action.code };
    });
    await step("upload product image", async () => {
      const r = await user.post(`/api/projects/${projectId}/assets`,
        { fileName: "widget.png", contentType: "image/png", dataBase64: PNG_1PX, alt: "精密连接件" });
      assertStatus(r, 201, "asset upload");
      return { assetId: r.json.asset.id };
    });
    await step("submit materials", async () => {
      const r = await user.put(`/api/projects/${projectId}/materials`, materials(MARKER1));
      assertStatus(r, 200, "materials");
      assert(r.json.completeness.requiredComplete === true, "materials should complete requirements");
      const gapCodes = (r.json.completeness.gaps || []).map((g) => g.code);
      for (const code of ["company_history", "factory_quality"]) {
        assert(!gapCodes.includes(code),
          `full materials pack still reports ${code}: generate would hit Pending panels`);
      }
    });
    await step("probe: pending-placeholder materials surfaced in guidance", async () => {
      // Prod external run 2026-12-23: materials passed completeness
      // (requiredComplete) yet missing history/factory rendered
      // Pending panels on about/factory-quality and the real visual
      // gate failed generation with raw-JSON guidance. Before
      // generating, completeness/checklist/recovery must surface
      // those two gaps with actionable hints — a stranger must not
      // learn about them only from a failed generation.
      // burn9: the full pack now carries history/factory, so the
      // probe strips both groups to keep testing pre-generate
      // guidance for a stranger who has not filled them yet.
      const stripped = materials(MARKER1);
      delete stripped.history;
      delete stripped.factory;
      assertStatus(await user.put(`/api/projects/${projectId}/materials`, stripped),
        200, "stripped history/factory materials");
      const r = await user.get(`/api/projects/${projectId}/completeness`);
      assertStatus(r, 200, "completeness (pending guidance probe)");
      assert(r.json.requiredComplete === true, "fixture materials should be required-complete");
      const gapCodes = r.json.gaps.map((g) => g.code);
      for (const code of ["company_history", "factory_quality"]) {
        assert(gapCodes.includes(code),
          `completeness gaps ${gapCodes} miss ${code}: pending-placeholder material not surfaced before generate`);
      }
      const items = (r.json.checklist || []).flatMap((sec) => sec.items || []);
      for (const [code, hintPart] of [["company_history", "公司历程"], ["factory_quality", "工厂"]]) {
        const item = items.find((i) => i.code === code);
        assert(item, `checklist item ${code} missing`);
        assert(item.status === "missing", `checklist ${code} status ${item.status}, want missing`);
        assert((item.hint || "").includes(hintPart), `checklist ${code} hint not actionable: ${item.hint}`);
      }
      const rec = await user.get(`/api/projects/${projectId}/recovery`);
      const recCodes = (rec.json.recovery?.gaps || []).map((g) => g.code);
      for (const code of ["company_history", "factory_quality"]) {
        assert(recCodes.includes(code), `recovery gaps ${recCodes} miss ${code}`);
      }
      // Partial fill: any history content clears the history gap
      // (delivery Pending is whole-group-empty), factory gap stays.
      const partial = materials(MARKER1);
      delete partial.factory;
      partial.history = { intro: "恒力连接历程简介。" };
      assertStatus(await user.put(`/api/projects/${projectId}/materials`, partial),
        200, "partial history materials");
      const r2 = await user.get(`/api/projects/${projectId}/completeness`);
      const codes2 = r2.json.gaps.map((g) => g.code);
      assert(!codes2.includes("company_history"), `history gap should clear on partial fill: ${codes2}`);
      assert(codes2.includes("factory_quality"), `factory gap should remain: ${codes2}`);
      assertStatus(await user.put(`/api/projects/${projectId}/materials`, materials(MARKER1)),
        200, "restore fixture materials");
      return { gapCodes };
    });
    await step("generate (job to ready, gate states recorded)", async () => {
      const started = await user.post(`/api/projects/${projectId}/generate`);
      assertStatus(started, 202, "generate start");
      const job = await waitJob(user, started.json.job.id);
      report.gateStates = {
        visualReview: job.report?.visualReview?.state,
        deliveryReview: job.report?.delivery?.review?.state,
        modelCopy: job.report?.delivery?.modelCopy?.state,
        checks: (job.report?.checks || []).map((c) => `${c.key}:${c.status}`),
        visualDetail: job.report?.visualReview?.detail || null,
        visualNote: job.report?.visualReview?.note || null,
      };
      assert(job.state === "ready", `job state ${job.state}: visual=${JSON.stringify(
        job.report?.visualReview || null).slice(0, 900)}`);
      return { jobState: job.state, ...report.gateStates };
    });
    await step("authenticated preview renders materials", async () => {
      assertStatus(await anon.get(`/console/preview/${projectId}/home`), 401, "anon preview must be 401");
      for (const p of ["home", "about", "products", "factory-quality", "contact"]) {
        const r = await user.get(`/console/preview/${projectId}/${p}`);
        assertStatus(r, 200, `preview ${p}`);
      }
      // burn9: full pack must render real history/factory content,
      // not Pending placeholders (the prod visual-gate failure).
      const about = await user.get(`/console/preview/${projectId}/about`);
      assert(about.text.includes("2015"), "about preview missing founded/history");
      assert(!about.text.includes("公司历史与团队资料待补充"), "about preview still pending");
      const factoryPage = await user.get(`/console/preview/${projectId}/factory-quality`);
      assert(factoryPage.text.includes("CNC"), "factory preview missing processes");
      assert(!factoryPage.text.includes("工厂与质量资料待补充"), "factory preview still pending");
      const home = await user.get(`/console/preview/${projectId}/home`);
      assert(home.text.includes("恒力连接"), "preview missing company");
      const contact = await user.get(`/console/preview/${projectId}/contact`);
      assert(contact.text.includes(`action="/api/sites/${slug}/inquiry"`), "preview contact missing inquiry form");
    });
    await step("probe: publish before confirm refused", async () => {
      assertStatus(await user.post(`/api/projects/${projectId}/publish`), 409, "publish-before-confirm");
    }, { required: false });
    await step("confirm candidate", async () => {
      const r = await user.post(`/api/projects/${projectId}/confirm`, { comment: "盲测确认" });
      assertStatus(r, 200, "confirm");
      assert(r.json.project.review.state === "confirmed", "review state not confirmed");
    });

    await step("probe: stale confirm invalidated after materials change", async () => {
      // Editing materials after confirming must invalidate the old
      // confirmation explicitly (review state, not only a publish
      // hash check) and neither publish nor re-confirm may reuse it.
      const changed = materials(MARKER1);
      changed.company.intro += "材料变更探针：补充出厂检验说明。";
      const put = await user.put(`/api/projects/${projectId}/materials`, changed);
      assertStatus(put, 200, "materials change after confirm");
      assert(put.json.project.materialsChangedSinceGeneration === true,
        "materialsChangedSinceGeneration not flagged after edit");
      assert(put.json.project.review.state === "invalidated",
        `review state ${put.json.project.review.state}, want invalidated (stale confirm still shown confirmed)`);
      const pub = await user.post(`/api/projects/${projectId}/publish`);
      assertStatus(pub, 409, "publish with stale confirm");
      assert(/请先预览并确认|材料已在生成\/确认后变更/.test(pub.json.error || ""),
        `publish refusal reason unexpected: ${pub.text.slice(0, 200)}`);
      const reconfirm = await user.post(`/api/projects/${projectId}/confirm`, { comment: "旧确认复用探针" });
      assertStatus(reconfirm, 409, "re-confirm without regeneration");
      assert(/材料已在生成后变更/.test(reconfirm.json.error || ""),
        `re-confirm refusal reason unexpected: ${reconfirm.text.slice(0, 200)}`);
      return { reviewState: put.json.project.review.state };
    });
    await step("regenerate after materials change", async () => {
      const started = await user.post(`/api/projects/${projectId}/generate`);
      assertStatus(started, 202, "regenerate start");
      const job = await waitJob(user, started.json.job.id);
      report.gateStates = {
        visualReview: job.report?.visualReview?.state,
        deliveryReview: job.report?.delivery?.review?.state,
        modelCopy: job.report?.delivery?.modelCopy?.state,
        checks: (job.report?.checks || []).map((c) => `${c.key}:${c.status}`),
        visualDetail: job.report?.visualReview?.detail || null,
        visualNote: job.report?.visualReview?.note || null,
      };
      assert(job.state === "ready", `regenerate job state ${job.state}: ${JSON.stringify(job.report?.visualReview?.note || job.error || job.message || "").slice(0, 500)}`);
      const proj = await user.get(`/api/projects/${projectId}`);
      assert(proj.json.project.materialsChangedSinceGeneration === false,
        "materials still flagged changed after regeneration");
      return { jobState: job.state };
    });
    await step("re-confirm after regeneration", async () => {
      const r = await user.post(`/api/projects/${projectId}/confirm`, { comment: "盲测重新确认" });
      assertStatus(r, 200, "re-confirm");
      assert(r.json.project.review.state === "confirmed", "review state not confirmed after regeneration");
    });

    await step("probe: non-draft materials change also invalidates confirm", async () => {
      // brand.primaryColor lives in materials (and the version hash)
      // but is not mirrored into the draft, so draft-sync alone does
      // not invalidate — the materials endpoint itself must.
      const changed = materials(MARKER1);
      changed.company.intro += "材料变更探针：补充出厂检验说明。";
      changed.brand.primaryColor = "#123456";
      const put = await user.put(`/api/projects/${projectId}/materials`, changed);
      assertStatus(put, 200, "non-draft materials change after confirm");
      assert(put.json.project.materialsChangedSinceGeneration === true,
        "materialsChangedSinceGeneration not flagged after non-draft edit");
      assert(put.json.project.review.state === "invalidated",
        `review state ${put.json.project.review.state}, want invalidated after non-draft materials change`);
      const pub = await user.post(`/api/projects/${projectId}/publish`);
      assertStatus(pub, 409, "publish after non-draft materials change");
      assert(/请先预览并确认|材料已在生成\/确认后变更/.test(pub.json.error || ""),
        `publish refusal reason unexpected: ${pub.text.slice(0, 200)}`);
      return { reviewState: put.json.project.review.state };
    });
    await step("regenerate + re-confirm after non-draft change", async () => {
      const started = await user.post(`/api/projects/${projectId}/generate`);
      assertStatus(started, 202, "regenerate start (non-draft change)");
      const job = await waitJob(user, started.json.job.id);
      assert(job.state === "ready", `regenerate job state ${job.state}: ${JSON.stringify(job.report?.visualReview?.note || job.error || job.message || "").slice(0, 500)}`);
      report.gateStates = {
        visualReview: job.report?.visualReview?.state,
        deliveryReview: job.report?.delivery?.review?.state,
        modelCopy: job.report?.delivery?.modelCopy?.state,
        checks: (job.report?.checks || []).map((c) => `${c.key}:${c.status}`),
        visualDetail: job.report?.visualReview?.detail || null,
        visualNote: job.report?.visualReview?.note || null,
      };
      assertStatus(await user.post(`/api/projects/${projectId}/confirm`, { comment: "盲测再次确认" }),
        200, "re-confirm (non-draft change)");
    });

    if (MODE === "nogates") {
      // Honeypot / multi-value probes need a published site; without
      // gates there is none. They are not applicable here — never
      // reported as passed (astra design review 2026-12-23).
      report.notApplicable = ["probe: honeypot inquiry silently dropped",
        "probe: multi-value productLine preserved (form + JSON)"];
      await step("publish fails closed without gates (expected block)", async () => {
        const r = await user.post(`/api/projects/${projectId}/publish`);
        assertStatus(r, 409, "publish without gates");
        assert(/发布门禁未满足/.test(r.json.error || ""), `gate reasons missing: ${r.text.slice(0, 200)}`);
        assertStatus(await anon.get(`/sites/${slug}/`), 404, "site must stay offline");
        return { gateError: r.json.error };
      });
      report.verdict = "blocked-by-gates-as-designed";
      return;
    }

    await step("publish", async () => {
      const r = await user.post(`/api/projects/${projectId}/publish`);
      assertStatus(r, 200, "publish");
      return { siteUrl: r.json.project.siteUrl };
    });
    await step("public site serves all pages with marker", async () => {
      let all = "";
      for (const p of ["/", "/about", "/products", "/factory-quality", "/contact"]) {
        const r = await anon.get(`/sites/${slug}${p}`);
        assertStatus(r, 200, `public ${p}`);
        all += r.text;
      }
      assert(all.includes(MARKER1), "public site missing materials marker");
    });
    await step("probe: inquiry without consent rejected", async () => {
      const r = await anon.post(`/api/sites/${slug}/inquiry`,
        { company: "无同意公司", email: "a@example.com", message: "hi", consent: false });
      assert(r.status >= 400, `consent-less inquiry accepted: ${r.status}`);
      return { status: r.status };
    }, { required: false });
    await step("public inquiry lands in leads", async () => {
      const r = await anon.post(`/api/sites/${slug}/inquiry`, {
        company: "盲测采购方", contactPerson: "王工", email: "buyer@example.com",
        countryRegion: "中国", productLine: "精密连接件", message: "请提供产品资料。", consent: true });
      assertStatus(r, 201, "inquiry");
      const leads = await user.get(`/api/projects/${projectId}/leads`);
      assert(leads.json.leads.some((l) => l.company === "盲测采购方"), "lead not in inbox");
      return { leadCount: leads.json.leads.length };
    });
    await step("probe: honeypot inquiry silently dropped", async () => {
      // Positive control is the previous step: a normal inquiry did
      // land in leads. A submission with the honeypot field filled
      // (only bots fill a field humans never see) must look accepted
      // to the submitter but create no lead. NOTE: this proves the
      // server-side drop only — the generated form does not emit a
      // honeypot field yet (recorded in BLIND-TEST-READINESS.md).
      const form = new URLSearchParams({
        company: "机器人探针公司", contactPerson: "bot", email: "bot@example.com",
        message: "spam", consent: "yes", websiteUrl: "https://spam.example",
      });
      const r = await anon.postForm(`/api/sites/${slug}/inquiry`, form.toString());
      assert(r.status === 200, `honeypot submission HTTP ${r.status}, want silent 200 (not 201 created)`);
      const leads = await user.get(`/api/projects/${projectId}/leads`);
      assert(!leads.json.leads.some((l) => l.company === "机器人探针公司"),
        "honeypot submission created a lead");
      return { status: r.status, leadCount: leads.json.leads.length };
    });
    await step("probe: multi-value productLine preserved (form + JSON)", async () => {
      // Repeated form keys (e.g. product-line pills) must all be
      // preserved in order, not just the last — same semantics as
      // the generated Payload inquiry route. A flat JSON string
      // array for the same field must not be silently emptied.
      const form = new URLSearchParams();
      form.append("company", "多值探针公司");
      form.append("email", "multi@example.com");
      form.append("productLine", "精密连接件");
      form.append("productLine", "线束组件");
      form.append("message", "两个产品线都想了解。");
      form.append("consent", "yes");
      const r = await anon.postForm(`/api/sites/${slug}/inquiry`, form.toString());
      assertStatus(r, 201, "multi-value form inquiry");
      const rj = await anon.post(`/api/sites/${slug}/inquiry`, {
        company: "多值JSON探针公司", email: "multijson@example.com",
        productLine: ["连接件甲", "线束乙"], message: "JSON 数组多值。", consent: true });
      assertStatus(rj, 201, "multi-value JSON inquiry");
      const leads = await user.get(`/api/projects/${projectId}/leads`);
      const formLead = leads.json.leads.find((l) => l.company === "多值探针公司");
      assert(formLead, "multi-value form lead missing");
      assert(formLead.productLine === "精密连接件, 线束组件",
        `form productLine ${JSON.stringify(formLead.productLine)}, want both values joined in order`);
      const jsonLead = leads.json.leads.find((l) => l.company === "多值JSON探针公司");
      assert(jsonLead, "multi-value JSON lead missing");
      assert(jsonLead.productLine === "连接件甲, 线束乙",
        `JSON productLine ${JSON.stringify(jsonLead.productLine)}, want both values joined in order`);
      return { formProductLine: formLead.productLine, jsonProductLine: jsonLead.productLine };
    });
    await step("probe: cross-tenant isolation", async () => {
      const reg = await stranger.post("/api/auth/register",
        { email: `blind-other-${runId}@example.com`, password, companyName: "另一家公司", identityDeclaration: true });
      assertStatus(reg, 201, "stranger register");
      strangerRegistered = true;
      assertStatus(await stranger.get(`/api/projects/${projectId}`), 404, "cross-tenant project read");
      assertStatus(await stranger.get(`/api/sites/${slug}/admin`), 404, "cross-tenant admin read");
      assertStatus(await stranger.post(`/api/projects/${projectId}/publish`), 404, "cross-tenant publish");
    }, { required: false });
    await step("site-admin draft edit does not touch live site", async () => {
      const admin = await user.get(`/api/sites/${slug}/admin`);
      assertStatus(admin, 200, "admin read");
      const draft = structuredClone(admin.json.draft);
      draft.pages.home.heroTitle = MARKER2;
      const saved = await user.put(`/api/sites/${slug}/admin/draft`, { content: draft });
      assertStatus(saved, 200, "draft save");
      assert(saved.json.hasUnpublishedChanges === true, "unpublished changes not flagged");
      const live = await anon.get(`/sites/${slug}/`);
      assert(!live.text.includes(MARKER2), "draft edit leaked to live site");
      return { changedFields: saved.json.changedFields };
    });
    await step("probe: agent proposal pending, never auto-live", async () => {
      const r = await user.post(`/api/sites/${slug}/admin/agent`,
        { instruction: "把首页标题改成：盲测提案标题" });
      assertStatus(r, 201, "agent proposal");
      assert(r.json.proposal.state === "pending", "proposal not pending");
      const live = await anon.get(`/sites/${slug}/`);
      assert(!live.text.includes("盲测提案标题"), "agent proposal leaked to live site");
      const rej = await user.post(
        `/api/sites/${slug}/admin/agent/proposals/${r.json.proposal.id}/reject`, {});
      assertStatus(rej, 200, "proposal reject");
      return { proposalSource: r.json.proposal.source };
    }, { required: false });
    await step("admin regenerate -> confirm -> republish", async () => {
      const started = await user.post(`/api/sites/${slug}/admin/generate`, {});
      assertStatus(started, 202, "admin generate");
      const job = await waitJob(user, started.json.job.id);
      assert(job.state === "ready", `admin job ${job.state}: ${JSON.stringify(job.report?.visualReview?.note || job.error || job.message || "").slice(0, 500)}`);
      assertStatus(await user.post(`/api/sites/${slug}/admin/confirm`, {}), 200, "admin confirm");
      assertStatus(await user.post(`/api/sites/${slug}/admin/publish`, {}), 200, "admin publish");
      const live = await anon.get(`/sites/${slug}/`);
      assert(live.text.includes(MARKER2), "republished site missing admin edit marker");
    });
    await step("health live + audit trail present", async () => {
      const health = await user.get(`/api/projects/${projectId}/health`);
      assert(health.json.status === "live", `health ${health.json.status}`);
      const admin = await user.get(`/api/sites/${slug}/admin`);
      assert((admin.json.audit || []).some((e) => e.action === "site.publish"), "no publish audit entry");
      return { auditEntries: (admin.json.audit || []).length };
    }, { required: false });
    report.verdict = "journey-complete";
  } finally {
    // Cleanup: unpublish (site offline), delete the fresh account/org
    // via the account-deletion API (explicit skipExport: blind-test
    // data is disposable), same for the cross-tenant stranger org,
    // kill local console, remove temp data unless --keep. A failed
    // deletion is a residual-account intervention, never silent.
    const cleanup = { unpublish: null, siteOffline: null, accountDeleted: null,
      strangerDeleted: null, accountGone: null, strangerGone: null,
      logout: null, dataDirRemoved: null };
    const deleteAccount = async (clientObj) => (await clientObj.post("/api/account/delete",
      { password, confirm: "DELETE", exportAcknowledged: true, skipExport: true })).status;
    // Each cleanup action is independently guarded: a network error
    // in one must never skip account deletion, and a deletion throw
    // or non-200 is a residual-account intervention (diff review).
    const attempt = async (fn) => { try { return await fn(); } catch (err) {
      cleanup.error = String(err?.message || err); return null; } };
    if (projectId) cleanup.unpublish = await attempt(
      async () => (await user.post(`/api/projects/${projectId}/unpublish`)).status);
    cleanup.siteOffline = await attempt(async () => (await anon.get(`/sites/${slug}/`)).status);
    if (strangerRegistered) {
      cleanup.strangerDeleted = await attempt(() => deleteAccount(stranger));
      if (cleanup.strangerDeleted === 200) cleanup.strangerGone = await attempt(
        async () => (await stranger.get("/api/auth/me")).status);
      if (cleanup.strangerDeleted !== 200) report.interventions.push(
        { step: "cleanup", kind: "residual-account",
          note: `stranger account deletion HTTP ${cleanup.strangerDeleted}` });
    }
    cleanup.accountDeleted = await attempt(() => deleteAccount(user));
    if (cleanup.accountDeleted === 200) cleanup.accountGone = await attempt(
      async () => (await user.get("/api/auth/me")).status);
    if (cleanup.accountDeleted !== 200) {
      report.interventions.push({ step: "cleanup", kind: "residual-account",
        note: `account deletion HTTP ${cleanup.accountDeleted}; fresh account + project remain` });
      cleanup.logout = await attempt(async () => (await user.post("/api/auth/logout")).status);
    }
    if (child) child.kill("SIGTERM");
    for (const s of stubs) s.close();
    if (dataDir && !KEEP) { fs.rmSync(dataDir, { recursive: true, force: true }); cleanup.dataDirRemoved = true; }
    if (dataDir && KEEP) cleanup.dataDirKept = dataDir;
    report.cleanup = cleanup;
    const failed = report.steps.filter((s) => s.required && s.status === "fail");
    if (failed.length) report.verdict = "failed";
    report.finishedAt = new Date().toISOString();
    report.totalMs = report.steps.reduce((a, s) => a + (s.ms || 0), 0);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, "blind-test-report.json"), JSON.stringify(report, null, 2));
    const md = [
      `# Blind-test report ${runId}`, "",
      `- mode: ${MODE} (evidence grade: ${report.evidenceGrade})`,
      `- base: ${report.base}`, `- slug: ${slug}`,
      `- verdict: **${report.verdict}**`, `- total step time: ${report.totalMs}ms`,
      `- gate states: ${JSON.stringify(report.gateStates)}`,
      `- interventions: ${report.interventions.length ? JSON.stringify(report.interventions) : "none"}`,
      `- cleanup: ${JSON.stringify(cleanup)}`, "",
      "| # | step | status | ms |", "|---|---|---|---|",
      ...report.steps.map((s) => `| ${s.n} | ${s.name} | ${s.status} | ${s.ms} |`),
      "",
      MODE === "stub"
        ? "> STUB gates: model copy and visual review were local stubs. This proves journey wiring and gate enforcement, not real model/visual quality."
        : "",
    ].join("\n");
    fs.writeFileSync(path.join(OUT_DIR, "blind-test-report.md"), md);
    console.log(`\nverdict: ${report.verdict}; report: ${path.join(OUT_DIR, "blind-test-report.json")}`);
    process.exitCode = report.verdict === "failed" ? 1 : 0;
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
