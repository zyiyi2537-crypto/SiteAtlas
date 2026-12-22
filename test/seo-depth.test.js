// SEO audit depth (burn7): JSON-LD Article/Organization field
// validation, hreflang zh/en, image-alt quality, internal-linking
// graph with draft-only suggestions, and the console round-trip
// (preview -> confirm to draft; internal links never auto-inserted).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  auditSite, suggestFixes, parsePageSeo, normalizeAlternateLocales,
  isValidHreflang,
} from "../src/seo-console.js";
import { applySeoMetaToHtml } from "../src/seo-artifacts.js";

const LONG = "苏州蓝峰精密机械有限公司专注于零部件生产与自动化设备制造，".repeat(12);
const check = (audit, id) => audit.checks.find((c) => c.id === id);
const page = (pathName, body, head = "") => ({
  path: pathName,
  html: `<html lang="zh-CN"><head><title>${pathName} 页面标题示例文字</title>${head}</head>`
    + `<body><h1>${pathName} 标题</h1><p>${LONG}</p>${body}</body></html>`,
});
const PROJECT = {
  name: "苏州蓝峰精密机械有限公司",
  siteUrl: "https://example.com",
  materials: { companyName: "苏州蓝峰精密机械有限公司",
    description: "苏州蓝峰精密机械有限公司专注于零部件生产与自动化设备制造，服务长三角制造企业。" },
};

// ---------------------------------------------------------- JSON-LD depth

test("structured data: @graph nodes validated field by field", () => {
  const p = parsePageSeo({ path: "/", html: `<html><head>
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[
      {"@type":"Organization","url":"/relative"},
      {"@type":["Article"],"headline":"","datePublished":"not-a-date",
       "author":{"@type":"Person"},"image":"/cover.jpg"}]}</script>
    </head><body><h1>x</h1></body></html>` }, "https://example.com");
  assert.equal(p.structuredData.valid, true);
  assert.equal(p.structuredData.quality, "issues");
  assert.deepEqual(p.structuredData.types.sort(), ["Article", "Organization"]);
  const codes = p.structuredData.issues.map((i) => i.code);
  for (const code of ["org-missing-name", "org-url-not-absolute",
    "article-missing-headline", "article-bad-date",
    "article-entity-missing-name", "article-image-not-absolute"]) {
    assert.ok(codes.includes(code), code);
  }
});

test("article check: missing Article LD warns; no articles is N/A pass", () => {
  const withArticle = auditSite({
    pages: [page("/", `<a href="/articles/cnc-guide">文章</a>`),
      page("/articles/cnc-guide", `<a href="/">首页</a>`)],
    siteUrl: "https://example.com",
  });
  assert.equal(check(withArticle, "structured-data-article").status, "warn");
  assert.match(check(withArticle, "structured-data-article").detail, /缺少 Article/);

  const noArticle = auditSite({ pages: [page("/", "")], siteUrl: "https://example.com" });
  assert.equal(check(noArticle, "structured-data-article").status, "pass");
  assert.match(check(noArticle, "structured-data-article").detail, /暂无文章页/);

  const good = auditSite({
    pages: [page("/articles/cnc-guide", `<a href="/">首页</a>`,
      `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"cnc 指南","publisher":{"@type":"Organization","name":"蓝峰精密"}}</script>`)],
    siteUrl: "https://example.com",
  });
  assert.equal(check(good, "structured-data-article").status, "pass");
});

test("suggestFixes: Organization home-only, Article from page facts only", () => {
  const audit = auditSite({
    pages: [
      page("/", `<a href="/articles/cnc-guide">文章</a><a href="/about">关于</a>`),
      page("/about", `<a href="/">首页</a>`),
      { path: "/articles/cnc-guide", html: `<html lang="zh-CN"><head>
        <title>CNC 加工指南 | 蓝峰精密</title>
        <meta name="description" content="CNC 加工工艺与刀具选择指南，面向制造企业工程师。">
        <meta property="og:type" content="article">
        <meta property="og:image" content="https://example.com/cover.jpg">
        </head><body><h1>CNC 加工指南</h1><p>${LONG}</p><a href="/">首页</a></body></html>` },
    ],
    siteUrl: "https://example.com",
  });
  const ops = suggestFixes(audit, PROJECT)
    .filter((o) => o.field === "structuredData");
  const org = ops.filter((o) => o.after["@type"] === "Organization");
  assert.equal(org.length, 1);
  assert.equal(org[0].page, "/");
  const article = ops.find((o) => o.after["@type"] === "Article");
  assert.ok(article);
  assert.equal(article.page, "/articles/cnc-guide");
  assert.equal(article.after.headline, "CNC 加工指南"); // H1, suffix untouched
  assert.equal(article.after.publisher.name, "苏州蓝峰精密机械有限公司");
  assert.equal(article.after.image, "https://example.com/cover.jpg");
  assert.equal(article.after.mainEntityOfPage, "https://example.com/articles/cnc-guide");
  assert.equal(article.after.inLanguage, "zh-CN");
  // No explicit publish date on the page => no invented date/author.
  assert.ok(!("datePublished" in article.after));
  assert.ok(!("author" in article.after));
});

test("suggestFixes: Article date only from explicit article meta", () => {
  const audit = auditSite({
    pages: [{ path: "/articles/x", html: `<html lang="zh-CN"><head>
      <title>文章标题示例</title>
      <meta property="article:published_time" content="2026-12-01T08:00:00+08:00">
      </head><body><h1>文章标题</h1><p>${LONG}</p></body></html>` }],
    siteUrl: "https://example.com",
  });
  const article = suggestFixes(audit, PROJECT)
    .find((o) => o.field === "structuredData" && o.after["@type"] === "Article");
  assert.equal(article.after.datePublished, "2026-12-01T00:00:00.000Z");
});

// --------------------------------------------------------------- hreflang

test("hreflang: single-language site passes N/A, no invented alternates", () => {
  const audit = auditSite({ pages: [page("/", "")], siteUrl: "https://example.com" });
  assert.equal(check(audit, "hreflang").status, "pass");
  assert.match(check(audit, "hreflang").detail, /单语言/);
  assert.ok(!suggestFixes(audit, PROJECT).some((o) => o.field === "hreflang"));
});

test("hreflang: broken set fails (relative href, no self-reference, dup)", () => {
  const audit = auditSite({
    pages: [page("/", "", `<link rel="alternate" hreflang="en" href="/en/">
      <link rel="alternate" hreflang="en" href="https://example.com/en/">
      <link rel="alternate" hreflang="not a lang!" href="https://example.com/x">`)],
    siteUrl: "https://example.com",
  });
  assert.equal(check(audit, "hreflang").status, "fail");
  assert.match(check(audit, "hreflang").detail, /自引用|重复|不合法|绝对/);
});

test("hreflang: configured zh/en drafts alternates; reciprocal set passes", () => {
  const alternateLocales = [
    { lang: "zh-CN", baseUrl: "https://example.com" },
    { lang: "en", baseUrl: "https://example.com/en" },
  ];
  const bare = auditSite({
    pages: [page("/", ""), page("/about", `<a href="/">首页</a>`)],
    siteUrl: "https://example.com", alternateLocales,
  });
  assert.equal(check(bare, "hreflang").status, "warn");
  const ops = suggestFixes(bare, { ...PROJECT,
    seo: { alternateLocales } }).filter((o) => o.field === "hreflang");
  assert.equal(ops.length, 2);
  assert.deepEqual(ops.find((o) => o.page === "/about").after, [
    { hreflang: "zh-CN", href: "https://example.com/about" },
    { hreflang: "en", href: "https://example.com/en/about" },
  ]);

  const linked = auditSite({
    pages: [page("/", "", `<link rel="alternate" hreflang="zh-CN" href="https://example.com/">
      <link rel="alternate" hreflang="en" href="https://example.com/en/">`)],
    siteUrl: "https://example.com", alternateLocales,
  });
  assert.equal(check(linked, "hreflang").status, "pass");
  assert.equal(isValidHreflang("zh-CN"), true);
  assert.equal(isValidHreflang("x-default"), true);
  assert.equal(isValidHreflang("english"), false);
  assert.deepEqual(normalizeAlternateLocales([
    { lang: "en", baseUrl: "not-a-url" },
    { lang: "zh-CN", baseUrl: "https://example.com/" },
    { lang: "zh-CN", baseUrl: "https://dup.example" },
  ]), [{ lang: "zh-CN", baseUrl: "https://example.com" }]);
});

// ------------------------------------------------------------ image alt

test("image alt depth: missing vs empty vs generic/filename/duplicate", () => {
  const p = parsePageSeo({ path: "/", html: `<html><body>
    <img src="/a.jpg"><img src="/b.jpg" alt="">
    <img src="/c.jpg" alt="图片"><img src="/cnc-workshop.jpg" alt="cnc-workshop">
    <img src="/d.jpg" alt="蓝峰精密工厂车间"><img src="/e.jpg" alt="蓝峰精密工厂车间">
    <img src="/logo.png" alt="蓝峰精密标志"><img src="/logo.png" alt="蓝峰精密标志">
    </body></html>` });
  assert.equal(p.imagesMissingAlt, 1);
  assert.equal(p.imagesEmptyAlt, 1);
  const issuesOf = (src) => p.images.find((i) => i.src === src).issues;
  assert.deepEqual(issuesOf("/a.jpg"), ["missing-attr"]);
  assert.deepEqual(issuesOf("/b.jpg"), ["empty-alt"]);
  assert.ok(issuesOf("/c.jpg").includes("generic"));
  assert.ok(issuesOf("/cnc-workshop.jpg").includes("filename-like"));
  assert.ok(issuesOf("/d.jpg").includes("duplicate-alt"));
  assert.deepEqual(issuesOf("/logo.png"), []); // same src repeated is fine

  const audit = auditSite({
    pages: [page("/", `<img src="/x.jpg" alt=""><img src="/y.jpg" alt="车间全景">`)],
    siteUrl: "https://example.com",
  });
  // Empty (decorative) alt alone does not fail/warn the check.
  assert.equal(check(audit, "image-alt").status, "pass");
  assert.match(check(audit, "image-alt").detail, /空 alt/);
});

test("suggestFixes: weak alt drafted from meaningful filename, empty left alone", () => {
  const audit = auditSite({
    pages: [page("/", `<img src="/images/cnc-machining-line.jpg" alt="图片">
      <img src="/images/decorative-divider.jpg" alt="">`)],
    siteUrl: "https://example.com",
  });
  const altOps = suggestFixes(audit, PROJECT).filter((o) => o.field === "imageAlt");
  assert.equal(altOps.length, 1);
  assert.equal(altOps[0].after, "cnc machining line");
});

// -------------------------------------------------------- internal linking

test("internal linking: orphan, broken, weak anchor, fragment, depth, suggestion", () => {
  const audit = auditSite({
    pages: [
      page("/", `<a href="/about">关于我们</a><a href="/gone">已下线页面</a>
        <a href="/about#missing-id">团队</a><a href="/about">点击这里</a>`),
      page("/about", `<a href="/">首页</a>`),
      page("/articles/orphan-post", `<a href="/">首页</a>`),
    ],
    siteUrl: "https://example.com",
  });
  const linking = audit.internalLinking;
  assert.deepEqual(linking.orphans, ["/articles/orphan-post"]);
  assert.deepEqual(linking.broken, [{ from: "/", to: "/gone" }]);
  assert.equal(linking.brokenFragments.length, 1);
  assert.equal(linking.weakAnchors.length, 1);
  assert.equal(linking.depth["/about"], 1);
  assert.equal(check(audit, "internal-links").status, "warn");
  assert.match(check(audit, "internal-links").detail, /孤儿页/);
  assert.match(check(audit, "internal-links").detail, /不在审计页集/);

  const suggestion = linking.suggestions
    .find((s) => s.to === "/articles/orphan-post");
  assert.ok(suggestion);
  assert.equal(suggestion.from, "/");
  assert.equal(suggestion.anchor, "/articles/orphan-post 标题");

  const ops = suggestFixes(audit, PROJECT)
    .filter((o) => o.field === "internalLink");
  assert.equal(ops.length, 1);
  assert.deepEqual(ops[0].after,
    { from: "/", to: "/articles/orphan-post", anchor: "/articles/orphan-post 标题" });
  assert.match(ops[0].reason, /未自动插入|待编辑/);
});

test("internal linking: healthy graph yields no suggestions", () => {
  const audit = auditSite({
    pages: [page("/", `<a href="/about">关于我们</a>`),
      page("/about", `<a href="/">首页</a>`)],
    siteUrl: "https://example.com",
  });
  assert.deepEqual(audit.internalLinking.suggestions, []);
  assert.equal(check(audit, "internal-links").status, "pass");
});

// ------------------------------------------------------- console round-trip

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-seo-depth-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1",
      CONSOLE_DATA_DIR: dataDir, MODEL_API_URL: "", MODEL_API_KEY: "",
      MODEL_NAME: "", VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      GEO_API_KEY: "", GEO_WORKSPACE_ID: "", UNICORN_GEO_WORKSPACE: "",
      GOOGLE_SEARCH_CONSOLE_SITE_URL: "",
      GOOGLE_SEARCH_CONSOLE_CLIENT_EMAIL: "",
      GOOGLE_SEARCH_CONSOLE_PRIVATE_KEY: "",
      GOOGLE_SEARCH_CONSOLE_CREDENTIALS_JSON: "",
      GOOGLE_SEARCH_CONSOLE_KEYWORDS: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    child.kill("SIGTERM");
    await new Promise((resolve) => { child.once("exit", resolve);
      setTimeout(resolve, 3000); });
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
    child.on("exit", (code) => { clearTimeout(timer);
      reject(new Error(`exit ${code}: ${buf}`)); });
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
    const res = await fetch(`${base}${pathname}`,
      { method, headers, body: payload, redirect: "manual" });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json, text };
  }
  return { get: (p) => request("GET", p), post: (p, b = {}) => request("POST", p, b),
    put: (p, b) => request("PUT", p, b) };
}

test("console: Article/hreflang/internalLink drafts confirm to draft only", async (t) => {
  const { base, dataDir } = await boot(t);
  const customer = client(base);
  const registered = await customer.post("/api/auth/register", {
    companyName: "蓝峰精密机械有限公司", email: "seo-depth@test.local",
    password: "password123", identityDeclaration: true,
  });
  assert.equal(registered.status, 201, registered.text);
  const created = await customer.post("/api/projects",
    { name: "蓝峰精密机械有限公司", slug: "seo-depth-co" });
  assert.equal(created.status, 201, created.text);
  const pid = created.json.project.id;
  await customer.put(`/api/projects/${pid}/materials`, {
    company: { name: "苏州蓝峰精密机械有限公司",
      intro: "苏州蓝峰精密机械有限公司专注于零部件生产与自动化设备制造，服务长三角制造企业，提供从图纸到交付的一站式服务。",
      contactEmail: "sales@example.com", phone: "", address: "" },
    brand: { logoText: "蓝峰精密", primaryColor: "#14532d" },
    products: [], audience: "制造企业", sellingPoints: [], forbiddenContent: "无",
  });
  const config = await customer.put(`/api/projects/${pid}/seo/config`, {
    keywords: ["精密零部件加工"],
    alternateLocales: [
      { lang: "zh-CN", baseUrl: "https://seo-depth-co.atcode.asia" },
      { lang: "en", baseUrl: "https://seo-depth-co.atcode.asia/en" },
      { lang: "fr", baseUrl: "not-a-url" },
    ],
  });
  assert.equal(config.status, 200, config.text);
  assert.equal(config.json.alternateLocales.length, 2); // junk dropped

  const generatedDir = path.join(dataDir, "generated", pid);
  fs.mkdirSync(path.join(generatedDir, "articles"), { recursive: true });
  const homeHtml = `<html lang="zh-CN"><head><title>蓝峰精密机械有限公司官方网站</title></head>`
    + `<body><h1>蓝峰精密</h1><p>${LONG}</p></body></html>`;
  fs.writeFileSync(path.join(generatedDir, "index.html"), homeHtml);
  fs.writeFileSync(path.join(generatedDir, "articles", "cnc-guide.html"),
    `<html lang="zh-CN"><head><title>CNC 加工指南 | 蓝峰精密</title>`
    + `<meta property="og:type" content="article"></head>`
    + `<body><h1>CNC 加工指南</h1><p>${LONG}</p><a href="../">首页</a></body></html>`);

  const seo = await customer.get(`/api/projects/${pid}/seo`);
  assert.equal(seo.status, 200, seo.text);
  assert.equal(seo.json.checks.find((c) => c.id === "structured-data-article").status, "warn");
  assert.equal(seo.json.checks.find((c) => c.id === "hreflang").status, "warn");
  assert.deepEqual(seo.json.internalLinking.orphans, ["/articles/cnc-guide"]);

  const preview = await customer.post(`/api/projects/${pid}/seo/fixes/preview`, {});
  assert.equal(preview.status, 200, preview.text);
  const articleFix = preview.json.fixes.find((f) =>
    f.field === "structuredData" && f.after?.["@type"] === "Article");
  assert.ok(articleFix, preview.text);
  assert.equal(articleFix.after.headline, "CNC 加工指南");
  assert.equal(articleFix.after.publisher.name, "苏州蓝峰精密机械有限公司");
  assert.ok(preview.json.fixes.some((f) => f.field === "hreflang"
    && f.after.some((a) => a.hreflang === "en")));
  const linkFix = preview.json.fixes.find((f) => f.field === "internalLink");
  assert.ok(linkFix, preview.text);
  assert.equal(linkFix.after.to, "/articles/cnc-guide");

  const applied = await customer.post(`/api/projects/${pid}/seo/fixes/apply`, {});
  assert.equal(applied.status, 200, applied.text);
  const articleMeta = applied.json.pageMeta["/articles/cnc-guide"];
  assert.equal(articleMeta.structuredData["@type"], "Article");
  assert.equal(articleMeta.structuredData.publisher.name, "苏州蓝峰精密机械有限公司");
  assert.ok(articleMeta.hreflang.some((a) => a.hreflang === "en"
    && a.href.endsWith("/en/articles/cnc-guide")));
  // Draft-only: recorded in the to-edit list, generated HTML untouched.
  assert.equal(applied.json.linkSuggestions.length, 1);
  assert.equal(applied.json.linkSuggestions[0].to, "/articles/cnc-guide");
  const linkApplied = applied.json.applied.find((f) => f.field === "internalLink");
  assert.match(linkApplied.appliedTo.join(" "), /未自动插入正文/);
  assert.equal(fs.readFileSync(path.join(generatedDir, "index.html"), "utf8"), homeHtml);

  // Confirmed depth fixes are not suggested again.
  const second = await customer.post(`/api/projects/${pid}/seo/fixes/preview`, {});
  assert.ok(!second.json.fixes.some((f) => f.field === "internalLink"));
  assert.ok(!second.json.fixes.some((f) =>
    f.field === "structuredData" && f.after?.["@type"] === "Article"));
  assert.ok(!second.json.fixes.some((f) => f.field === "hreflang"));
});

test("publish injection: Article merges beside existing Organization, idempotent", () => {
  const html = `<html lang="zh-CN"><head><title>文章</title>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"客户原有"}</script>
    <link rel="alternate" hreflang="en" href="https://old.example/en/x">
    </head><body><h1>文章</h1></body></html>`;
  const meta = {
    structuredData: [
      { "@context": "https://schema.org", "@type": "Organization", name: "不应覆盖" },
      { "@context": "https://schema.org", "@type": "Article",
        headline: "标题</script><script>alert(1)</script>" },
    ],
    hreflang: [
      { hreflang: "zh-CN", href: "https://example.com/articles/x" },
      { hreflang: "en", href: "https://example.com/en/articles/x" },
    ],
  };
  const once = applySeoMetaToHtml(html, meta, "https://example.com/articles/x");
  assert.match(once, /客户原有/);
  assert.ok(!once.includes("不应覆盖"));
  assert.equal((once.match(/application\/ld\+json/g) || []).length, 2);
  assert.ok(!once.includes("</script><script>alert(1)"));
  assert.match(once, /\\u003c\/script>/);
  assert.ok(!once.includes("old.example"));
  assert.match(once, /hreflang="zh-CN" href="https:\/\/example\.com\/articles\/x"/);
  assert.match(once, /hreflang="en" href="https:\/\/example\.com\/en\/articles\/x"/);
  const twice = applySeoMetaToHtml(once, meta, "https://example.com/articles/x");
  assert.equal((twice.match(/application\/ld\+json/g) || []).length, 2);
  assert.equal((twice.match(/rel="alternate"/g) || []).length, 2);
});

test("astra review: partial dates never gain fake precision", () => {
  const audit = auditSite({
    pages: [{ path: "/articles/x", html: `<html lang="zh-CN"><head>
      <title>文章标题示例</title>
      <meta property="article:published_time" content="2024">
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"x","datePublished":"2024-03"}</script>
      </head><body><h1>文章标题</h1><p>${LONG}</p></body></html>` }],
    siteUrl: "https://example.com",
  });
  assert.equal(check(audit, "structured-data-article").status, "warn");
  assert.ok(audit.pages[0].structuredData.issues
    .some((i) => i.code === "article-bad-date"));
  const dateOnly = auditSite({
    pages: [{ path: "/articles/y", html: `<html lang="zh-CN"><head>
      <title>文章标题示例</title>
      <meta property="article:published_time" content="2026-12-01">
      </head><body><h1>文章标题</h1><p>${LONG}</p></body></html>` }],
    siteUrl: "https://example.com",
  });
  const article = suggestFixes(dateOnly, PROJECT)
    .find((o) => o.after?.["@type"] === "Article");
  assert.equal(article.after.datePublished, "2026-12-01"); // not expanded
});

test("astra review: hreflang self-reference checks host, reciprocal checks lang", () => {
  const wrongHost = auditSite({
    pages: [page("/", "", `<link rel="alternate" hreflang="zh-CN" href="https://wrong.example/">
      <link rel="alternate" hreflang="en" href="https://example.com/en/">`)],
    siteUrl: "https://example.com",
  });
  assert.equal(check(wrongHost, "hreflang").status, "fail");
  assert.match(check(wrongHost, "hreflang").detail, /自引用/);
});
