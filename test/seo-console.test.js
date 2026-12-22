import { test } from "node:test";
import assert from "node:assert/strict";
import {
  auditSite, contentSeoCheck, suggestFixes, createKeywordProvider,
  normalizeKeywords, seoReportSection, parsePageSeo, countWords,
} from "../src/seo-console.js";

const LONG_TEXT = "苏州蓝峰精密机械有限公司专注于零部件生产与自动化设备制造，".repeat(12);
const goodPage = (path = "/", title = "精密零部件加工厂家 - 蓝峰精密机械") => ({
  path,
  html: `<!DOCTYPE html><html lang="zh-CN"><head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <meta name="description" content="${title}：蓝峰精密机械提供零部件生产、自动化设备制造与售后服务，服务长三角制造企业，欢迎咨询洽谈合作。">
    <link rel="canonical" href="https://example.com${path === "/" ? "/" : path}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="蓝峰精密机械官网">
    <meta property="og:url" content="https://example.com${path === "/" ? "/" : path}">
    <meta property="og:type" content="website">
    <meta property="og:image" content="https://example.com/og.jpg">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"蓝峰精密"}</script>
    </head><body>
    <h1>${title}</h1><h2>公司介绍</h2><p>${LONG_TEXT}</p>
    <img src="/factory.jpg" alt="蓝峰精密工厂车间">
    <nav><a href="/">首页</a><a href="/products">产品中心</a><a href="https://other.example/x">外链</a></nav>
    </body></html>`,
});
const SITEMAP = `<?xml version="1.0"?><urlset>
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/products</loc></url></urlset>`;
const ROBOTS = "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n";
const check = (audit, id) => audit.checks.find((c) => c.id === id);

// --------------------------------------------------------------- auditSite

test("auditSite: healthy site scores high, all checks pass with keyword", () => {
  const audit = auditSite({
    pages: [goodPage("/"), goodPage("/products", "产品中心 - 精密零部件加工设备一览")],
    sitemap: SITEMAP, robots: ROBOTS, siteUrl: "https://example.com",
    keyword: "精密零部件加工",
  });
  assert.equal(audit.score, 100);
  assert.equal(audit.summary.fail, 0);
  assert.equal(audit.summary.warn, 0);
  for (const c of audit.checks) {
    assert.ok(c.id && c.label && c.detail && c.fix, `check ${c.id} fully shaped`);
    assert.ok(["pass", "warn", "fail"].includes(c.status));
  }
  const home = audit.pages[0];
  assert.equal(home.path, "/");
  assert.equal(home.score, 100);
  assert.equal(home.h1Count, 1);
  assert.equal(home.imagesMissingAlt, 0);
  assert.equal(home.canonical, "https://example.com/");
  assert.equal(home.og.title, home.title);
  assert.equal(home.structuredData.present, true);
  assert.deepEqual(home.structuredData.types, ["Organization"]);
  assert.ok(home.wordCount >= 100);
  assert.deepEqual(home.internalLinks.sort(), ["/", "/products"]);
});

test("auditSite: bare page fails/warns the expected checks", () => {
  const audit = auditSite({
    pages: [{ path: "/", html: "<html><body><p>hi</p><img src='/a.jpg'></body></html>" }],
    siteUrl: "https://example.com",
  });
  assert.ok(audit.score < 50);
  assert.equal(check(audit, "title-length").status, "fail");
  assert.equal(check(audit, "meta-description").status, "fail");
  assert.equal(check(audit, "h1-single").status, "fail");
  assert.equal(check(audit, "image-alt").status, "fail"); // only image lacks alt
  assert.equal(check(audit, "og-tags").status, "fail");
  assert.equal(check(audit, "sitemap-present").status, "fail");
  assert.equal(check(audit, "sitemap-urls").status, "warn"); // cannot verify
  assert.equal(check(audit, "robots").status, "warn");
  assert.equal(check(audit, "canonical").status, "warn");
  assert.equal(check(audit, "structured-data").status, "warn");
  assert.equal(check(audit, "html-lang").status, "warn");
  assert.equal(check(audit, "viewport").status, "warn");
  assert.equal(check(audit, "keyword-in-title").status, "warn"); // not configured
  assert.match(check(audit, "keyword-in-title").detail, /未配置/);
  const page = audit.pages[0];
  assert.equal(page.title, null);
  assert.equal(page.metaDescription, null);
  assert.equal(page.canonical, null);
  assert.equal(page.imagesMissingAlt, 1);
});

test("auditSite: duplicate titles, multiple H1, heading skip, orphan page", () => {
  const dup = (path) => ({
    path,
    html: `<html lang="zh-CN"><head><title>完全相同的页面标题啊</title></head>
      <body><h1>一</h1><h1>二</h1><h3>跳级</h3><p>${LONG_TEXT}</p>
      <a href="/">home</a></body></html>`,
  });
  const audit = auditSite({ pages: [dup("/"), dup("/orphan")], siteUrl: "https://example.com" });
  assert.equal(check(audit, "title-unique").status, "warn");
  assert.equal(check(audit, "h1-single").status, "warn");
  assert.equal(check(audit, "heading-order").status, "warn");
  assert.equal(check(audit, "internal-links").status, "warn");
  assert.match(check(audit, "internal-links").detail, /孤儿页/);
});

test("auditSite: robots blocking all fails; sitemap missing pages warns", () => {
  const audit = auditSite({
    pages: [goodPage("/"), goodPage("/products", "产品中心 - 精密零部件加工设备一览"),
      goodPage("/about", "关于我们 - 蓝峰精密机械有限公司")],
    sitemap: SITEMAP, // /about missing
    robots: "User-agent: *\nDisallow: /\n",
    siteUrl: "https://example.com", keyword: "精密零部件加工",
  });
  assert.equal(check(audit, "robots").status, "fail");
  assert.equal(check(audit, "sitemap-urls").status, "warn");
  assert.match(check(audit, "sitemap-urls").detail, /\/about/);
});

test("auditSite: invalid JSON-LD fails, http siteUrl warns, oversized page warns", () => {
  const page = goodPage("/");
  page.html = page.html.replace('"@type":"Organization"', '"@type":Organization');
  const audit = auditSite({ pages: [page], siteUrl: "http://example.com" });
  assert.equal(check(audit, "structured-data").status, "fail");
  assert.equal(audit.pages[0].structuredData.valid, false);
  assert.equal(check(audit, "site-url-https").status, "warn");

  const big = { path: "/", html: `<html><body><!--${"x".repeat(600_000)}--></body></html>` };
  const bigAudit = auditSite({ pages: [big] });
  assert.equal(check(bigAudit, "page-size").status, "warn");
  assert.ok(bigAudit.pages[0].bytes > 500_000);
});

test("auditSite: keyword only on inner page warns; absent everywhere warns", () => {
  const inner = auditSite({
    pages: [goodPage("/", "蓝峰精密机械有限公司官方网站首页"),
      goodPage("/products", "精密零部件加工产品中心一览表")],
    siteUrl: "https://example.com", keywords: ["精密零部件加工", "自动化设备"],
  });
  assert.equal(check(inner, "keyword-in-title").status, "warn");
  assert.match(check(inner, "keyword-in-title").detail, /内页/);
  assert.equal(inner.keyword, "精密零部件加工");

  const none = auditSite({
    pages: [goodPage("/", "蓝峰精密机械有限公司官方网站首页")],
    siteUrl: "https://example.com", keyword: "不存在的关键词组",
  });
  assert.equal(check(none, "keyword-in-title").status, "warn");
  assert.match(check(none, "keyword-in-title").detail, /没有任何/);
});

test("auditSite: empty input is honest, sitemap/robots alternate shapes work", () => {
  const empty = auditSite({});
  assert.equal(check(empty, "pages-present").status, "fail");
  assert.deepEqual(empty.pages, []);
  assert.ok(empty.score < 50);

  const audit = auditSite({
    pages: [goodPage("/")],
    sitemap: ["https://example.com/"],
    robots: { content: ROBOTS },
    siteUrl: "https://example.com/", keyword: "精密零部件加工",
  });
  assert.equal(check(audit, "sitemap-present").status, "pass");
  assert.equal(check(audit, "sitemap-urls").status, "pass");
  assert.equal(check(audit, "robots").status, "pass");
});

test("auditSite: siteUrl path prefix (path-hosted site) compares correctly", () => {
  const page = goodPage("/");
  page.html = page.html.replaceAll("https://example.com/", "https://example.com/sites/demo/");
  const audit = auditSite({
    pages: [page],
    sitemap: "<urlset><url><loc>https://example.com/sites/demo/</loc></url></urlset>",
    robots: ROBOTS, siteUrl: "https://example.com/sites/demo",
    keyword: "精密零部件加工",
  });
  assert.equal(check(audit, "canonical").status, "pass");
  assert.equal(check(audit, "sitemap-urls").status, "pass");
});

test("parsePageSeo: attribute order/quotes/entities, relative + anchor links", () => {
  const p = parsePageSeo({
    path: "about/",
    html: `<HTML LANG='en'><head><title>A &amp; B &#8212; Co</title>
      <meta content='Desc &quot;quoted&quot;' name='description'>
      <link href='https://example.com/about' rel='canonical'></head>
      <body><h1>Hi</h1><a href="#top">anchor</a><a href="team">rel</a>
      <a href="mailto:a@b.c">mail</a><img src="x.png" alt=""></body></HTML>`,
  }, "https://example.com");
  assert.equal(p.path, "/about");
  assert.equal(p.title, "A & B — Co");
  assert.equal(p.metaDescription, 'Desc "quoted"');
  assert.equal(p.lang, "en");
  assert.deepEqual(p.internalLinks, ["/team"]);
  // burn7: explicit empty alt is the decorative-image form, reported
  // separately instead of counted as missing.
  assert.equal(p.imagesMissingAlt, 0);
  assert.equal(p.imagesEmptyAlt, 1);
});

test("countWords: CJK chars + latin words", () => {
  assert.equal(countWords("你好 world 测试 seo"), 6);
  assert.equal(countWords(""), 0);
});

// ---------------------------------------------------------- contentSeoCheck

test("contentSeoCheck: good content scores high with no suggestions", () => {
  const body = `精密零部件加工是蓝峰的核心业务。${LONG_TEXT}\n\n## 加工能力\n\n${LONG_TEXT}\n\n## 服务范围\n\n精密零部件加工服务覆盖长三角，详见[产品中心](/products)，${LONG_TEXT}`;
  const r = contentSeoCheck({
    title: "精密零部件加工厂家 - 蓝峰精密机械", body, keyword: "精密零部件加工",
  });
  assert.equal(r.score, 100);
  assert.deepEqual(r.suggestions, []);
  assert.ok(r.metrics.keywordOccurrences >= 2);
  assert.ok(r.metrics.wordCount >= 300);
});

test("contentSeoCheck: missing keyword/title/short body produce suggestions", () => {
  const r = contentSeoCheck({ title: "", body: "很短。", keyword: "精密加工" });
  assert.ok(r.score < 50);
  const ids = r.suggestions.map((s) => s.id);
  assert.ok(ids.includes("content-title"));
  assert.ok(ids.includes("content-keyword-density"));
  assert.ok(ids.includes("content-length"));
  for (const s of r.suggestions) assert.ok(s.message.length > 0);

  const noKw = contentSeoCheck({ title: "一个足够长的文章标题啊", body: LONG_TEXT });
  assert.equal(noKw.keyword, null);
  assert.ok(noKw.suggestions.some((s) => s.id === "content-keyword"));
});

test("contentSeoCheck: keyword stuffing warns on density; HTML body handled", () => {
  const stuffed = contentSeoCheck({
    title: "精密加工精密加工标题", body: "精密加工".repeat(100), keyword: "精密加工",
  });
  assert.equal(stuffed.checks.find((c) => c.id === "content-keyword-density").status, "warn");

  const html = contentSeoCheck({
    title: "精密加工服务介绍页面",
    body: `<p>精密加工介绍。${LONG_TEXT}</p><h2>能力</h2><p>${LONG_TEXT}</p><img src="/a.jpg">`,
    keyword: "精密加工",
  });
  assert.equal(html.metrics.headingCount, 1);
  assert.equal(html.metrics.imagesMissingAlt, 1);
  assert.ok(html.suggestions.some((s) => s.id === "content-image-alt"));
});

// ------------------------------------------------------------- suggestFixes

const PROJECT = {
  name: "苏州蓝峰精密机械有限公司",
  siteUrl: "https://example.com",
  materials: {
    companyName: "苏州蓝峰精密机械有限公司",
    description: "苏州蓝峰精密机械有限公司专注于零部件生产与自动化设备制造，服务长三角制造企业，提供从图纸到交付的一站式服务。",
    keywords: ["精密零部件加工"],
  },
};

test("suggestFixes: drafts material-backed ops for a bare page", () => {
  const audit = auditSite({
    pages: [{ path: "/", html: `<html><body><p>${LONG_TEXT}</p>
      <img src="/images/cnc-machining-workshop.jpg"></body></html>` }],
    siteUrl: "https://example.com", keyword: "精密零部件加工",
  });
  const ops = suggestFixes(audit, PROJECT);
  const byField = Object.fromEntries(ops.map((o) => [o.field, o]));
  for (const op of ops) {
    assert.equal(op.type, "seo_fix");
    assert.ok("page" in op && "before" in op && "after" in op && op.reason);
  }
  assert.match(byField.title.after, /苏州蓝峰精密机械有限公司/);
  assert.match(byField.title.after, /精密零部件加工/);
  assert.equal(byField.metaDescription.after, PROJECT.materials.description);
  assert.equal(byField.canonical.after, "https://example.com/");
  assert.equal(byField.ogType.after, "website");
  assert.equal(byField.structuredData.after["@type"], "Organization");
  assert.equal(byField.structuredData.after.name, "苏州蓝峰精密机械有限公司");
  assert.equal(byField.imageAlt.after, "cnc machining workshop");
  assert.equal(byField.lang.after, "zh-CN"); // page text is Chinese
  assert.match(byField.viewport.after, /width=device-width/);
  assert.deepEqual(byField.sitemap.after, ["https://example.com/"]);
  assert.equal(byField.sitemap.page, null);
  assert.match(byField.robots.after, /Sitemap: https:\/\/example\.com\/sitemap\.xml/);
  // deterministic
  assert.deepEqual(suggestFixes(audit, PROJECT), ops);
});

test("suggestFixes: no materials => no invented facts", () => {
  const audit = auditSite({
    pages: [{ path: "/", html: "<html><body><img src='/IMG_2049.jpg'></body></html>" }],
  });
  const ops = suggestFixes(audit, {});
  const fields = ops.map((o) => o.field);
  assert.ok(!fields.includes("title")); // no company name to use
  assert.ok(!fields.includes("metaDescription"));
  assert.ok(!fields.includes("structuredData"));
  assert.ok(!fields.includes("imageAlt")); // IMG_2049 is not meaningful
  assert.ok(!fields.includes("canonical")); // no siteUrl known
  assert.ok(!fields.includes("lang")); // no locale, page not Chinese
  assert.ok(fields.includes("viewport")); // structural default is fine
  assert.deepEqual(suggestFixes(null, PROJECT), []);
  assert.deepEqual(suggestFixes(audit, null).filter((o) => o.field === "title"), []);
});

test("suggestFixes: healthy site yields no ops; duplicate title de-duped", () => {
  const healthy = auditSite({
    pages: [goodPage("/"), goodPage("/products", "产品中心 - 精密零部件加工设备一览")],
    sitemap: SITEMAP, robots: ROBOTS, siteUrl: "https://example.com",
    keyword: "精密零部件加工",
  });
  assert.deepEqual(suggestFixes(healthy, PROJECT), []);

  const dupPage = (path) => {
    const p = goodPage(path, "蓝峰精密机械官方网站");
    return p;
  };
  const dupAudit = auditSite({
    pages: [dupPage("/"), dupPage("/products")],
    sitemap: SITEMAP, robots: ROBOTS, siteUrl: "https://example.com",
  });
  const titleOps = suggestFixes(dupAudit, PROJECT).filter((o) => o.field === "title");
  assert.equal(titleOps.length, 2);
  assert.match(titleOps[0].after, /苏州蓝峰精密机械有限公司/);
  assert.equal(titleOps[0].before, "蓝峰精密机械官方网站");
});

test("suggestFixes: overlong description truncated; keyword prepended to home title", () => {
  const page = goodPage("/", "蓝峰精密机械有限公司官方网站");
  page.html = page.html.replace(/<meta name="description"[^>]*>/,
    `<meta name="description" content="${"这是一段很长的描述文字。".repeat(30)}">`);
  const audit = auditSite({
    pages: [page], sitemap: "<urlset><url><loc>https://example.com/</loc></url></urlset>",
    robots: ROBOTS, siteUrl: "https://example.com", keyword: "精密零部件加工",
  });
  const ops = suggestFixes(audit, PROJECT);
  const desc = ops.find((o) => o.field === "metaDescription");
  assert.ok(desc.after.length <= 160);
  const title = ops.find((o) => o.field === "title");
  assert.ok(title.after.startsWith("精密零部件加工 - "));
});

test("suggestFixes: robots blocking all drafts an allow-all replacement", () => {
  const audit = auditSite({
    pages: [goodPage("/")], sitemap: SITEMAP,
    robots: "User-agent: *\nDisallow: /\n", siteUrl: "https://example.com",
    keyword: "精密零部件加工",
  });
  const robots = suggestFixes(audit, PROJECT).find((o) => o.field === "robots");
  assert.match(robots.after, /Allow: \//);
  assert.match(robots.reason, /确认/);
});

// --------------------------------------------------------- keyword provider

test("normalizeKeywords: splits, dedupes, caps, drops junk", () => {
  assert.deepEqual(
    normalizeKeywords("精密加工, 自动化设备，精密加工; CNC；\n焊接|精密加工 "),
    ["精密加工", "自动化设备", "CNC", "焊接"]);
  assert.deepEqual(normalizeKeywords([" Alpha ", "alpha", "", null, "x".repeat(101)]),
    ["Alpha"]);
  assert.deepEqual(normalizeKeywords(null), []);
  assert.equal(normalizeKeywords(Array.from({ length: 80 }, (_, i) => `k${i}`)).length, 50);
});

test("createKeywordProvider: not_connected without env, no fake rankings", async () => {
  const provider = createKeywordProvider({});
  assert.equal(provider.status, "not_connected");
  assert.equal(provider.configured, false);
  assert.ok(provider.missing.includes("GOOGLE_SEARCH_CONSOLE_SITE_URL"));
  assert.ok(provider.missing.includes("GOOGLE_SEARCH_CONSOLE_PRIVATE_KEY"));

  const rankings = await provider.getRankings(["精密加工", "自动化"]);
  assert.equal(rankings.status, "not_connected");
  assert.deepEqual(rankings.rankings, [
    { keyword: "精密加工", position: null, clicks: null, impressions: null, ctr: null },
    { keyword: "自动化", position: null, clicks: null, impressions: null, ctr: null },
  ]);
  const perf = await provider.getSearchPerformance();
  assert.equal(perf.clicks, null);
  assert.equal(perf.position, null);
});

test("createKeywordProvider: configured env still honest, secrets never echoed", async () => {
  const provider = createKeywordProvider({
    GOOGLE_SEARCH_CONSOLE_SITE_URL: "sc-domain:example.com",
    GOOGLE_SEARCH_CONSOLE_CLIENT_EMAIL: "svc@example.iam.gserviceaccount.com",
    GOOGLE_SEARCH_CONSOLE_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----secret",
    GOOGLE_SEARCH_CONSOLE_KEYWORDS: "精密加工，自动化设备",
  });
  assert.equal(provider.configured, true);
  assert.deepEqual(provider.missing, []);
  assert.equal(provider.status, "not_connected"); // client not wired yet
  assert.deepEqual(provider.keywords, ["精密加工", "自动化设备"]);
  const serialized = JSON.stringify(provider.config())
    + JSON.stringify(await provider.getRankings());
  assert.ok(!serialized.includes("secret"));
  assert.ok(!serialized.includes("PRIVATE KEY"));
  assert.equal((await provider.getRankings()).rankings[0].position, null);
});

// ---------------------------------------------------------- seoReportSection

test("seoReportSection: summarizes audit, top issues fail-first", () => {
  const audit = auditSite({
    pages: [{ path: "/", html: "<html><body><p>hi</p></body></html>" },
      goodPage("/products", "产品中心 - 精密零部件加工设备一览")],
    siteUrl: "https://example.com",
  });
  const section = seoReportSection(audit, "2026-12");
  assert.equal(section.format, "siteatlas-seo-report-section-v1");
  assert.equal(section.month, "2026-12");
  assert.equal(section.status, "ok");
  assert.equal(section.score, audit.score);
  assert.equal(section.checks.total, audit.checks.length);
  assert.ok(section.topIssues.length <= 5);
  assert.equal(section.topIssues[0].status, "fail");
  assert.equal(section.pages.total, 2);
  assert.equal(section.pages.weakest[0].path, "/");
  assert.equal(section.keywordTracking.status, "not_connected");
  assert.match(section.summary, /SEO 健康分/);
});

test("seoReportSection: no audit is honest not_available; bad month nulls", () => {
  const section = seoReportSection(null, "2026-13");
  assert.equal(section.status, "not_available");
  assert.equal(section.score, null);
  assert.equal(section.month, null);
  assert.deepEqual(section.topIssues, []);
  assert.equal(section.keywordTracking.status, "not_connected");
});
