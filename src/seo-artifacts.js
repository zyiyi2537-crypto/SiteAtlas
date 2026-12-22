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
