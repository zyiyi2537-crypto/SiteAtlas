// Factory/history self-service intake form (2026-12-22 burn round3
// worker A): the materials API and recovery guidance already pointed
// at materials.factory / materials.history (available=true), but the
// console form had no fields, so customers could not self-fill.
// UI wiring is asserted on source (no React test lib in repo); the
// payload shape the form sends is round-tripped over HTTP against
// the real console server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const formSource = fs.readFileSync(
  path.join(repoRoot, "web", "components", "console", "materials.tsx"),
  "utf8",
);

test("materials form exposes factory/history sections with deep-link targets", () => {
  for (const label of [
    "工厂与品质", "工厂简介", "工厂所在地", "生产工艺", "设备", "质量检测", "资质认证",
    "公司历程与团队", "公司历程简介", "成立时间", "发展里程碑", "团队成员",
  ]) {
    assert.ok(formSource.includes(label), `missing section label ${label}`);
  }
  // Recovery guidance targets must resolve to real focusable fields.
  assert.ok(formSource.includes('data-materials-field="materials.factory"'));
  assert.ok(formSource.includes('data-materials-field="materials.history"'));
  assert.ok(formSource.includes('"materials.factory": "factory"'));
  assert.ok(formSource.includes('"materials.history": "history"'));
  // Subfield deep links fall back to the section root target.
  assert.ok(formSource.includes('field.startsWith("materials.factory.")'));
  assert.ok(formSource.includes('field.startsWith("materials.history.")'));
});

test("form caps, payload and honesty copy match the server contract", () => {
  // Caps mirror console/server.mjs sanitizeMaterials.
  assert.match(formSource, /processes: 12,\s+equipment: 12,\s+qualityChecks: 12,\s+certifications: 8/);
  assert.ok(formSource.includes("entries.length >= 20"));
  // Payload carries both objects with cleaned entries.
  assert.ok(formSource.includes("factory: {"));
  assert.ok(formSource.includes("history: {"));
  assert.ok(formSource.includes("cleanTeamEntries(formState.history.team)"));
  // Evidence honesty: blank stays pending, nothing invented,
  // certifications unverified by the platform, no certificate numbers.
  assert.ok(formSource.includes("平台不会替您编造"));
  assert.ok(formSource.includes("平台不核验"));
  assert.ok(formSource.includes("勿填写证书编号"));
  assert.ok(formSource.includes("不夸大、不虚构"));
  // Team public consent is explicit; new members default internal.
  assert.ok(formSource.includes("同意在网站公开姓名/职位/介绍"));
  assert.ok(formSource.includes("不勾选则仅内部保存，不公开，也不用于生成"));
  assert.match(formSource, /visibility: "internal",\s+\},\s+\],\s+\},\s+\}\)\);/);
});

async function bootServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-factory-form-test-"));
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

test("form-shaped factory/history payload round-trips through the materials API", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  const registered = await user.post("/api/auth/register", {
    email: "factory-form@example.com", password: "password-123",
    companyName: "工厂表单测试有限公司", identityDeclaration: true,
  });
  assert.equal(registered.status, 201, registered.text);
  const created = await user.post("/api/projects", {
    name: "工厂表单站", slug: "factory-form", language: "zh", style: "现代简约",
  });
  assert.equal(created.status, 201, created.text);
  const projectId = created.json.project.id;

  const saved = await user.put(`/api/projects/${projectId}/materials`, {
    company: { name: "工厂表单测试有限公司", intro: "精密零件加工。", contactEmail: "sales@example.com", phone: "", address: "" },
    brand: { logoText: "工厂表单", primaryColor: "#14532d" },
    products: [{ name: "连接件", description: "精密连接件", specs: [], imageAlt: "", assetId: null }],
    factory: {
      intro: "自有加工车间，按图纸组织生产。",
      location: "苏州工业园区",
      processes: [{ name: "CNC 加工", description: "五轴联动" }],
      equipment: [{ name: "加工中心", description: "" }],
      qualityChecks: [{ name: "三坐标检测", description: "出货全检" }],
      certifications: [{ name: "ISO 9001", description: "质量管理体系" }],
    },
    history: {
      intro: "从作坊起步。",
      founded: "2015 年",
      milestones: [{ period: "2018 年", title: "扩建车间", description: "" }],
      team: [
        { name: "张工", role: "生产负责人", description: "十年加工经验", visibility: "public" },
        { name: "李工", role: "质检", description: "未同意公开", visibility: "internal" },
      ],
    },
    audience: "装备制造客户",
    sellingPoints: ["按图纸生产"],
    forbiddenContent: "无",
  });
  assert.equal(saved.status, 200, saved.text);

  const project = (await user.get(`/api/projects/${projectId}`)).json.project;
  assert.equal(project.materials.factory.intro, "自有加工车间，按图纸组织生产。");
  assert.equal(project.materials.factory.processes[0].name, "CNC 加工");
  assert.equal(project.materials.factory.certifications[0].name, "ISO 9001");
  assert.equal(project.materials.history.founded, "2015 年");
  assert.equal(project.materials.history.milestones[0].title, "扩建车间");
  assert.equal(project.materials.history.team[0].visibility, "public");
  assert.equal(project.materials.history.team[1].visibility, "internal");
});

test("internal team members are withheld from generation and rendering", async () => {
  const { runDeliveryPipeline } = await import("../src/delivery-service.js");
  const { pages, report } = await runDeliveryPipeline({
    project: {
      id: "p_team_visibility", slug: "team-visibility", name: "示例机械", language: "zh", style: "modern",
      colors: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" },
      materials: {
        company: { name: "示例机械有限公司", intro: "钣金与机加工。", contactEmail: "sales@example.com", phone: "", address: "" },
        brand: { logoText: "示例机械", primaryColor: "" },
        products: [{ name: "精密机架", description: "折弯焊接机架。", specs: [], imageAlt: "", assetId: "" }],
        audience: "设备制造商", sellingPoints: ["来图加工"], forbiddenContent: "",
        history: {
          founded: "2016年",
          team: [
            { name: "公开成员", role: "生产负责人", description: "同意公开。", visibility: "public" },
            { name: "内部成员", role: "质检", description: "未同意公开。", visibility: "internal" },
          ],
        },
      },
      assets: [],
    },
  });
  assert.ok(pages.about.includes("公开成员"));
  assert.ok(!pages.about.includes("内部成员"), "internal member must not render");
  assert.ok(!JSON.stringify(report.evidence).includes("内部成员"), "internal member must not become evidence");
});
