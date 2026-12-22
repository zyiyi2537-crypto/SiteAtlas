// SEO artifacts for generated customer sites: sitemap.xml + robots.txt.
// Gap review 2026-12-18: published sites returned 404 for sitemap.xml and
// carried no canonical/OG. Pure functions; the console publish path
// (writeSeoArtifacts) scans the actual published files — core pages
// plus article/column routes — and feeds them here, so the sitemap
// can never list a page that does not exist (or miss one that does).
// Entries are path strings or {path, lastmod}; lastmod is emitted
// only when it parses as a real date (article updatedAt).
export function sitemapXml(baseUrl, paths = ["/"]) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const seen = new Set();
  const urls = [];
  for (const entry of paths) {
    const p = typeof entry === "string" ? entry : String(entry?.path || "/");
    const path = p.startsWith("/") ? p : `/${p}`;
    if (seen.has(path)) continue;
    seen.add(path);
    const loc = `${base}${path}`.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const lastmodMs = Date.parse(String(entry?.lastmod || ""));
    const lastmod = Number.isFinite(lastmodMs)
      ? `<lastmod>${new Date(lastmodMs).toISOString()}</lastmod>` : "";
    urls.push(`  <url><loc>${loc}</loc>${lastmod}</url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}
export function robotsTxt(baseUrl) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  return `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`;
}
export function seoMetaTags({ title, description, url, type = "website" }) {
  const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return [
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:type" content="${type === "article" ? "article" : "website"}">`,
  ].join("\n");
}

// Apply customer-confirmed draft SEO meta (project.seo.pageMeta, from
// the SEO tab's preview -> confirm flow) to one rendered page. Only
// ever called on the publish staging copy, after every publish gate
// has passed — never on the live directory or the generated preview.
export function applySeoMetaToHtml(html, meta, pageUrl) {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  if (!meta || typeof meta !== "object") return html;
  let out = html;
  const insertHead = (tag) => {
    out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, `${tag}\n</head>`) : `${tag}\n${out}`;
  };
  const setMeta = (attr, name, value) => {
    if (!value) return;
    const tag = `<meta ${attr}="${name}" content="${esc(value)}">`;
    const re = new RegExp(`<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${name.replace(/[:]/g, "\\:")}["'][^>]*>`, "i");
    if (re.test(out)) out = out.replace(re, tag);
    else insertHead(tag);
  };
  if (meta.title) {
    const tag = `<title>${esc(meta.title)}</title>`;
    if (/<title\b[^>]*>[\s\S]*?<\/title\s*>/i.test(out)) {
      out = out.replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/i, tag);
    } else insertHead(tag);
  }
  setMeta("name", "description", meta.metaDescription);
  setMeta("name", "viewport", meta.viewport);
  setMeta("property", "og:title", meta.ogTitle);
  setMeta("property", "og:description", meta.ogDescription);
  // Canonical / og:url are structural: always recomputed from the
  // current publish base so a slug change can never publish stale URLs.
  if (meta.canonical || meta.ogUrl) {
    const tag = `<link rel="canonical" href="${esc(pageUrl)}">`;
    const re = /<link\b[^>]*\brel\s*=\s*["'][^"']*\bcanonical\b[^"']*["'][^>]*>/i;
    if (re.test(out)) out = out.replace(re, tag);
    else insertHead(tag);
    setMeta("property", "og:url", pageUrl);
  }
  setMeta("property", "og:type", meta.ogType);
  // JSON-LD draft nodes merge with what the page already carries:
  // a node whose @type already exists on the page is not duplicated,
  // but a missing type (e.g. Article next to an existing
  // Organization) is added. Existing customer JSON-LD is never
  // overwritten. "<" is unicode-escaped so a headline can never
  // break out of the script element.
  const ldNodes = (Array.isArray(meta.structuredData)
    ? meta.structuredData : meta.structuredData ? [meta.structuredData] : [])
    .filter((node) => node && typeof node === "object" && node["@type"]);
  if (ldNodes.length) {
    const existingTypes = new Set();
    for (const block of out.matchAll(
      /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
      try {
        const collect = (node) => {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node)) return node.forEach(collect);
          const t = node["@type"];
          (Array.isArray(t) ? t : [t]).forEach((x) => {
            if (typeof x === "string") existingTypes.add(x);
          });
          if (Array.isArray(node["@graph"])) node["@graph"].forEach(collect);
        };
        collect(JSON.parse(block[1]));
      } catch { /* unparseable existing LD: leave it, still add ours */ }
    }
    for (const node of ldNodes) {
      if (existingTypes.has(node["@type"])) continue;
      const json = JSON.stringify(node).replace(/</g, "\\u003c");
      insertHead(`<script type="application/ld+json">${json}</script>`);
      existingTypes.add(node["@type"]);
    }
  }
  // hreflang alternates from the confirmed draft replace any existing
  // alternate links wholesale (one authoritative set per page).
  const hreflang = (Array.isArray(meta.hreflang) ? meta.hreflang : [])
    .filter((a) => a && (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(a.hreflang || "")
      || a.hreflang === "x-default"))
    .filter((a) => /^https?:\/\//i.test(a.href || ""));
  if (hreflang.length) {
    out = out.replace(/<link\b[^>]*\brel\s*=\s*["'][^"']*\balternate\b[^"']*["'][^>]*\bhreflang\s*=\s*["'][^"']*["'][^>]*>\s*/gi, "");
    out = out.replace(/<link\b[^>]*\bhreflang\s*=\s*["'][^"']*["'][^>]*\brel\s*=\s*["'][^"']*\balternate\b[^"']*["'][^>]*>\s*/gi, "");
    insertHead(hreflang.map((a) =>
      `<link rel="alternate" hreflang="${esc(a.hreflang)}" href="${esc(a.href)}">`).join("\n"));
  }
  if (meta.lang) {
    out = out.replace(/<html\b([^>]*)>/i, (m, attrs) => (/\blang\s*=/i.test(attrs)
      ? `<html${attrs.replace(/\blang\s*=\s*(["'])[^"']*\1/i, `lang="${esc(meta.lang)}"`)}>`
      : `<html lang="${esc(meta.lang)}"${attrs}>`));
  }
  if (meta.h1 && !/<h1\b/i.test(out)) {
    out = /<body\b[^>]*>/i.test(out)
      ? out.replace(/<body\b[^>]*>/i, (m) => `${m}\n<h1>${esc(meta.h1)}</h1>`)
      : `<h1>${esc(meta.h1)}</h1>\n${out}`;
  }
  for (const entry of Array.isArray(meta.imageAlts) ? meta.imageAlts : []) {
    const baseName = String(entry.src || "").split(/[?#]/)[0].split("/").pop();
    if (!baseName || !entry.alt) continue;
    out = out.replace(/<img\b[^>]*>/gi, (tag) => {
      const src = (tag.match(/\bsrc\s*=\s*["']([^"']*)["']/i) || [])[1] || "";
      if (src.split(/[?#]/)[0].split("/").pop() !== baseName) return tag;
      if (/\balt\s*=\s*["'][^"']+["']/i.test(tag)) return tag; // keep real alt
      if (/\balt\s*=/i.test(tag)) {
        return tag.replace(/\balt\s*=\s*(["'])[^"']*\1/i, `alt="${esc(entry.alt)}"`);
      }
      return tag.replace(/<img\b/i, `<img alt="${esc(entry.alt)}"`);
    });
  }
  return out;
}
