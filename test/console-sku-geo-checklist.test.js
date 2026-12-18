// SKU selection skeleton, GEO honest entry, L-1 materials checklist,
// and the sitepilot -> siteatlas product-name rename sweep.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-sku-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(`no start: ${buf}`)), 10000);
    child.stdout.on("data", (c) => {
      buf += c;
      const line = buf.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (c) => { buf += c; });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`exit ${code}: ${buf}`)); });
  });
  return { base: `http://127.0.0.1:${port}`, dataDir };
}

function client(base) {
  let cookie = ""; let csrf = "";
  async function request(method, pathname, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${base}${pathname}`, { method, headers, body: payload, redirect: "manual" });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json, text };
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    put: (p, b) => request("PUT", p, b),
  };
}

test("SKU selection: unpriced catalog, recorded on org order, no payment", async (t) => {
  const { base } = await boot(t);
  const customer = client(base);
  assert.equal((await customer.get("/api/skus")).status, 401);
  assert.equal((await customer.post("/api/auth/register", {
    companyName: "规格测试有限公司", email: "sku@test.local",
    password: "password123", identityDeclaration: true,
  })).status, 201);
  const created = await customer.post("/api/projects", { name: "规格测试有限公司", slug: "sku-co" });
  assert.equal(created.status, 201, created.text);
  const pid = created.json.project.id;

  const catalog = await customer.get("/api/skus");
  assert.equal(catalog.status, 200, catalog.text);
  assert.equal(catalog.json.skus.length, 3);
  assert.equal(catalog.json.selection, null);
  for (const sku of catalog.json.skus) {
    assert.equal(sku.price, null);
    assert.equal(sku.priceStatus, "待定");
    assert.equal(sku.priceNote, "价格待定/开通后确认");
    assert.ok(sku.vcpu > 0 && sku.regions.length > 0);
  }

  assert.equal((await customer.put("/api/org/sku-selection",
    { skuId: "nope", region: "cn-hangzhou", projectId: pid })).status, 400);
  assert.equal((await customer.put("/api/org/sku-selection",
    { skuId: "srv-entry", region: "cn-beijing", projectId: pid })).status, 400);
  assert.equal((await customer.put("/api/org/sku-selection",
    { skuId: "srv-entry", region: "cn-hangzhou", projectId: "prj_missing" })).status, 404);

  const selected = await customer.put("/api/org/sku-selection",
    { skuId: "srv-standard", region: "cn-shanghai", projectId: pid });
  assert.equal(selected.status, 200, selected.text);
  assert.equal(selected.json.selection.skuId, "srv-standard");
  assert.equal(selected.json.selection.status, "selected_unpriced");
  assert.equal(selected.json.selection.pricing.amount, null);
  assert.equal(selected.json.selection.priceNote, "价格待定/开通后确认");

  // Recorded on the org order and visible on re-read.
  const projects = await customer.get("/api/projects");
  assert.equal(projects.json.order.skuSelection.skuId, "srv-standard");
  assert.equal((await customer.get("/api/skus")).json.selection.region, "cn-shanghai");
});

test("GEO entry: demo-labeled state before key, never fake-real", async (t) => {
  const { base } = await boot(t);
  const customer = client(base);
  await customer.post("/api/auth/register", {
    companyName: "GEO测试有限公司", email: "geo@test.local",
    password: "password123", identityDeclaration: true,
  });
  const created = await customer.post("/api/projects", { name: "GEO测试有限公司", slug: "geo-co" });
  const geo = await customer.get(`/api/projects/${created.json.project.id}/geo`);
  assert.equal(geo.status, 200, geo.text);
  assert.equal(geo.json.status, "demo");
  assert.equal(geo.json.demo, true);
  assert.equal(geo.json.provider, "独角兽GEO");
  assert.equal(geo.json.reason, "独角兽GEO API key 未配置");
  assert.match(geo.json.awaiting, /独角兽GEO/);
  assert.ok(geo.json.data); assert.equal(geo.json.data.demo, true);
  assert.ok(geo.json.willShow.length >= 3);
  assert.ok(geo.json.nextSteps.length >= 3);
  assert.ok(Number.isFinite(geo.json.brandMentions));
});

test("L-1 materials checklist: derived statuses, manual items honest", async (t) => {
  const { base } = await boot(t);
  const customer = client(base);
  await customer.post("/api/auth/register", {
    companyName: "清单测试有限公司", email: "list@test.local",
    password: "password123", identityDeclaration: true,
  });
  const created = await customer.post("/api/projects", { name: "清单测试有限公司", slug: "list-co" });
  const pid = created.json.project.id;

  const before = await customer.get(`/api/projects/${pid}/completeness`);
  assert.equal(before.status, 200, before.text);
  const checklist = before.json.checklist;
  assert.equal(checklist.length, 8);
  const byCode = Object.fromEntries(
    checklist.flatMap((g) => g.items.map((i) => [i.code, i])));
  assert.equal(byCode.company_name.status, "provided"); // prefilled from org
  assert.equal(byCode.company_intro.status, "missing");
  assert.equal(byCode.product_list.status, "missing");
  assert.equal(byCode.business_license.status, "manual");
  assert.equal(byCode.cases.status, "manual");
  assert.equal(byCode.server.status, "missing");

  const mats = await customer.put(`/api/projects/${pid}/materials`, {
    company: { name: "清单测试有限公司", intro: "我们生产工业阀门。", contactEmail: "a@list.example", phone: "13800000000", address: "苏州" },
    brand: { logoText: "清单阀门" },
    products: [{ name: "阀门", description: "工业阀门介绍。", specs: [] }],
    audience: "化工企业", sellingPoints: ["交期稳定"], forbiddenContent: "无",
  });
  assert.equal(mats.status, 200, mats.text);
  const after = Object.fromEntries(
    mats.json.completeness.checklist.flatMap((g) => g.items.map((i) => [i.code, i])));
  assert.equal(after.company_intro.status, "provided");
  assert.equal(after.product_list.status, "provided");
  assert.equal(after.product_intro.status, "provided");
  assert.equal(after.forbidden_content.status, "provided");
  assert.equal(after.business_license.status, "manual"); // never faked
});

test("rename sweep + console UI markers", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  assert.equal(pkg.name, "siteatlas");
  const readme = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");
  assert.match(readme, /^# SiteAtlas$/m);
  assert.ok(!readme.includes("SitePilot"), "README product name renamed");
  assert.ok(readme.includes("SITEPILOT_API_TOKEN"), "env vars intentionally kept");
  const studio = fs.readFileSync(path.join(repoRoot, "src/studio.html"), "utf8");
  assert.match(studio, /<title>SiteAtlas Studio<\/title>/);
  const app = fs.readFileSync(path.join(repoRoot, "console/public/app.js"), "utf8");
  for (const marker of ["服务器规格", "价格待定/开通后确认", "客户资料清单",
    "演示数据", "线下确认", "/api/skus", "/api/org/sku-selection"]) {
    assert.ok(app.includes(marker), `missing UI marker: ${marker}`);
  }
  // Mobile materials collapsible count is a pinned contract (console-p1).
  assert.equal((app.match(/<details class="card mat-section"/g) || []).length, 5);
});
