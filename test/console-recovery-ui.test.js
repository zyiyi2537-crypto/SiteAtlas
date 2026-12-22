// Console rendering of structured recovery guidance + repetition
// warnings (2026-12-22 burn round2 worker A): the delivery core emits
// report.recovery/report.repetition; the console must pass them through
// (bounded) on success AND failure instead of generic 补材料 labels, and
// the web UI must render happened/tried/action/avoid with exact-field
// deep links. Server behavior is tested over HTTP against the real
// server; UI is a wiring smoke test (no React test lib in repo).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function bootServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-recovery-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => {
    child.kill("SIGTERM");
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${buffer}`)), 10000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const line = buffer.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (chunk) => { buffer += chunk; });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}: ${buffer}`)); });
  });
  return { base: `http://127.0.0.1:${port}` };
}

function client(base) {
  let cookie = "";
  let csrf = "";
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
    const response = await fetch(`${base}${pathname}`, { method, headers, body: payload, redirect: "manual" });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: response.status, json, text };
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    put: (p, b) => request("PUT", p, b),
  };
}

async function waitJob(user, jobId) {
  const deadline = Date.now() + 20000;
  let job = null;
  while (Date.now() < deadline) {
    job = (await user.get(`/api/jobs/${jobId}`)).json.job;
    if (["ready", "failed"].includes(job.state)) return job;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`job did not finish: ${JSON.stringify(job)}`);
}

test("console passes pending guidance + repetition through on success", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  const registered = await user.post("/api/auth/register", {
    email: "recovery@example.com", password: "password-123",
    companyName: "恢复测试有限公司", identityDeclaration: true,
  });
  assert.equal(registered.status, 201, registered.text);
  const created = await user.post("/api/projects", {
    name: "稀疏资料站", slug: "sparse-recovery", language: "zh", style: "现代简约",
  });
  assert.equal(created.status, 201, created.text);
  const projectId = created.json.project.id;

  const started = await user.post(`/api/projects/${projectId}/generate`);
  assert.equal(started.status, 202, started.text);
  const job = await waitJob(user, started.json.job.id);
  assert.equal(job.state, "ready", JSON.stringify(job).slice(0, 800));

  const recovery = job.report.delivery.recovery;
  assert.ok(recovery, "delivery summary must carry recovery");
  assert.equal(recovery.status, "pending");
  const targets = recovery.items.map((item) => item.guidance.zh.action.target);
  assert.ok(targets.includes("materials.company.intro"), JSON.stringify(targets));
  assert.ok(targets.includes("materials.sellingPoints"));
  assert.ok(targets.includes("materials.products"));
  // Factory/history intake exists since burn2/inner-composer:
  // those gaps now point at real materials fields, available=true.
  assert.ok(targets.includes("materials.factory"), JSON.stringify(targets));
  assert.ok(targets.includes("materials.history"), JSON.stringify(targets));
  const noIntake = recovery.items.filter((item) => item.guidance.zh.action.available === false);
  for (const item of noIntake) assert.equal(item.guidance.zh.action.target, null);
  for (const item of recovery.items) {
    assert.ok(item.guidance.zh.happened.length > 0);
    assert.ok(item.guidance.zh.action.label.length > 0);
    assert.ok(item.guidance.zh.avoid.length > 0);
  }
  // Top-level job fields mirror the same structured data.
  assert.equal(job.guidance.status, "pending");
  assert.ok(job.repetition, "job must carry repetition summary");
  assert.equal(typeof job.repetition.index, "number");
  assert.ok(Array.isArray(job.repetition.findings));
  assert.match(job.repetition.note, /非视觉评审/);

  // Project recovery view exposes guidance for exact-field deep links.
  const project = (await user.get(`/api/projects/${projectId}`)).json.project;
  assert.equal(project.recovery.guidance.status, "pending");
  assert.ok(project.recovery.repetition);
});

test("console preserves blocked guidance on failure (forbidden conflict)", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "blocked@example.com", password: "password-123",
    companyName: "阻断测试有限公司", identityDeclaration: true,
  });
  const created = await user.post("/api/projects", {
    name: "冲突站", slug: "blocked-recovery", language: "zh", style: "现代简约",
  });
  const projectId = created.json.project.id;
  const materials = await user.put(`/api/projects/${projectId}/materials`, {
    company: {
      name: "阻断测试有限公司",
      intro: "阻断测试有限公司专注精密零件加工，服务装备制造客户，按客户图纸组织生产。",
      contactEmail: "sales@example.com", phone: "", address: "",
    },
    brand: { logoText: "阻断测试", primaryColor: "#14532d" },
    products: [{ name: "连接件", description: "精密连接件", specs: [], imageAlt: "", assetId: null }],
    audience: "装备制造客户",
    sellingPoints: ["按图纸生产"],
    forbiddenContent: "精密",
  });
  assert.equal(materials.status, 200, materials.text);

  const started = await user.post(`/api/projects/${projectId}/generate`);
  const job = await waitJob(user, started.json.job.id);
  assert.equal(job.state, "failed", JSON.stringify(job).slice(0, 800));
  assert.ok(job.guidance, "failed job must carry structured guidance");
  assert.equal(job.guidance.status, "blocked");
  const item = job.guidance.items[0];
  assert.equal(item.code, "DELIVERY_REVIEW_FAILED");
  assert.match(item.guidance.zh.happened, /禁止出现内容/);
  assert.ok(item.guidance.zh.tried.length > 0);
  assert.equal(item.guidance.zh.action.kind, "edit_field");
  assert.equal(item.guidance.zh.action.target, "materials.forbiddenContent");
  assert.ok(item.guidance.zh.avoid.length > 0);
  assert.equal(item.unchangedRetry, "will_not_help");
  // failure.next is the specific action, not a generic 补材料 label.
  assert.equal(job.failure.next, item.guidance.zh.action.label);
  assert.doesNotMatch(job.failure.next, /^可直接重试；资料缺口/);
  // Recovery view action label is specific too.
  const project = (await user.get(`/api/projects/${projectId}`)).json.project;
  assert.equal(project.recovery.guidance.status, "blocked");
  const retryAction = project.recovery.actions.find((a) => a.code === "retry_generation");
  assert.equal(retryAction.label, item.guidance.zh.action.label);
});

test("web UI wiring: guidance rendered outside folds, exact-field deep links", () => {
  const generate = fs.readFileSync(
    path.join(repoRoot, "web/components/console/generate.tsx"), "utf8");
  const recovery = fs.readFileSync(
    path.join(repoRoot, "web/components/console/recovery.tsx"), "utf8");
  const materials = fs.readFileSync(
    path.join(repoRoot, "web/components/console/materials.tsx"), "utf8");

  assert.match(generate, /RecoveryGuidance/);
  assert.match(generate, /RepetitionWarnings/);
  // Guidance block is rendered before the compact fold, not inside it.
  assert.ok(generate.indexOf("{guidanceBlock}") < generate.indexOf("展开生成详情"));
  // Generic next label suppressed when structured guidance exists.
  assert.match(generate, /!hasBlockedGuidance/);

  for (const label of ["发生了什么", "系统已尝试", "你需要做", "请避免", "待补充资料", "内容重复提醒", "内部索引", "不是评分"]) {
    assert.ok(recovery.includes(label), `recovery.tsx missing ${label}`);
  }
  assert.match(recovery, /tab=materials&field=/);
  assert.match(recovery, /暂无修改项目标识的入口/);
  assert.doesNotMatch(recovery, /dangerouslySetInnerHTML/);

  for (const field of [
    "materials.company.intro", "materials.company.contactEmail",
    "materials.audience", "materials.sellingPoints",
    "materials.forbiddenContent", "materials.products", "project.style",
  ]) {
    assert.ok(materials.includes(`data-materials-field="${field}"`), `materials anchor ${field}`);
    assert.ok(recovery.includes(`"${field}"`), `recovery target ${field}`);
  }
  assert.match(materials, /\.get\("field"\)/);
  assert.match(materials, /scrollIntoView/);
  assert.match(materials, /replaceState/);
});
