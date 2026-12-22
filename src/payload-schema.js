import { PolicyError } from "./core.js";
import { PAYLOAD_COLLECTIONS } from "./payload-collections.js";

const COLLECTIONS = new Set(PAYLOAD_COLLECTIONS);
// Every collection in a shared Payload instance is tenant-scoped:
// these fields are required on every doc and access control must
// filter on them (burn5; Payload itself is not deployed yet).
const TENANT_FIELDS = [["tenantId", "text", true], ["projectId", "text", true], ["siteSlug", "text"]];
const LOCALES = new Set(["zh-CN", "en", "en-US", "ja", "de", "fr"]);
const PAGE_FIELDS = ["slug", "title", "hero", "layout", "seo", "status"];

function unique(values) {
  return [...new Set(values)];
}

function field(name, type, required = false) {
  return { name, type, required };
}

function collection(name, fields) {
  return { name, fields: [...TENANT_FIELDS, ...fields].map(([fieldName, type, required]) => field(fieldName, type, required)) };
}

// CMS collections every tenant site gets regardless of strategy
// (console CMS bridge shapes, 1:1 Payload names). Kept separate from
// the strategy-driven `collections` list so existing consumers of
// that list keep their contract; `allCollections` is the union a
// shared Payload instance must provision.
const CMS_COLLECTIONS = [
  collection("articles", [["slug", "text"], ["title", "text", true], ["column", "relationship"], ["tags", "array"], ["summary", "textarea"], ["body", "textarea"], ["cover", "upload"], ["status", "select", true]]),
  collection("columns", [["name", "text", true], ["slug", "text", true], ["sort", "number"], ["visible", "checkbox"]]),
  collection("tags", [["name", "text", true]]),
  collection("links", [["name", "text", true], ["url", "text", true], ["sort", "number"], ["visible", "checkbox"]]),
  collection("banners", [["title", "text", true], ["subtitle", "textarea"], ["image", "upload"], ["linkUrl", "text"], ["sort", "number"], ["visible", "checkbox"]]),
  collection("media", [["alt", "text"], ["kind", "select"], ["visibility", "select", true], ["provenance", "group"]]),
  collection("site-settings", [["seoTitle", "text"], ["seoDescription", "textarea"], ["seoKeywords", "text"], ["footerText", "textarea"], ["icp", "text"], ["favicon", "upload"], ["contactVisibility", "group"]]),
];

export function planPayloadSchema({ strategy, locales, projectId, tenantId, siteSlug } = {}) {
  if (!strategy || typeof strategy !== "object") {
    throw new PolicyError("A frozen website strategy is required", "INVALID_INPUT");
  }
  const selectedLocales = unique(locales || strategy.locales || ["zh-CN", "en"]);
  if (!selectedLocales.length || selectedLocales.some((locale) => !LOCALES.has(locale))) {
    throw new PolicyError("Strategy contains an unsupported locale", "POLICY_DENIED");
  }
  const hierarchy = Array.isArray(strategy.pageHierarchy) ? strategy.pageHierarchy : [];
  const blocks = Array.isArray(strategy.blocks) ? strategy.blocks : [];
  const collections = [
    collection("pages", [
      ["slug", "text", true], ["title", "text", true], ["hero", "group"],
      ["layout", "blocks"], ["seo", "group"], ["status", "select", true],
    ]),
  ];
  if (hierarchy.includes("products") || blocks.includes("ProductGrid")) {
    collections.push(collection("products", [
      ["slug", "text", true], ["name", "text", true], ["summary", "textarea"],
      ["features", "array"], ["media", "upload"], ["seo", "group"],
    ]));
  }
  if (hierarchy.includes("cases") || blocks.includes("CaseGrid")) {
    collections.push(collection("cases", [
      ["slug", "text", true], ["title", "text", true], ["customer", "text"],
      ["challenge", "textarea"], ["result", "textarea"], ["media", "upload"],
    ]));
  }
  collections.push(collection("forms", [
    ["name", "text", true], ["fields", "array", true], ["recipientRef", "text", true],
    ["consentText", "textarea", true],
  ]));
  return Object.freeze({
    schemaVersion: "payload-schema-v1",
    projectId: projectId || null,
    tenantId: tenantId || projectId || null,
    siteSlug: siteSlug || null,
    locales: selectedLocales,
    collections: Object.freeze(collections),
    cmsCollections: Object.freeze(CMS_COLLECTIONS),
    allCollections: Object.freeze([...collections, ...CMS_COLLECTIONS]
      .filter((item, index, all) => all.findIndex((other) => other.name === item.name) === index)
      .map((item) => item.name)),
    globals: Object.freeze([
      { name: "navigation", fields: ["items", "footerItems"] },
    ]),
    rules: Object.freeze({
      draftOnly: true,
      publishAllowed: false,
      tenantScoped: true,
      tenantFields: Object.freeze(TENANT_FIELDS.map(([name]) => name)),
      secretFieldsAllowed: false,
      requiredPageFields: PAGE_FIELDS.filter((name) => name !== "status"),
    }),
  });
}
