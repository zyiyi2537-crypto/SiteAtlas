// Materials-center history/factory inputs (2026-12-23 burn9):
// prod external blind runs showed materials.history/factory
// missing -> about/factory-quality Pending panels -> visualReview
// failed -> publish impossible. The API whitelisted both groups
// and completeness/checklist told customers to fill them, but
// console/public/app.js had no fields at all — and a materials
// save wiped both groups server-side. This pins the legacy
// console form fields, the line-format round-trip helpers, and
// the assembled payload over HTTP.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSource = fs.readFileSync(
  path.join(repoRoot, "console", "public", "app.js"), "utf8");

function loadHelpers() {
  const start = appSource.indexOf("// burn9-materials-helpers:start");
  const end = appSource.indexOf("// burn9-materials-helpers:end");
  assert.ok(start >= 0 && end > start, "helper markers missing");
  const context = {};
  vm.createContext(context);
  vm.runInContext(
    `${appSource.slice(start, end)}
     this.helpers = { namedEntriesToLines, linesToNamedEntries,
       milestonesToLines, linesToMilestones, teamToLines, linesToTeam };`,
    context);
  return context.helpers;
}

test("materials form exposes history/factory sections and fields", () => {
  for (const label of [
    "公司历程", "创立时间", "公司历程简介", "发展里程碑", "团队成员",
    "工厂与品质", "工厂/服务所在地", "工厂与品质简介",
    "生产工艺/服务流程", "质量检测/质检方式", "资质认证",
  ]) {
    assert.ok(appSource.includes(label), `missing label ${label}`);
  }
  for (const name of [
    "historyFounded", "historyIntro", "historyMilestones", "historyTeam",
    "factoryLocation", "factoryIntro", "factoryProcesses",
    "factoryEquipment", "factoryQualityChecks", "factoryCertifications",
  ]) {
    assert.ok(appSource.includes(`name="${name}"`), `missing field ${name}`);
    assert.ok(appSource.includes(`data.get("${name}")`),
      `field ${name} not read on save`);
  }
  assert.ok(appSource.includes('data-mat-section="history"'));
  assert.ok(appSource.includes('data-mat-section="factory"'));
  // Payload carries both groups (a save must not wipe them).
  assert.ok(appSource.includes("history: {"));
  assert.ok(appSource.includes("factory: {"));
  // Backfill goes through esc() like every other field.
  for (const expr of [
    "esc(history.intro", "esc(history.founded", "esc(milestonesToLines(history.milestones))",
    "esc(teamToLines(history.team))", "esc(factory.intro", "esc(factory.location",
    "esc(namedEntriesToLines(factory.processes))",
    "esc(namedEntriesToLines(factory.certifications))",
  ]) {
    assert.ok(appSource.includes(expr), `missing escaped backfill ${expr}`);
  }
});

test("honesty copy: no invented factory, certs only if obtained", () => {
  assert.ok(appSource.includes("平台不会替您编造"));
  assert.ok(appSource.includes("不要编造工厂"));
  assert.ok(appSource.includes("服务流程"));
  assert.ok(appSource.includes("只填写已经实际取得的认证"));
  assert.ok(appSource.includes("勿填写证书编号"));
  assert.ok(appSource.includes("（不公开）"));
});

test("line helpers round-trip objects without data loss", () => {
  const h = loadHelpers();
  const milestones = [
    { period: "2018 年", title: "扩建车间", description: "面积翻倍" },
    { period: "", title: "上线检验流程", description: "" },
  ];
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.linesToMilestones(h.milestonesToLines(milestones)))),
    milestones);
  // Pure-matter line without a year stays title-only.
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.linesToMilestones("成立苏州工厂"))),
    [{ period: "", title: "成立苏州工厂", description: "" }]);

  const team = [
    { name: "张工", role: "生产负责人", description: "十年经验", visibility: "public" },
    { name: "李工", role: "质检", description: "", visibility: "internal" },
  ];
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.linesToTeam(h.teamToLines(team)))), team);
  // Internal marker must survive backfill (never silently public).
  assert.ok(h.teamToLines(team).includes("李工 质检（不公开）"));

  const named = [
    { name: "CNC 加工", description: "五轴联动" },
    { name: "三坐标检测", description: "" },
  ];
  assert.deepEqual(
    JSON.parse(JSON.stringify(
      h.linesToNamedEntries(h.namedEntriesToLines(named), 12))), named);
  // Caps mirror sanitizeMaterials.
  const many = Array.from({ length: 30 }, (_, i) => `条目${i}`).join("\n");
  assert.equal(h.linesToNamedEntries(many, 12).length, 12);
  assert.equal(h.linesToNamedEntries(many, 8).length, 8);
  assert.equal(h.linesToMilestones(many).length, 20);
  assert.equal(h.linesToTeam(many).length, 20);
  // Multi-line descriptions collapse to one line on backfill; a
  // raw newline would split an internal member into a public one.
  const multiline = [{
    name: "李工", role: "质检",
    description: "第一行\n第二行", visibility: "internal",
  }];
  const backfilled = h.linesToTeam(h.teamToLines(multiline));
  assert.equal(backfilled.length, 1);
  assert.equal(backfilled[0].visibility, "internal");
  assert.equal(backfilled[0].description, "第一行 第二行");
  // Digit-leading titles are not years.
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.linesToMilestones("5S 管理上线"))),
    [{ period: "", title: "5S 管理上线", description: "" }]);
  // Blank input stays blank (pending, never invented).
  assert.deepEqual(JSON.parse(JSON.stringify(h.linesToTeam(" \n "))), []);
  assert.equal(h.namedEntriesToLines(undefined), "");
});

async function bootServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-burn9-test-"));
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
  return `http://127.0.0.1:${port}`;
}

test("form-assembled history/factory payload saves and clears pending gaps", async (t) => {
  const base = await bootServer(t);
  const h = loadHelpers();
  let cookie = "";
  let csrf = "";
  async function request(method, pathname, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const response = await fetch(`${base}${pathname}`,
      { method, headers, body: payload, redirect: "manual" });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: response.status, json, text };
  }

  const registered = await request("POST", "/api/auth/register", {
    email: "burn9-materials@example.com", password: "password-123",
    companyName: "材料表单测试有限公司", identityDeclaration: true,
  });
  assert.equal(registered.status, 201, registered.text);
  const created = await request("POST", "/api/projects", {
    name: "材料表单站", slug: "burn9-materials", language: "zh", style: "现代简约",
  });
  assert.equal(created.status, 201, created.text);
  const projectId = created.json.project.id;

  // Exactly what saveMaterials assembles from the textarea lines.
  const saved = await request("PUT", `/api/projects/${projectId}/materials`, {
    company: { name: "材料表单测试有限公司", intro: "精密零件加工。", contactEmail: "sales@example.com", phone: "", address: "" },
    brand: { logoText: "材料表单", primaryColor: "#14532d" },
    products: [{ name: "连接件", description: "精密连接件", specs: [], imageAlt: "", assetId: null }],
    audience: "装备制造客户",
    sellingPoints: ["按图纸生产"],
    forbiddenContent: "无",
    history: {
      intro: "从作坊起步。",
      founded: "2015 年",
      milestones: h.linesToMilestones("2018 年 扩建车间 — 面积翻倍\n上线检验流程"),
      team: h.linesToTeam("张工 生产负责人\n李工 质检（不公开）"),
    },
    factory: {
      intro: "自有加工车间，按图纸组织生产。",
      location: "苏州工业园区",
      processes: h.linesToNamedEntries("CNC 加工 — 五轴联动", 12),
      equipment: h.linesToNamedEntries("加工中心", 12),
      qualityChecks: h.linesToNamedEntries("三坐标检测 — 出货全检", 12),
      certifications: h.linesToNamedEntries("", 8),
    },
  });
  assert.equal(saved.status, 200, saved.text);
  const gapCodes = (saved.json.completeness?.gaps || []).map((g) => g.code);
  assert.ok(!gapCodes.includes("company_history"), `history gap remains: ${gapCodes}`);
  assert.ok(!gapCodes.includes("factory_quality"), `factory gap remains: ${gapCodes}`);

  const project = (await request("GET", `/api/projects/${projectId}`)).json.project;
  assert.equal(project.materials.history.milestones[0].period, "2018 年");
  assert.equal(project.materials.history.milestones[0].description, "面积翻倍");
  assert.equal(project.materials.history.team[0].visibility, "public");
  assert.equal(project.materials.history.team[1].visibility, "internal");
  assert.equal(project.materials.factory.processes[0].name, "CNC 加工");
  assert.deepEqual(project.materials.factory.certifications, []);
});

test("saveMaterials assembles history/factory from form fields", async () => {
  const start = appSource.indexOf("async function saveMaterials");
  assert.ok(start >= 0, "saveMaterials missing");
  const end = appSource.indexOf("\nfunction ", start);
  const helpersStart = appSource.indexOf("// burn9-materials-helpers:start");
  const helpersEnd = appSource.indexOf("// burn9-materials-helpers:end");
  let captured = null;
  const context = {
    state: { project: { id: "p1" } },
    FormData: class { constructor(form) { this.form = form; }
      get(key) { return this.form[key] ?? ""; } },
    collectProducts: () => [],
    presetByValue: () => ({ colors: { primary: "#14532d" } }),
    api: async (url, options) => { captured = { url, options }; },
    openProject: async () => {},
    toast: () => {},
  };
  vm.createContext(context);
  vm.runInContext(
    `${appSource.slice(helpersStart, helpersEnd)}
     ${appSource.slice(start, end)}
     this.saveMaterials = saveMaterials;`, context);
  const form = {
    companyName: "测试有限公司", intro: "简介", contactEmail: "a@example.com",
    phone: "", address: "", logoText: "测试", stylePreset: "modern",
    audience: "客户", sellingPoints: "卖点", forbiddenContent: "无",
    historyIntro: "历程简介", historyFounded: "2015 年",
    historyMilestones: "2018 年 扩建车间",
    historyTeam: "张工 生产负责人\n李工 质检（不公开）",
    factoryIntro: "工厂简介", factoryLocation: "苏州",
    factoryProcesses: "CNC 加工", factoryEquipment: "加工中心",
    factoryQualityChecks: "出货全检", factoryCertifications: "",
  };
  assert.equal(await context.saveMaterials(form, null), true);
  const payload = JSON.parse(captured.options.body);
  assert.equal(payload.history.founded, "2015 年");
  assert.equal(payload.history.milestones[0].period, "2018 年");
  assert.equal(payload.history.team[1].visibility, "internal");
  assert.equal(payload.factory.location, "苏州");
  assert.equal(payload.factory.processes[0].name, "CNC 加工");
  assert.deepEqual(payload.factory.certifications, []);
});
