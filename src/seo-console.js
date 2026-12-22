// SEO engine for the customer console (2026-12-19).
//
// Pure, dependency-free functions over already-rendered pages — the caller
// (console) supplies page HTML + sitemap/robots text; nothing here fetches
// the network, so an audit is deterministic and unit-testable.
//
// Honesty rules, same as the rest of SiteAtlas:
// - suggestFixes() only drafts operations whose `after` value is copied or
//   mechanically derived from customer materials / existing page content /
//   structural defaults (viewport, og:type). It never invents facts
//   (no made-up company claims, certifications, prices or keywords).
//   Every op is a DRAFT for customer confirmation, never auto-published.
// - Keyword rankings are NOT faked. createKeywordProvider() reserves the
//   Google Search Console env contract and reports status
//   "not_connected" until a real Search Console client is wired; ranking
//   fields come back null, never estimated.

const str = (v, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const clampScore = (n) => Math.max(0, Math.min(100, Math.round(n)));

// Ideal ranges (character counts; CJK titles/descriptions run shorter in
// pixels, so the floors are deliberately modest).
export const SEO_LIMITS = Object.freeze({
  titleMin: 10, titleMax: 60,
  descriptionMin: 50, descriptionMax: 160,
  pageBytesWarn: 500_000, pageBytesFail: 1_500_000,
  thinWordCount: 100,
  maxKeywords: 50, maxKeywordLength: 100,
});

// ------------------------------------------------------------- html parsing

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function decodeEntities(text) {
  return String(text ?? "").replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X"
        ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body.toLowerCase()] ?? m;
  });
}

function parseAttrs(tag) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const inner = tag.replace(/^<\/?[a-zA-Z][^>\s]*/, "");
  let m;
  while ((m = re.exec(inner))) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

const tagsOf = (html, name) =>
  [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((m) => parseAttrs(m[0]));

function stripToText(html) {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ")
      .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  ).replace(/\s+/g, " ").trim();
}

// CJK-aware word count: each CJK character counts as one word, latin/digit
// runs count as one word each.
export function countWords(text) {
  const s = String(text ?? "");
  const cjk = (s.match(/[぀-ヿ㐀-鿿豈-﫿가-힯]/g) || []).length;
  const latin = (s.replace(/[぀-ヿ㐀-鿿豈-﫿가-힯]/g, " ")
    .match(/[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g) || []).length;
  return cjk + latin;
}

function normalizePath(p) {
  let path = str(p, 500) || "/";
  try { path = new URL(path, "https://placeholder.invalid").pathname; } catch { /* keep raw */ }
  path = decodeEntities(path);
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/index\.html?$/i, "/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return path || "/";
}

function siteBase(siteUrl) {
  const raw = str(siteUrl, 500);
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return { origin: u.origin, protocol: u.protocol, host: u.host,
      prefix: u.pathname.replace(/\/+$/, "") };
  } catch { return null; }
}

// Strip the siteUrl path prefix (e.g. /sites/demo) so sitemap/canonical
// paths can be compared against page paths like "/products".
function stripPrefix(path, base) {
  if (base?.prefix && (path === base.prefix || path.startsWith(`${base.prefix}/`))) {
    return normalizePath(path.slice(base.prefix.length) || "/");
  }
  return path;
}

function classifyHref(href, base, pagePath = "/") {
  const raw = str(href, 1000);
  if (!raw || /^(mailto|tel|sms|javascript|data):/i.test(raw)) return null;
  const fragmentOf = (u) => {
    const frag = (u.hash || "").replace(/^#/, "");
    try { return decodeURIComponent(frag) || null; } catch { return frag || null; }
  };
  if (/^https?:\/\//i.test(raw) || raw.startsWith("//")) {
    try {
      const u = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
      if (!base || u.host !== base.host) return { kind: "external", href: raw };
      return { kind: "internal", href: raw,
        path: stripPrefix(normalizePath(u.pathname), base), fragment: fragmentOf(u) };
    } catch { return null; }
  }
  // Relative hrefs resolve against the page's own path (browser
  // semantics): "about" on /articles/x is /articles/about, "../" is /.
  try {
    const u = new URL(raw, `https://placeholder.invalid${pagePath}`);
    return { kind: "internal", href: raw,
      path: stripPrefix(normalizePath(u.pathname), base), fragment: fragmentOf(u) };
  } catch { return null; }
}

// ------------------------------------------------- depth helpers (burn7)
export const ARTICLE_LD_TYPES = Object.freeze(
  ["Article", "NewsArticle", "BlogPosting", "TechArticle", "ScholarlyArticle"]);
const ORG_LD_TYPES = ["Organization", "LocalBusiness", "Corporation", "NGO",
  "EducationalOrganization", "GovernmentOrganization", "MedicalOrganization",
  "SportsOrganization", "PerformingGroup", "Project", "Consortium"];
export const isArticlePagePath = (path) => /^\/articles\/[^/]+$/.test(path || "");
const ldTypesOf = (node) => {
  const t = node && typeof node === "object" ? node["@type"] : null;
  return (Array.isArray(t) ? t : [t]).filter((x) => typeof x === "string" && x.trim());
};
const isAbsoluteHttp = (v) => /^https?:\/\/[^\s]+$/i.test(str(v, 1000));
// Full date or datetime only: "2024" / "2024-03" must not be
// silently expanded into a precise publish timestamp.
export const isFullDate = (v) =>
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/
    .test(str(v, 60)) && Number.isFinite(Date.parse(str(v, 60)));
export const normalizeLdDate = (v) => {
  const raw = str(v, 60);
  if (!isFullDate(raw)) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : new Date(raw).toISOString();
};
const nameOfEntity = (v) => (typeof v === "string" ? str(v, 200)
  : v && typeof v === "object" ? str(v.name, 200) : "");

// Flatten JSON-LD roots (object / array / @graph, recursively) into
// nodes and validate the fields search engines actually consume.
// Issues are quality problems on parseable data — never a guess about
// facts: a missing headline/name is reported, not filled in here.
function analyzeStructuredData(ldBlocks) {
  const types = [];
  const nodes = [];
  const issues = [];
  let valid = ldBlocks.length > 0;
  const walk = (node, contextOk, depth) => {
    if (!node || typeof node !== "object" || depth > 4) return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, contextOk, depth)); return; }
    const ctx = node["@context"];
    const ownCtx = ctx === undefined ? contextOk
      : JSON.stringify(ctx).includes("schema.org");
    if (ctx !== undefined && !ownCtx) {
      issues.push({ code: "context-not-schema", type: ldTypesOf(node)[0] || null,
        message: "@context 不是 schema.org" });
    }
    if (Array.isArray(node["@graph"])) {
      node["@graph"].forEach((g) => walk(g, ownCtx, depth + 1));
      if (!ldTypesOf(node).length) return;
    }
    const nodeTypes = ldTypesOf(node);
    if (!nodeTypes.length) {
      if (Object.keys(node).some((k) => !k.startsWith("@"))) {
        issues.push({ code: "missing-type", type: null, message: "JSON-LD 节点缺少 @type" });
      }
      return;
    }
    types.push(...nodeTypes);
    nodes.push({ types: nodeTypes,
      name: str(node.name, 200) || null,
      headline: str(node.headline, 300) || null });
    for (const type of nodeTypes) {
      if (ORG_LD_TYPES.includes(type)) {
        if (!str(node.name, 200)) issues.push({ code: "org-missing-name", type,
          message: `${type} 缺少 name` });
        if (node.url !== undefined && !isAbsoluteHttp(node.url)) {
          issues.push({ code: "org-url-not-absolute", type,
            message: `${type}.url 不是绝对 http(s) 地址` });
        }
      }
      if (ARTICLE_LD_TYPES.includes(type)) {
        if (!str(node.headline, 300)) issues.push({ code: "article-missing-headline",
          type, message: `${type} 缺少 headline` });
        for (const field of ["datePublished", "dateModified"]) {
          if (node[field] !== undefined && !isFullDate(String(node[field]))) {
            issues.push({ code: "article-bad-date", type,
              message: `${type}.${field} 不是可解析日期` });
          }
        }
        for (const field of ["author", "publisher"]) {
          const v = node[field];
          const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
          if (list.some((item) => !nameOfEntity(item))) {
            issues.push({ code: "article-entity-missing-name", type,
              message: `${type}.${field} 缺少 name` });
          }
        }
        const img = Array.isArray(node.image) ? node.image[0] : node.image;
        const imgUrl = typeof img === "string" ? img : img?.url;
        if (imgUrl !== undefined && !isAbsoluteHttp(imgUrl)) {
          issues.push({ code: "article-image-not-absolute", type,
            message: `${type}.image 不是绝对 http(s) 地址` });
        }
      }
    }
  };
  for (const block of ldBlocks) {
    try {
      const parsed = JSON.parse(block);
      const roots = Array.isArray(parsed) ? parsed : [parsed];
      for (const root of roots) {
        if (root && typeof root === "object" && root["@context"] === undefined
          && !Array.isArray(root["@graph"])) {
          issues.push({ code: "missing-context", type: ldTypesOf(root)[0] || null,
            message: "JSON-LD 缺少 @context" });
        }
        walk(root, false, 0);
      }
    } catch { valid = false; }
  }
  return { types: [...new Set(types)], nodes, issues, valid };
}

const GENERIC_ALT = new Set(["图片", "照片", "图像", "图", "未命名", "无标题",
  "image", "photo", "picture", "pic", "img", "untitled", "screenshot", "截图"]);
function imageAltIssues(src, alt) {
  // alt === null: attribute absent. alt === "": explicitly empty —
  // correct for decorative images, so it is reported separately and
  // never counted as missing (astra review 2026-12-22).
  if (alt === null) return ["missing-attr"];
  if (!alt) return ["empty-alt"];
  const issues = [];
  const lower = alt.toLowerCase();
  if (GENERIC_ALT.has(lower)) issues.push("generic");
  const file = str(src, 1000).split(/[?#]/)[0].split("/").pop() || "";
  const stem = file.replace(/\.[a-z0-9]+$/i, "");
  if (/\.(jpe?g|png|gif|webp|svg|avif|bmp)$/i.test(alt)
    || (stem && lower === stem.toLowerCase())
    || (stem && lower === stem.replace(/[-_+]+/g, " ").toLowerCase())) {
    issues.push("filename-like");
  }
  if (alt.length > 125) issues.push("too-long");
  const tokens = lower.split(/[^a-z0-9\u3400-\u9fff]+/).filter((t) => t.length >= 2);
  const counts = new Map();
  for (const t of tokens) counts.set(t, (counts.get(t) || 0) + 1);
  if ([...counts.values()].some((c) => c >= 3)) issues.push("keyword-stuffing");
  return issues;
}

const WEAK_ANCHORS = new Set(["点击这里", "点这里", "点击查看", "详情",
  "查看详情", "更多", "了解更多", "click here", "here", "link", "more"]);
export function isValidHreflang(code) {
  const c = str(code, 35);
  if (c.toLowerCase() === "x-default") return true;
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(c)) return false;
  try { return Boolean(new Intl.Locale(c).language); } catch { return false; }
}
const langFamily = (code) => str(code, 35).toLowerCase().split("-")[0] || null;

// Normalize customer-configured alternate locales:
// [{lang:"zh-CN", baseUrl:"https://example.com"}, {lang:"en", ...}]
// Only real, explicitly configured addresses survive — hreflang
// drafts are never built from a guessed translation URL.
export function normalizeAlternateLocales(input) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(input) ? input.slice(0, 8) : []) {
    const lang = str(item?.lang ?? item?.hreflang, 35);
    const baseUrl = str(item?.baseUrl ?? item?.url, 500).replace(/\/+$/, "");
    if (!isValidHreflang(lang) || lang.toLowerCase() === "x-default") continue;
    if (!isAbsoluteHttp(baseUrl)) continue;
    const key = lang.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ lang, baseUrl });
    if (out.length >= 4) break;
  }
  return out;
}

// Extract every SEO signal from one rendered page. Exported for callers
// that want per-page data without a full audit.
export function parsePageSeo(page = {}, siteUrl = null) {
  const html = typeof page.html === "string" ? page.html : "";
  const path = normalizePath(page.path ?? page.url ?? "/");
  const base = siteBase(siteUrl);

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim() || null : null;

  const metas = tagsOf(html, "meta");
  const metaBy = (attr, value) => {
    const hit = metas.find((a) => (a[attr] || "").toLowerCase() === value);
    return hit ? str(hit.content, 2000) || null : null;
  };
  const metaDescription = metaBy("name", "description");
  const og = {
    title: metaBy("property", "og:title"),
    description: metaBy("property", "og:description"),
    image: metaBy("property", "og:image"),
    url: metaBy("property", "og:url"),
    type: metaBy("property", "og:type"),
  };
  const viewport = metaBy("name", "viewport");

  const linkTags = tagsOf(html, "link");
  const canonicalTag = linkTags
    .find((a) => (a.rel || "").toLowerCase().split(/\s+/).includes("canonical"));
  const canonical = canonicalTag ? str(canonicalTag.href, 1000) || null : null;
  const hreflangAlternates = linkTags
    .filter((a) => (a.rel || "").toLowerCase().split(/\s+/).includes("alternate")
      && str(a.hreflang, 35))
    .map((a) => ({ hreflang: str(a.hreflang, 35), href: str(a.href, 1000) || null }));
  const articlePublishedTime = metaBy("property", "article:published_time");
  const articleModifiedTime = metaBy("property", "article:modified_time");
  const timeMatch = /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i.exec(html);
  const timeDatetime = timeMatch && Number.isFinite(Date.parse(timeMatch[1]))
    ? timeMatch[1] : null;
  const elementIds = [...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)]
    .map((m) => decodeEntities(m[1])).slice(0, 500);

  const htmlTag = /<html\b[^>]*>/i.exec(html);
  const lang = htmlTag ? str(parseAttrs(htmlTag[0]).lang, 35) || null : null;

  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)]
    .map((m) => ({ level: Number(m[1]), text: stripToText(m[2]) }));
  const h1Texts = headings.filter((h) => h.level === 1).map((h) => h.text);

  const imageDetails = tagsOf(html, "img").map((a) => {
    const src = str(a.src, 1000) || null;
    const alt = "alt" in a ? str(a.alt, 500) : null;
    return { src, alt, issues: imageAltIssues(src, alt) };
  });
  // Same non-empty alt on different images (per page): likely copied
  // placeholder text. Same src repeated (logo) is not flagged.
  const altSrcs = new Map();
  for (const img of imageDetails) {
    if (!img.alt) continue;
    if (!altSrcs.has(img.alt)) altSrcs.set(img.alt, new Set());
    altSrcs.get(img.alt).add(img.src);
  }
  for (const img of imageDetails) {
    if (img.alt && altSrcs.get(img.alt)?.size > 1) img.issues.push("duplicate-alt");
  }
  const missingAlt = imageDetails.filter((i) => i.issues.includes("missing-attr"));
  const emptyAlt = imageDetails.filter((i) => i.issues.includes("empty-alt"));
  const weakAlt = imageDetails.filter((i) => i.issues.some(
    (x) => !["missing-attr", "empty-alt"].includes(x)));
  const imagesMissingAltSrcs = missingAlt.map((i) => i.src);

  const anchorDetails = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)]
    .map((m) => {
      const attrs = parseAttrs(`<a${m[1]}>`);
      const classified = classifyHref(attrs.href, base, path);
      if (!classified) return null;
      const anchor = stripToText(m[2]);
      const imgAlt = (/<img\b[^>]*\balt\s*=\s*["']([^"']*)["']/i.exec(m[2]) || [])[1] || "";
      const label = anchor || str(attrs["aria-label"], 200) || str(imgAlt, 200);
      return { ...classified, anchor: anchor || null,
        weakAnchor: !label || WEAK_ANCHORS.has(label.toLowerCase()) };
    }).filter(Boolean);
  // Pure same-page anchors stay in linkDetails (fragment validation)
  // but are not internal navigation links.
  const internalLinks = [...new Set(anchorDetails
    .filter((l) => l.kind === "internal" && !l.href.startsWith("#"))
    .map((l) => l.path))];
  const externalLinkCount = anchorDetails.filter((l) => l.kind === "external").length;

  const ldBlocks = [...html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi,
  )].map((m) => m[1].trim());
  const ld = analyzeStructuredData(ldBlocks);

  const text = stripToText(html.replace(/<head\b[\s\S]*?<\/head\s*>/i, " "));
  return {
    path,
    title,
    metaDescription,
    h1Count: h1Texts.length,
    h1Texts,
    headings,
    imagesTotal: imageDetails.length,
    imagesMissingAlt: missingAlt.length,
    imagesMissingAltSrcs,
    imagesEmptyAlt: emptyAlt.length,
    imagesWeakAlt: weakAlt.length,
    images: imageDetails.slice(0, 50),
    canonical,
    og,
    structuredData: {
      present: ldBlocks.length > 0,
      count: ldBlocks.length,
      types: ld.types,
      valid: ldBlocks.length > 0 && ld.valid,
      nodes: ld.nodes.slice(0, 20),
      issues: ld.issues.slice(0, 20),
      quality: !ldBlocks.length ? "absent"
        : !ld.valid ? "invalid" : ld.issues.length ? "issues" : "ok",
    },
    hreflangAlternates,
    articlePublishedTime,
    articleModifiedTime,
    timeDatetime,
    elementIds,
    linkDetails: anchorDetails.slice(0, 200),
    wordCount: countWords(text),
    textLength: text.length,
    internalLinks,
    internalLinkCount: internalLinks.length,
    externalLinkCount,
    lang,
    viewport,
    bytes: Buffer.byteLength(html, "utf8"),
  };
}

// ------------------------------------------------------------ check engine

const STATUS_SCORE = { pass: 1, warn: 0.5, fail: 0 };
const worst = (statuses) =>
  statuses.includes("fail") ? "fail" : statuses.includes("warn") ? "warn" : "pass";

// Site-level aggregation of a per-page status list: fail only when at
// least half the pages fail (a single bad page on a big site is a warn,
// with the offending paths named in the detail).
function aggregate(statuses) {
  if (!statuses.length) return "warn";
  const fails = statuses.filter((s) => s === "fail").length;
  if (fails && fails * 2 >= statuses.length) return "fail";
  if (fails || statuses.includes("warn")) return "warn";
  return "pass";
}

const examples = (paths) =>
  paths.length ? `（如 ${paths.slice(0, 3).join("、")}${paths.length > 3 ? ` 等 ${paths.length} 页` : ""}）` : "";

function headingOrderStatus(headings) {
  if (!headings.length) return "warn";
  let prev = 0;
  for (const h of headings) {
    if (prev && h.level > prev + 1) return "warn"; // e.g. h1 -> h3 skips h2
    prev = h.level;
  }
  return "pass";
}

// Per-page status for every page-scoped check id.
function pageStatuses(p, { keyword, base }) {
  const titleLen = p.title?.length ?? 0;
  const descLen = p.metaDescription?.length ?? 0;
  const expectedCanonical = base ? `${base.origin}${base.prefix}${p.path === "/" ? "/" : p.path}` : null;
  const canonicalPath = p.canonical && /^https?:\/\//i.test(p.canonical)
    ? stripPrefix(normalizePath(p.canonical), base) : null;
  return {
    "title-length": !p.title ? "fail"
      : titleLen < SEO_LIMITS.titleMin || titleLen > SEO_LIMITS.titleMax ? "warn" : "pass",
    "meta-description": !p.metaDescription ? "fail"
      : descLen < SEO_LIMITS.descriptionMin || descLen > SEO_LIMITS.descriptionMax ? "warn" : "pass",
    "h1-single": p.h1Count === 0 ? "fail" : p.h1Count > 1 ? "warn" : "pass",
    "image-alt": p.imagesTotal && p.imagesMissingAlt * 2 >= p.imagesTotal
        && p.imagesMissingAlt > 0 ? "fail"
      : p.imagesMissingAlt > 0 || p.imagesWeakAlt > 0 ? "warn" : "pass",
    canonical: !p.canonical ? "warn"
      : !/^https?:\/\//i.test(p.canonical) ? "warn"
      : canonicalPath !== p.path ? "warn" : "pass",
    "og-tags": p.og.title && p.og.description ? "pass"
      : p.og.title || p.og.description ? "warn" : "fail",
    "structured-data": !p.structuredData.present ? "warn"
      : !p.structuredData.valid ? "fail"
      : p.structuredData.issues.length ? "warn" : "pass",
    "internal-links": p.internalLinkCount === 0 ? "warn" : "pass",
    "heading-order": headingOrderStatus(p.headings),
    "html-lang": p.lang ? "pass" : "warn",
    viewport: p.viewport ? "pass" : "warn",
    "page-size": p.bytes > SEO_LIMITS.pageBytesFail ? "fail"
      : p.bytes > SEO_LIMITS.pageBytesWarn ? "warn" : "pass",
    "thin-content": p.wordCount === 0 ? "fail"
      : p.wordCount < SEO_LIMITS.thinWordCount ? "warn" : "pass",
    ...(keyword ? {
      "keyword-in-title": p.title && p.title.toLowerCase().includes(keyword.toLowerCase())
        ? "pass" : "warn",
    } : {}),
    _expectedCanonical: expectedCanonical,
  };
}

function parseSitemap(sitemap) {
  if (Array.isArray(sitemap)) {
    return { present: sitemap.length > 0, urls: sitemap.map((u) => str(u, 1000)).filter(Boolean) };
  }
  const raw = typeof sitemap === "string" ? sitemap
    : str(sitemap?.xml ?? sitemap?.content ?? "", 2_000_000);
  if (Array.isArray(sitemap?.urls)) {
    return { present: true, urls: sitemap.urls.map((u) => str(u, 1000)).filter(Boolean) };
  }
  if (!raw.trim()) return { present: false, urls: [] };
  const urls = [...raw.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)]
    .map((m) => decodeEntities(m[1]).trim()).filter(Boolean);
  return { present: true, urls };
}

function parseRobots(robots) {
  const raw = typeof robots === "string" ? robots : str(robots?.content ?? robots?.txt ?? "", 200_000);
  if (!raw.trim()) return { present: false, blocksAll: false, sitemapUrl: null };
  let inStarGroup = false;
  let blocksAll = false;
  let sitemapUrl = null;
  for (const line of raw.split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "").trim();
    const ua = /^user-agent\s*:\s*(.+)$/i.exec(clean);
    if (ua) { inStarGroup = ua[1].trim() === "*"; continue; }
    const dis = /^disallow\s*:\s*(\S*)$/i.exec(clean);
    if (dis && inStarGroup && dis[1] === "/") blocksAll = true;
    const sm = /^sitemap\s*:\s*(\S+)$/i.exec(clean);
    if (sm) sitemapUrl = sm[1];
  }
  return { present: true, blocksAll, sitemapUrl };
}

const ASSET_PATH = /\.(jpe?g|png|gif|webp|svg|avif|ico|css|js|mjs|xml|txt|pdf|zip|mp4|webm|woff2?)$/i;
// Link graph over audited pages. Suggestions are DRAFT-ONLY: they name
// a source page, target page and anchor text copied from the target's
// own H1/title; nothing here edits page content.
export function analyzeInternalLinking(parsed) {
  const paths = parsed.map((p) => p.path);
  const known = new Set(paths);
  const byPath = new Map(parsed.map((p) => [p.path, p]));
  const indegree = new Map(paths.map((path) => [path, 0]));
  const broken = [];
  const brokenFragments = [];
  const weakAnchors = [];
  const seenBroken = new Set();
  for (const page of parsed) {
    for (const link of page.linkDetails || []) {
      if (link.kind !== "internal") continue;
      if (link.weakAnchor && link.path !== page.path) {
        weakAnchors.push({ from: page.path, to: link.path, anchor: link.anchor });
      }
      if (!known.has(link.path)) {
        if (ASSET_PATH.test(link.path) || link.path.startsWith("/assets/")) continue;
        const key = `${page.path}->${link.path}`;
        if (!seenBroken.has(key)) { seenBroken.add(key);
          broken.push({ from: page.path, to: link.path }); }
        continue;
      }
      if (link.path !== page.path) indegree.set(link.path, indegree.get(link.path) + 1);
      if (link.fragment) {
        const target = byPath.get(link.path);
        if (target && !(target.elementIds || []).includes(link.fragment)) {
          brokenFragments.push({ from: page.path, to: link.path, fragment: link.fragment });
        }
      }
    }
  }
  const orphans = paths.filter((path) => path !== "/" && indegree.get(path) === 0);
  // BFS click depth from home over known pages.
  const depth = {};
  if (known.has("/")) {
    depth["/"] = 0;
    const queue = ["/"];
    while (queue.length) {
      const current = queue.shift();
      for (const target of byPath.get(current)?.internalLinks || []) {
        if (known.has(target) && depth[target] === undefined) {
          depth[target] = depth[current] + 1;
          queue.push(target);
        }
      }
    }
  }
  const unreachable = paths.filter((path) => path !== "/" && depth[path] === undefined);
  const deepPages = paths.filter((path) => (depth[path] ?? 0) >= 4);
  // Draft suggestions for orphan / unreachable / deep pages: prefer a
  // same-section source (article -> /articles or its column), then
  // home, then any page sharing title tokens. One per target.
  const suggestions = [];
  const perSource = new Map();
  const targets = [...new Set([...orphans, ...unreachable, ...deepPages])];
  for (const targetPath of targets) {
    const target = byPath.get(targetPath);
    const anchor = str(target.h1Texts?.[0] || target.title, 120);
    if (!anchor) continue;
    const section = targetPath.startsWith("/articles/")
      ? ["/articles", ...paths.filter((x) => x.startsWith("/columns/"))]
      : targetPath.startsWith("/columns/") ? ["/articles"] : [];
    const candidates = [...section, "/", ...paths]
      .filter((src, i, arr) => src !== targetPath && known.has(src)
        && arr.indexOf(src) === i
        && !(byPath.get(src)?.internalLinks || []).includes(targetPath)
        && (perSource.get(src) || 0) < 3);
    const from = candidates[0];
    if (!from) continue;
    perSource.set(from, (perSource.get(from) || 0) + 1);
    suggestions.push({ from, to: targetPath, anchor,
      reason: orphans.includes(targetPath)
        ? `「${targetPath}」是孤儿页，建议在「${from}」正文中以其标题为锚文本链入（草稿建议，未自动插入）。`
        : `「${targetPath}」距首页较深，建议在「${from}」增加直达链接（草稿建议，未自动插入）。` });
    if (suggestions.length >= 20) break;
  }
  return { orphans, unreachable, deepPages, depth,
    indegree: Object.fromEntries(indegree),
    broken: broken.slice(0, 50), brokenFragments: brokenFragments.slice(0, 50),
    weakAnchors: weakAnchors.slice(0, 50), suggestions };
}

export function analyzeHreflang(parsed, { base = null, alternateLocales = [] } = {}) {
  const withAlternates = parsed.filter((p) => p.hreflangAlternates?.length);
  const configured = alternateLocales.length >= 2;
  if (!withAlternates.length && !configured) {
    const langs = [...new Set(parsed.map((p) => p.lang).filter(Boolean))];
    return { status: "pass", issues: [],
      detail: `单语言站点${langs.length ? `（lang="${langs[0]}"）` : ""}，无需 hreflang；如有真实译文站，请先在 SEO 设置中配置双语地址再声明 alternates。` };
  }
  const issues = [];
  let hard = false;
  const byPath = new Map(parsed.map((p) => [p.path, p]));
  if (configured && withAlternates.length < parsed.length) {
    issues.push(`已配置双语地址（${alternateLocales.map((l) => l.lang).join("/")}），但 ${parsed.length - withAlternates.length}/${parsed.length} 页未声明 hreflang alternates`);
  }
  if (!configured && withAlternates.length && withAlternates.length < parsed.length) {
    issues.push(`${parsed.length - withAlternates.length}/${parsed.length} 页未声明 hreflang，与已声明页面不一致`);
  }
  for (const page of withAlternates) {
    const seen = new Set();
    const families = new Set();
    for (const alt of page.hreflangAlternates) {
      const code = alt.hreflang.toLowerCase();
      if (!isValidHreflang(alt.hreflang)) {
        hard = true;
        issues.push(`${page.path} hreflang 代码「${alt.hreflang}」不合法`);
      }
      if (seen.has(code)) {
        hard = true;
        issues.push(`${page.path} hreflang「${alt.hreflang}」重复声明`);
      }
      seen.add(code);
      if (code !== "x-default") families.add(langFamily(code));
      if (!alt.href || !isAbsoluteHttp(alt.href)) {
        hard = true;
        issues.push(`${page.path} hreflang「${alt.hreflang}」href 不是绝对地址`);
      }
    }
    // Self-reference: an alternate in the page's own language family
    // pointing at this page. Without it Google may ignore the set.
    if (page.lang) {
      const configuredHosts = new Set(alternateLocales.map((locale) => {
        try { return new URL(locale.baseUrl).host; } catch { return null; }
      }).filter(Boolean));
      const selfOk = page.hreflangAlternates.some((alt) => {
        if (langFamily(alt.hreflang) !== langFamily(page.lang) || !alt.href) return false;
        try {
          const u = new URL(alt.href);
          // Same path on a wrong host is not a self-reference.
          if (base && u.host !== base.host && !configuredHosts.has(u.host)) return false;
          return stripPrefix(normalizePath(u.pathname), base) === page.path;
        } catch { return false; }
      });
      if (!selfOk) {
        hard = true;
        issues.push(`${page.path} 缺少指向自身的 hreflang 自引用（lang="${page.lang}"）`);
      }
    }
    if (families.size === 1 && !configured) {
      issues.push(`${page.path} 只声明了单一语言 hreflang，未形成 zh/en 互指`);
    }
    if (configured) {
      for (const locale of alternateLocales) {
        if (!families.has(langFamily(locale.lang))) {
          issues.push(`${page.path} 缺少 ${locale.lang} 的 hreflang alternate`);
        }
      }
    }
    // Reciprocity where the target page is in the audited set.
    for (const alt of page.hreflangAlternates) {
      if (!alt.href || !isAbsoluteHttp(alt.href)) continue;
      let targetPath;
      try {
        const u = new URL(alt.href);
        if (base && u.host !== base.host) continue; // other host: unverifiable here
        targetPath = stripPrefix(normalizePath(u.pathname), base);
      } catch { continue; }
      const target = byPath.get(targetPath);
      if (!target || target === page) continue;
      const back = (target.hreflangAlternates || []).some((backAlt) => {
        if (page.lang && langFamily(backAlt.hreflang) !== langFamily(page.lang)) {
          return false;
        }
        try {
          const u = new URL(backAlt.href);
          if (base && u.host !== base.host
            && !alternateLocales.some((locale) => {
              try { return new URL(locale.baseUrl).host === u.host; }
              catch { return false; }
            })) return false;
          return stripPrefix(normalizePath(u.pathname), base) === page.path;
        } catch { return false; }
      });
      if (!back) issues.push(`${page.path} 的 hreflang 指向 ${targetPath}，但对方未回指（reciprocal 缺失）`);
    }
  }
  const unique = [...new Set(issues)];
  return { status: hard ? "fail" : unique.length ? "warn" : "pass",
    issues: unique.slice(0, 20),
    detail: unique.length
      ? `${unique.slice(0, 3).join("；")}${unique.length > 3 ? ` 等 ${unique.length} 处` : ""}。`
      : `全部 ${withAlternates.length} 页 hreflang alternates 合法、含自引用且互指（x-default 为可选，未声明不扣分）。` };
}

// auditSite({ pages:[{path,html}], sitemap, robots, siteUrl, keyword?,
//             keywords? }) -> { score, checks, pages, siteUrl, keyword,
//             summary:{pass,warn,fail,total} }
// `sitemap` accepts XML text, a URL array, or {xml|content|urls};
// `robots` accepts robots.txt text or {content}. `keyword` (or the first
// of `keywords`) enables the keyword-in-title check; without one that
// check honestly reports warn/未配置 instead of guessing a keyword.
export function auditSite(input = {}) {
  const rawPages = Array.isArray(input.pages) ? input.pages : [];
  const siteUrl = str(input.siteUrl, 500) || null;
  const base = siteBase(siteUrl);
  const keywords = normalizeKeywords(input.keywords ?? input.keyword ?? []);
  const keyword = keywords[0] || null;
  const alternateLocales = normalizeAlternateLocales(
    input.alternateLocales ?? input.locales ?? []);

  const parsed = rawPages.map((p) => parsePageSeo(p, siteUrl));
  const statuses = parsed.map((p) => pageStatuses(p, { keyword, base }));

  const pages = parsed.map((p, i) => {
    const { _expectedCanonical, ...checks } = statuses[i];
    const values = Object.values(checks);
    return {
      path: p.path,
      score: values.length
        ? clampScore((values.reduce((a, s) => a + STATUS_SCORE[s], 0) / values.length) * 100)
        : 0,
      title: p.title,
      metaDescription: p.metaDescription,
      h1Count: p.h1Count,
      imagesMissingAlt: p.imagesMissingAlt,
      imagesTotal: p.imagesTotal,
      imagesMissingAltSrcs: p.imagesMissingAltSrcs,
      imagesEmptyAlt: p.imagesEmptyAlt,
      imagesWeakAlt: p.imagesWeakAlt,
      images: p.images,
      h1Texts: p.h1Texts,
      hreflangAlternates: p.hreflangAlternates,
      articlePublishedTime: p.articlePublishedTime,
      articleModifiedTime: p.articleModifiedTime,
      timeDatetime: p.timeDatetime,
      canonical: p.canonical,
      og: p.og,
      structuredData: p.structuredData,
      wordCount: p.wordCount,
      internalLinks: p.internalLinks,
      internalLinkCount: p.internalLinkCount,
      lang: p.lang,
      viewport: p.viewport,
      bytes: p.bytes,
    };
  });

  const byStatus = (id, status) =>
    parsed.filter((_, i) => statuses[i][id] === status).map((p) => p.path);
  const agg = (id) => aggregate(statuses.map((s) => s[id]));
  const n = parsed.length;
  const checks = [];
  const add = (id, label, status, detail, fix) => checks.push({ id, label, status, detail, fix });

  if (!n) {
    add("pages-present", "页面", "fail", "没有可审计的页面（pages 为空）。",
      "先生成并发布至少一个页面，再运行 SEO 审计。");
  }

  // title length + uniqueness
  const noTitle = byStatus("title-length", "fail");
  const badTitleLen = byStatus("title-length", "warn");
  add("title-length", "页面标题长度", n ? agg("title-length") : "fail",
    !n ? "无页面可检查。"
      : noTitle.length ? `${noTitle.length}/${n} 页缺少 <title>${examples(noTitle)}。`
      : badTitleLen.length
        ? `${badTitleLen.length}/${n} 页标题不在 ${SEO_LIMITS.titleMin}–${SEO_LIMITS.titleMax} 字内${examples(badTitleLen)}，搜索结果中可能被截断或信息不足。`
        : `全部 ${n} 页标题长度在 ${SEO_LIMITS.titleMin}–${SEO_LIMITS.titleMax} 字内。`,
    "每页设置唯一标题，控制在 10–60 字，核心词靠前。");

  const titleCounts = new Map();
  for (const p of parsed) if (p.title) titleCounts.set(p.title, (titleCounts.get(p.title) || 0) + 1);
  const dupTitles = [...titleCounts.entries()].filter(([, c]) => c > 1);
  add("title-unique", "页面标题唯一性", !n ? "fail" : dupTitles.length ? "warn" : "pass",
    !n ? "无页面可检查。"
      : dupTitles.length
        ? `${dupTitles.length} 个标题被多页重复使用（如「${dupTitles[0][0].slice(0, 40)}」×${dupTitles[0][1]}）。`
        : "各页标题互不重复。",
    "为重复标题的页面改写为能区分页面内容的唯一标题。");

  const noDesc = byStatus("meta-description", "fail");
  const badDescLen = byStatus("meta-description", "warn");
  const descCounts = new Map();
  for (const p of parsed) if (p.metaDescription) {
    descCounts.set(p.metaDescription, (descCounts.get(p.metaDescription) || 0) + 1);
  }
  const dupDesc = [...descCounts.values()].some((c) => c > 1);
  add("meta-description", "Meta 描述", n ? agg("meta-description") : "fail",
    !n ? "无页面可检查。"
      : noDesc.length ? `${noDesc.length}/${n} 页缺少 meta description${examples(noDesc)}。`
      : badDescLen.length
        ? `${badDescLen.length}/${n} 页描述不在 ${SEO_LIMITS.descriptionMin}–${SEO_LIMITS.descriptionMax} 字内${examples(badDescLen)}。`
        : dupDesc ? "描述长度合格，但存在多页共用同一段描述。"
        : `全部 ${n} 页描述长度在 ${SEO_LIMITS.descriptionMin}–${SEO_LIMITS.descriptionMax} 字内。`,
    "每页写一段 50–160 字的唯一描述，概括本页内容与价值。");
  if (dupDesc && !noDesc.length && !badDescLen.length) {
    checks.at(-1).status = "warn";
  }

  const noH1 = byStatus("h1-single", "fail");
  const multiH1 = byStatus("h1-single", "warn");
  add("h1-single", "H1 唯一性", n ? agg("h1-single") : "fail",
    !n ? "无页面可检查。"
      : noH1.length ? `${noH1.length}/${n} 页没有 H1${examples(noH1)}。`
      : multiH1.length ? `${multiH1.length}/${n} 页有多个 H1${examples(multiH1)}。`
      : `全部 ${n} 页各有且仅有一个 H1。`,
    "每页保留一个概括主题的 H1，其余标题降为 H2/H3。");

  const totalImages = parsed.reduce((a, p) => a + p.imagesTotal, 0);
  const missingAlt = parsed.reduce((a, p) => a + p.imagesMissingAlt, 0);
  const emptyAlt = parsed.reduce((a, p) => a + p.imagesEmptyAlt, 0);
  const weakAlt = parsed.reduce((a, p) => a + p.imagesWeakAlt, 0);
  const weakKinds = [...new Set(parsed.flatMap((p) => p.images
    .flatMap((i) => i.issues)))].filter((x) => !["missing-attr", "empty-alt"].includes(x));
  const ALT_ISSUE_LABEL = { generic: "通用词 alt（如「图片」）",
    "filename-like": "文件名式 alt", "too-long": "alt 过长（>125 字）",
    "duplicate-alt": "不同图片共用同一 alt", "keyword-stuffing": "alt 关键词堆砌" };
  add("image-alt", "图片 Alt 文本", n ? agg("image-alt") : "fail",
    !totalImages ? "页面中没有图片，无需 alt。"
      : missingAlt || weakAlt
        ? [missingAlt ? `${missingAlt}/${totalImages} 张图片没有 alt 属性` : "",
          weakAlt ? `${weakAlt} 张 alt 质量弱（${weakKinds.map((k) => ALT_ISSUE_LABEL[k] || k).join("、")}）` : "",
          emptyAlt ? `${emptyAlt} 张为空 alt（装饰图可保留，内容图请补写）` : ""]
          .filter(Boolean).join("；") + "。"
      : `全部 ${totalImages} 张图片 alt 合格${emptyAlt ? `（含 ${emptyAlt} 张空 alt，按装饰图处理）` : ""}。`,
    "为内容图片补写描述性 alt；纯装饰图片可保留空 alt 并确认；不要用文件名或通用词充数。");

  const badCanonical = parsed.filter((_, i) => statuses[i].canonical !== "pass").map((p) => p.path);
  add("canonical", "Canonical 规范链接", n ? agg("canonical") : "fail",
    !n ? "无页面可检查。"
      : badCanonical.length
        ? `${badCanonical.length}/${n} 页 canonical 缺失、非绝对地址或与本页路径不一致${examples(badCanonical)}。`
        : `全部 ${n} 页 canonical 指向自身绝对地址。`,
    "每页添加指向自身正式 URL 的 <link rel=\"canonical\">。");

  const badOg = parsed.filter((_, i) => statuses[i]["og-tags"] !== "pass").map((p) => p.path);
  const noOgImage = parsed.filter((p) => !p.og.image).length;
  add("og-tags", "Open Graph 分享标签", n ? agg("og-tags") : "fail",
    !n ? "无页面可检查。"
      : badOg.length ? `${badOg.length}/${n} 页缺少 og:title / og:description${examples(badOg)}。`
      : `全部 ${n} 页具备 og:title 与 og:description${noOgImage ? `；${noOgImage} 页未设 og:image，分享时无预览图` : "，且均有 og:image"}。`,
    "补齐 og:title、og:description、og:url、og:type，并尽量提供 og:image。");

  const badLd = byStatus("structured-data", "fail");
  const noLd = byStatus("structured-data", "warn");
  const ldTypes = [...new Set(parsed.flatMap((p) => p.structuredData.types))];
  const ldIssuePages = parsed.filter((p) => p.structuredData.issues.length);
  const ldIssueMsgs = [...new Set(ldIssuePages.flatMap(
    (p) => p.structuredData.issues.map((i) => i.message)))];
  add("structured-data", "结构化数据 (JSON-LD)", n ? agg("structured-data") : "fail",
    !n ? "无页面可检查。"
      : badLd.length ? `${badLd.length}/${n} 页 JSON-LD 无法解析${examples(badLd)}。`
      : noLd.length ? `${noLd.length}/${n} 页没有 JSON-LD 结构化数据${examples(noLd)}。`
      : ldIssuePages.length
        ? `${ldIssuePages.length}/${n} 页 JSON-LD 字段不完整：${ldIssueMsgs.slice(0, 3).join("；")}${examples(ldIssuePages.map((p) => p.path))}。`
      : `全部 ${n} 页 JSON-LD 可解析且关键字段完整${ldTypes.length ? `（类型：${ldTypes.join("、")}）` : ""}。`,
    "首页添加 Organization JSON-LD（name 必填）；字段只填真实资料，缺失就省略不要猜。");

  // Article structured data: only article pages are expected to carry
  // an Article node; a site with no articles passes as not-applicable
  // rather than being pushed to invent one.
  const articlePages = parsed.filter((p) => isArticlePagePath(p.path)
    || (p.og.type || "").toLowerCase() === "article");
  const articleNoLd = articlePages.filter((p) => !p.structuredData.types
    .some((t) => ARTICLE_LD_TYPES.includes(t)));
  const articleBadLd = articlePages.filter((p) => !p.structuredData.valid
    && p.structuredData.present);
  const articleIssuePages = articlePages.filter((p) => p.structuredData.issues
    .some((i) => i.code.startsWith("article-")));
  add("structured-data-article", "文章结构化数据 (Article JSON-LD)",
    !n ? "fail"
      : articleBadLd.length ? "fail"
      : articleNoLd.length || articleIssuePages.length ? "warn" : "pass",
    !n ? "无页面可检查。"
      : !articlePages.length ? "本站暂无文章页，无需 Article JSON-LD。"
      : articleBadLd.length
        ? `${articleBadLd.length}/${articlePages.length} 篇文章 JSON-LD 无法解析${examples(articleBadLd.map((p) => p.path))}。`
      : articleNoLd.length
        ? `${articleNoLd.length}/${articlePages.length} 篇文章缺少 Article JSON-LD${examples(articleNoLd.map((p) => p.path))}，搜索引擎难以识别标题/发布者。`
      : articleIssuePages.length
        ? `${articleIssuePages.length} 篇文章 Article 字段不完整：${[...new Set(articleIssuePages.flatMap((p) => p.structuredData.issues.filter((i) => i.code.startsWith("article-")).map((i) => i.message)))].slice(0, 3).join("；")}。`
      : `全部 ${articlePages.length} 篇文章都有字段完整的 Article JSON-LD。`,
    "为文章页添加 Article JSON-LD：headline 用文章标题，publisher 用公司名，日期只填真实发布日期。");

  // sitemap
  const sitemap = parseSitemap(input.sitemap);
  add("sitemap-present", "Sitemap 存在", sitemap.present && sitemap.urls.length ? "pass" : "fail",
    !sitemap.present ? "未提供 sitemap.xml。"
      : !sitemap.urls.length ? "sitemap.xml 存在但没有任何 <loc> URL。"
      : `sitemap.xml 包含 ${sitemap.urls.length} 个 URL。`,
    "生成 sitemap.xml 并部署到站点根目录。");

  const sitemapPaths = new Set(sitemap.urls.map((u) => stripPrefix(normalizePath(u), base)));
  const missingFromSitemap = parsed.map((p) => p.path).filter((path) => !sitemapPaths.has(path));
  add("sitemap-urls", "Sitemap 覆盖页面",
    !sitemap.present || !sitemap.urls.length ? "warn"
      : missingFromSitemap.length ? (missingFromSitemap.length * 2 >= n ? "fail" : "warn") : "pass",
    !sitemap.present || !sitemap.urls.length ? "无可用 sitemap，无法核对页面覆盖。"
      : missingFromSitemap.length
        ? `${missingFromSitemap.length}/${n} 个页面不在 sitemap 中${examples(missingFromSitemap)}。`
        : `全部 ${n} 个页面都在 sitemap 中。`,
    "把全部正式页面加入 sitemap，移除已下线 URL。");

  const robots = parseRobots(input.robots);
  add("robots", "Robots.txt",
    robots.blocksAll ? "fail" : !robots.present || !robots.sitemapUrl ? "warn" : "pass",
    robots.blocksAll ? "robots.txt 对所有爬虫 Disallow: /，搜索引擎无法抓取本站。"
      : !robots.present ? "未提供 robots.txt。"
      : !robots.sitemapUrl ? "robots.txt 存在但未声明 Sitemap 地址。"
      : `robots.txt 允许抓取并声明了 Sitemap：${robots.sitemapUrl}。`,
    "部署允许抓取的 robots.txt，并在其中声明 Sitemap 完整地址。");

  // internal linking graph: orphans, depth, broken targets, weak
  // anchors, and draft-only link suggestions (never auto-inserted).
  const internalLinking = analyzeInternalLinking(parsed);
  const noOutLinks = byStatus("internal-links", "warn");
  const linkProblems = [
    internalLinking.orphans.length
      ? `${internalLinking.orphans.length} 个页面没有任何站内链接指向（孤儿页）${examples(internalLinking.orphans)}` : "",
    internalLinking.broken.length
      ? `${internalLinking.broken.length} 个站内链接目标不在审计页集中（可能已下线或未纳入审计，如 ${internalLinking.broken.slice(0, 3).map((b) => `${b.from}→${b.to}`).join("、")}）` : "",
    internalLinking.brokenFragments.length
      ? `${internalLinking.brokenFragments.length} 个锚点链接指向不存在的页面内 id（如 ${internalLinking.brokenFragments.slice(0, 3).map((b) => `${b.from}→${b.to}#${b.fragment}`).join("、")}）` : "",
    internalLinking.weakAnchors.length
      ? `${internalLinking.weakAnchors.length} 个站内链接锚文本无描述性（如「点击这里」/空锚）` : "",
    internalLinking.deepPages.length
      ? `${internalLinking.deepPages.length} 个页面距首页点击深度 ≥4${examples(internalLinking.deepPages)}` : "",
    !internalLinking.orphans.length && noOutLinks.length
      ? `${noOutLinks.length}/${n} 页没有指向其他页面的站内链接${examples(noOutLinks)}` : "",
  ].filter(Boolean);
  add("internal-links", "站内链接",
    !n ? "fail" : linkProblems.length ? "warn" : "pass",
    !n ? "无页面可检查。"
      : linkProblems.length ? `${linkProblems.join("；")}。`
      : "各页之间有站内链接互通，无孤儿页、断链与弱锚文本。",
    "在导航/页脚/正文中链接到重要页面（锚文本用目标页标题）；内链建议仅为草稿，确认后仍需人工插入正文。");

  const badHeadingOrder = byStatus("heading-order", "warn");
  add("heading-order", "标题层级顺序", n ? agg("heading-order") : "fail",
    !n ? "无页面可检查。"
      : badHeadingOrder.length
        ? `${badHeadingOrder.length}/${n} 页标题层级跳级或无标题（如 H1 直接跳 H3）${examples(badHeadingOrder)}。`
        : "标题层级逐级递进，无跳级。",
    "按 H1→H2→H3 顺序组织标题，不要跳级。");

  const noLang = byStatus("html-lang", "warn");
  const langs = [...new Set(parsed.map((p) => p.lang).filter(Boolean))];
  add("html-lang", "页面语言 (lang)",
    !n ? "fail" : noLang.length || langs.length > 1 ? "warn" : "pass",
    !n ? "无页面可检查。"
      : noLang.length ? `${noLang.length}/${n} 页 <html> 未声明 lang${examples(noLang)}。`
      : langs.length > 1 ? `各页 lang 不一致：${langs.join("、")}。`
      : `全部页面 lang="${langs[0]}"。`,
    "在 <html> 上声明与内容一致的 lang（如 zh-CN）。");

  // hreflang zh/en: a single-language site honestly needs none —
  // pass as not-applicable instead of inventing a translation URL.
  // Once alternates exist (or alternate locales are configured) the
  // set is validated: codes, absolute hrefs, self-reference,
  // duplicates, and reciprocity within the audited page set.
  const hreflang = analyzeHreflang(parsed, { base, alternateLocales });
  add("hreflang", "多语言 hreflang (zh/en)", !n ? "fail" : hreflang.status,
    !n ? "无页面可检查。" : hreflang.detail,
    "双语站每页声明 zh/en alternates 并互指（含自引用）；单语言站无需添加，不要编造译文地址。");

  const noViewport = byStatus("viewport", "warn");
  add("viewport", "移动端 Viewport", n ? agg("viewport") : "fail",
    !n ? "无页面可检查。"
      : noViewport.length ? `${noViewport.length}/${n} 页缺少 viewport meta${examples(noViewport)}。`
      : `全部 ${n} 页已声明 viewport。`,
    "添加 <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">。");

  const bigPages = parsed.filter((p) => p.bytes > SEO_LIMITS.pageBytesWarn);
  const maxBytes = parsed.reduce((a, p) => Math.max(a, p.bytes), 0);
  add("page-size", "页面体积", n ? agg("page-size") : "fail",
    !n ? "无页面可检查。"
      : bigPages.length
        ? `${bigPages.length}/${n} 页 HTML 超过 ${SEO_LIMITS.pageBytesWarn / 1000}KB（最大 ${(maxBytes / 1000).toFixed(0)}KB）${examples(bigPages.map((p) => p.path))}。`
        : `页面 HTML 体积正常（最大 ${(maxBytes / 1000).toFixed(0)}KB）。`,
    "压缩内联资源、拆分大页面；图片走外链并压缩。");

  const thinPages = parsed.filter((_, i) => statuses[i]["thin-content"] !== "pass");
  add("thin-content", "内容充实度", n ? agg("thin-content") : "fail",
    !n ? "无页面可检查。"
      : thinPages.length
        ? `${thinPages.length}/${n} 页正文少于 ${SEO_LIMITS.thinWordCount} 词${examples(thinPages.map((p) => p.path))}，可能被判定为薄内容。`
        : `全部 ${n} 页正文不少于 ${SEO_LIMITS.thinWordCount} 词。`,
    "补充真实的产品/服务说明文字，避免只有图片和标题。");

  if (keyword) {
    const home = parsed.find((p) => p.path === "/") || parsed[0];
    const inHome = home?.title?.toLowerCase().includes(keyword.toLowerCase());
    const inAny = parsed.some((p) => p.title?.toLowerCase().includes(keyword.toLowerCase()));
    add("keyword-in-title", "核心关键词在标题中",
      inHome ? "pass" : inAny ? "warn" : "warn",
      inHome ? `首页标题包含核心关键词「${keyword}」。`
        : inAny ? `核心关键词「${keyword}」只出现在内页标题，首页标题未包含。`
        : `没有任何页面标题包含核心关键词「${keyword}」。`,
      "把核心关键词自然地放进首页标题靠前位置，不要堆砌。");
  } else {
    add("keyword-in-title", "核心关键词在标题中", "warn",
      "未配置目标关键词，无法核对标题是否包含核心词。",
      "先在 SEO 设置中填写目标关键词，再复查标题。");
  }

  if (base) {
    add("site-url-https", "站点 HTTPS", base.protocol === "https:" ? "pass" : "warn",
      base.protocol === "https:" ? `站点地址为 HTTPS：${siteUrl}。`
        : `站点地址不是 HTTPS：${siteUrl}，搜索引擎与浏览器都会降权/警告。`,
      "为站点启用 HTTPS 并把 canonical/sitemap 统一为 https 地址。");
  }

  const summary = { pass: 0, warn: 0, fail: 0, total: checks.length };
  for (const c of checks) summary[c.status] += 1;
  const score = checks.length
    ? clampScore((checks.reduce((a, c) => a + STATUS_SCORE[c.status], 0) / checks.length) * 100)
    : 0;

  return { score, checks, pages, siteUrl, keyword, keywords, summary,
    internalLinking, alternateLocales };
}

// ---------------------------------------------------------- content check

// contentSeoCheck({ title, body, keyword }) -> { score, keyword, metrics,
//   checks:[{id,label,status,detail,fix}], suggestions:[{id,status,message}] }
// body may be plain text, Markdown or HTML. Suggestions are the warn/fail
// checks flattened to actionable messages; nothing is auto-applied.
export function contentSeoCheck(input = {}) {
  const title = str(input.title, 500);
  const rawBody = typeof input.body === "string" ? input.body : "";
  const keyword = normalizeKeywords(input.keyword ?? [])[0] || null;
  const isHtml = /<[a-z][^>]*>/i.test(rawBody);
  const text = isHtml ? stripToText(rawBody)
    : rawBody.replace(/[#>*`_~[\]()!-]/g, " ").replace(/\s+/g, " ").trim();
  const wordCount = countWords(text);
  const lowerText = text.toLowerCase();
  const lowerTitle = title.toLowerCase();
  const occurrences = keyword
    ? lowerText.split(keyword.toLowerCase()).length - 1 : 0;
  const density = keyword && text.length
    ? (occurrences * keyword.length) / text.length : 0;
  const headingCount = isHtml
    ? (rawBody.match(/<h[2-6]\b/gi) || []).length
    : (rawBody.match(/^#{2,6}\s/gm) || []).length;
  const paragraphCount = rawBody.split(/\n\s*\n/).filter((p) => p.trim()).length;
  const imageCount = isHtml ? (rawBody.match(/<img\b/gi) || []).length
    : (rawBody.match(/!\[[^\]]*\]\([^)]*\)/g) || []).length;
  // Explicit empty alt (decorative) is not missing, same as audit.
  const imagesMissingAlt = isHtml
    ? tagsOf(rawBody, "img").filter((a) => !("alt" in a)).length
    : (rawBody.match(/!\[\s*\]\([^)]*\)/g) || []).length;
  const linkCount = isHtml ? (rawBody.match(/<a\b[^>]*href\s*=/gi) || []).length
    : (rawBody.match(/(?<!!)\[[^\]]+\]\([^)]*\)/g) || []).length;

  const checks = [];
  const add = (id, label, status, detail, fix) => checks.push({ id, label, status, detail, fix });

  add("content-title", "标题",
    !title ? "fail" : title.length < SEO_LIMITS.titleMin || title.length > SEO_LIMITS.titleMax ? "warn" : "pass",
    !title ? "缺少标题。" : `标题 ${title.length} 字。`,
    `标题控制在 ${SEO_LIMITS.titleMin}–${SEO_LIMITS.titleMax} 字。`);

  if (keyword) {
    add("content-keyword-title", "关键词在标题中",
      lowerTitle.includes(keyword.toLowerCase()) ? "pass" : "warn",
      lowerTitle.includes(keyword.toLowerCase())
        ? `标题包含关键词「${keyword}」。` : `标题未包含关键词「${keyword}」。`,
      "把关键词自然放进标题靠前位置。");
    add("content-keyword-lead", "关键词在开头",
      lowerText.slice(0, 150).includes(keyword.toLowerCase()) ? "pass" : "warn",
      lowerText.slice(0, 150).includes(keyword.toLowerCase())
        ? "正文开头 150 字内出现关键词。" : "正文开头 150 字内未出现关键词。",
      "在首段自然提及关键词，帮助搜索引擎判断主题。");
    add("content-keyword-density", "关键词密度",
      occurrences === 0 ? "fail" : density > 0.03 ? "warn" : "pass",
      occurrences === 0 ? `正文未出现关键词「${keyword}」。`
        : `关键词出现 ${occurrences} 次，密度约 ${(density * 100).toFixed(1)}%。`,
      density > 0.03 ? "密度过高，减少重复堆砌，改用同义表达。"
        : "在正文中自然出现数次即可，不要堆砌。");
  } else {
    add("content-keyword", "目标关键词", "warn",
      "未提供目标关键词，无法核对关键词布局。",
      "填写一个目标关键词后再检查。");
  }

  add("content-length", "正文长度",
    wordCount === 0 ? "fail" : wordCount < 300 ? "warn" : "pass",
    `正文约 ${wordCount} 词。`,
    "正文建议至少 300 词，写清产品/服务的真实信息。");
  // Structure checks only apply to long-form content; counting them as
  // passes on a stub would inflate the score.
  if (wordCount >= 300) {
    add("content-headings", "小标题结构",
      headingCount > 0 ? "pass" : "warn",
      headingCount ? `有 ${headingCount} 个小标题。` : "没有 H2/H3 小标题。",
      "用小标题分段，方便阅读与搜索引擎理解结构。");
    add("content-paragraphs", "段落划分",
      paragraphCount >= 3 ? "pass" : "warn",
      `共 ${paragraphCount} 段。`, "长文拆成多个短段落。");
  }
  if (imageCount) {
    add("content-image-alt", "图片 Alt",
      imagesMissingAlt ? "warn" : "pass",
      imagesMissingAlt ? `${imagesMissingAlt}/${imageCount} 张图片缺少 alt。`
        : `全部 ${imageCount} 张图片都有 alt。`,
      "为图片补写描述性 alt。");
  }
  add("content-links", "链接",
    linkCount > 0 ? "pass" : "warn",
    linkCount ? `正文含 ${linkCount} 个链接。` : "正文没有任何链接。",
    "适当链接到站内相关页面（产品/服务页）。");

  const score = checks.length
    ? clampScore((checks.reduce((a, c) => a + STATUS_SCORE[c.status], 0) / checks.length) * 100)
    : 0;
  return {
    score,
    keyword,
    metrics: {
      titleLength: title.length, wordCount, textLength: text.length,
      keywordOccurrences: occurrences,
      keywordDensity: Number(density.toFixed(4)),
      headingCount, paragraphCount, imageCount, imagesMissingAlt, linkCount,
    },
    checks,
    suggestions: checks.filter((c) => c.status !== "pass")
      .map((c) => ({ id: c.id, status: c.status, message: `${c.detail}${c.fix}` })),
  };
}

// ------------------------------------------------------------ fix drafting

function truncateAt(text, max) {
  const s = str(text, 5000);
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const boundary = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("；"),
    cut.lastIndexOf("，"), cut.lastIndexOf(" "), cut.lastIndexOf(". "));
  return (boundary > max * 0.5 ? cut.slice(0, boundary + 1) : cut).trim();
}

// Materials may arrive in several shapes (console project record, intake
// materials, CMS globals). Read defensively; every value used in a draft
// op must trace back to one of these fields or to existing page content.
function materialsOf(project) {
  const p = project && typeof project === "object" ? project : {};
  const m = p.materials && typeof p.materials === "object" ? p.materials : {};
  const seo = p.seo && typeof p.seo === "object" ? p.seo : {};
  const companyName = str(m.companyName ?? m.company ?? m.name ?? p.companyName ?? p.name, 200);
  const description = str(
    m.description ?? m.intro ?? m.introduction ?? m.summary ?? m.about
    ?? p.description ?? seo.description, 2000);
  const keywords = normalizeKeywords(
    seo.keywords ?? m.keywords ?? p.keywords ?? seo.keyword ?? m.keyword ?? []);
  const siteUrl = str(p.siteUrl ?? p.url ?? p.publish?.url
    ?? (p.domain?.domain ? `https://${p.domain.domain}` : ""), 500) || null;
  const locale = str(p.locale ?? m.locale ?? m.language ?? seo.locale, 35) || null;
  const alternateLocales = normalizeAlternateLocales(
    seo.alternateLocales ?? m.alternateLocales ?? p.alternateLocales ?? []);
  return { companyName, description, keywords, keyword: keywords[0] || null,
    siteUrl, locale, alternateLocales };
}

// Alt text mechanically derived from an image filename, only when the
// filename carries meaningful words (not IMG_1234 / hash names). It is a
// draft for customer confirmation, labelled as filename-derived.
function altFromSrc(src) {
  if (!src) return null;
  const file = src.split(/[?#]/)[0].split("/").pop() || "";
  const stem = file.replace(/\.[a-z0-9]+$/i, "");
  if (/^(img|dsc|pxl|screenshot|image|photo|pic|untitled)[-_]?\d*$/i.test(stem)) return null;
  if (/^[a-f0-9]{16,}$/i.test(stem.replace(/[-_]/g, ""))) return null;
  const words = stem.replace(/[-_+]+/g, " ").replace(/\d{4,}/g, " ")
    .replace(/\s+/g, " ").trim();
  if (words.length < 3 || !/[a-zA-Z㐀-鿿]/.test(words)) return null;
  return words.slice(0, 100);
}

// suggestFixes(audit, project) -> [{ type:"seo_fix", field, page, before,
//   after, reason }] draft operations for customer confirmation.
// Deterministic: same audit + same materials => same ops, in stable order.
// Issues with no material-backed fix (thin content, heading order, orphan
// pages, oversized pages) are intentionally NOT drafted — inventing copy
// or structure for them would violate the no-invented-facts rule.
export function suggestFixes(audit, project) {
  const ops = [];
  if (!audit || !Array.isArray(audit.pages)) return ops;
  const mat = materialsOf(project);
  const siteUrl = str(audit.siteUrl, 500) || mat.siteUrl;
  const base = siteBase(siteUrl);
  const keyword = mat.keyword || audit.keyword || null;
  const push = (field, page, before, after, reason) => {
    if (after === null || after === undefined || after === "") return;
    if (JSON.stringify(before ?? null) === JSON.stringify(after)) return;
    ops.push({ type: "seo_fix", field, page, before: before ?? null, after, reason });
  };

  const titleCounts = new Map();
  for (const p of audit.pages) if (p.title) {
    titleCounts.set(p.title, (titleCounts.get(p.title) || 0) + 1);
  }

  for (const page of audit.pages) {
    const path = page.path;

    // title: fill from company name (home) / de-duplicate / add keyword
    if (!page.title && path === "/" && mat.companyName) {
      const after = keyword && !mat.companyName.toLowerCase().includes(keyword.toLowerCase())
        ? truncateAt(`${keyword} - ${mat.companyName}`, SEO_LIMITS.titleMax)
        : mat.companyName;
      push("title", path, null, after,
        "首页缺少标题，使用客户资料中的公司名称（及已配置关键词）拟定，请确认。");
    } else if (page.title && titleCounts.get(page.title) > 1 && mat.companyName
      && !page.title.includes(mat.companyName)) {
      push("title", path, page.title,
        truncateAt(`${page.title} | ${mat.companyName}`, SEO_LIMITS.titleMax),
        "多页标题重复，追加客户资料中的公司名称以区分，请确认。");
    } else if (page.title && path === "/" && keyword
      && !page.title.toLowerCase().includes(keyword.toLowerCase())
      && page.title.length + keyword.length + 3 <= SEO_LIMITS.titleMax) {
      push("title", path, page.title, `${keyword} - ${page.title}`,
        `首页标题未包含已配置的核心关键词「${keyword}」，拟将其置于标题前部，请确认。`);
    }

    // meta description: fill from materials, or truncate an overlong one
    if (!page.metaDescription && mat.description) {
      push("metaDescription", path, null,
        truncateAt(mat.description, SEO_LIMITS.descriptionMax),
        "缺少 meta 描述，使用客户资料中的公司简介拟定，请确认是否适用于本页。");
    } else if (page.metaDescription
      && page.metaDescription.length > SEO_LIMITS.descriptionMax) {
      push("metaDescription", path, page.metaDescription,
        truncateAt(page.metaDescription, SEO_LIMITS.descriptionMax),
        `描述超过 ${SEO_LIMITS.descriptionMax} 字会被搜索结果截断，拟截取前部内容，请确认。`);
    }

    // h1: reuse the page's own title (existing content, not invented)
    if (page.h1Count === 0 && page.title) {
      push("h1", path, null, page.title,
        "页面缺少 H1，拟使用本页现有标题作为 H1，请确认。");
    }

    // canonical / og:url from the known site URL + page path
    const pageUrl = base ? `${base.origin}${base.prefix}${path === "/" ? "/" : path}` : null;
    if (!page.canonical && pageUrl) {
      push("canonical", path, null, pageUrl,
        "缺少 canonical，拟指向本页正式地址。");
    }
    if (!page.og?.title && page.title) {
      push("ogTitle", path, null, page.title,
        "缺少 og:title，拟使用本页现有标题。");
    }
    if (!page.og?.description && page.metaDescription) {
      push("ogDescription", path, null,
        truncateAt(page.metaDescription, SEO_LIMITS.descriptionMax),
        "缺少 og:description，拟使用本页现有 meta 描述。");
    }
    if (!page.og?.url && (page.canonical || pageUrl)) {
      push("ogUrl", path, null, page.canonical || pageUrl,
        "缺少 og:url，拟指向本页正式地址。");
    }
    if (!page.og?.type) {
      const ogType = isArticlePagePath(path) ? "article" : "website";
      push("ogType", path, null, ogType, `缺少 og:type，拟设为 ${ogType}。`);
    }

    // JSON-LD Organization: home page only (repeating it on every
    // page adds no signal), from materials only.
    const ldTypes = page.structuredData?.types || [];
    if (path === "/" && mat.companyName
      && !ldTypes.some((t) => ORG_LD_TYPES.includes(t))) {
      const after = { "@context": "https://schema.org", "@type": "Organization",
        name: mat.companyName };
      if (siteUrl) after.url = siteUrl;
      if (mat.description) after.description = truncateAt(mat.description, SEO_LIMITS.descriptionMax);
      push("structuredData", path, null, after,
        "首页缺少 Organization 结构化数据，拟用客户资料中的公司名称等字段生成，请确认。");
    }

    // Article JSON-LD for article pages: headline from the page's own
    // H1/title, publisher from materials, dates only from explicit
    // article meta / <time datetime> already on the page — a generic
    // updatedAt is never relabelled as the publish date, and an
    // unknown author is omitted rather than invented.
    if ((isArticlePagePath(path) || (page.og?.type || "").toLowerCase() === "article")
      && !ldTypes.some((t) => ARTICLE_LD_TYPES.includes(t))) {
      const headline = str(page.h1Texts?.[0] || page.title, 300);
      if (headline) {
        const after = { "@context": "https://schema.org", "@type": "Article",
          headline };
        if (page.metaDescription) {
          after.description = truncateAt(page.metaDescription, SEO_LIMITS.descriptionMax);
        }
        const published = normalizeLdDate(
          page.articlePublishedTime || page.timeDatetime);
        if (published) after.datePublished = published;
        const modified = normalizeLdDate(page.articleModifiedTime);
        if (modified) after.dateModified = modified;
        if (mat.companyName) {
          after.publisher = { "@type": "Organization", name: mat.companyName };
          if (siteUrl) after.publisher.url = siteUrl;
        }
        if (page.og?.image && isAbsoluteHttp(page.og.image)) after.image = page.og.image;
        const mainEntity = page.canonical && isAbsoluteHttp(page.canonical)
          ? page.canonical : pageUrl;
        if (mainEntity) after.mainEntityOfPage = mainEntity;
        if (page.lang) after.inLanguage = page.lang;
        push("structuredData", path, null, after,
          "文章页缺少 Article JSON-LD，拟用本页标题/描述与客户资料中的公司名称生成（无真实发布日期则不填日期），请确认。");
      }
    }

    // hreflang alternates: only from explicitly configured alternate
    // locales with real base URLs. The current page's own locale maps
    // to its canonical/page URL; other locales map baseUrl + path.
    if (mat.alternateLocales.length >= 2 && base) {
      const desired = mat.alternateLocales.map((locale) => ({
        hreflang: locale.lang,
        href: `${locale.baseUrl}${path === "/" ? "/" : path}`,
      }));
      const current = (page.hreflangAlternates || [])
        .map((a) => ({ hreflang: a.hreflang, href: a.href }));
      if (JSON.stringify(current) !== JSON.stringify(desired)) {
        push("hreflang", path, current.length ? current : null, desired,
          "拟按已配置的双语站地址声明 zh/en hreflang alternates（含自引用），请确认译文地址真实可达。");
      }
    }

    // image alt from meaningful filenames only: missing attr, plus
    // generic/filename-like alt that a filename draft can improve.
    // Explicit empty alt is left alone (decorative judgment is the
    // customer's), and a real descriptive alt is never overwritten.
    const altDraftSrcs = new Map();
    for (const src of page.imagesMissingAltSrcs || []) {
      if (src) altDraftSrcs.set(src, "缺少 alt");
    }
    for (const img of page.images || []) {
      if (img.src && img.issues?.some((x) => ["generic", "filename-like"].includes(x))) {
        altDraftSrcs.set(img.src, `alt「${img.alt}」无描述性`);
      }
    }
    for (const [src, why] of altDraftSrcs) {
      const alt = altFromSrc(src);
      if (alt && alt !== (page.images || []).find((i) => i.src === src)?.alt) {
        push("imageAlt", path, null, alt,
          `图片 ${src} ${why}，拟根据文件名生成 alt 草稿，请确认是否准确。`);
      }
    }

    // lang: project locale, else zh-CN when the page itself is Chinese
    if (!page.lang) {
      const looksChinese = /[㐀-鿿]/.test(
        `${page.title || ""}${page.metaDescription || ""}${mat.companyName}${mat.description}`);
      const lang = mat.locale || (looksChinese ? "zh-CN" : null);
      if (lang) push("lang", path, null, lang, `页面未声明语言，拟设为 ${lang}。`);
    }
    if (!page.viewport) {
      push("viewport", path, null, "width=device-width, initial-scale=1",
        "缺少移动端 viewport，拟添加标准声明。");
    }
  }

  // Internal-linking suggestions are DRAFT-ONLY ops: confirming one
  // records it in the to-edit list; it never inserts a link into
  // page content or the published HTML automatically.
  for (const suggestion of audit.internalLinking?.suggestions || []) {
    push("internalLink", suggestion.from, null,
      { from: suggestion.from, to: suggestion.to, anchor: suggestion.anchor },
      `${suggestion.reason}确认后仅记入待编辑清单，不会自动插入正文。`);
  }

  // site-level: sitemap / robots from the audited page list
  const checkStatus = (id) => audit.checks?.find((c) => c.id === id)?.status;
  if (checkStatus("sitemap-present") === "fail" && audit.pages.length) {
    const urls = audit.pages.map((p) => (base
      ? `${base.origin}${base.prefix}${p.path === "/" ? "/" : p.path}` : p.path));
    push("sitemap", null, null, urls,
      "缺少 sitemap.xml，拟按现有页面清单生成，请确认页面清单完整。");
  } else if (checkStatus("sitemap-urls") === "warn"
    || checkStatus("sitemap-urls") === "fail") {
    // Only draft when we can name the full desired URL list.
    if (base && audit.pages.length) {
      push("sitemap", null, null,
        audit.pages.map((p) => `${base.origin}${base.prefix}${p.path === "/" ? "/" : p.path}`),
        "sitemap 未覆盖全部页面，拟按现有页面清单重新生成，请确认。");
    }
  }
  if (checkStatus("robots") === "fail") {
    push("robots", null, null,
      `User-agent: *\nAllow: /\n${base ? `Sitemap: ${base.origin}${base.prefix}/sitemap.xml\n` : ""}`,
      "robots.txt 当前禁止全部抓取，拟改为允许抓取并声明 Sitemap——此修改影响搜索引擎收录，请务必确认。");
  } else if (checkStatus("robots") === "warn" && base) {
    push("robots", null, null,
      `User-agent: *\nAllow: /\nSitemap: ${base.origin}${base.prefix}/sitemap.xml\n`,
      "robots.txt 缺失或未声明 Sitemap，拟生成标准版本，请确认。");
  }

  // stable order + de-dupe identical ops
  const seen = new Set();
  return ops.filter((op) => {
    const key = JSON.stringify([op.field, op.page, op.after]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 100);
}

// ------------------------------------------------------- keyword tracking

// normalizeKeywords(input): accepts an array, or a string split on
// commas / Chinese commas / semicolons / newlines / pipes. Trims, drops
// empties and overlong entries, de-dupes case-insensitively, caps count.
export function normalizeKeywords(input) {
  const raw = Array.isArray(input) ? input
    : typeof input === "string" ? input.split(/[,，;；\n\r|]+/)
    : input == null ? [] : [input];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const kw = str(item, SEO_LIMITS.maxKeywordLength + 1).replace(/\s+/g, " ");
    if (!kw || kw.length > SEO_LIMITS.maxKeywordLength) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kw);
    if (out.length >= SEO_LIMITS.maxKeywords) break;
  }
  return out;
}

// Reserved Google Search Console provider. Env contract:
//   GOOGLE_SEARCH_CONSOLE_SITE_URL        e.g. https://example.com/ or sc-domain:example.com
//   GOOGLE_SEARCH_CONSOLE_CLIENT_EMAIL    service-account email
//   GOOGLE_SEARCH_CONSOLE_PRIVATE_KEY     service-account PEM (never echoed)
//   — or GOOGLE_SEARCH_CONSOLE_CREDENTIALS_JSON instead of email+key —
//   GOOGLE_SEARCH_CONSOLE_KEYWORDS        optional tracked keywords
// Until a real Search Console API client is wired, status stays
// "not_connected" even when env is present (configured:true then), and
// rankings/performance return null fields — never fabricated numbers.
export function createKeywordProvider(env = {}) {
  const e = env && typeof env === "object" ? env : {};
  const siteUrl = str(e.GOOGLE_SEARCH_CONSOLE_SITE_URL, 500) || null;
  const hasCredentials = Boolean(
    str(e.GOOGLE_SEARCH_CONSOLE_CREDENTIALS_JSON, 100)
    || (str(e.GOOGLE_SEARCH_CONSOLE_CLIENT_EMAIL, 200)
      && str(e.GOOGLE_SEARCH_CONSOLE_PRIVATE_KEY, 100)));
  const missing = [];
  if (!siteUrl) missing.push("GOOGLE_SEARCH_CONSOLE_SITE_URL");
  if (!hasCredentials) {
    missing.push("GOOGLE_SEARCH_CONSOLE_CLIENT_EMAIL",
      "GOOGLE_SEARCH_CONSOLE_PRIVATE_KEY");
  }
  const configured = missing.length === 0;
  const keywords = normalizeKeywords(
    e.GOOGLE_SEARCH_CONSOLE_KEYWORDS ?? e.SEO_KEYWORDS ?? []);
  const note = configured
    ? "Search Console 环境变量已配置，但 API 客户端尚未接入，暂无真实排名/点击数据，不做估算。"
    : "未接入 Google Search Console，本报告不包含排名/点击数据，不做估算。";

  const notConnected = (extra) => ({
    status: "not_connected", provider: "google_search_console",
    configured, missing: [...missing], siteUrl, note, ...extra,
  });

  return {
    provider: "google_search_console",
    status: "not_connected",
    configured,
    missing,
    siteUrl,
    keywords,
    note,
    normalizeKeywords,
    // Tracked-keyword config view for the console settings page.
    config() {
      return { provider: "google_search_console", status: "not_connected",
        configured, missing: [...missing], siteUrl, keywords: [...keywords] };
    },
    async getRankings(requested) {
      const list = normalizeKeywords(requested ?? keywords);
      return notConnected({
        rankings: list.map((keyword) => ({
          keyword, position: null, clicks: null, impressions: null, ctr: null,
        })),
      });
    },
    async getSearchPerformance() {
      return notConnected({ clicks: null, impressions: null, ctr: null, position: null });
    },
  };
}

// ---------------------------------------------------------- monthly report

function normalizeMonth(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(str(month, 7));
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[1]}-${m[2]}` : null;
}

// seoReportSection(audit, month): the `seo` section for monthlyReport().
// Mirrors the GEO section's honesty: no audit => not_available with null
// score; keyword data stays not_connected until Search Console is wired.
export function seoReportSection(audit, month) {
  const m = normalizeMonth(month);
  const keywordTracking = {
    status: "not_connected",
    note: "未接入 Google Search Console，本报告不包含关键词排名/点击数据，不做估算。",
  };
  if (!audit || !Array.isArray(audit.checks)) {
    return {
      format: "siteatlas-seo-report-section-v1",
      month: m,
      status: "not_available",
      score: null,
      summary: "本月未运行 SEO 审计，无 SEO 数据。",
      checks: null,
      topIssues: [],
      pages: null,
      keywordTracking,
    };
  }
  const counts = { pass: 0, warn: 0, fail: 0, total: audit.checks.length };
  for (const c of audit.checks) if (counts[c.status] !== undefined) counts[c.status] += 1;
  const rank = { fail: 0, warn: 1, pass: 2 };
  const topIssues = audit.checks
    .filter((c) => c.status !== "pass")
    .sort((a, b) => rank[a.status] - rank[b.status])
    .slice(0, 5)
    .map((c) => ({ id: c.id, label: c.label, status: c.status, detail: c.detail, fix: c.fix }));
  const pageScores = (audit.pages || []).map((p) => ({ path: p.path, score: p.score }));
  const averageScore = pageScores.length
    ? clampScore(pageScores.reduce((a, p) => a + (p.score || 0), 0) / pageScores.length)
    : null;
  return {
    format: "siteatlas-seo-report-section-v1",
    month: m,
    status: "ok",
    score: Number.isFinite(audit.score) ? audit.score : null,
    summary: `SEO 健康分 ${audit.score}/100：${counts.pass} 项通过、${counts.warn} 项待优化、${counts.fail} 项需修复（共审计 ${pageScores.length} 页）。`,
    checks: counts,
    topIssues,
    pages: {
      total: pageScores.length,
      averageScore,
      weakest: [...pageScores].sort((a, b) => (a.score || 0) - (b.score || 0)).slice(0, 3),
    },
    keyword: audit.keyword || null,
    keywordTracking,
  };
}
