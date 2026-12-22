// Article detail + column routes for generated customer sites
// (burn6 article-routes).
//
// One route table drives rendering (delivery-service), file writing /
// serving / sitemap / canonical (console), and QA, so the surfaces
// cannot drift apart. Input is the front-read projection from
// src/payload-collections.js buildFrontCollections — articles there
// are already status==="published" only and columns visible only.
// This module still re-checks defensively: any doc carrying a status
// other than "published" (or a column with visible===false) is
// dropped, so a caller handing over raw CMS cannot leak drafts by
// forgetting the projection.
//
// Public URL form is extensionless, matching the generated nav
// (./about, ./articles/<slug>); the physical file keeps .html
// (articles/<slug>.html). Canonical and sitemap therefore write the
// extensionless path, and the console serves both forms with the
// canonical pointing at the extensionless one.
//
// Slug allocation (astra design review 2026-12-22):
//   - explicit valid slugs are reserved first, so a derived fallback
//     can never steal a slug the customer actually chose;
//   - missing/invalid (incl. Chinese) slugs derive deterministically
//     from the doc id (art_xxx -> art-xxx), never from list order and
//     never by transliteration; an id with no usable ASCII falls back
//     to a stable hash of id+title/name;
//   - collisions and reserved names get -2/-3 suffixes within their
//     own namespace (articles and columns are separate namespaces,
//     so an article and a column may share a slug);
//   - renaming an explicit slug changes the URL: the old URL leaves
//     the sitemap on the next publish and 404s (no alias history is
//     kept for CMS slugs yet — documented in
//     docs/article-routes-2026-12-22.md).

export const ROUTE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG = 80;
const RESERVED = new Set([
  "index", "con", "prn", "aux", "nul",
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`),
]);

export function isRouteSlug(value) {
  return typeof value === "string"
    && value.length <= MAX_SLUG
    && ROUTE_SLUG_RE.test(value)
    && !RESERVED.has(value);
}

function hashSlug(prefix, seed) {
  // FNV-1a: stable across runs/processes, no order dependence.
  let h = 0x811c9dc5;
  const text = String(seed || "");
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${prefix}-${h.toString(36)}`;
}

function derivedSlug(prefix, doc) {
  const fromId = String(doc?.id || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
  if (isRouteSlug(fromId)) return fromId;
  return hashSlug(prefix, `${doc?.id || ""}\n${doc?.title || doc?.name || ""}`);
}

// Allocate route slugs for one namespace. Explicit valid slugs first
// (first doc wins a duplicate; later duplicates are suffixed, never
// silently merged), then derived fallbacks.
function allocate(docs, prefix) {
  const taken = new Set();
  const claim = (base) => {
    let candidate = base.slice(0, MAX_SLUG).replace(/-+$/g, "");
    if (!isRouteSlug(candidate)) candidate = hashSlug(prefix, base);
    if (!taken.has(candidate)) { taken.add(candidate); return candidate; }
    for (let n = 2; ; n += 1) {
      const suffix = `-${n}`;
      const next = `${candidate.slice(0, MAX_SLUG - suffix.length).replace(/-+$/g, "")}${suffix}`;
      if (!taken.has(next)) { taken.add(next); return next; }
    }
  };
  const assigned = new Array(docs.length).fill("");
  docs.forEach((doc, i) => {
    const explicit = String(doc?.slug || "").trim().toLowerCase();
    if (isRouteSlug(explicit) && !taken.has(explicit)) {
      taken.add(explicit);
      assigned[i] = explicit;
    }
  });
  docs.forEach((doc, i) => {
    if (assigned[i]) return;
    const explicit = String(doc?.slug || "").trim().toLowerCase();
    assigned[i] = claim(isRouteSlug(explicit) ? explicit : derivedSlug(prefix, doc));
  });
  return assigned;
}

const timeOf = (value) => {
  const ms = Date.parse(String(value || ""));
  return Number.isFinite(ms) ? ms : 0;
};

// buildArticleRoutes(front) -> {
//   articles: [{...doc, routeSlug, path, file, columnRouteSlug,
//               columnPath, lastmod}],
//   columns:  [{...doc, routeSlug, path, file, articleCount}],
//   index:    {path: "/articles", file: "articles.html"} | null,
// }
// Articles sort newest-first by updatedAt (stable for ties / missing
// dates). Columns with no published article get no route: an empty
// column page would be a thin page in the sitemap, and "visible" in
// the CMS means "may label published articles", not "publish an
// empty page" (the console/docs state this; home chips for such
// columns render unlinked).
export function buildArticleRoutes(front) {
  const articlesIn = (Array.isArray(front?.articles) ? front.articles : [])
    .filter((a) => a && typeof a === "object" && a.title
      && (a.status === undefined || a.status === "published"));
  const columnsIn = (Array.isArray(front?.columns) ? front.columns : [])
    .filter((c) => c && typeof c === "object" && c.name && c.visible !== false);

  const articleSlugs = allocate(articlesIn, "a");
  const articles = articlesIn.map((doc, i) => ({
    ...doc,
    routeSlug: articleSlugs[i],
    path: `/articles/${articleSlugs[i]}`,
    file: `articles/${articleSlugs[i]}.html`,
    columnRouteSlug: "",
    columnPath: "",
    lastmod: timeOf(doc.updatedAt) ? new Date(timeOf(doc.updatedAt)).toISOString() : "",
    // Position in the front projection, so callers can trace this
    // article back to its evidence records after sorting.
    frontIndex: i,
  })).sort((a, b) => (timeOf(b.updatedAt) - timeOf(a.updatedAt)) || (a.frontIndex - b.frontIndex));

  const usedColumnIds = new Set(articles.map((a) => a.columnId).filter(Boolean));
  const routedColumns = columnsIn.filter((c) => c.id && usedColumnIds.has(c.id));
  const columnSlugs = allocate(routedColumns, "c");
  const columns = routedColumns.map((doc, i) => ({
    ...doc,
    routeSlug: columnSlugs[i],
    path: `/columns/${columnSlugs[i]}`,
    file: `columns/${columnSlugs[i]}.html`,
    articleCount: articles.filter((a) => a.columnId === doc.id).length,
  }));
  const columnById = new Map(columns.map((c) => [c.id, c]));
  for (const article of articles) {
    const column = columnById.get(article.columnId);
    if (column) {
      article.columnRouteSlug = column.routeSlug;
      article.columnPath = column.path;
    }
  }

  return {
    articles,
    columns,
    index: articles.length ? { path: "/articles", file: "articles.html" } : null,
  };
}

// Extra generated files (beyond the 5 core pages) are whitelisted by
// shape before the console writes/copies/serves them: no traversal,
// no arbitrary nested paths, whatever the pipeline returned.
// Burn7 i18n: the secondary language version lives under en/ or zh/
// (core pages + article/column routes mirrored). Primary core files
// (index.html, about.html, ...) are NOT extra pages and stay
// unlisted here, so an extraPages entry can never overwrite them.
export const EXTRA_PAGE_FILE_RE =
  /^(?:(?:en|zh)\/(?:index|about|products|factory-quality|contact|articles)\.html|articles\.html|(?:(?:en|zh)\/)?(?:articles|columns)\/[a-z0-9]+(?:-[a-z0-9]+)*\.html)$/;
export function isSafeExtraPageFile(file) {
  return typeof file === "string" && EXTRA_PAGE_FILE_RE.test(file);
}

// Physical file -> public extensionless path (canonical/sitemap form).
export function publicPathForFile(file) {
  const clean = String(file || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (clean === "index.html" || clean === "") return "/";
  if (clean === "en/index.html") return "/en";
  if (clean === "zh/index.html") return "/zh";
  return `/${clean.replace(/\.html?$/i, "")}`;
}
