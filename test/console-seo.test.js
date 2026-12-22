// SEO module: honest audit with no pages, keyword config + Search
// Console not_connected (no fake rankings), content checker, seeded
// generated/published pages, one-click fixes preview -> confirm to
// draft (live site untouched), monthly report SEO section, and
// tenant isolation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-seo-"))) {
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      GEO_API_KEY: "", UNICORN_GEO_API_KEY: "",
      GEO_WORKSPACE_ID: "", UNICORN_GEO_WORKSPACE: "",
      GOOGLE_SEARCH_CONSOLE_SITE_URL: "",
      GOOGLE_SEARCH_CONSOLE_CLIENT_EMAIL: "",
      GOOGLE_SEARCH_CONSOLE_PRIVATE_KEY: "",
      GOOGLE_SEARCH_CONSOLE_CREDENTIALS_JSON: "",
      GOOGLE_SEARCH_CONSOLE_KEYWORDS: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      child.once("exit", resolve);
      setTimeout(resolve, 3000);
    });
  };
  t.after(async () => {
    await stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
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
  return { base: `http://127.0.0.1:${port}`, dataDir, stop };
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

async function registerProject(base, email, slug) {
  const customer = client(base);
  assert.equal((await customer.post("/api/auth/register", {
    companyName: "蓝峰精密机械有限公司", email,
    password: "password123", identityDeclaration: true,
  })).status, 201);
  const created = await customer.post("/api/projects", { name: "蓝峰精密机械有限公司", slug });
  assert.equal(created.status, 201, created.text);
  return { customer, pid: created.json.project.id };
}

const LONG_TEXT = "苏州蓝峰精密机械有限公司专注于零部件生产与自动化设备制造，".repeat(12);

test("SEO with no pages: honest score, config, content-check, not_connected", async (t) => {
  const { base } = await boot(t);
  const { customer, pid } = await registerProject(base, "seo-empty@test.local", "seo-empty-co");

  const seo = await customer.get(`/api/projects/${pid}/seo`);
  assert.equal(seo.status, 200, seo.text);
  assert.equal(seo.json.source, "none");
  assert.deepEqual(seo.json.pages, []);
  assert.ok(seo.json.score < 50, `honest low score, got ${seo.json.score}`);
  assert.equal(seo.json.checks.find((c) => c.id === "pages-present").status, "fail");
  assert.match(
    seo.json.checks.find((c) => c.id === "keyword-in-title").detail, /未配置/);
  assert.deepEqual(seo.json.config.keywords, []);
  assert.equal(seo.json.keywordProvider.status, "not_connected");
  assert.equal(seo.json.keywordProvider.configured, false);
  assert.deepEqual(seo.json.keywordProvider.rankings, []);
  assert.equal(seo.json.lastAudit, null);
  assert.equal(seo.json.pendingFixes, null);

  // Apply without a preview is refused (confirm-to-draft semantics).
  const earlyApply = await customer.post(`/api/projects/${pid}/seo/fixes/apply`, {});
  assert.equal(earlyApply.status, 409, earlyApply.text);

  // Keyword config: normalized + de-duped; rankings stay null.
  const configured = await customer.put(`/api/projects/${pid}/seo/config`, {
    keywords: ["精密零部件加工", "自动化设备", "精密零部件加工", "  "],
  });
  assert.equal(configured.status, 200, configured.text);
  assert.deepEqual(configured.json.config.keywords, ["精密零部件加工", "自动化设备"]);
  assert.equal(configured.json.keywordProvider.status, "not_connected");
  assert.deepEqual(configured.json.keywordProvider.rankings, [
    { keyword: "精密零部件加工", position: null, clicks: null, impressions: null, ctr: null },
    { keyword: "自动化设备", position: null, clicks: null, impressions: null, ctr: null },
  ]);
  assert.doesNotMatch(
    configured.json.checks.find((c) => c.id === "keyword-in-title").detail, /未配置/);

  // Bad config shape is a 400, clearing with [] works.
  assert.equal((await customer.put(`/api/projects/${pid}/seo/config`, {})).status, 400);

  // Content checker: good content scores high, stub scores low.
  const good = await customer.post(`/api/projects/${pid}/seo/content-check`, {
    title: "精密零部件加工厂家 - 蓝峰精密机械",
    body: `精密零部件加工是蓝峰的核心业务。${LONG_TEXT}\n\n## 加工能力\n\n${LONG_TEXT}\n\n## 服务范围\n\n精密零部件加工服务覆盖长三角，详见[产品中心](/products)，${LONG_TEXT}`,
    keyword: "精密零部件加工",
  });
  assert.equal(good.status, 200, good.text);
  assert.equal(good.json.score, 100);
  assert.deepEqual(good.json.suggestions, []);
  const stub = await customer.post(`/api/projects/${pid}/seo/content-check`, {
    title: "", body: "很短。", keyword: "精密加工",
  });
  assert.ok(stub.json.score < 50);
  assert.ok(stub.json.suggestions.length >= 2);
  assert.equal((await customer.post(`/api/projects/${pid}/seo/content-check`, {})).status, 400);

  // Audit rerun stores the lastAudit summary.
  const audited = await customer.post(`/api/projects/${pid}/seo/audit`, {});
  assert.equal(audited.status, 200, audited.text);
  assert.equal(audited.json.lastAudit.score, audited.json.score);
  assert.equal(audited.json.lastAudit.source, "none");
  assert.equal(audited.json.lastAudit.pageCount, 0);
  assert.ok(audited.json.lastAudit.at);
  const reread = await customer.get(`/api/projects/${pid}/seo`);
  assert.equal(reread.json.lastAudit.score, audited.json.score);

  // Monthly report: no pages => honest not_available SEO section.
  const monthly = await customer.get(`/api/projects/${pid}/report?month=2026-12`);
  assert.equal(monthly.status, 200, monthly.text);
  assert.equal(monthly.json.report.seo.status, "not_available");
  assert.equal(monthly.json.report.seo.score, null);
  assert.equal(monthly.json.report.seo.month, "2026-12");
  assert.equal(monthly.json.report.seo.keywordTracking.status, "not_connected");
});

test("SEO seeded generated pages: audit reflects files, fixes preview -> apply to draft", async (t) => {
  const { base, dataDir } = await boot(t);
  const { customer, pid } = await registerProject(base, "seo-gen@test.local", "seo-gen-co");

  const intro = "苏州蓝峰精密机械有限公司专注于零部件生产与自动化设备制造，服务长三角制造企业，提供从图纸到交付的一站式服务。";
  const materials = await customer.put(`/api/projects/${pid}/materials`, {
    company: { name: "苏州蓝峰精密机械有限公司", intro, contactEmail: "sales@example.com", phone: "", address: "" },
    brand: { logoText: "蓝峰精密", primaryColor: "#14532d" },
    products: [], audience: "制造企业", sellingPoints: [], forbiddenContent: "无",
  });
  assert.equal(materials.status, 200, materials.text);
  await customer.put(`/api/projects/${pid}/seo/config`, { keywords: ["精密零部件加工"] });

  // Seed generated pages directly (generation itself needs a model).
  const generatedDir = path.join(dataDir, "generated", pid);
  fs.mkdirSync(generatedDir, { recursive: true });
  fs.writeFileSync(path.join(generatedDir, "index.html"),
    `<html><body><p>${LONG_TEXT}</p><img src="/images/cnc-machining-workshop.jpg"></body></html>`);
  fs.writeFileSync(path.join(generatedDir, "about.html"),
    `<html lang="zh-CN"><head><title>关于我们 - 蓝峰精密机械有限公司</title></head>`
    + `<body><h1>关于我们</h1><p>${LONG_TEXT}</p><a href="/">首页</a></body></html>`);

  const seo = await customer.get(`/api/projects/${pid}/seo`);
  assert.equal(seo.status, 200, seo.text);
  assert.equal(seo.json.source, "generated");
  assert.deepEqual(seo.json.pages.map((p) => p.path), ["/", "/about"]); // extensionless public form (burn6)
  assert.equal(seo.json.pages[0].title, null);
  assert.equal(seo.json.pages[0].imagesMissingAlt, 1);
  assert.equal(seo.json.checks.find((c) => c.id === "sitemap-present").status, "fail");

  // Preview stores pendingFixes and writes nothing to the draft yet.
  const preview = await customer.post(`/api/projects/${pid}/seo/fixes/preview`, {});
  assert.equal(preview.status, 200, preview.text);
  const fields = preview.json.fixes.map((f) => f.field);
  for (const field of ["title", "metaDescription", "canonical", "imageAlt", "sitemap", "robots"]) {
    assert.ok(fields.includes(field), `preview suggests ${field}`);
  }
  const titleFix = preview.json.fixes.find((f) => f.field === "title" && f.page === "/");
  assert.match(titleFix.after, /苏州蓝峰精密机械有限公司/);
  assert.match(titleFix.after, /精密零部件加工/);
  assert.deepEqual(preview.json.pageMeta, {});
  const withPending = await customer.get(`/api/projects/${pid}/seo`);
  assert.equal(withPending.json.pendingFixes.fixes.length, preview.json.fixes.length);

  // Confirm: applies to the draft store only; nothing is published.
  const applied = await customer.post(`/api/projects/${pid}/seo/fixes/apply`, {});
  assert.equal(applied.status, 200, applied.text);
  assert.ok(applied.json.applied.length >= 6, applied.text);
  assert.equal(applied.json.pendingFixes, null);
  assert.equal(applied.json.lastFixes.count, applied.json.applied.length);
  assert.match(applied.json.pageMeta["/"].title, /苏州蓝峰精密机械有限公司/);
  assert.equal(applied.json.pageMeta["/"].metaDescription, intro);
  assert.ok(applied.json.pageMeta["/"].imageAlts
    .some((item) => item.alt === "cnc machining workshop"));
  assert.ok(applied.json.draft.sitemapUrls.length >= 2);
  assert.match(applied.json.draft.robotsTxt, /Sitemap:/);
  const project = await customer.get(`/api/projects/${pid}`);
  assert.equal(project.json.project.publish, null);
  assert.equal(fs.existsSync(path.join(dataDir, "published", "seo-gen-co")), false);

  // Already-confirmed fixes are not suggested again.
  const secondPreview = await customer.post(`/api/projects/${pid}/seo/fixes/preview`, {});
  assert.equal(secondPreview.status, 200, secondPreview.text);
  assert.ok(secondPreview.json.alreadyApplied >= 6);
  assert.ok(!secondPreview.json.fixes.some((f) => f.field === "title" && f.page === "/"));
  assert.ok(!secondPreview.json.fixes.some((f) => f.field === "sitemap"));

  // Cancelling a preview clears it without touching the draft.
  const cancelled = await customer.post(`/api/projects/${pid}/seo/fixes/apply`, { fixes: [] });
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(cancelled.json.cancelled, true);
  assert.equal(cancelled.json.pendingFixes, null);
  assert.match(cancelled.json.pageMeta["/"].title, /苏州蓝峰精密机械有限公司/);

  // Monthly report carries the SEO section from the same audit.
  const monthly = await customer.get(`/api/projects/${pid}/report?month=2026-12`);
  assert.equal(monthly.status, 200, monthly.text);
  assert.equal(monthly.json.report.seo.status, "ok");
  assert.equal(monthly.json.report.seo.source, "generated");
  assert.equal(typeof monthly.json.report.seo.score, "number");
  assert.equal(monthly.json.report.seo.pages.total, 2);
  assert.ok(monthly.json.report.seo.topIssues.length >= 1);
  assert.equal(monthly.json.report.seo.keywordTracking.status, "not_connected");
});

test("SEO published source: audits live copy incl. sitemap/robots", async (t) => {
  const first = await boot(t);
  const { customer, pid } = await registerProject(first.base, "seo-pub@test.local", "seo-pub-co");
  await customer.put(`/api/projects/${pid}/seo/config`, { keywords: ["精密零部件加工"] });

  const publishedDir = path.join(first.dataDir, "published", "seo-pub-co");
  fs.mkdirSync(publishedDir, { recursive: true });
  const siteUrl = "https://seo-pub-co.atcode.asia";
  fs.writeFileSync(path.join(publishedDir, "index.html"), `<!DOCTYPE html>
    <html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>精密零部件加工厂家 - 蓝峰精密机械</title>
    <meta name="description" content="蓝峰精密机械提供零部件生产、自动化设备制造与售后服务，服务长三角制造企业，欢迎咨询洽谈合作。">
    <link rel="canonical" href="${siteUrl}/">
    <meta property="og:title" content="精密零部件加工厂家 - 蓝峰精密机械">
    <meta property="og:description" content="蓝峰精密机械官网">
    <meta property="og:url" content="${siteUrl}/">
    <meta property="og:type" content="website">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"蓝峰精密"}</script>
    </head><body><h1>精密零部件加工厂家</h1><h2>公司介绍</h2><p>${LONG_TEXT}</p>
    <img src="/factory.jpg" alt="蓝峰精密工厂车间">
    <nav><a href="/">首页</a></nav></body></html>`);
  fs.writeFileSync(path.join(publishedDir, "sitemap.xml"),
    `<?xml version="1.0"?><urlset><url><loc>${siteUrl}/</loc></url></urlset>`);
  fs.writeFileSync(path.join(publishedDir, "robots.txt"),
    `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`);

  // Mark the project published in the store, then reboot on the same
  // data dir (publish itself is gated behind generation + review).
  await first.stop();
  const dbFile = path.join(first.dataDir, "db.json");
  const db = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const project = db.projects.find((p) => p.id === pid);
  project.publish = {
    publishedAt: new Date().toISOString(), url: "/sites/seo-pub-co/",
    versionHash: "test", snapshot: null, previous: null,
  };
  project.status = "published";
  fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));

  const second = await boot(t, first.dataDir);
  const relogin = client(second.base);
  assert.equal((await relogin.post("/api/auth/login", {
    email: "seo-pub@test.local", password: "password123",
  })).status, 200);
  const seo = await relogin.get(`/api/projects/${pid}/seo`);
  assert.equal(seo.status, 200, seo.text);
  assert.equal(seo.json.source, "published");
  assert.equal(seo.json.pages.length, 1);
  assert.equal(seo.json.checks.find((c) => c.id === "sitemap-present").status, "pass");
  assert.equal(seo.json.checks.find((c) => c.id === "robots").status, "pass");
  assert.equal(seo.json.checks.find((c) => c.id === "canonical").status, "pass");
  assert.ok(seo.json.score >= 90, `healthy published score, got ${seo.json.score}`);
});

test("SEO tenant isolation: another org gets 404 everywhere", async (t) => {
  const { base } = await boot(t);
  const { pid } = await registerProject(base, "seo-owner@test.local", "seo-owner-co");
  const other = client(base);
  await other.post("/api/auth/register", {
    companyName: "别人家有限公司", email: "seo-other@test.local",
    password: "password123", identityDeclaration: true,
  });
  assert.equal((await other.get(`/api/projects/${pid}/seo`)).status, 404);
  assert.equal((await other.put(`/api/projects/${pid}/seo/config`,
    { keywords: ["x"] })).status, 404);
  assert.equal((await other.post(`/api/projects/${pid}/seo/audit`, {})).status, 404);
  assert.equal((await other.post(`/api/projects/${pid}/seo/fixes/preview`, {})).status, 404);
  assert.equal((await other.post(`/api/projects/${pid}/seo/fixes/apply`, {})).status, 404);
  assert.equal((await other.post(`/api/projects/${pid}/seo/content-check`,
    { title: "标题标题标题", body: "正文" })).status, 404);
});
