// Payload collections front-read wiring (burn5 payload-caps).
//
// Shared Payload is NOT deployed (1.8 GiB host; see console/server.mjs
// CMS bridge note). Until it is, project.cms on the shared console
// service is the draft-side source of truth and the generated static
// front is the reader. This module is the one place that defines:
//
//   1. the canonical collection names shared by the console CMS, the
//      Payload schema plan and the Payload sandbox adapter (they had
//      drifted into three vocabularies: articles/columns/tags vs
//      posts/categories vs pages/products/cases/forms);
//   2. the front-read projection: exactly which CMS docs may reach a
//      visitor-facing page, with tenant scope stamped on every doc;
//   3. tenant-scope guards for reads (filter, fail-closed) and
//      writes (throw) so a shared-Payload sync later cannot mix
//      tenants by forgetting a where-clause.
//
// Front-read rules (publish-intent only; the whole site still needs
// customer confirm + publish before anything here goes live):
//   - articles: status === "published" only. Draft AND scheduled are
//     excluded — scheduled is draft-side intent with no timer, and
//     delivery previously leaked scheduled articles to the front by
//     filtering only `status !== "draft"`.
//   - columns / links / banners: visible !== false, sort order kept.
//   - tags: all (they only label published articles on the front).
//   - asset references (article cover, banner image, favicon)
//     resolve only to this project's own public assets with a plain
//     file name; internal or foreign asset ids resolve to null.
//   - settings pass through whole (seoKeywords, favicon,
//     contactVisibility included — previously dropped in normalize).
//   - agentConfig never reaches the front.

import { PolicyError } from "./core.js";

// Console CMS collection -> Payload collection. Same names on
// purpose: the CMS shapes were kept Payload-shaped so sync is 1:1;
// renaming articles->posts would be churn with no reader benefit.
export const CMS_TO_PAYLOAD_COLLECTIONS = Object.freeze({
  articles: "articles",
  columns: "columns",
  tags: "tags",
  links: "links",
  banners: "banners",
});

// Every collection a shared Payload instance must provision for a
// tenant site: page/product/form collections from the schema plan,
// the CMS collections above, and media for uploads.
export const PAYLOAD_COLLECTIONS = Object.freeze([
  "pages", "products", "cases", "forms",
  "articles", "columns", "tags", "links", "banners", "media",
  // Settings are a per-tenant collection, not a Payload global:
  // globals are singletons and do not scope to a tenant.
  "site-settings",
]);

const str = (value, max = 4000) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const list = (value, cap) => (Array.isArray(value) ? value.slice(0, cap) : []);
const bySort = (a, b) => ((Number(a.sort) || 0) - (Number(b.sort) || 0))
  || String(a.createdAt || "").localeCompare(String(b.createdAt || ""));

// Tenant scope for one site. tenantId is the owning org; projects
// built outside the console (delivery fixtures, pilots) may carry no
// orgId, in which case the project itself is the tenant boundary —
// scope is never empty, so guards below never pass vacuously.
export function tenantScopeOf(project) {
  const projectId = str(project?.id, 120);
  const siteSlug = str(project?.slug, 63).toLowerCase();
  const tenantId = str(project?.orgId, 120) || projectId;
  return Object.freeze({ tenantId, projectId, siteSlug });
}

function stamp(scope, doc) {
  return { ...doc, tenantId: scope.tenantId, projectId: scope.projectId, siteSlug: scope.siteSlug };
}

// Read guard: keep only docs stamped for this exact tenant+project.
// Foreign or unstamped docs are dropped, never rendered.
export function filterTenantDocs(docs, scope) {
  if (!Array.isArray(docs)) return [];
  return docs.filter((doc) => doc
    && doc.tenantId === scope.tenantId
    && doc.projectId === scope.projectId);
}

// Write guard: a doc/operation that is unstamped or stamped for
// another tenant is a programming error or an isolation breach —
// refuse loudly instead of writing into a shared collection.
export function assertTenantDoc(doc, scope, label = "document") {
  if (!doc || typeof doc !== "object"
    || doc.tenantId !== scope.tenantId
    || doc.projectId !== scope.projectId) {
    throw new PolicyError(
      `Tenant scope mismatch on ${label}: expected tenant ${scope.tenantId} / project ${scope.projectId}`,
      "TENANT_SCOPE_MISMATCH",
    );
  }
  return doc;
}

function publicAssetRef(assetsById, assetId) {
  const asset = assetsById.get(str(assetId, 80));
  if (!asset) return null;
  const fileName = str(asset.fileName, 200);
  if (!fileName || /[\\/]/.test(fileName) || fileName.includes("..")) return null;
  if (asset.visibility === "internal") return null;
  return {
    assetId: str(asset.id, 80),
    fileName,
    alt: str(asset.alt, 200),
    kind: ["real", "virtual"].includes(asset.kind) ? asset.kind : "",
    // Perf metadata for width/height attrs + budget audit; null on
    // legacy assets (unknown, never fabricated).
    size: Number.isFinite(Number(asset.size)) && Number(asset.size) > 0 ? Math.round(Number(asset.size)) : null,
    width: Number.isFinite(Number(asset.width)) && Number(asset.width) > 0 ? Math.round(Number(asset.width)) : null,
    height: Number.isFinite(Number(asset.height)) && Number(asset.height) > 0 ? Math.round(Number(asset.height)) : null,
    contentType: str(asset.contentType, 60),
  };
}

// buildFrontCollections(project) -> {
//   scope, articles, columns, tags, links, banners, settings }
// Every doc carries tenantId/projectId/siteSlug. Article docs keep
// the fields the front renders (title/summary/body/tags/column/
// cover) plus slug for future article routes; banner docs carry the
// resolved image. Bounds mirror the console CMS limits so a raw,
// unsanitized project record cannot blow up rendering.
export function buildFrontCollections(project) {
  const scope = tenantScopeOf(project || {});
  const cms = project?.cms && typeof project.cms === "object" ? project.cms : {};
  const assetsById = new Map(
    list(project?.assets, 1000)
      .filter((a) => a && typeof a === "object" && a.id)
      .map((a) => [str(a.id, 80), a]),
  );

  const columns = list(cms.columns, 50)
    .filter((c) => c?.visible !== false)
    .sort(bySort)
    .map((c) => stamp(scope, {
      id: str(c.id, 80), name: str(c.name, 120), slug: str(c.slug, 80),
      sort: Number(c.sort) || 0,
    }))
    .filter((c) => c.name);
  const columnById = new Map(columns.map((c) => [c.id, c]));

  const tags = list(cms.tags, 200)
    .map((t) => stamp(scope, { id: str(t?.id, 80), name: str(t?.name, 60) }))
    .filter((t) => t.name);

  const articles = list(cms.articles, 200)
    .filter((a) => a?.status === "published")
    .map((a) => {
      const column = columnById.get(str(a.columnId, 80)) || null;
      return stamp(scope, {
        id: str(a.id, 80),
        title: str(a.title, 200),
        slug: str(a.slug, 80),
        // An article in a hidden/unknown column still publishes; it
        // just carries no column label on the front.
        columnId: column ? column.id : "",
        columnName: column ? column.name : "",
        tags: list(a.tags, 10).map((t) => str(t, 60)).filter(Boolean),
        summary: str(a.summary, 500),
        body: str(a.body, 8000),
        cover: publicAssetRef(assetsById, a.coverAssetId),
        updatedAt: str(a.updatedAt, 40),
      });
    })
    .filter((a) => a.title);

  const links = list(cms.links, 100)
    .filter((l) => l?.visible !== false)
    .sort(bySort)
    .map((l) => stamp(scope, {
      id: str(l.id, 80), name: str(l.name, 120), url: str(l.url, 500),
      sort: Number(l.sort) || 0,
    }))
    .filter((l) => l.name && /^https?:\/\//.test(l.url));

  const banners = list(cms.banners, 20)
    .filter((b) => b?.visible !== false)
    .sort(bySort)
    .map((b) => stamp(scope, {
      id: str(b.id, 80),
      title: str(b.title, 200),
      subtitle: str(b.subtitle, 500),
      linkUrl: str(b.linkUrl, 500),
      image: publicAssetRef(assetsById, b.assetId),
      sort: Number(b.sort) || 0,
    }))
    .filter((b) => b.title);

  const settingsIn = cms.settings && typeof cms.settings === "object" ? cms.settings : {};
  const visibilityIn = settingsIn.contactVisibility
    && typeof settingsIn.contactVisibility === "object"
    ? settingsIn.contactVisibility : {};
  const settings = stamp(scope, {
    seoTitle: str(settingsIn.seoTitle, 200),
    seoDescription: str(settingsIn.seoDescription, 500),
    seoKeywords: str(settingsIn.seoKeywords, 500),
    footerText: str(settingsIn.footerText, 500),
    icp: str(settingsIn.icp, 100),
    favicon: publicAssetRef(assetsById, settingsIn.faviconAssetId),
    // Only an explicit false hides a contact channel; absent means
    // visible (legacy projects predate the setting).
    contactVisibility: {
      email: visibilityIn.email !== false,
      phone: visibilityIn.phone !== false,
      address: visibilityIn.address !== false,
    },
  });

  return { scope, articles, columns, tags, links, banners, settings };
}
