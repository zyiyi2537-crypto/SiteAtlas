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

function classifyHref(href, base) {
  const raw = str(href, 1000);
  if (!raw || raw.startsWith("#") || /^(mailto|tel|sms|javascript|data):/i.test(raw)) return null;
  if (/^https?:\/\//i.test(raw) || raw.startsWith("//")) {
    try {
      const u = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
      if (!base || u.host !== base.host) return { kind: "external", href: raw };
      return { kind: "internal", href: raw, path: stripPrefix(normalizePath(u.pathname), base) };
    } catch { return null; }
  }
  return { kind: "internal", href: raw, path: normalizePath(raw) };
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

  const canonicalTag = tagsOf(html, "link")
    .find((a) => (a.rel || "").toLowerCase().split(/\s+/).includes("canonical"));
  const canonical = canonicalTag ? str(canonicalTag.href, 1000) || null : null;

  const htmlTag = /<html\b[^>]*>/i.exec(html);
  const lang = htmlTag ? str(parseAttrs(htmlTag[0]).lang, 35) || null : null;

  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)]
    .map((m) => ({ level: Number(m[1]), text: stripToText(m[2]) }));
  const h1Texts = headings.filter((h) => h.level === 1).map((h) => h.text);

  const images = tagsOf(html, "img");
  const missingAlt = images.filter((a) => !str(a.alt, 500));
  const imagesMissingAltSrcs = missingAlt.map((a) => str(a.src, 1000) || null);

  const links = tagsOf(html, "a").map((a) => classifyHref(a.href, base)).filter(Boolean);
  const internalLinks = [...new Set(links.filter((l) => l.kind === "internal").map((l) => l.path))];
  const externalLinkCount = links.filter((l) => l.kind === "external").length;

  const ldBlocks = [...html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi,
  )].map((m) => m[1].trim());
  const ldTypes = [];
  let ldValid = ldBlocks.length > 0;
  for (const block of ldBlocks) {
    try {
      const parsed = JSON.parse(block);
      for (const node of Array.isArray(parsed) ? parsed : [parsed]) {
        const t = node && typeof node === "object" ? node["@type"] : null;
        if (typeof t === "string") ldTypes.push(t);
        else if (Array.isArray(t)) ldTypes.push(...t.filter((x) => typeof x === "string"));
        if (Array.isArray(node?.["@graph"])) {
          for (const g of node["@graph"]) if (typeof g?.["@type"] === "string") ldTypes.push(g["@type"]);
        }
      }
    } catch { ldValid = false; }
  }

  const text = stripToText(html.replace(/<head\b[\s\S]*?<\/head\s*>/i, " "));
  return {
    path,
    title,
    metaDescription,
    h1Count: h1Texts.length,
    h1Texts,
    headings,
    imagesTotal: images.length,
    imagesMissingAlt: missingAlt.length,
    imagesMissingAltSrcs,
    canonical,
    og,
    structuredData: {
      present: ldBlocks.length > 0,
      count: ldBlocks.length,
      types: [...new Set(ldTypes)],
      valid: ldBlocks.length > 0 && ldValid,
    },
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
    "image-alt": p.imagesMissingAlt === 0 ? "pass"
      : p.imagesTotal && p.imagesMissingAlt * 2 >= p.imagesTotal ? "fail" : "warn",
    canonical: !p.canonical ? "warn"
      : !/^https?:\/\//i.test(p.canonical) ? "warn"
      : canonicalPath !== p.path ? "warn" : "pass",
    "og-tags": p.og.title && p.og.description ? "pass"
      : p.og.title || p.og.description ? "warn" : "fail",
    "structured-data": !p.structuredData.present ? "warn"
      : !p.structuredData.valid ? "fail" : "pass",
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
  add("image-alt", "图片 Alt 文本", n ? agg("image-alt") : "fail",
    !totalImages ? "页面中没有图片，无需 alt。"
      : missingAlt ? `${missingAlt}/${totalImages} 张图片缺少 alt 文本。`
      : `全部 ${totalImages} 张图片都有 alt 文本。`,
    "为内容图片补写描述性 alt；纯装饰图片可保留空 alt 并确认。");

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
  add("structured-data", "结构化数据 (JSON-LD)", n ? agg("structured-data") : "fail",
    !n ? "无页面可检查。"
      : badLd.length ? `${badLd.length}/${n} 页 JSON-LD 无法解析${examples(badLd)}。`
      : noLd.length ? `${noLd.length}/${n} 页没有 JSON-LD 结构化数据${examples(noLd)}。`
      : `全部 ${n} 页 JSON-LD 可解析${ldTypes.length ? `（类型：${ldTypes.join("、")}）` : ""}。`,
    "至少在首页添加 Organization 类型的 JSON-LD，字段只填真实资料。");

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

  // internal links + orphans
  const linkedTargets = new Set(parsed.flatMap((p) => p.internalLinks));
  const orphans = parsed.map((p) => p.path)
    .filter((path) => path !== "/" && !linkedTargets.has(path));
  const noOutLinks = byStatus("internal-links", "warn");
  add("internal-links", "站内链接",
    !n ? "fail" : orphans.length || noOutLinks.length ? "warn" : "pass",
    !n ? "无页面可检查。"
      : orphans.length
        ? `${orphans.length} 个页面没有任何站内链接指向（孤儿页）${examples(orphans)}。`
      : noOutLinks.length
        ? `${noOutLinks.length}/${n} 页没有指向其他页面的站内链接${examples(noOutLinks)}。`
      : "各页之间有站内链接互通，无孤儿页。",
    "在导航/页脚/正文中链接到重要页面，避免孤儿页。");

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

  return { score, checks, pages, siteUrl, keyword, keywords, summary };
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
  const imagesMissingAlt = isHtml
    ? tagsOf(rawBody, "img").filter((a) => !str(a.alt, 500)).length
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
  return { companyName, description, keywords, keyword: keywords[0] || null, siteUrl, locale };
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
      push("ogType", path, null, "website", "缺少 og:type，拟设为 website。");
    }

    // JSON-LD Organization from materials only (name/url/description)
    if (!page.structuredData?.present && mat.companyName) {
      const after = { "@context": "https://schema.org", "@type": "Organization",
        name: mat.companyName };
      if (siteUrl) after.url = siteUrl;
      if (mat.description) after.description = truncateAt(mat.description, SEO_LIMITS.descriptionMax);
      push("structuredData", path, null, after,
        "缺少结构化数据，拟用客户资料中的公司名称等字段生成 Organization JSON-LD，请确认。");
    }

    // image alt from meaningful filenames only
    for (const src of page.imagesMissingAltSrcs || []) {
      const alt = altFromSrc(src);
      if (alt) {
        push("imageAlt", path, null, alt,
          `图片 ${src} 缺少 alt，拟根据文件名生成草稿，请确认是否准确。`);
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
