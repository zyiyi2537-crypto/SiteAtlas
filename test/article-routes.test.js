// Article detail + column routes (burn6): route table unit rules,
// delivery rendering (published CMS only), and the console path
// generate -> preview -> published serving + sitemap/canonical.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildArticleRoutes, isRouteSlug, isSafeExtraPageFile, publicPathForFile,
} from "../src/article-routes.js";
import { runDeliveryPipeline } from "../src/delivery-service.js";
import { sitemapXml } from "../src/seo-artifacts.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("route table: explicit slugs reserved first, fallbacks stable", () => {
  const routes = buildArticleRoutes({
    columns: [
      { id: "c1", name: "公司新闻", slug: "news" },
      { id: "c2", name: "空栏目", slug: "empty" },
      { id: "c3", name: "隐藏栏目", slug: "hidden", visible: false },
    ],
    articles: [
      // Derived fallback would be art-9; the explicit slug below wins.
      { id: "art_9", title: "派生篇", columnId: "c1", updatedAt: "2026-12-01T00:00:00Z" },
      { id: "art_1", title: "显式篇", slug: "art-9", columnId: "c1", updatedAt: "2026-12-03T00:00:00Z" },
      { id: "art_2", title: "中文 slug 篇", slug: "新产线", columnId: "c1" },
      { id: "art_3", title: "保留字篇", slug: "index", columnId: "c3" },
      { id: "art_4", title: "重复 slug 篇", slug: "art-9", columnId: "c1" },
      { id: "art_5", title: "草稿", slug: "draft-one", status: "draft", columnId: "c1" },
      { id: "art_6", title: "定时", slug: "sched-one", status: "scheduled", columnId: "c1" },
    ],
  });
  const byTitle = Object.fromEntries(routes.articles.map((a) => [a.title, a]));
  assert.equal(byTitle["显式篇"].routeSlug, "art-9");
  assert.equal(byTitle["派生篇"].routeSlug, "art-9-2");
  assert.equal(byTitle["重复 slug 篇"].routeSlug, "art-9-3");
  assert.equal(byTitle["中文 slug 篇"].routeSlug, "art-2");
  assert.equal(byTitle["保留字篇"].routeSlug, "art-3");
  assert.equal(byTitle["草稿"], undefined);
  assert.equal(byTitle["定时"], undefined);
  // Newest first.
  assert.equal(routes.articles[0].title, "显式篇");
  // Only columns with a published article get a route; the article in
  // the hidden column publishes without a column link.
  assert.deepEqual(routes.columns.map((c) => c.routeSlug), ["news"]);
  assert.equal(byTitle["保留字篇"].columnPath, "");
  assert.equal(byTitle["显式篇"].columnPath, "/columns/news");
  assert.equal(byTitle["显式篇"].path, "/articles/art-9");
  assert.equal(byTitle["显式篇"].file, "articles/art-9.html");
  assert.equal(byTitle["显式篇"].lastmod, "2026-12-03T00:00:00.000Z");
  assert.deepEqual(routes.index, { path: "/articles", file: "articles.html" });

  assert.equal(buildArticleRoutes({ articles: [], columns: [] }).index, null);
  assert.equal(isRouteSlug("index"), false);
  assert.equal(isRouteSlug("New-Line"), false);
  assert.equal(isRouteSlug("new-line"), true);
  assert.equal(isSafeExtraPageFile("articles/new-line.html"), true);
  assert.equal(isSafeExtraPageFile("../etc/passwd.html"), false);
  assert.equal(isSafeExtraPageFile("articles/../../x.html"), false);
  assert.equal(publicPathForFile("index.html"), "/");
  assert.equal(publicPathForFile("about.html"), "/about");
  assert.equal(publicPathForFile("articles/new-line.html"), "/articles/new-line");
});

test("sitemap entries carry lastmod only for real dates", () => {
  const xml = sitemapXml("https://demo.atcode.asia", [
    "/", { path: "/articles/new-line", lastmod: "2026-12-20T08:00:00Z" },
    { path: "/articles/bad-date", lastmod: "not-a-date" }, "/",
  ]);
  assert.match(xml, /<loc>https:\/\/demo\.atcode\.asia\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/demo\.atcode\.asia\/articles\/new-line<\/loc><lastmod>2026-12-20T08:00:00\.000Z<\/lastmod>/);
  assert.doesNotMatch(xml, /bad-date<\/loc><lastmod>/);
  assert.equal((xml.match(/<url>/g) || []).length, 3);
});

function articleProject(cms) {
  return {
    id: "p1", slug: "cms-routes", name: "路由示例", language: "zh", style: "corporate",
    colors: { primary: "#0b4f8a", surface: "#f4f7fa", text: "#14212e" },
    materials: {
      company: { name: "路由示例有限公司", intro: "路由示例有限公司生产工业连接件，服务装备制造客户。", contactEmail: "a@example.com" },
      brand: { logoText: "路由示例" }, audience: "装备制造客户",
      sellingPoints: ["按图纸生产"], forbiddenContent: "无",
      products: [{ name: "连接件", description: "工业连接件。", specs: [{ label: "材质", value: "不锈钢" }] }],
    },
    assets: [], cms,
  };
}

test("delivery renders article/column routes, published only", async () => {
  const result = await runDeliveryPipeline({
    project: articleProject({
      columns: [
        { id: "c1", name: "公司新闻", slug: "news", visible: true },
        { id: "c2", name: "空栏目", slug: "empty", visible: true },
      ],
      articles: [
        { id: "art_1", title: "新产线投产", slug: "new-line", columnId: "c1",
          summary: "新产线正式投产运行。", body: "第一段 <b>正文</b>。\n\n第二段正文。",
          status: "published", tags: ["新闻"], updatedAt: "2026-12-20T08:00:00.000Z" },
        { id: "art_2", title: "二期扩产", slug: "phase-2", columnId: "c1",
          summary: "二期扩产启动。", body: "扩产正文。", status: "published",
          updatedAt: "2026-12-21T08:00:00.000Z" },
        { id: "art_3", title: "草稿文章", slug: "draft-one", status: "draft" },
        { id: "art_4", title: "定时文章", slug: "sched-one", status: "scheduled" },
      ],
    }),
    chat: null,
  });
  assert.deepEqual(Object.keys(result.extraPages).sort(),
    ["articles.html", "articles/new-line.html", "articles/phase-2.html", "columns/news.html"]);
  const all = JSON.stringify(result.pages) + JSON.stringify(result.extraPages);
  assert.doesNotMatch(all, /草稿文章|定时文章|draft-one|sched-one|columns\/empty/);
  // Home cards + nav link into the routes.
  assert.match(result.pages.home, /href="\.\/articles\/new-line"/);
  assert.match(result.pages.home, /href="\.\/columns\/news"/);
  assert.match(result.pages.home, /href="\.\/articles">最新动态/);
  // Detail: breadcrumb, escaped verbatim body, date, related, back.
  const detail = result.extraPages["articles/new-line.html"];
  assert.match(detail, /<h1>新产线投产<\/h1>/);
  assert.match(detail, /第一段 &lt;b&gt;正文&lt;\/b&gt;。/);
  assert.match(detail, /更新于 2026-12-20/);
  assert.match(detail, /相关文章/);
  assert.match(detail, /href="\.\.\/articles\/phase-2"/);
  assert.match(detail, /href="\.\.\/columns\/news"/);
  assert.match(detail, /href="\.\.\/about"/); // depth-1 nav
  assert.match(detail, /data-role="cms-article" data-evidence-ids="[^"]+"/);
  // Column + index list only published articles.
  assert.match(result.extraPages["columns/news.html"], /新产线投产/);
  assert.match(result.extraPages["articles.html"], /二期扩产/);
  assert.equal(result.report.articleRoutes.articles.length, 2);
  assert.equal(result.report.review.state, "passed");
});

test("delivery without published articles keeps the 5-page site", async () => {
  const result = await runDeliveryPipeline({
    project: articleProject({
      columns: [{ id: "c1", name: "公司新闻", slug: "news", visible: true }],
      articles: [{ id: "art_1", title: "草稿文章", status: "draft" }],
    }),
    chat: null,
  });
  assert.deepEqual(result.extraPages, {});
  assert.doesNotMatch(result.pages.home, /href="\.\/articles"/);
  assert.equal(result.report.articleRoutes.index, null);
});

// ---- console e2e ---------------------------------------------------

async function boot(t, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-articles-test-"))) {
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "", VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); });
  const port = await new Promise((resolve, reject) => {
    let buf = ""; const timer = setTimeout(() => reject(new Error(buf)), 10000);
    child.stdout.on("data", (c) => { buf += c;
      const line = buf.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); } });
    child.stderr.on("data", (c) => { buf += c; });
  });
  return { base: `http://127.0.0.1:${port}`, dataDir,
    stop: async () => { child.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 200)); } };
}
function client(base) {
  let cookie = "", csrf = "";
  async function req(method, p, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
    const r = await fetch(`${base}${p}`, { method, headers, body: payload, redirect: "manual" });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await r.text(); let json = null;
    try { json = JSON.parse(text); } catch {}
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: r.status, json, text };
  }
  return { get: (p) => req("GET", p), post: (p, b = {}) => req("POST", p, b),
    put: (p, b) => req("PUT", p, b) };
}

test("console: generate writes routes, preview serves them, published sitemap/canonical", async (t) => {
  const first = await boot(t);
  const alice = client(first.base);
  assert.equal((await alice.post("/api/auth/register", {
    email: "articles@example.com", password: "password-123",
    companyName: "路由示例有限公司", identityDeclaration: true,
  })).status, 201);
  const created = await alice.post("/api/projects",
    { name: "官网", slug: "route-demo", language: "zh", style: "corporate" });
  assert.equal(created.status, 201, created.text);
  const pid = created.json.project.id;
  assert.equal((await alice.put(`/api/projects/${pid}/materials`, {
    company: { name: "路由示例有限公司",
      intro: "路由示例有限公司专注于工业零部件的生产与交付，服务装备制造客户，坚持按图纸组织生产与检验。",
      contactEmail: "sales@example.com", phone: "", address: "" },
    brand: { logoText: "路由示例", primaryColor: "#0b4f8a" },
    products: [{ name: "精密连接件", description: "用于装备装配的精密连接件，按客户图纸加工。",
      specs: [{ label: "材质", value: "不锈钢" }] }],
    audience: "装备制造客户", sellingPoints: ["按图纸生产"], forbiddenContent: "无",
  })).status, 200);
  const api = "/api/sites/route-demo/admin";
  const col = await alice.post(`${api}/cms/columns`, { name: "公司新闻", slug: "news" });
  assert.equal(col.status, 201, col.text);
  assert.equal((await alice.post(`${api}/cms/articles`, {
    title: "新产线投产", slug: "new-line", columnId: col.json.item.id,
    summary: "新产线正式投产运行。", body: "第一段正文。\n\n第二段正文。",
    status: "published", tags: ["新闻"],
  })).status, 201);
  assert.equal((await alice.post(`${api}/cms/articles`, {
    title: "草稿文章", slug: "draft-one", summary: "不应出现", status: "draft",
  })).status, 201);

  const started = await alice.post(`/api/projects/${pid}/generate`);
  assert.equal(started.status, 202, started.text);
  let job = started.json.job;
  const deadline = Date.now() + 20000;
  while (!["ready", "failed"].includes(job.state) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    job = (await alice.get(`/api/jobs/${job.id}`)).json.job;
  }
  assert.equal(job.state, "ready", JSON.stringify(job.report?.checks || job));
  for (const check of job.report.checks.filter(
    (c) => !["visual_review", "delivery_review", "model_copy"].includes(c.key))) {
    assert.equal(check.status, "pass", `${check.key}: ${check.detail}`);
  }
  assert.deepEqual(job.report.extraPages.sort(),
    ["articles.html", "articles/new-line.html", "columns/news.html"]);
  assert.equal(job.report.delivery.articleRoutes.articles[0].path, "/articles/new-line");

  // Preview serves index/detail/column; the draft has no route.
  for (const p of ["articles", "articles/new-line", "columns/news"]) {
    const preview = await alice.get(`/console/preview/${pid}/${p}`);
    assert.equal(preview.status, 200, p);
    assert.match(preview.text, /新产线投产/);
  }
  assert.equal((await alice.get(`/console/preview/${pid}/articles/draft-one`)).status, 404);
  assert.equal((await alice.get(`/console/preview/${pid}/articles/..%2F..%2Fdb`)).status, 404);

  // Simulate publish (gates need a model): copy generated -> published
  // exactly like the publish path, mark published, reboot.
  const generatedDir = path.join(first.dataDir, "generated", pid);
  const publishedDir = path.join(first.dataDir, "published", "route-demo");
  fs.cpSync(generatedDir, publishedDir, { recursive: true });
  await first.stop();
  const dbFile = path.join(first.dataDir, "db.json");
  const db = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const project = db.projects.find((p) => p.id === pid);
  project.publish = { publishedAt: new Date().toISOString(),
    url: "https://route-demo.atcode.asia/", versionHash: "test",
    snapshot: { cms: structuredClone(project.cms) }, previous: null };
  project.cmsPublished = structuredClone(project.cms);
  project.status = "published";
  fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));

  const second = await boot(t, first.dataDir);
  t.after(() => fs.rmSync(first.dataDir, { recursive: true, force: true }));
  const anon = client(second.base);
  for (const p of ["/sites/route-demo/articles", "/sites/route-demo/articles/new-line",
    "/sites/route-demo/articles/new-line.html", "/sites/route-demo/columns/news"]) {
    const page = await anon.get(p);
    assert.equal(page.status, 200, p);
    assert.match(page.text, /新产线投产/);
  }
  assert.equal((await anon.get("/sites/route-demo/articles/draft-one")).status, 404);

  // Sitemap: extensionless core + article/column routes, lastmod on
  // the article, no draft URL. Fetching it backfills canonicals.
  const sitemap = await anon.get("/sites/route-demo/sitemap.xml");
  assert.equal(sitemap.status, 200);
  for (const loc of ["https://route-demo.atcode.asia/",
    "https://route-demo.atcode.asia/about",
    "https://route-demo.atcode.asia/articles",
    "https://route-demo.atcode.asia/articles/new-line",
    "https://route-demo.atcode.asia/columns/news"]) {
    assert.ok(sitemap.text.includes(`<loc>${loc}</loc>`), loc);
  }
  assert.match(sitemap.text, /articles\/new-line<\/loc><lastmod>/);
  assert.doesNotMatch(sitemap.text, /draft-one|\.html<\/loc>/);

  const detail = await anon.get("/sites/route-demo/articles/new-line");
  assert.match(detail.text,
    /<link rel="canonical" href="https:\/\/route-demo\.atcode\.asia\/articles\/new-line">/);
  assert.match(detail.text, /<meta property="og:type" content="article">/);
  const about = await anon.get("/sites/route-demo/about");
  assert.match(about.text,
    /<link rel="canonical" href="https:\/\/route-demo\.atcode\.asia\/about">/);
});
