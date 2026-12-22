#!/usr/bin/env node
// SiteAtlas stranger blind-test harness (burn round 3, worker D).
//
// Drives a FRESH account through the full self-serve journey over the
// console HTTP API, exactly as a stranger customer would experience it
// (minus the browser UI): register -> project -> materials -> generate
// -> visual/model gates -> preview -> confirm -> publish -> public
// site -> inquiry -> leads -> site-admin edit -> republish, plus
// negative probes. Every step is timed; anything that would need a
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
//                   *.atcode.asia unless BLIND_ALLOW_PROD=1 is set;
//                   account deletion is not available, so cleanup is
//                   unpublish + logout and the account remains —
//                   recorded as an intervention.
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
const MARKER1 = `BLINDMARK${letters}`;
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
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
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
    report.interventions.push({ step: "cleanup", kind: "residual-account",
      note: "external mode: no account-deletion API; fresh account + project remain after unpublish" });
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
  const materials = (marker) => ({
    company: { name: "盲测示例制造有限公司",
      intro: `盲测示例制造有限公司生产精密连接件，按客户图纸组织生产与检验。${marker}`,
      contactEmail: "sales@example.com", phone: "0512-00000000", address: "苏州市工业园区盲测路 1 号" },
    brand: { logoText: "盲测示例" },
    products: [{ name: "精密连接件", description: "用于装备装配的精密连接件，按客户图纸加工。",
      specs: [{ label: "材质", value: "不锈钢" }, { label: "交期", value: "按订单确认" }] }],
    audience: "装备制造企业的采购与工程团队",
    sellingPoints: ["按图纸生产", "出厂检验记录齐全"],
    forbiddenContent: "无",
  });

  try {
    await step("healthz + console page", async () => {
      assertStatus(await anon.get("/healthz"), 200, "healthz");
      const page = await anon.get("/console");
      assertStatus(page, 200, "console page");
      assert(/衡图/.test(page.text), "console page missing brand");
    });
    await step("register fresh account", async () => {
      const r = await user.post("/api/auth/register",
        { email, password, companyName: "盲测示例制造有限公司", identityDeclaration: true });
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
      };
      assert(job.state === "ready", `job state ${job.state}: ${JSON.stringify(
        job.report?.delivery?.recovery?.items?.map((i) => i.affected) || job.report?.checks || job).slice(0, 500)}`);
      return { jobState: job.state, ...report.gateStates };
    });
    await step("authenticated preview renders materials", async () => {
      assertStatus(await anon.get(`/console/preview/${projectId}/home`), 401, "anon preview must be 401");
      for (const p of ["home", "about", "products", "factory-quality", "contact"]) {
        const r = await user.get(`/console/preview/${projectId}/${p}`);
        assertStatus(r, 200, `preview ${p}`);
      }
      const home = await user.get(`/console/preview/${projectId}/home`);
      assert(home.text.includes("盲测示例"), "preview missing company");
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

    if (MODE === "nogates") {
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
    await step("probe: cross-tenant isolation", async () => {
      const reg = await stranger.post("/api/auth/register",
        { email: `blind-other-${runId}@example.com`, password, companyName: "另一家公司", identityDeclaration: true });
      assertStatus(reg, 201, "stranger register");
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
      assert(job.state === "ready", `admin job ${job.state}`);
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
    // Cleanup: unpublish (site offline), logout, kill local console,
    // remove temp data unless --keep.
    const cleanup = { unpublish: null, siteOffline: null, logout: null, dataDirRemoved: null };
    try {
      if (projectId) cleanup.unpublish = (await user.post(`/api/projects/${projectId}/unpublish`)).status;
      cleanup.siteOffline = (await anon.get(`/sites/${slug}/`)).status;
      cleanup.logout = (await user.post("/api/auth/logout")).status;
    } catch (err) { cleanup.error = String(err?.message || err); }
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
