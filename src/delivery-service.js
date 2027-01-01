// SiteAtlas delivery service — the real generation pipeline the customer
// console calls (completion plan 2026-12-17, stage 1). It replaces the
// console's fixed-template bypass: a customer project flows through
//
//   evidence -> planning -> components -> generating -> review
//
// and QA / visual gate / publish remain the caller's job.
//
// Evidence red line (PRD): every customer fact on a rendered page traces
// to a customer-supplied material field recorded as an evidence record
// (src/evidence.js). Missing material renders as an explicit Pending
// panel; prices, certifications, cases and photos are never invented.
// Model copy (when a chat function is configured) is constrained to
// cited evidence ids and validated before rendering; invented numbers,
// price/certification language, unsupported superlatives, forbidden
// terms and low-overlap paraphrase are rejected and regenerated once,
// then fail the pipeline closed. With no chat configured the copy is
// evidence-verbatim and report.modelCopy.state is "not_configured" —
// whether that may publish is the caller's gate decision, not hidden
// here.
//
// Retrieval honesty: modules/retrieval is a Python FastAPI/Postgres
// embedding service with no in-process JS API, so it cannot run inside
// the zero-dependency console process. This module therefore builds a
// lexical (token + CJK-bigram) evidence index over the customer's own
// materials only — no embeddings, no semantic search, no external
// corpus — and uses it to select/rank the evidence each copy slot may
// cite. report.retrieval states this plainly.
//
// Component honesty: sections are bound ONLY to reviewed entries of
// library/ (src/component-library.js) through src/component-planner.js,
// and every rendered <section> (plus header/footer chrome) carries
// data-component-id from that library. The library entries are
// Next.js/Payload TSX components; the console delivers static HTML, so
// rendering here is a static-HTML realization of the bound component's
// role using the shared themeCss() design system — the TSX itself is
// not executed. Provenance (repository/commit/license) is reported per
// component so the binding is auditable, not decorative.

import { PolicyError } from "./core.js";
import { resolveSiteCaps } from "./site-caps.js";
import { buildFrontCollections } from "./payload-collections.js";
import { buildArticleRoutes } from "./article-routes.js";
import { auditGeneratedSite } from "./perf-budget.js";
import { overlayScorePenalty } from "./component-feedback.js";
import { EvidenceStore } from "./evidence.js";
import { documentEvidenceChunks, DOCUMENT_LIMITS } from "./document-intake.js";
import {
  libraryEvidence,
  loadComponentLibrary,
  seedBlockRegistry,
} from "./component-library.js";
import { planComponents } from "./component-planner.js";
import { BlockRegistry } from "./registry.js";
import { dynamicMotionScript, evidencedCounters, findScaffoldText, galleryCollageScript, themeCss } from "./code-generator.js";
import { innerPageStructure } from "./page-composer.js";
import {
  assertedNumbers,
  detectFieldLanguage,
  HTML_LANG,
  needsTranslation,
  OG_LOCALE,
  otherLanguage,
  unsupportedClaims,
  validateTranslation,
} from "./i18n.js";
import {
  buildLexicalIndex,
  DEFAULT_RETRIEVAL_VARIANT,
  resolveEmbeddingProvider,
  tokenizeBaseline as tokenize,
} from "./lexical-retrieval.js";

export const DELIVERY_PAGES = Object.freeze([
  "home", "about", "products", "factory-quality", "contact",
]);

const STAGES = ["evidence", "planning", "components", "generating", "review"];

// Console style presets (console/server.mjs STYLE_PRESETS) mapped onto
// the component library's style taxonomy (library/catalog.json), plus
// direct taxonomy ids and a few free-text keywords customers may type.
const TAXONOMY_BY_STYLE = new Map([
  ["modern", "business-steady"],
  ["classic", "business-steady"],
  ["business-steady", "business-steady"],
  ["minimal", "minimal"],
  ["clay", "traditional"],
  ["catalog", "minimal"],
  ["nameplate", "traditional"],
  ["frost", "tech"],
  ["vista", "business-steady"],
  ["gallery", "gallery"],
  ["industrial", "traditional"],
  ["traditional", "traditional"],
  ["retail", "retail-lively"],
  ["retail-lively", "retail-lively"],
  ["tech", "tech"],
  ["corporate", "business-steady"],
]);

function taxonomyForStyle(style) {
  const raw = String(style || "").trim().toLowerCase();
  if (TAXONOMY_BY_STYLE.has(raw)) return TAXONOMY_BY_STYLE.get(raw);
  if (/科技|tech|software|软件|ai/.test(raw)) return "tech";
  if (/极简|minimal|简约/.test(raw)) return "minimal";
  if (/零售|retail|活泼|餐饮|消费/.test(raw)) return "retail-lively";
  if (/集团|corporate|dynamic|动态/.test(raw)) return "business-steady";
  if (/画廊|gallery|展览|文创/.test(raw)) return "gallery";
  if (/工业|制造|industrial|传统|工程/.test(raw)) return "traditional";
  return "business-steady";
}

// ---------------------------------------------------------------- utils

const esc = (value) => String(value ?? "").replace(/[&<>\"']/g, (ch) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));
const str = (value, max = 4000) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const isHexColor = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

function excerpt(text, max) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary > max * 0.6 ? cut.slice(0, boundary) : cut).trim()}…`;
}

function stripTags(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, " ").trim();
}

function fail(message, code, extra = {}) {
  const error = new PolicyError(message, code);
  Object.assign(error, extra);
  return error;
}

// ------------------------------------------------------- project intake

// Defensive normalization of the console project shape
// (console/server.mjs sanitizeMaterials / publicProject). The console
// already sanitizes; this keeps the pipeline safe when called with raw
// or partial records and never invents defaults for customer facts.
function normalizeProject(project) {
  if (!project || typeof project !== "object") {
    throw fail("Delivery pipeline requires a project", "INVALID_INPUT", { field: "project" });
  }
  const slug = str(project.slug, 63).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
    throw fail(`Delivery pipeline requires a valid project slug, got: ${project.slug || "(missing)"}`, "INVALID_INPUT", { field: "project.slug" });
  }
  const m = project.materials && typeof project.materials === "object" ? project.materials : {};
  const company = m.company && typeof m.company === "object" ? m.company : {};
  const brand = m.brand && typeof m.brand === "object" ? m.brand : {};
  const deleted = Array.isArray(project.deletedProducts) ? project.deletedProducts : [];
  // Caps resolve from project.limits > env > 12/20 defaults
  // (src/site-caps.js). Over-cap stock fails explicitly instead of
  // silently rendering only the first N products (burn5).
  const caps = resolveSiteCaps({ project });
  const products = (Array.isArray(m.products) ? m.products : [])
    // Authorization + tombstones: internal-only and customer-deleted
    // products never enter evidence, planning or rendering.
    .filter((p) => p?.visibility !== "internal"
      && !deleted.some((t) => (t.id && p?.id === t.id) || (t.name && p?.name === t.name)))
    .map((product) => {
      const p = product && typeof product === "object" ? product : {};
      return {
        name: str(p.name, 200),
        description: str(p.description, 2000),
        specs: (Array.isArray(p.specs) ? p.specs : []).slice(0, 20)
          .map((spec) => ({ label: str(spec?.label, 120), value: str(spec?.value, 300) }))
          .filter((spec) => spec.label || spec.value),
        imageAlt: str(p.imageAlt, 200),
        assetId: str(p.assetId, 80),
        // Per-site admin: product image provenance. "virtual" (AI /
        // placeholder imagery) must render with the visible
        // 虚拟产品仅供浏览 label until replaced by a real photo.
        imageKind: ["real", "virtual"].includes(p.imageKind) ? p.imageKind : "",
      };
    })
    .filter((p) => p.name || p.description);
  if (products.length > caps.maxProducts) {
    throw fail(
      `Product count ${products.length} exceeds this site's cap of ${caps.maxProducts}; remove products or ask the operator to raise the cap, then regenerate`,
      "CAP_EXCEEDED", { field: "materials.products", cap: caps.maxProducts, count: products.length },
    );
  }
  const assets = (Array.isArray(project.assets) ? project.assets : [])
    .map((asset) => {
      const a = asset && typeof asset === "object" ? asset : {};
      return {
        id: str(a.id, 80), fileName: str(a.fileName, 200), alt: str(a.alt, 200),
        // Performance metadata recorded at upload (src/perf-budget.js);
        // absent on legacy assets -> null, audited as unknown, never 0.
        size: Number.isFinite(Number(a.size)) && Number(a.size) > 0 ? Math.round(Number(a.size)) : null,
        width: Number.isFinite(Number(a.width)) && Number(a.width) > 0 ? Math.round(Number(a.width)) : null,
        height: Number.isFinite(Number(a.height)) && Number(a.height) > 0 ? Math.round(Number(a.height)) : null,
        contentType: str(a.contentType, 60),
        kind: ["real", "virtual"].includes(a.kind) ? a.kind : "",
        visibility: a.visibility === "internal" ? "internal" : "public",
        provenance: a.provenance && typeof a.provenance === "object" ? a.provenance : null,
      };
    })
    // Only plain file names may be rendered under assets/; anything with
    // a path separator is dropped rather than rendered broken/escaping.
    .filter((a) => a.fileName && !/[\\/]/.test(a.fileName) && !a.fileName.includes(".."))
    .filter((a) => a.visibility !== "internal");
  const assetStock = Array.isArray(project.assets) ? project.assets.length : 0;
  if (assetStock > caps.maxAssets) {
    throw fail(
      `Image count ${assetStock} exceeds this site's cap of ${caps.maxAssets}; delete images or ask the operator to raise the cap, then regenerate`,
      "CAP_EXCEEDED", { field: "assets", cap: caps.maxAssets, count: assetStock },
    );
  }
  const colors = project.colors && typeof project.colors === "object" ? project.colors : {};
  // Factory / history intake (2026-12-22): these fields did not exist,
  // so the factory page and the about history/team section were
  // permanently Pending with no way for a customer to fill them.
  // Shape (all customer-supplied, all optional, string-or-object
  // entries accepted so console forms and API callers stay simple):
  //   materials.factory = { intro, location,
  //     processes: [{name, description}], equipment: [{name, description}],
  //     qualityChecks: [{name, description}],
  //     certifications: [{name, description}] }  // as supplied only
  //   materials.history = { intro, founded,
  //     milestones: [{period, title, description}],
  //     team: [{name, role, description}] }
  // Nothing here is defaulted or inferred: an absent field renders
  // Pending, a supplied field renders verbatim with evidence tracing.
  const namedList = (value, cap) => (Array.isArray(value) ? value : []).slice(0, cap)
    .map((item) => (typeof item === "string"
      ? { name: str(item, 200), description: "" }
      : { name: str(item?.name ?? item?.title, 200), description: str(item?.description, 1000) }))
    .filter((item) => item.name || item.description);
  const factoryIn = m.factory && typeof m.factory === "object" ? m.factory : {};
  const factory = {
    intro: str(factoryIn.intro, 4000),
    location: str(factoryIn.location, 300),
    processes: namedList(factoryIn.processes, 12),
    equipment: namedList(factoryIn.equipment, 12),
    qualityChecks: namedList(factoryIn.qualityChecks, 12),
    certifications: namedList(factoryIn.certifications, 8),
  };
  const historyIn = m.history && typeof m.history === "object" ? m.history : {};
  const history = {
    intro: str(historyIn.intro, 4000),
    founded: str(historyIn.founded, 60),
    milestones: (Array.isArray(historyIn.milestones) ? historyIn.milestones : []).slice(0, 20)
      .map((item) => (typeof item === "string"
        ? { period: "", title: str(item, 200), description: "" }
        : {
          period: str(item?.period ?? item?.year, 60),
          title: str(item?.title ?? item?.name, 200),
          description: str(item?.description, 1000),
        }))
      .filter((item) => item.period || item.title || item.description),
    // Team members publish only as supplied for the website; any
    // visibility other than absent/"public" is withheld entirely
    // (fail closed, never evidence, never rendered).
    team: (Array.isArray(historyIn.team) ? historyIn.team : []).slice(0, 20)
      .filter((item) => item?.visibility === undefined || item?.visibility === "public")
      .map((item) => (typeof item === "string"
        ? { name: str(item, 120), role: "", description: "" }
        : { name: str(item?.name, 120), role: str(item?.role, 120), description: str(item?.description, 600) }))
      .filter((item) => item.name || item.role || item.description),
  };
  const pagesInput = m.pages && typeof m.pages === "object" ? m.pages : {};
  const pages = {
    homeHeroTitle: str(pagesInput.homeHeroTitle, 200),
    homeHeroIntro: str(pagesInput.homeHeroIntro, 2000),
    aboutIntro: str(pagesInput.aboutIntro, 4000),
  };
  // Front-read projection (src/payload-collections.js): published
  // articles only (draft/scheduled never leak), visible
  // columns/links/banners, tags, allowlisted settings, cover/banner/
  // favicon assets resolved against this project's public assets,
  // every doc tenant-stamped. Assets are normalized above, so pass
  // the filtered list — internal assets cannot resolve.
  const cms = buildFrontCollections({ ...project, assets });
  return {
    cms,
    caps,
    orgId: str(project.orgId, 120),
    id: str(project.id, 120) || slug,
    slug,
    name: str(project.name, 120),
    // Primary language + optional bilingual secondary version
    // (burn7 i18n): "zh-en" = Chinese primary with an English version
    // under /en/, "en-zh" the reverse; bilingual:true with a plain
    // language means the same. Default stays Chinese-only.
    language: project.language === "en" || project.language === "en-zh" ? "en" : "zh",
    bilingual: project.bilingual === true
      || project.language === "zh-en" || project.language === "en-zh",
    style: str(project.style, 60) || "modern",
    colors: {
      primary: isHexColor(colors.primary) ? colors.primary.toLowerCase() : "#2457a7",
      surface: isHexColor(colors.surface) ? colors.surface.toLowerCase() : "#f4f7fb",
      text: isHexColor(colors.text) ? colors.text.toLowerCase() : "#172b4d",
    },
    materials: {
      company: {
        name: str(company.name, 200),
        intro: str(company.intro, 4000) || pages.aboutIntro,
        contactEmail: str(company.contactEmail, 200),
        phone: str(company.phone, 60),
        address: str(company.address, 300),
      },
      brand: {
        logoText: str(brand.logoText, 80),
        primaryColor: isHexColor(brand.primaryColor) ? brand.primaryColor.toLowerCase() : "",
      },
      products,
      audience: str(m.audience, 1000),
      sellingPoints: (Array.isArray(m.sellingPoints) ? m.sellingPoints : [])
        .map((point) => str(point, 300)).filter(Boolean).slice(0, 10),
      forbiddenContent: str(m.forbiddenContent, 2000),
      factory,
      history,
      pages,
    },
    assets,
    // Customer documents (PDF/DOCX, burn8): extracted text only,
    // re-capped defensively. Customer self-reported evidence, same
    // trust level as typed materials — never verified fact.
    documents: (() => {
      let total = 0;
      return (Array.isArray(project.documents) ? project.documents : [])
        .slice(0, DOCUMENT_LIMITS.maxDocumentsPerProject)
        .map((doc) => {
          const segments = (Array.isArray(doc?.segments) ? doc.segments : [])
            .slice(0, 5000)
            .map((segment) => ({ locator: str(segment?.locator, 300), text: str(segment?.text, DOCUMENT_LIMITS.maxTextChars) }))
            .filter((segment) => segment.text);
          const text = segments.length ? "" : str(doc?.text, DOCUMENT_LIMITS.maxTextChars);
          total += segments.reduce((sum, segment) => sum + segment.text.length, 0) + text.length;
          const overBudget = total > DOCUMENT_LIMITS.maxProjectTextChars;
          return { id: str(doc?.id, 80), fileName: str(doc?.fileName, 200), kind: str(doc?.kind, 10), segments, text, overBudget };
        })
        .filter((doc) => doc.id && (doc.segments.length || doc.text) && !doc.overBudget);
    })(),
  };
}

function forbiddenTerms(project) {
  return project.materials.forbiddenContent
    .split(/[\n,，;；、]/).map((term) => term.trim())
    .filter((term) => term && term !== "无" && term.length >= 2);
}

// ------------------------------------------------------------- evidence

// Flatten customer materials into evidence fields. forbiddenContent is
// deliberately NOT evidence: it is an instruction about what must not
// appear, never a publishable fact, so it stays out of the evidence
// report and out of copy-slot citations (it is still enforced in
// validation/review).
function evidenceFields(project) {
  const m = project.materials;
  const fields = [];
  const add = (source, role, text) => { if (text) fields.push({ source, role, text }); };
  add("project.name", "projectName", project.name);
  add("materials.company.name", "companyName", m.company.name);
  add("materials.company.intro", "intro", m.company.intro);
  add("materials.company.contactEmail", "contact", m.company.contactEmail);
  add("materials.company.phone", "contact", m.company.phone);
  add("materials.company.address", "contact", m.company.address);
  add("materials.brand.logoText", "brand", m.brand.logoText);
  add("materials.audience", "audience", m.audience);
  add("materials.pages.homeHeroTitle", "heroTitle", m.pages?.homeHeroTitle);
  add("materials.pages.homeHeroIntro", "intro", m.pages?.homeHeroIntro);
  add("materials.pages.aboutIntro", "intro", m.pages?.aboutIntro);
  m.sellingPoints.forEach((point, i) => add(`materials.sellingPoints[${i}]`, "sellingPoint", point));
  m.products.forEach((product, i) => {
    add(`materials.products[${i}].name`, "productName", product.name);
    add(`materials.products[${i}].description`, "productDescription", product.description);
    product.specs.forEach((spec, j) => {
      add(`materials.products[${i}].specs[${j}]`, "productSpec",
        [product.name, spec.label, spec.value].filter(Boolean).join(" · "));
    });
    add(`materials.products[${i}].imageAlt`, "assetAlt", product.imageAlt);
  });
  // Factory/history evidence: one record per supplied field/entry so
  // every rendered fact, ledger row and disclosure traces to its exact
  // intake field (materials.factory.* / materials.history.*).
  const f = m.factory || {};
  add("materials.factory.intro", "factoryIntro", f.intro);
  add("materials.factory.location", "factoryLocation", f.location);
  for (const [key, role] of [["processes", "factoryProcess"], ["equipment", "factoryEquipment"], ["qualityChecks", "qualityCheck"], ["certifications", "certification"]]) {
    (f[key] || []).forEach((item, i) => add(
      `materials.factory.${key}[${i}]`, role,
      [item.name, item.description].filter(Boolean).join(" · "),
    ));
  }
  const h = m.history || {};
  add("materials.history.intro", "historyIntro", h.intro);
  add("materials.history.founded", "founded", h.founded);
  (h.milestones || []).forEach((item, i) => add(
    `materials.history.milestones[${i}]`, "milestone",
    [item.period, item.title, item.description].filter(Boolean).join(" · "),
  ));
  (h.team || []).forEach((item, i) => add(
    `materials.history.team[${i}]`, "teamMember",
    [item.name, item.role, item.description].filter(Boolean).join(" · "),
  ));
  project.assets.forEach((asset, i) => add(`assets[${i}].alt`, "assetAlt", asset.alt));
  // Customer document chunks (burn8): source carries document id +
  // page/paragraph locator; role customerDocument marks them as
  // customer self-reported material, not verified fact.
  for (const chunk of documentEvidenceChunks(project.documents)) {
    add(chunk.source, chunk.role, chunk.text);
  }
  (project.cms?.articles||[]).forEach((a,i)=>{add(`cms.articles[${i}].title`,"articleTitle",a.title);add(`cms.articles[${i}].summary`,"articleSummary",a.summary);add(`cms.articles[${i}].body`,"articleBody",a.body);add(`cms.articles[${i}].columnName`,"articleColumn",a.columnName);add(`cms.articles[${i}].updatedAt`,"articleDate",a.updatedAt);(a.tags||[]).forEach((t,j)=>add(`cms.articles[${i}].tags[${j}]`,"articleTag",t));});
  (project.cms?.columns||[]).forEach((c,i)=>add(`cms.columns[${i}].name`,"cmsColumn",c.name));
  (project.cms?.tags||[]).forEach((t,i)=>add(`cms.tags[${i}].name`,"cmsTag",t.name));
  (project.cms?.banners||[]).forEach((b,i)=>{add(`cms.banners[${i}].title`,"bannerTitle",b.title);add(`cms.banners[${i}].subtitle`,"bannerSubtitle",b.subtitle);});
  (project.cms?.links||[]).forEach((l,i)=>add(`cms.links[${i}].name`,"friendLink",l.name));
  add("cms.settings.seoTitle","seoTitle",project.cms?.settings?.seoTitle);
  add("cms.settings.seoKeywords","seoKeywords",project.cms?.settings?.seoKeywords);
  add("cms.settings.footerText","footerText",project.cms?.settings?.footerText);
  add("cms.settings.icp","icp",project.cms?.settings?.icp);
  return fields;
}

function buildEvidence(project) {
  const fields = evidenceFields(project);
  const store = new EvidenceStore();
  const source = store.registerSource({
    projectId: project.id,
    kind: "client",
    name: `console-materials:${project.slug}`,
    content: JSON.stringify(fields),
    version: "1",
  });
  const evidence = fields.map((field) => {
    const record = store.addRecord({
      sourceId: source.id,
      locator: field.source,
      quote: field.text,
      sourceType: "client",
      allowedClaims: [field.role],
      confidence: "confirmed",
    });
    store.createClaim({
      projectId: project.id,
      statement: field.text,
      evidenceIds: [record.id],
      status: "supported",
    });
    return { id: record.id, source: field.source, text: field.text, role: field.role };
  });
  return { store, evidence };
}

// Lexical evidence index (see header honesty note): implementation in
// src/lexical-retrieval.js, measured by the frozen harness in
// test/fixtures/retrieval-eval.json + scripts/retrieval-eval.mjs
// (report: docs/retrieval-eval-report.md). Structured field roles
// remain the primary constraint; retrieval only ranks within them.
export function buildEvidenceIndex(evidence) {
  return buildLexicalIndex(evidence);
}

// ------------------------------------------------------------- planning

const LABELS = {
  zh: {
    home: "首页", about: "关于我们", products: "产品中心",
    "factory-quality": "工厂与品质", contact: "联系我们",
    pendingBody: "这部分资料尚未提供。如需现在了解，请通过询盘说明您的问题。", pendingBodyFactory: "工厂与品质资料尚未提供。如需了解生产与质检安排，请通过询盘说明您的问题。", pendingBodyAbout: "公司历程与团队资料尚未提供。如需了解公司背景，请通过询盘说明您的问题。",
    photoPending: "产品图片待补充",
    virtualLabel: "虚拟产品仅供浏览",
    productsTitle: "产品与服务", productLines: "产品线", productsPreviewTitle: "产品一览", productsCatalogTitle: "产品目录",
    sellingPoints: "我们的优势", audience: "服务对象", companyIntroTitle: "公司简介",
    viewCatalog: "查看完整目录",
    specsTitle: "规格参数", specsPending: "规格参数待补充",
    descriptionPending: "产品介绍待补充", introPending: "公司简介待补充",
    contactPending: "联系方式待补充", contactDetails: "联系方式",
    productsPending: "产品资料待补充", sellingPending: "优势说明待补充",
    companyDetailsPending: "公司历史与团队资料待补充", factoryPending: "工厂与质量资料待补充",
    inquiryTitle: "发送询盘", inquiryLede: "告诉我们您的需求与联系方式。",
    ctaTitles: { home: "开始询盘", products: "咨询产品规格", "factory-quality": "咨询生产与质检" },
    heroKickers: { about: "公司介绍与服务对象", products: "产品目录 · 规格与说明", "factory-quality": "生产与质检资料", contact: "询盘与联系方式" },
    pendingBodies: {
      sellingPending: "优势说明待补充。询盘时请说明您最看重的服务方面，我们按您的问题逐项确认。",
      productsPending: "产品资料待补充。询盘时请写明意向产品与用途，便于确认对应规格。",
      introPending: "公司简介待补充。如需了解业务方向与服务范围，可在询盘中直接提问。",
      contactPending: "联系方式待补充。下方询盘表单是当前可用的联系渠道。",
      companyDetailsPending: "公司历史与团队资料待补充。历程节点与团队构成可在询盘中确认。",
      factoryPending: "工厂与质量资料待补充。询盘时请说明您关注的工艺或检验环节。",
    },
    // Designed pending state (burn6): each gap renders as a topic
    // ledger — what is missing, and which topics an inquiry can
    // confirm — instead of an empty dashed panel. Topics are
    // questions a buyer may ask, never claims the company supplied.
    pendingKicker: "资料状态", pendingChecklistTitle: "询盘可确认 · 尚未披露",
    pendingStatus: "待补充", pendingProductTitle: "资料确认",
    descriptionTitle: "产品介绍",
    pendingTopics: {
      sellingPending: { title: "我们的优势", items: ["服务特点", "适用对象", "合作方式"] },
      productsPending: { title: "产品与服务", items: ["产品线", "规格参数", "产品图片"] },
      introPending: { title: "公司简介", items: ["公司背景", "业务范围", "服务对象"] },
      companyDetailsPending: { title: "公司历程与团队", items: ["创立与历程", "团队构成", "重要节点"] },
      factoryPending: { title: "工厂与品质", items: ["生产工艺", "质量检验", "生产设备", "体系与文件"] },
      contactPending: { title: "联系方式", items: ["邮箱", "电话", "地址"] },
    },
    productsCtaLede: "对以上产品感兴趣？发送询盘告诉我们您的需求。", qualityCtaLede: "对品质与规格有疑问？请通过询盘说明您的问题。",
    viewProducts: "查看产品", sendInquiry: "发送询盘",
    form: {
      company: "公司名称", contactPerson: "联系人", email: "邮箱",
      countryRegion: "国家/地区", productLine: "意向产品", message: "留言",
      consent: "我同意贵方使用我提交的信息回复本次询盘。",
      privacy: "您提交的信息仅用于回复本次询盘。", submit: "发送询盘",
    },
    footerNote: "欢迎通过询盘与我们联系。",
    received: "已收到您的询盘，谢谢。", failed: "询盘发送失败，请检查表单后重试。",
    address: "地址", phone: "电话", emailLabel: "邮箱", articlesTitle: "最新动态", friendLinks: "友情链接",
    readMore: "阅读全文", viewAllArticles: "查看全部文章", backToArticles: "返回文章列表", relatedArticles: "相关文章", updatedLabel: "更新于", articleBodyPending: "正文尚未提供。如需了解详情，请通过询盘说明您的问题。",
    historyTitle: "公司历程", milestonesTitle: "发展历程", teamTitle: "团队", foundedLabel: "创立",
    factoryTitle: "工厂介绍", factoryLocationLabel: "工厂位置", processesTitle: "生产工艺",
    equipmentTitle: "生产设备", qualityTitle: "质量检验", certificationsTitle: "体系与文件",
    anchorNavLabel: "本页导航", periodLabel: "时间", detailLabel: "说明", nameLabel: "项目",
    ariaPrimary: "主导航", ariaFooter: "页脚导航", ariaMenu: "菜单", ariaBreadcrumb: "面包屑导航",
    galleryEyebrow: "画廊", switcherLabel: "切换语言", switchTo: "English",
    translationPending: "译文待补充", listJoiner: "、", labelColon: "：",
  },
  en: {
    home: "Home", about: "About", products: "Products",
    "factory-quality": "Factory & Quality", contact: "Contact",
    pendingBody: "These details have not been supplied yet. Send an inquiry if you need this information now.", pendingBodyFactory: "Factory and quality details have not been supplied yet. Use the inquiry form to ask about production and quality arrangements.", pendingBodyAbout: "Company history and team details have not been supplied yet. Use the inquiry form to ask about our background.",
    photoPending: "Product photo to be supplied",
    virtualLabel: "Virtual product — for browsing only",
    productsTitle: "Products & Services", productLines: "Product lines", productsPreviewTitle: "Product overview", productsCatalogTitle: "Product catalogue",
    sellingPoints: "Why work with us", audience: "Who we serve", companyIntroTitle: "Company introduction",
    viewCatalog: "View full catalogue",
    specsTitle: "Specifications", specsPending: "Specifications to be supplied",
    descriptionPending: "Product description to be supplied", introPending: "Company introduction to be supplied",
    contactPending: "Contact details to be supplied", contactDetails: "Contact details",
    productsPending: "Product information to be supplied", sellingPending: "Selling points to be supplied",
    companyDetailsPending: "Company history and team details to be supplied", factoryPending: "Factory and quality details to be supplied",
    inquiryTitle: "Send an inquiry", inquiryLede: "Tell us what you need and how to reach you.",
    ctaTitles: { home: "Start an inquiry", products: "Ask about specifications", "factory-quality": "Ask about production & quality" },
    heroKickers: { about: "Company introduction & who we serve", products: "Catalogue · specifications & notes", "factory-quality": "Production & quality information", contact: "Inquiry & contact details" },
    pendingBodies: {
      sellingPending: "Selling points to be supplied. Tell us in your inquiry which service aspects matter most, and we will confirm them point by point.",
      productsPending: "Product information to be supplied. Name the product and its intended use in your inquiry so the right specifications can be confirmed.",
      introPending: "Company introduction to be supplied. Ask in your inquiry about our scope of business and who we serve.",
      contactPending: "Contact details to be supplied. The inquiry form below is the available contact channel.",
      companyDetailsPending: "Company history and team details to be supplied. Milestones and team structure can be confirmed via inquiry.",
      factoryPending: "Factory and quality details to be supplied. Tell us in your inquiry which process or inspection step you need confirmed.",
    },
    pendingKicker: "Information status", pendingChecklistTitle: "Confirm via inquiry · not yet disclosed",
    pendingStatus: "To be supplied", pendingProductTitle: "Details to confirm",
    descriptionTitle: "Product description",
    pendingTopics: {
      sellingPending: { title: "Why work with us", items: ["Service strengths", "Who we serve", "How we work together"] },
      productsPending: { title: "Products & Services", items: ["Product lines", "Specifications", "Product photos"] },
      introPending: { title: "Company introduction", items: ["Company background", "Scope of business", "Who we serve"] },
      companyDetailsPending: { title: "History & team", items: ["Founding & history", "Team", "Milestones"] },
      factoryPending: { title: "Factory & Quality", items: ["Production processes", "Quality checks", "Equipment", "Quality documents"] },
      contactPending: { title: "Contact details", items: ["Email", "Phone", "Address"] },
    },
    productsCtaLede: "Interested in the products above? Send an inquiry and tell us what you need.", qualityCtaLede: "Questions about quality or specifications? Use the inquiry form to tell us what you need to know.",
    viewProducts: "View products", sendInquiry: "Send an inquiry",
    form: {
      company: "Company", contactPerson: "Contact person", email: "Email",
      countryRegion: "Country / region", productLine: "Product line", message: "Message",
      consent: "I agree that my details may be used to respond to my inquiry.",
      privacy: "We use the details you submit only to respond to your inquiry.", submit: "Send inquiry",
    },
    footerNote: "Contact us through the inquiry form.",
    received: "Thank you. Your inquiry has been received.", failed: "Your inquiry could not be sent. Please check the form and try again.",
    address: "Address", phone: "Phone", emailLabel: "Email", articlesTitle: "Latest updates", friendLinks: "Links",
    readMore: "Read more", viewAllArticles: "View all articles", backToArticles: "Back to all articles", relatedArticles: "Related articles", updatedLabel: "Updated", articleBodyPending: "The full text has not been supplied yet. Send an inquiry if you need the details.",
    historyTitle: "Company history", milestonesTitle: "Milestones", teamTitle: "Team", foundedLabel: "Founded",
    factoryTitle: "Our factory", factoryLocationLabel: "Factory location", processesTitle: "Production processes",
    equipmentTitle: "Equipment", qualityTitle: "Quality checks", certificationsTitle: "Quality documents",
    anchorNavLabel: "On this page", periodLabel: "Period", detailLabel: "Details", nameLabel: "Item",
    ariaPrimary: "Primary", ariaFooter: "Footer", ariaMenu: "Menu", ariaBreadcrumb: "Breadcrumb",
    galleryEyebrow: "GALLERY", switcherLabel: "Language", switchTo: "中文",
    translationPending: "Translation pending", listJoiner: ", ", labelColon: ": ",
  },
};

// Page plan derived from what evidence actually exists plus the chosen
// style — sections appear, disappear, or become Pending based on the
// customer's materials, which is what makes this a plan rather than a
// fixed template with slots. `role` drives component binding;
// `evidenceIds` is the traceability contract for the rendered section.
function planPages(project, evidence, index) {
  const m = project.materials;
  const byRole = (role) => evidence.filter((record) => record.role === role);
  const ids = (records) => records.map((record) => record.id);
  const companyIds = ids([...byRole("companyName"), ...byRole("projectName")].slice(0, 1));
  const introIds = ids(byRole("intro"));
  const audienceIds = ids(byRole("audience"));
  const sellingIds = ids(byRole("sellingPoint"));
  const productIds = ids(evidence.filter((r) => ["productName", "productDescription"].includes(r.role)));
  const specIds = ids(byRole("productSpec"));
  const contactIds = ids(byRole("contact"));
  const assetAltIds = ids(byRole("assetAlt"));
  const brandIds = ids(byRole("brand"));
  const productNameIds = ids(byRole("productName"));

  const hasIntro = Boolean(m.company.intro);
  const hasAudience = Boolean(m.audience) && m.audience !== m.company.intro;
  const hasSelling = m.sellingPoints.length > 0;
  const hasProducts = m.products.length > 0;
  const hasSpecs = specIds.length > 0;
  const cv = project.cms?.settings?.contactVisibility || {};
  const hasContact = Boolean(
    (cv.email !== false && m.company.contactEmail)
    || (cv.phone !== false && m.company.phone)
    || (cv.address !== false && m.company.address));
  const hasAssets = project.assets.length > 0;
  // Factory/history intake (2026-12-22): sections unlock per supplied
  // field group; the whole-gap Pending remains only when nothing in
  // the group was supplied at all.
  const historyIds = ids(evidence.filter((r) => ["historyIntro", "founded", "milestone"].includes(r.role)));
  const teamIds = ids(byRole("teamMember"));
  const fac = m.factory || {};
  const his = m.history || {};
  const hasFactoryIntro = Boolean(fac.intro || fac.equipment?.length); // location alone renders as pagehead fact, no empty section
  const hasFactoryLedger = Boolean(fac.processes?.length || fac.qualityChecks?.length);
  const hasCertifications = Boolean(fac.certifications?.length);
  const hasFactory = hasFactoryIntro || hasFactoryLedger || hasCertifications;
  const hasHistorySection = Boolean(his.intro || his.milestones?.length); // founded alone renders as pagehead fact
  const hasHistory = hasHistorySection || Boolean(his.founded);
  const hasTeam = Boolean(his.team?.length);

  const section = (page, role, evidenceIds, extra = {}) => ({
    page, role, evidenceIds, pending: false, ...extra,
  });
  const pendingSection = (page, labelKey) => ({
    page, role: "pending", evidenceIds: [], pending: true, labelKey,
  });

  const pages = {
    home: [
      section("home", "hero-home", [...ids(byRole("heroTitle")), ...companyIds, ...introIds, ...audienceIds, ...productNameIds, ...assetAltIds], { slot: "heroLede" }),
      hasSelling
        ? section("home", "feature", sellingIds)
        : pendingSection("home", "sellingPending"),
      // No usable photo: the hero already renders the product-line
      // index; a home product-preview below it repeats the same
      // names/descriptions the catalog page carries verbatim —
      // visual gate repetition 5-6, deliverable=false on prod
      // 2027-01-01 despite overall 7-8. Omit the preview; hero
      // index + catalog link cover navigation. With real imagery
      // the preview cards earn their place.
      ...(hasProducts && project.assets.some((a) => assetUsableAsPhoto(a, HERO_IMAGE_MIN_WIDTH))
        ? [section("home", "product-preview", [...productIds, ...assetAltIds])]
        : hasProducts ? [] : [pendingSection("home", "productsPending")]),
      ...(project.cms?.banners?.length ? [section("home", "cms-banners", ids(evidence.filter((r) => ["bannerTitle", "bannerSubtitle"].includes(r.role))))] : []),
      ...(project.cms?.articles?.length ? [section("home", "cms-articles", ids(evidence.filter((r) => ["articleTitle", "articleSummary", "articleBody", "articleColumn", "articleTag", "cmsColumn", "cmsTag"].includes(r.role))))] : []),
      section("home", "cta", []),
    ],
    about: [
      section("about", "pagehead", [...companyIds, ...ids(byRole("founded"))]),
      hasIntro
        ? section("about", "content-intro", introIds, { slot: "aboutIntro" })
        : pendingSection("about", "introPending"),
      ...(hasAudience
        ? [section("about", "content-audience", audienceIds, { slot: "audienceText" })]
        : []),
      // Selling points already anchor the home page; repeating them
      // here was a visual-review repetition finding. History/team
      // render from their intake fields when supplied (ledger +
      // fact blocks); only a wholly unsupplied group stays Pending.
      ...(hasHistorySection ? [section("about", "content-history", historyIds)] : []),
      ...(hasTeam ? [section("about", "content-team", teamIds)] : []),
      ...(!hasHistory && !hasTeam ? [pendingSection("about", "companyDetailsPending")] : []),
    ],
    products: [
      section("products", "pagehead", companyIds),
      hasProducts
        ? section("products", "product-grid", [...productIds, ...specIds, ...assetAltIds])
        : pendingSection("products", "productsPending"),
      section("products", "cta", []),
    ],
    "factory-quality": [
      section("factory-quality", "pagehead", [...companyIds, ...ids(byRole("factoryLocation"))]),
      // Factory sections come only from materials.factory intake;
      // product specs/photos never substantiate this page. Partial
      // supply renders the supplied groups (fact / ledger /
      // disclosure); wholly unsupplied stays explicit Pending.
      ...(hasFactoryIntro ? [section("factory-quality", "content-factory", ids(evidence.filter((r) => ["factoryIntro", "factoryLocation", "factoryEquipment"].includes(r.role))))] : []),
      ...(hasFactoryLedger ? [section("factory-quality", "factory-ledger", ids(evidence.filter((r) => ["factoryProcess", "qualityCheck"].includes(r.role))))] : []),
      ...(hasCertifications ? [section("factory-quality", "factory-disclosure", ids(byRole("certification")))] : []),
      ...(!hasFactory ? [pendingSection("factory-quality", "factoryPending")] : []),
      // No media section here: assets carry no factory-purpose tag,
      // so product/company photos on this page would imply factory
      // or QC proof the materials do not supply (and repeat images
      // already shown on home/products).
      section("factory-quality", "cta", []),
    ],
    contact: [
      section("contact", "pagehead", companyIds),
      hasContact
        ? section("contact", "content-contact", contactIds)
        : pendingSection("contact", "contactPending"),
      section("contact", "contact-form", []),
    ],
  };

  // Retrieval ranking per copy slot: the evidence a slot may cite is
  // its structured field evidence plus the top lexical hits for the
  // slot's query, restricted to the slot's roles.
  const slotSpecs = [
    { slot: "heroLede", query: "company introduction audience 公司 介绍 简介 客户 服务", roles: ["intro", "audience", "companyName"], base: [...introIds, ...audienceIds], present: hasIntro || Boolean(m.audience) },
    { slot: "aboutIntro", query: "company introduction 公司 简介 介绍", roles: ["intro"], base: introIds, present: hasIntro },
    { slot: "audienceText", query: "audience customers who we serve 目标 客户 服务对象", roles: ["audience"], base: audienceIds, present: hasAudience },
  ];
  const slots = {};
  for (const spec of slotSpecs) {
    if (!spec.present) continue;
    const hits = index.retrieve(spec.query, { limit: 5, roles: spec.roles });
    slots[spec.slot] = {
      allowedEvidenceIds: [...new Set([...spec.base, ...hits.map((hit) => hit.evidence.id)])],
      retrievalHits: hits.map((hit) => ({ id: hit.evidence.id, score: hit.score })),
    };
  }

  const pending = DELIVERY_PAGES.flatMap((page) => pages[page]
    .filter((item) => item.pending)
    .map((item) => ({ page, labelKey: item.labelKey })));
  return { pages, slots, pending, companyIds, chromeIds: [...companyIds, ...brandIds] };
}

// ----------------------------------------------------------- components

// Role -> candidate kinds + preferred entry order. Scoring prefers a
// style-taxonomy match, then preference order, then evidence-driven
// boosts (rich materials get a high-impact hero, sparse materials a
// low-impact one, many selling points a card grid, …). Kinds that would
// imply facts the materials cannot supply (stats, testimonials,
// logo-cloud, faq) are never candidates.
const ROLE_COMPONENTS = {
  "hero-home": {
    kinds: ["hero"],
    preferred: [
      "payload-website--hero-medium-impact", "payload-website--hero-high-impact",
      "landwind--hero", "hyperui--hero", "tailblocks--hero",
      "payload-website--hero-low-impact", "hyperui--code-hero", "magicui--meteors-hero",
      "siteatlas--gallery-collage-hero",
    ],
  },
  // Inner pages open with a typographic pagehead band, not a hero
  // (2026-12-22). The reviewed library has no pagehead kind yet, so
  // the binding stays the low-impact title-band hero entry and the
  // static realization is the pagehead structure; data-role says
  // "pagehead" honestly instead of claiming a hero rendered.
  pagehead: {
    kinds: ["hero"],
    preferred: [
      "payload-website--hero-low-impact", "hyperui--hero", "tailblocks--hero",
      "payload-website--hero-medium-impact", "landwind--hero",
      "hyperui--code-hero", "magicui--meteors-hero", "payload-website--hero-high-impact",
    ],
  },
  feature: {
    kinds: ["feature-list", "feature", "feature-grid"],
    preferred: ["landwind--feature-list", "tailblocks--feature-cards", "magicui--bento-grid"],
  },
  "feature-alt": {
    kinds: ["feature", "feature-grid", "feature-list"],
    preferred: ["tailblocks--feature-cards", "magicui--bento-grid", "landwind--feature-list"],
  },
  "product-preview": {
    kinds: ["product-collection", "product-grid", "product-carousel"],
    preferred: ["hyperui--product-collection", "payload-ecommerce--three-item-grid", "payload-ecommerce--carousel"],
  },
  "product-grid": {
    kinds: ["product-grid", "product-collection", "product-carousel"],
    preferred: ["payload-ecommerce--three-item-grid", "hyperui--product-collection", "payload-ecommerce--carousel"],
  },
  "content-intro": { kinds: ["content"], preferred: ["payload-website--content"] },
  "content-audience": { kinds: ["content"], preferred: ["payload-website--content"] },
  "content-contact": { kinds: ["content"], preferred: ["payload-website--content"] },
  "content-history": { kinds: ["content", "archive"], preferred: ["payload-website--content", "payload-website--archive-block"] },
  "content-team": { kinds: ["content", "feature-grid"], preferred: ["payload-website--content", "tailblocks--feature-cards"] },
  "content-factory": { kinds: ["content"], preferred: ["payload-website--content"] },
  "factory-ledger": { kinds: ["archive", "content"], preferred: ["payload-website--archive-block", "payload-website--content"] },
  "factory-disclosure": { kinds: ["faq", "content"], preferred: ["hyperui--faq", "ducksss--faq-grid", "payload-website--content"] },
  specs: { kinds: ["archive", "content"], preferred: ["payload-website--archive-block", "payload-website--content"] },
  media: { kinds: ["media"], preferred: ["payload-website--media-block"] },
  "cms-articles": { kinds: ["archive", "content"], preferred: ["payload-website--archive-block", "payload-website--content"] },
  "cms-banners": { kinds: ["banner", "content"], preferred: ["payload-website--banner", "payload-website--content"] },
  pending: { kinds: ["banner", "content"], preferred: ["payload-website--banner", "payload-website--content"] },
  cta: {
    kinds: ["cta"],
    preferred: ["payload-website--call-to-action", "hyperui--cta", "tailblocks--cta"],
  },
  "contact-form": { kinds: ["contact-form"], preferred: ["payload-website--form"] },
  header: { kinds: ["site-chrome"], preferred: ["payload-website--header"] },
  footer: { kinds: ["site-chrome", "footer"], preferred: ["payload-website--footer", "hyperui--footer"] },
};

function pickComponent(library, role, taxonomy, { excludeIds = new Set(), hardExcludeIds = new Set(), boosts = {}, overlay = null, priorUses = null } = {}) {
  const spec = ROLE_COMPONENTS[role];
  if (!spec) throw fail(`No component role mapping for section role: ${role}`, "COMPONENT_BINDING_FAILED");
  const candidates = library.entries.filter((entry) => spec.kinds.includes(entry.kind) && !hardExcludeIds.has(entry.id));
  if (!candidates.length) {
    throw fail(`Component library has no reviewed component for role ${role} (kinds: ${spec.kinds.join(", ")})`, "COMPONENT_BINDING_FAILED");
  }
  const scored = candidates.map((entry) => {
    const preference = spec.preferred.indexOf(entry.id);
    let score = preference === -1 ? 0 : (spec.preferred.length - preference);
    if (entry.styles.includes(taxonomy)) score += 20;
    if (excludeIds.has(entry.id)) score -= 100;
    // Cross-page rotation: a component already bound for this role on
    // an earlier page is penalized so inner pages do not all bind the
    // identical entry when the reviewed library offers alternatives.
    // The penalty (12/use) is below the style-match bonus (20), so
    // rotation stays inside the chosen taxonomy while alternatives
    // exist; a sole candidate still binds (penalty, never a ban).
    if (priorUses) score -= 12 * (priorUses.get(entry.id) || 0);
    // Taxonomy floor: rotation must not push a style-matched entry
    // below off-taxonomy candidates — variety never buys an
    // off-style component. Reuse after exhausting matched candidates
    // is honest and reported by the repetition analyzer as such.
    if (entry.styles.includes(taxonomy)) score = Math.max(score, 20);
    score += boosts[entry.id] || 0;
    // Component feedback loop: approved quarantine/quality flags in
    // the library metadata overlay deprioritize (never hard-ban) an
    // entry, so a sole reviewed option for a role still binds.
    score -= overlayScorePenalty(overlay, entry.id);
    return { entry, score };
  }).sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
  return scored[0].entry;
}

function bindComponents(project, plan, taxonomy, overlay = null) {
  const library = loadComponentLibrary();
  const m = project.materials;
  const rich = project.assets.length > 0 && m.sellingPoints.length >= 3;
  const sparse = !m.company.intro && m.products.length === 0;
  const boostsByRole = {
    "hero-home": {
      ...(rich ? { "payload-website--hero-high-impact": 12 } : {}),
      ...(sparse ? { "payload-website--hero-low-impact": 12 } : {}),
    },
    feature: m.sellingPoints.length >= 4 ? { "magicui--bento-grid": 6, "tailblocks--feature-cards": 4 } : {},
    "product-grid": m.products.length >= 3 ? { "payload-ecommerce--three-item-grid": 6 } : { "hyperui--product-collection": 6 },
  };

  const usedByRolePage = new Map(); // `${page}:${role}` -> entry (pagehead/cta repeat)
  const chosenByRole = new Map();
  const usesByRole = new Map(); // role -> Map(componentId -> count)
  const occurrenceByRole = new Map(); // role -> sections bound so far
  const sections = [];
  for (const page of DELIVERY_PAGES) {
    for (const planned of plan.pages[page]) {
      const key = `${page}:${planned.role}`;
      // Pending sections bind independently even on the same page:
      // two gaps on one page should rotate banner/content, not stack
      // the identical panel component twice.
      let entry = planned.role === "pending" ? null : usedByRolePage.get(key);
      if (!entry) {
        // Differentiate repeated roles across pages where the library
        // offers an alternative (home hero vs inner heroes, home vs
        // about feature, preview vs full product grid, the two CTAs).
        const excludeIds = new Set();
        if (planned.role === "pagehead" && chosenByRole.has("hero-home")) excludeIds.add(chosenByRole.get("hero-home").id);
        if (planned.role === "feature-alt" && chosenByRole.has("feature")) excludeIds.add(chosenByRole.get("feature").id);
        if (planned.role === "product-grid" && chosenByRole.has("product-preview")) excludeIds.add(chosenByRole.get("product-preview").id);
        if (planned.role === "cta" && page !== "home" && chosenByRole.has("cta")) excludeIds.add(chosenByRole.get("cta").id);
        // The gallery collage hero is the gallery preset's home
        // surface only; hard-excluded (removed from candidates, not
        // merely penalized) so rotation can never pull it inside.
        const hardExcludeIds = planned.role !== "hero-home"
          ? new Set(["siteatlas--gallery-collage-hero"]) : new Set();
        entry = pickComponent(library, planned.role, taxonomy, {
          excludeIds, hardExcludeIds, boosts: boostsByRole[planned.role] || {}, overlay,
          priorUses: usesByRole.get(planned.role) || null,
        });
        usedByRolePage.set(key, entry);
        if (!chosenByRole.has(planned.role)) chosenByRole.set(planned.role, entry);
      }
      if (!usesByRole.has(planned.role)) usesByRole.set(planned.role, new Map());
      const roleUses = usesByRole.get(planned.role);
      roleUses.set(entry.id, (roleUses.get(entry.id) || 0) + 1);
      const variant = occurrenceByRole.get(planned.role) || 0;
      occurrenceByRole.set(planned.role, variant + 1);
      // variant: which occurrence of this role across the site this
      // section is. The renderer keys real layout variants off it
      // (bound-component realization), so a rotated binding is a
      // visible difference, not only a different data-component-id.
      sections.push({ ...planned, componentId: entry.id, componentKind: entry.kind, variant });
    }
  }
  const header = pickComponent(library, "header", taxonomy, {
    excludeIds: new Set([pickComponent(library, "footer", taxonomy, { overlay }).id]), overlay,
  });
  const footer = pickComponent(library, "footer", taxonomy, { excludeIds: new Set([header.id]), overlay });

  const uniqueEntries = new Map();
  for (const section of sections) {
    const entry = library.entries.find((item) => item.id === section.componentId);
    uniqueEntries.set(entry.id, entry);
  }
  uniqueEntries.set(header.id, header);
  uniqueEntries.set(footer.id, footer);
  if (uniqueEntries.size === 0) {
    throw fail("Component binding produced no components", "COMPONENT_BINDING_FAILED");
  }

  // Bind through component-planner against a registry seeded with the
  // reviewed library. One planner call per entry with that entry's
  // evidence only: planComponents matches by name OR kind, so a shared
  // evidence list would mis-bind same-kind entries (e.g. two heroes).
  const registry = new BlockRegistry();
  seedBlockRegistry(library, registry, { reviewerId: "delivery-service" });
  const allEvidence = libraryEvidence(library);
  for (const entry of uniqueEntries.values()) {
    if (entry.review?.status !== "approved") {
      throw fail(`Component ${entry.id} is not reviewed/approved`, "COMPONENT_BINDING_FAILED");
    }
    const result = planComponents({
      strategy: { blocks: [entry.name], locales: ["zh-CN", "en"] },
      evidence: allEvidence.filter((item) => item.evidenceId === `library:${entry.id}`),
      registry,
      projectId: project.id,
    });
    const planned = result.components[0];
    if (!planned || planned.status !== "approved" || planned.evidenceId !== `library:${entry.id}`) {
      throw fail(
        `Component ${entry.id} could not be bound as approved (planner status: ${planned?.status || "none"})`,
        "COMPONENT_BINDING_FAILED",
      );
    }
  }

  const pagesByComponent = new Map();
  for (const section of sections) {
    if (!pagesByComponent.has(section.componentId)) pagesByComponent.set(section.componentId, new Set());
    pagesByComponent.get(section.componentId).add(section.page);
  }
  for (const page of DELIVERY_PAGES) {
    for (const entry of [header, footer]) {
      if (!pagesByComponent.has(entry.id)) pagesByComponent.set(entry.id, new Set());
      pagesByComponent.get(entry.id).add(page);
    }
  }
  const componentsUsed = [...uniqueEntries.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) => ({
      id: entry.id,
      version: library.version,
      name: entry.name,
      kind: entry.kind,
      styles: [...entry.styles],
      license: entry.source.license,
      repository: entry.source.repository,
      commit: entry.source.commit,
      path: entry.source.path,
      pages: DELIVERY_PAGES.filter((page) => pagesByComponent.get(entry.id)?.has(page)),
    }));
  return { library, sections, header, footer, componentsUsed, taxonomy };
}

// ----------------------------------------------------- model copy slots

const SLOT_LIMITS = {
  heroLede: 240, aboutIntro: 1600, audienceText: 800,
};

function verbatimCopy(project, plan, evidenceById) {
  const m = project.materials;
  const copy = {};
  const cite = (slot, text) => {
    if (!plan.slots[slot] || !text) return;
    copy[slot] = {
      text,
      evidenceIds: plan.slots[slot].allowedEvidenceIds.slice(0, 5),
      source: "evidence-verbatim",
    };
  };
  // Verbatim heroLede = intro's first sentence (≤80 chars). A bare
  // company-name hero scored worse than the excerpt repetition
  // (prod visual gate 2027-01-01); About carries the full intro.
  const introText = String(m.company.intro || "").trim();
  const firstSentence = introText.split(/[。！？.!?]/)[0].trim();
  // Only when the excerpt is materially shorter than the full intro;
  // a one-sentence intro would make lede == aboutIntro verbatim.
  if (firstSentence && firstSentence.length <= 80
    && firstSentence.length + 20 < introText.length) cite("heroLede", `${firstSentence}。`);
  cite("aboutIntro", m.company.intro);
  cite("audienceText", m.audience);
  // Citations must be evidence that actually supports the verbatim
  // text; the allowed set is role-restricted, and verbatim text comes
  // from those same fields by construction.
  for (const slot of Object.keys(copy)) {
    copy[slot].evidenceIds = copy[slot].evidenceIds.filter((id) => evidenceById.has(id));
  }
  return copy;
}


// ------------------------------------------------- i18n localization
//
// Burn7 i18n-en: a rendered language version may only show customer
// facts that are (a) already written in that language, (b) language-
// neutral, or (c) a model translation of the cited evidence field
// that passed the deterministic guard in src/i18n.js. Source-language
// prose is NEVER rendered verbatim on the other language's pages
// (that was the old en+Chinese-materials mixed page), and a field
// whose translation is missing/rejected degrades honestly:
//   prose fields  -> empty, the section falls back to its Pending
//                    panel / pending mini-ledger;
//   name fields   -> retained verbatim (proper nouns may keep their
//                    original form, PRD v2.1) and recorded pending;
//   list items    -> dropped (selling points, spec rows), the
//                    section falls back to Pending when emptied.
// Core fields pending translation block publish (console gate reads
// report.i18n.pendingCore); preview still shows the honest state.

const CORE_FIELD_RE = /^(materials\.company\.(name|intro|address)|materials\.audience|materials\.pages\.|materials\.sellingPoints\[|materials\.products\[\d+\]\.(name|description)|cms\.articles\[\d+\]\.(title|summary|body)|cms\.columns\[\d+\]\.name|cms\.banners\[\d+\]\.title|cms\.settings\.seoTitle)/;

function translationFields(project) {
  const m = project.materials;
  const fields = [];
  const add = (id, value, role, apply) => {
    if (typeof value === "string" && value.trim()) fields.push({ id, value, role, apply });
  };
  add("materials.company.name", m.company.name, "name", (c, v) => { c.materials.company.name = v; });
  add("materials.company.intro", m.company.intro, "prose", (c, v) => { c.materials.company.intro = v; });
  add("materials.company.address", m.company.address, "name", (c, v) => { c.materials.company.address = v; });
  add("materials.brand.logoText", m.brand.logoText, "name", (c, v) => { c.materials.brand.logoText = v; });
  add("materials.audience", m.audience, "prose", (c, v) => { c.materials.audience = v; });
  add("materials.pages.homeHeroTitle", m.pages?.homeHeroTitle, "prose", (c, v) => { c.materials.pages.homeHeroTitle = v; });
  add("materials.pages.homeHeroIntro", m.pages?.homeHeroIntro, "prose", (c, v) => { c.materials.pages.homeHeroIntro = v; });
  add("materials.pages.aboutIntro", m.pages?.aboutIntro, "prose", (c, v) => { c.materials.pages.aboutIntro = v; });
  m.sellingPoints.forEach((point, i) => add(
    `materials.sellingPoints[${i}]`, point, "list-item",
    (c, v) => { c.materials.sellingPoints[i] = v; }));
  m.products.forEach((product, i) => {
    add(`materials.products[${i}].name`, product.name, "name", (c, v) => { c.materials.products[i].name = v; });
    add(`materials.products[${i}].description`, product.description, "prose", (c, v) => { c.materials.products[i].description = v; });
    add(`materials.products[${i}].imageAlt`, product.imageAlt, "prose", (c, v) => { c.materials.products[i].imageAlt = v; });
    product.specs.forEach((spec, j) => {
      add(`materials.products[${i}].specs[${j}].label`, spec.label, "spec", (c, v) => { c.materials.products[i].specs[j].label = v; });
      add(`materials.products[${i}].specs[${j}].value`, spec.value, "spec", (c, v) => { c.materials.products[i].specs[j].value = v; });
    });
  });
  const named = (list, prefix, getList) => (list || []).forEach((item, i) => {
    add(`${prefix}[${i}].name`, item.name, "name", (c, v) => { getList(c)[i].name = v; });
    add(`${prefix}[${i}].description`, item.description, "prose", (c, v) => { getList(c)[i].description = v; });
  });
  add("materials.factory.intro", m.factory?.intro, "prose", (c, v) => { c.materials.factory.intro = v; });
  add("materials.factory.location", m.factory?.location, "name", (c, v) => { c.materials.factory.location = v; });
  named(m.factory?.processes, "materials.factory.processes", (c) => c.materials.factory.processes);
  named(m.factory?.equipment, "materials.factory.equipment", (c) => c.materials.factory.equipment);
  named(m.factory?.qualityChecks, "materials.factory.qualityChecks", (c) => c.materials.factory.qualityChecks);
  named(m.factory?.certifications, "materials.factory.certifications", (c) => c.materials.factory.certifications);
  add("materials.history.intro", m.history?.intro, "prose", (c, v) => { c.materials.history.intro = v; });
  add("materials.history.founded", m.history?.founded, "name", (c, v) => { c.materials.history.founded = v; });
  (m.history?.milestones || []).forEach((item, i) => {
    add(`materials.history.milestones[${i}].title`, item.title, "name", (c, v) => { c.materials.history.milestones[i].title = v; });
    add(`materials.history.milestones[${i}].description`, item.description, "prose", (c, v) => { c.materials.history.milestones[i].description = v; });
  });
  (m.history?.team || []).forEach((member, i) => {
    add(`materials.history.team[${i}].name`, member.name, "name", (c, v) => { c.materials.history.team[i].name = v; });
    add(`materials.history.team[${i}].role`, member.role, "prose", (c, v) => { c.materials.history.team[i].role = v; });
    add(`materials.history.team[${i}].description`, member.description, "prose", (c, v) => { c.materials.history.team[i].description = v; });
  });
  project.assets.forEach((asset, i) => add(
    `assets[${i}].alt`, asset.alt, "prose", (c, v) => { c.assets[i].alt = v; }));
  const cms = project.cms || {};
  (cms.articles || []).forEach((a, i) => {
    add(`cms.articles[${i}].title`, a.title, "name", (c, v) => { c.cms.articles[i].title = v; });
    add(`cms.articles[${i}].summary`, a.summary, "prose", (c, v) => { c.cms.articles[i].summary = v; });
    add(`cms.articles[${i}].body`, a.body, "prose", (c, v) => { c.cms.articles[i].body = v; });
    add(`cms.articles[${i}].columnName`, a.columnName, "name", (c, v) => { c.cms.articles[i].columnName = v; });
  });
  (cms.columns || []).forEach((col, i) => add(
    `cms.columns[${i}].name`, col.name, "name", (c, v) => { c.cms.columns[i].name = v; }));
  (cms.banners || []).forEach((b, i) => {
    add(`cms.banners[${i}].title`, b.title, "name", (c, v) => { c.cms.banners[i].title = v; });
    add(`cms.banners[${i}].subtitle`, b.subtitle, "prose", (c, v) => { c.cms.banners[i].subtitle = v; });
  });
  (cms.links || []).forEach((l, i) => add(
    `cms.links[${i}].name`, l.name, "name", (c, v) => { c.cms.links[i].name = v; }));
  const settings = cms.settings || {};
  add("cms.settings.seoTitle", settings.seoTitle, "prose", (c, v) => { c.cms.settings.seoTitle = v; });
  add("cms.settings.seoDescription", settings.seoDescription, "prose", (c, v) => { c.cms.settings.seoDescription = v; });
  add("cms.settings.seoKeywords", settings.seoKeywords, "prose", (c, v) => { c.cms.settings.seoKeywords = v; });
  add("cms.settings.footerText", settings.footerText, "prose", (c, v) => { c.cms.settings.footerText = v; });
  return fields;
}

// Build the render view for one language. `translations` maps field
// id -> guard-passed translated text. Returns the localized project
// clone plus per-field accounting for report.i18n.
function localizedView(project, target, translations) {
  const clone = structuredClone(project);
  clone.language = target;
  const pending = [];
  const translated = [];
  const droppedSelling = new Set();
  const droppedSpecs = new Set(); // `${productIndex}:${specIndex}`
  for (const field of translationFields(project)) {
    if (!needsTranslation(field.value, target)) continue;
    const text = translations.get(field.id);
    if (text) {
      field.apply(clone, text);
      translated.push(field.id);
      continue;
    }
    pending.push({ id: field.id, role: field.role, core: CORE_FIELD_RE.test(field.id) });
    if (field.role === "prose") field.apply(clone, "");
    else if (field.role === "list-item") {
      const i = Number(field.id.match(/\[(\d+)\]/)[1]);
      droppedSelling.add(i);
    } else if (field.role === "spec") {
      const match = field.id.match(/products\[(\d+)\]\.specs\[(\d+)\]/);
      droppedSpecs.add(`${match[1]}:${match[2]}`);
    }
    // role "name": retained verbatim (proper noun), recorded pending.
  }
  if (droppedSelling.size) {
    clone.materials.sellingPoints = clone.materials.sellingPoints
      .filter((_, i) => !droppedSelling.has(i));
  }
  if (droppedSpecs.size) {
    clone.materials.products.forEach((product, i) => {
      product.specs = product.specs.filter((_, j) => !droppedSpecs.has(`${i}:${j}`));
    });
  }
  return { project: clone, pending, translated };
}

const TRANSLATION_FIELD_CAP = 120;
const TRANSLATION_CHAR_CAP = 24000;

function translationPrompt(target, fields, problemsById) {
  return [
    "TASK: TRANSLATE",
    `Translate each customer-supplied website field below into ${target === "en" ? "English" : "Simplified Chinese"}. These are evidence fields: translate faithfully and completely, add nothing, drop nothing.`,
    "Rules: preserve every number exactly as written (Chinese-numeral quantities become Arabic digits, e.g. 十年 -> 10 years; never convert units); preserve model numbers, dates, URLs, emails and certification codes verbatim; do not add prices, certifications, superlatives, locations or claims that are not in the source; a company/product name may be transliterated but never replaced with an invented legal name.",
    ...(problemsById && Object.keys(problemsById).length
      ? [`Your previous translation of these fields was rejected: ${JSON.stringify(problemsById)}. Fix every problem.`]
      : []),
    "Fields:",
    JSON.stringify(fields.map(({ id, value }) => ({ id, text: value })), null, 2),
    'Reply with JSON only: {"translations":{"<id>":"<translated text>"}}',
  ].join("\n");
}

// One bounded translation pass for one target language: fields that
// need translation, guard-validated per field, one retry carrying the
// guard problems for the failed fields only. Field-level isolation:
// a rejected field degrades to translation-pending, it never fails
// the whole generation and never renders unvalidated.
async function translateFields({ project, target, chatFn, forbidden, evidence }) {
  const needed = translationFields(project)
    .filter((field) => needsTranslation(field.value, target));
  const translations = new Map();
  if (!needed.length) return { translations, state: "not_needed", attempts: 0, needed };
  if (!chatFn) return { translations, state: "not_configured", attempts: 0, needed };
  // Bounded: over-cap fields stay translation-pending (reported),
  // they are not silently truncated into the prompt.
  const batch = [];
  let chars = 0;
  for (const field of needed) {
    if (batch.length >= TRANSLATION_FIELD_CAP || chars + field.value.length > TRANSLATION_CHAR_CAP) break;
    batch.push(field);
    chars += field.value.length;
  }
  let attempts = 0;
  let remaining = batch;
  let problemsById = null;
  let sawReply = false;
  while (remaining.length && attempts < 2) {
    attempts += 1;
    let reply;
    try {
      reply = await chatFn(translationPrompt(target, remaining, problemsById));
    } catch {
      return { translations, state: "failed", attempts, needed };
    }
    if (reply === null || reply === undefined) {
      return { translations, state: sawReply ? "partial" : "not_configured", attempts: 0, needed };
    }
    sawReply = true;
    const parsed = extractJson(reply);
    const raw = parsed?.translations && typeof parsed.translations === "object"
      ? parsed.translations : {};
    problemsById = {};
    const next = [];
    for (const field of remaining) {
      const text = typeof raw[field.id] === "string" ? raw[field.id].trim() : "";
      const problems = text
        ? validateTranslation({ source: field.value, translated: text, target, forbidden })
        : ["missing translation for this field"];
      if (!problems.length) translations.set(field.id, text);
      else { problemsById[field.id] = problems; next.push(field); }
    }
    remaining = next;
  }
  void evidence;
  return {
    translations,
    state: translations.size === needed.length ? "passed" : "partial",
    attempts,
    needed,
  };
}

const PRICE_CERT_PATTERNS = [
  /\b(price|pricing|certified|certification|certificate|iso\s?\d+|ce certified|fda|rohs)\b/i,
  /价格|报价|认证|证书|资质|检测报告/,
  /[$¥€£]\s?\d/,
];
const SUPERLATIVE_PATTERNS = [
  /\b(leading|best|largest|biggest|number one|no\.?\s?1|world[- ]class|guarantee[ds]?|top[- ]rated)\b/i,
  /领先|最好|最大|第一|唯一|保证|行业标杆/,
];

function numberTokens(text) {
  return (String(text).match(/\d+(?:[.,]\d+)?%?/g) || [])
    .map((token) => token.replace(/,/g, "").replace(/%$/, ""));
}

function overlapRatio(text, evidenceText) {
  const textTokens = new Set(tokenize(text).filter((token) => token.length > 1 || /[一-鿿]/.test(token)));
  if (textTokens.size < 8) return 1; // too short to judge; other checks apply
  const evidenceTokens = new Set(tokenize(evidenceText));
  let hits = 0;
  for (const token of textTokens) if (evidenceTokens.has(token)) hits += 1;
  return hits / textTokens.size;
}

function validateModelCopy(rawSlots, plan, evidenceById, forbidden) {
  const problems = [];
  const copy = {};
  if (!rawSlots || typeof rawSlots !== "object") {
    return { copy: null, problems: ["model copy is not a JSON object with slots"] };
  }
  for (const slot of Object.keys(plan.slots)) {
    const value = rawSlots[slot];
    const text = typeof value === "string" ? value.trim() : str(value?.text, 4000);
    const evidenceIds = Array.isArray(value?.evidenceIds) ? value.evidenceIds : [];
    if (!text) { problems.push(`${slot}: missing text`); continue; }
    if (text.length > SLOT_LIMITS[slot]) problems.push(`${slot}: text exceeds ${SLOT_LIMITS[slot]} characters`);
    if (/<[a-z][^>]*>/i.test(text)) problems.push(`${slot}: contains HTML markup`);
    const allowed = new Set(plan.slots[slot].allowedEvidenceIds);
    if (!evidenceIds.length) problems.push(`${slot}: cites no evidence`);
    for (const id of evidenceIds) {
      if (!allowed.has(id)) problems.push(`${slot}: cites evidence ${id} which is not allowed for this slot`);
    }
    const citedText = evidenceIds.map((id) => evidenceById.get(id)?.text || "").join("\n");
    // Cross-language copy (evidence in Chinese, site in English or
    // the reverse) is translation, not paraphrase: token overlap and
    // literal proper-noun matching would reject every faithful
    // translation. The deterministic translation guard takes over —
    // numbers preserved, price/cert/superlative equivalence across
    // languages, protected tokens verbatim, script residue checked.
    const copyLanguage = detectFieldLanguage(text);
    const evidenceLanguage = detectFieldLanguage(citedText);
    const crossLanguage = copyLanguage !== "neutral" && evidenceLanguage !== "neutral"
      && copyLanguage !== evidenceLanguage;
    if (crossLanguage) {
      for (const problem of validateTranslation({
        source: citedText, translated: text, target: copyLanguage, forbidden,
      })) problems.push(`${slot}: ${problem}`);
    }
    for (const pattern of crossLanguage ? [] : [...PRICE_CERT_PATTERNS, ...SUPERLATIVE_PATTERNS]) {
      const match = text.match(pattern);
      if (match && !citedText.toLowerCase().includes(match[0].toLowerCase())) {
        problems.push(`${slot}: unsupported price/certification/superlative claim "${match[0]}" not present in cited evidence`);
      }
    }
    const citedNumbers = new Set(numberTokens(citedText));
    for (const token of crossLanguage ? [] : numberTokens(text)) {
      if (!citedNumbers.has(token)) {
        problems.push(`${slot}: number "${token}" is not present in cited evidence`);
      }
    }
    // Chinese-numeral quantities （十年经验， 三家工厂…) are facts too.
    for (const match of crossLanguage ? [] : text.matchAll(/[零一二三四五六七八九十百千万两]+(?:年|家|个|款|项|人|台|套|平方米|㎡|%)/g)) {
      if (!citedText.includes(match[0])) {
        problems.push(`${slot}: quantity "${match[0]}" is not present in cited evidence`);
      }
    }
    // Capitalized proper nouns the evidence never mentions are the
    // classic invented-fact tell ("exports to Europe", "based in
    // Shenzhen" when the materials say neither).
    const citedLower = citedText.toLowerCase();
    for (const match of crossLanguage ? [] : text.matchAll(/(?<![.!?。！？]\s|^)\b[A-Z][a-z]{2,}\b/g)) {
      if (!citedLower.includes(match[0].toLowerCase())) {
        problems.push(`${slot}: proper noun "${match[0]}" is not present in cited evidence`);
      }
    }
    for (const term of forbidden) {
      if (text.toLowerCase().includes(term.toLowerCase())) {
        problems.push(`${slot}: contains forbidden content "${term}"`);
      }
    }
    const ratio = crossLanguage ? 1 : overlapRatio(text, citedText);
    if (ratio < 0.18) {
      problems.push(`${slot}: copy overlaps cited evidence by only ${Math.round(ratio * 100)}% — rewrite staying close to the evidence wording`);
    }
    copy[slot] = { text, evidenceIds, source: "model" };
  }
  // Cross-slot verbatim repetition would fail the console QA gate;
  // near-duplicate paraphrase of the same paragraph is the scored
  // repetition dimension, so it is rejected for regeneration too.
  const slotNames = Object.keys(copy);
  for (let i = 0; i < slotNames.length; i += 1) {
    for (let j = i + 1; j < slotNames.length; j += 1) {
      const a = copy[slotNames[i]].text;
      const b = copy[slotNames[j]].text;
      if (a.length >= 40 && a === b) {
        problems.push(`${slotNames[i]} and ${slotNames[j]} are identical long paragraphs`);
      } else if (a.length >= 40 && b.length >= 40
        && jaccard(bigramSet(a), bigramSet(b)) >= 0.82) {
        problems.push(`${slotNames[i]} and ${slotNames[j]} are near-duplicate paragraphs — write each slot for its page role in different wording`);
      }
    }
  }
  return { copy: problems.length ? null : copy, problems };
}

function extractJson(text) {
  if (typeof text !== "string") return null;
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
}

function copyPrompt(project, plan, evidence, forbidden, problems) {
  const slotLines = Object.keys(plan.slots).map((slot) => (
    `- ${slot}: max ${SLOT_LIMITS[slot]} characters; allowed evidence ids: ${plan.slots[slot].allowedEvidenceIds.join(", ")}`
  ));
  return [
    "TASK: COPY",
    `Write website copy in ${project.language === "en" ? "English" : "Chinese"} for the slots below, using ONLY the cited customer evidence.`,
    "Rules: every slot must cite evidence ids from its allowed list; stay close to the evidence wording; do not invent facts, numbers, prices, certifications, customers, locations or superlatives; anything not in the evidence must be omitted, never filled in.",
    "If the evidence is written in a different language than the copy, translate it faithfully: preserve every number exactly (Chinese-numeral quantities become Arabic digits, never convert units), preserve model numbers/dates/codes verbatim, and add no claim the evidence does not make in its own language.",
    "Differentiation: heroLede is one short buyer-facing sentence; aboutIntro is the fuller company introduction in different wording; audienceText names only who the offer serves. Never repeat the same sentence or claim across slots.",
    ...(forbidden.length ? [`Never mention: ${forbidden.join("; ")}`] : []),
    ...(problems?.length ? [`Your previous attempt was rejected: ${problems.join("; ")}. Fix every problem.`] : []),
    "Evidence:",
    JSON.stringify(evidence.map(({ id, source, text }) => ({ id, source, text })), null, 2),
    "Slots:",
    ...slotLines,
    'Reply with JSON only: {"slots":{"<slot>":{"text":"...","evidenceIds":["..."]}}}',
  ].join("\n");
}

// -------------------------------------------------------------- render

function pendingPanel(label, L, labelKey = "") {
  const body = L.pendingBodies?.[labelKey]
    || (/factory|quality|工厂|品质/i.test(label) ? (L.pendingBodyFactory || L.pendingBody)
    : /history|team|历程|团队/i.test(label) ? (L.pendingBodyAbout || L.pendingBody) : L.pendingBody);
  // Designed pending state: topic title + honest body on the left,
  // a confirm-via-inquiry topic ledger on the right. The gap stays
  // explicitly Pending (tag + per-topic status); no CTA button here
  // (the page's inquiry section owns the ask, no duplicate CTA).
  const topic = L.pendingTopics?.[labelKey];
  const title = topic?.title || label;
  const checklist = topic?.items?.length
    ? `<div class="sp-pending-checklist"><p class="sp-pending-checklist-title">${esc(L.pendingChecklistTitle)}</p><ul>${topic.items.map((item) => `<li><span>${esc(item)}</span><span class="sp-pending-status">${esc(L.pendingStatus)}</span></li>`).join("")}</ul></div>`
    : "";
  return `<div class="sp-pending-panel"${labelKey ? ` data-pending-topic="${esc(labelKey)}"` : ""}><div class="sp-pending-main"><p class="sp-pending-kicker"><span class="sp-pending-tag">Pending</span><span>${esc(L.pendingKicker)}</span></p><h3>${esc(title)}</h3><p class="sp-pending-body">${esc(body)}</p></div>${checklist}</div>`;
}

// Per-product missing detail as one small ledger instead of stacked
// Pending lines (photo placeholder + description + specs each shouting
// Pending read as three defects; one designed state reads as one gap).
function pendingMini(L, items) {
  if (!items.length) return "";
  return `<div class="sp-pending-mini"><p class="sp-pending-mini-title"><span class="sp-pending-tag">Pending</span><span>${esc(L.pendingProductTitle)}</span></p><ul>${items.map((item) => `<li><span>${esc(item)}</span><span class="sp-pending-status">${esc(L.pendingStatus)}</span></li>`).join("")}</ul></div>`;
}

// Relative href from a page directory (segments from site root) to a
// target page (segments from site root; [] = primary home). Always
// ./- or ../-prefixed so console QA link checking sees it.
function relativeHref(fromDir, toSegs) {
  let common = 0;
  while (common < fromDir.length && common < toSegs.length
    && fromDir[common] === toSegs[common]) common += 1;
  const ups = fromDir.length - common;
  const rest = toSegs.slice(common).join("/");
  if (!ups) return rest ? `./${rest}` : "./";
  return "../".repeat(ups) + rest;
}

// One <img> shape for every generated image (perf budget, burn7):
// known intrinsic size is written as width/height so the browser can
// reserve the box before download (complements the aspect-ratio
// containers; object-fit:cover still governs cropping). Exactly the
// LCP image is eager + fetchpriority="high" (pageShell preloads that
// same file); everything else is lazy + decoding="async". No srcset:
// no resized variants exist on disk, and inventing URLs would 404.
function imgTag(asset, { src, alt, lcp = false }) {
  const dims = asset?.width > 0 && asset?.height > 0
    ? ` width="${Math.round(asset.width)}" height="${Math.round(asset.height)}"` : "";
  const priority = lcp
    ? ' loading="eager" fetchpriority="high"'
    : ' loading="lazy" decoding="async"';
  return `<img src="${esc(src)}" alt="${esc(alt)}"${dims}${priority}>`;
}

// Image-quality floor for rendered imagery (prod blind run
// 2027-01-01: a 1px upload stretched across the hero read as an
// indistinct gradient panel and the visual gate failed the whole
// generation, trust 4/hero 4). Known-tiny assets never render as
// photography: hero falls back to the product-line index, product
// cards to the honest photo-pending placeholder. Unknown dimensions
// (legacy assets) stay usable — absence of metadata is not evidence
// of a bad image.
export const HERO_IMAGE_MIN_WIDTH = 480;
export const CARD_IMAGE_MIN_WIDTH = 240;
export function assetUsableAsPhoto(asset, minWidth) {
  if (!asset) return false;
  if (!(asset.width > 0)) return true;
  return asset.width >= minWidth;
}

function productMedia(project, product, L, assetPrefix = "") {
  const found = project.assets.find((a) => a.id && a.id === product.assetId)
    || (product.imageAlt ? project.assets.find((a) => a.alt && a.alt === product.imageAlt) : null);
  const asset = assetUsableAsPhoto(found, CARD_IMAGE_MIN_WIDTH) ? found : null;
  // Effective provenance: explicit product kind wins, then the asset's
  // own kind. Virtual imagery (asset or placeholder) always carries
  // the visible label; a real replacement removes it.
  const kind = product.imageKind || asset?.kind || "";
  const virtualLabel = kind === "virtual"
    ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : "";
  if (asset) {
    return `<figure class="sp-media">${imgTag(asset, { src: `${assetPrefix}assets/${asset.fileName}`, alt: product.imageAlt || asset.alt || product.name })}${virtualLabel}</figure>`;
  }
  const mark = esc(String(product.name || "").trim().charAt(0).toUpperCase());
  const placeholderInner = `${mark ? `<span class="sp-image-placeholder-mark" aria-hidden="true">${mark}</span>` : ""}<span class="sp-image-placeholder-note">${esc(L.photoPending)}</span>`;
  if (kind === "virtual") {
    return `<div class="sp-image-placeholder" style="position:relative" role="img" aria-label="${esc(L.virtualLabel)}">${placeholderInner}${virtualLabel}</div>`;
  }
  return `<div class="sp-image-placeholder" role="img" aria-label="${esc(L.photoPending)}">${placeholderInner}</div>`;
}

function productCard(project, product, L, { full = false, compact = false, assetPrefix = "" } = {}) {
  if (compact) {
    // Home preview is a navigation surface, not a second catalogue:
    // name + image + one-line excerpt + catalogue link. Full specs
    // and Pending detail live once, on the products page. The excerpt
    // matters: without it, a no-photo home repeats the hero
    // product-line index verbatim (name + placeholder + same link),
    // which the visual gate scored repetition 6 / deliverable=false
    // on prod 2027-01-01 despite overall 8.
    const excerpt = String(product.description || "").split(/[。！？.!?]/)[0].trim().slice(0, 60);
    return `<article class="sp-card sp-card-compact" data-reveal>${productMedia(project, product, L, assetPrefix)}<h3>${esc(product.name)}</h3>${excerpt ? `<p class="sp-card-excerpt">${esc(excerpt)}。</p>` : ""}<p><a class="sp-card-link" href="./products">${esc(L.viewCatalog)}</a></p></article>`;
  }
  const missing = [];
  let description = "";
  let specs = "";
  if (full) {
    if (product.description) description = `<p>${esc(product.description)}</p>`;
    else missing.push(L.descriptionTitle);
    if (product.specs.length) {
      specs = `<table class="sp-spec-table"><tbody>${product.specs.map((s) => `<tr><th>${esc(s.label)}</th><td>${esc(s.value)}</td></tr>`).join("")}</tbody></table>`;
    } else missing.push(L.specsTitle);
  } else if (product.specs.length) {
    description = `<ul class="sp-spec-list">${product.specs.slice(0, 3).map((s) => `<li>${esc(s.label)}: ${esc(s.value)}</li>`).join("")}</ul>`;
  } else {
    missing.push(L.specsTitle);
  }
  return `<article class="sp-card" data-reveal>${productMedia(project, product, L, assetPrefix)}<h3>${esc(product.name)}</h3>${description}${specs}${pendingMini(L, missing)}</article>`;
}

function inquiryForm(project, L, language = "zh") {
  const f = L.form;
  const field = (name, label, type = "text", required = false, maxLength = 200) => (
    `<label>${esc(label)}${required ? " *" : ""}<input name="${name}" type="${type}" maxlength="${maxLength}"${required ? " required" : ""}></label>`
  );
  return `<form class="sp-form" method="post" action="/api/sites/${esc(project.slug)}/inquiry" data-siteatlas-form="inquiry">
<div data-siteatlas-inquiry-status data-sitepilot-inquiry-status hidden role="status"></div>
<input type="hidden" name="language" value="${esc(language)}">
${field("company", f.company)}
${field("contactPerson", f.contactPerson, "text", false, 120)}
${field("email", f.email, "email", true)}
${field("countryRegion", f.countryRegion, "text", false, 120)}
${field("productLine", f.productLine)}
<label>${esc(f.message)} *<textarea name="message" rows="5" maxlength="4000" required></textarea></label>
<label class="sp-honeypot" aria-hidden="true"><span>${language === "en" ? "Website" : "网站地址"}</span><input type="text" name="websiteUrl" tabindex="-1" autocomplete="off"></label>
<label class="sp-consent"><input name="consent" type="checkbox" value="yes" required><span>${esc(f.consent)}</span></label>
<p data-siteatlas-privacy-note data-sitepilot-privacy-note>${esc(f.privacy)}</p>
<button type="submit">${esc(f.submit)}</button>
</form>
<script>(function(){var p=new URLSearchParams(location.search);var s=p.get("inquiry");if(s!=="received"&&s!=="error")return;document.querySelectorAll("[data-siteatlas-inquiry-status]").forEach(function(el){el.textContent=s==="received"?${JSON.stringify(L.received)}:${JSON.stringify(L.failed)};el.hidden=false;el.scrollIntoView({block:"center"});});var u=new URL(location.href);u.searchParams.delete("inquiry");history.replaceState(null,"",u.toString());})();</script>`;
}

// Gallery collage hero (画廊拼贴): customer assets only; fewer than
// 3 images degrade to a static gallery layout, none to copy-only.
function galleryHero({ project, heroTitle, companyName, heroText, attrs, L, assetPrefix = "" }) {
  const assets = (Array.isArray(project.assets) ? project.assets : [])
    .filter((asset) => asset && typeof asset.fileName === "string" && asset.fileName.trim())
    .filter((asset) => assetUsableAsPhoto(asset, CARD_IMAGE_MIN_WIDTH))
    .slice(0, 5);

  const title = heroTitle || companyName || "";
  const description = heroText || "";
  const scatter = [
    { gx: "-108px", gy: "68px", gr: "-9deg", gs: "0.58" },
    { gx: "112px", gy: "72px", gr: "12deg", gs: "0.76" },
    { gx: "88px", gy: "-96px", gr: "-11deg", gs: "0.74" },
    { gx: "-98px", gy: "-80px", gr: "9deg", gs: "0.77" },
    { gx: "106px", gy: "-54px", gr: "-8deg", gs: "0.75" },
  ];

  const renderTile = (asset, index, animated) => {
    const tileClass = index === 0
      ? "sp-gallery-card--lead"
      : `sp-gallery-card--tile-${index + 1}`;
    const vars = scatter[index] || scatter[0];
    const virtualLabel = asset.kind === "virtual"
      ? `<span class="sp-gallery-virtual-label">${esc(L.virtualLabel)}</span>`
      : "";
    const style = animated
      ? ` style="--gx:${vars.gx};--gy:${vars.gy};--gr:${vars.gr};--gs:${vars.gs}"`
      : "";

    return `<figure class="sp-gallery-card ${tileClass}"${animated ? ' data-sp-gallery-tile=""' : ""}${style}>
      ${imgTag(asset, { src: `${assetPrefix}assets/${asset.fileName}`, alt: asset.alt || "", lcp: index === 0 })}
      ${virtualLabel}
    </figure>`;
  };

  const copy = `<div class="sp-gallery-copy">
    <p class="sp-gallery-eyebrow">${esc(L.galleryEyebrow || "GALLERY")}</p>
    <h1 class="sp-gallery-title">${esc(title)}</h1>
    ${description
      ? `<p class="sp-gallery-description">${esc(description)}</p>`
      : ""}
    <div class="sp-gallery-actions">
      <a class="sp-gallery-button" href="./products">${esc(L.viewProducts)}</a>
      <a class="sp-gallery-button sp-gallery-button--secondary" href="./contact">${esc(L.sendInquiry)}</a>
    </div>
  </div>`;

  if (assets.length >= 3) {
    return `<section class="sp-gallery-hero"${attrs}>
      <div class="sp-gallery-stage" data-sp-gallery-stage="">
        <div class="sp-gallery-sticky">
          ${copy}
          <div class="sp-gallery-board">
            ${assets.map((asset, index) => renderTile(asset, index, true)).join("")}
          </div>
        </div>
      </div>
    </section>`;
  }

  if (assets.length) {
    return `<section class="sp-gallery-hero sp-gallery-hero--static"${attrs}>
      ${copy}
      <div class="sp-gallery-static sp-gallery-static--${assets.length}">
        ${assets.map((asset, index) => renderTile(asset, index, false)).join("")}
      </div>
    </section>`;
  }

  return `<section class="sp-gallery-hero sp-gallery-hero--static sp-gallery-hero--empty"${attrs}>
    ${copy}
  </section>`;
}

// Render one language version. `project` is already the localized
// view for view.language (see localizedView); view carries the
// bilingual routing facts: which language is primary (served at the
// site root), whether a secondary version exists under /<lang>/, and
// therefore where the language switcher and hreflang alternates
// point. Single-language renders are byte-compatible with before:
// no switcher, no alternates, asset paths unchanged.
function renderPages(project, plan, bound, copy, evidence = [], view = {}) {
  const language = view.language || project.language;
  const primaryLanguage = view.primaryLanguage || language;
  const bilingual = view.bilingual === true;
  const baseSegs = (lang) => (lang === primaryLanguage ? [] : [lang]);
  const baseDepth = baseSegs(language).length;
  const assetPrefixCore = "../".repeat(baseDepth);
  const m = project.materials;
  const L = LABELS[language];
  const companyName = m.company.name || project.name || project.slug;
  const wordmark = m.brand.logoText || companyName;
  const primary = m.brand.primaryColor || project.colors.primary;
  const css = themeCss({
    color: { primary, surface: project.colors.surface, text: project.colors.text },
    spacing: { unit: 4, section: /紧凑|compact/i.test(project.style) ? 64 : 96 },
    typography: {
      body: "system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif",
      heading: project.style === "clay"
        ? "'Songti SC', 'STSong', 'SimSun', 'Songti TC', serif"
        : "system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    },
  }, project.style, language);
  // Small component-role treatments on top of the shared theme so the
  // bound component kind is visible in the static rendering, not only
  // in data attributes.
  const roleCss = `
.sp-pagehead-variant-1 .sp-pagehead-inner { text-align: center; }
.sp-pagehead-variant-1 .sp-pagehead-title, .sp-pagehead-variant-1 .sp-pagehead-lede { margin-inline: auto; }
.sp-pagehead-variant-1 .sp-crumb { justify-content: center; }
.sp-pagehead-variant-1 .sp-pagehead-rule { margin-inline: auto; }
.sp-pagehead-variant-2 .sp-pagehead-rule { width: 144px; }
.sp-pagehead-variant-3 .sp-pagehead-inner { text-align: end; }
.sp-pagehead-variant-3 .sp-crumb { justify-content: flex-end; }
.sp-pagehead-variant-3 .sp-pagehead-title, .sp-pagehead-variant-3 .sp-pagehead-lede { margin-inline-start: auto; }
.sp-pagehead-variant-3 .sp-pagehead-rule { margin-inline-start: auto; }
.sp-section.sp-cta-variant-1 .sp-cta { text-align: center; justify-content: center; }
.sp-section.sp-cta-variant-2 .sp-cta { border-inline-start: 6px solid var(--sp-primary, currentColor); }
.sp-card-compact h3 { margin-bottom: 8px; }
.sp-section[data-component-kind="banner"] .sp-pending-panel { border-style: solid; }
.sp-section[data-role="feature-alt"] .sp-chip { font-size: 1rem; padding: 10px 18px; }
.sp-section[data-component-kind="archive"] .sp-card { padding: clamp(20px, 4vw, 40px); }
.sp-section[data-component-kind="media"] .sp-media { aspect-ratio: 16 / 10; }
.sp-hero[data-component-kind="hero"] .sp-hero-figure img { width: 100%; height: 100%; object-fit: cover; }
.sp-article { max-width: 46rem; margin: 0 auto; }
.sp-article h1 { font-size: clamp(1.9rem, 4.5vw, 2.9rem); line-height: 1.18; margin: 14px 0 16px; }
.sp-article-meta { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 22px; }
.sp-article-lede { font-size: 1.125rem; line-height: 1.75; }
.sp-article-body p { line-height: 1.9; margin: 0 0 1.1em; }
.sp-article-cover { margin: 0 0 26px; position: relative; }
.sp-article-cover img { width: 100%; border-radius: 20px; display: block; }
.sp-article-related { margin-top: 40px; }
a.sp-chip { text-decoration: none; }
${bilingual ? ".sp-lang-switch { font-weight: 700; text-decoration: none; white-space: nowrap; }" : ""}
.sp-translation-pending { color: var(--sp-muted, inherit); font-style: italic; }`;

  // Article detail + column routes (burn6): one route table from the
  // front projection (published articles / visible columns only).
  // Extra pages share this shell; depth-1 pages (articles/<slug>,
  // columns/<slug>) link back with ../ so both publish forms
  // (subdomain root and /sites/<slug>/ path) resolve.
  // Route table is language-independent (slugs derive from ids /
  // explicit slugs, never from translated titles): the pipeline
  // computes it once from the primary project and both language
  // renders share it, merging localized article text by frontIndex.
  const articleRoutes = view.articleRoutes
    ? {
      index: view.articleRoutes.index,
      articles: view.articleRoutes.articles.map((route) => {
        const local = project.cms?.articles?.[route.frontIndex] || {};
        return {
          ...route,
          title: local.title || route.title,
          summary: local.summary ?? route.summary,
          body: local.body ?? route.body,
          columnName: local.columnName ?? route.columnName,
          tags: local.tags || route.tags,
          cover: local.cover || route.cover,
        };
      }),
      columns: view.articleRoutes.columns.map((route) => {
        const local = (project.cms?.columns || []).find((c) => c.id === route.id);
        return { ...route, name: local?.name || route.name };
      }),
    }
    : buildArticleRoutes(project.cms || {});
  const navFor = (prefix) => {
    const items = DELIVERY_PAGES.map((page) => ({ href: `${prefix}${page === "home" ? "" : page}`, label: L[page] }));
    if (articleRoutes.index) {
      items.splice(items.length - 1, 0, { href: `${prefix}articles`, label: L.articlesTitle });
    }
    return items.map((item) => `<a href="${esc(item.href)}">${esc(item.label)}</a>`).join("");
  };
  const companyEvidenceAttr = plan.chromeIds.length
    ? ` data-evidence-ids="${esc(plan.chromeIds.join(" "))}"` : "";

  const sectionAttrs = (section) => {
    const evidenceIds = [...new Set([
      ...section.evidenceIds,
      ...(section.slot && copy[section.slot] ? copy[section.slot].evidenceIds : []),
    ])];
    return ` data-component-id="${esc(section.componentId)}" data-component-kind="${esc(section.componentKind)}" data-role="${esc(section.role)}"`
      + (evidenceIds.length ? ` data-evidence-ids="${esc(evidenceIds.join(" "))}"` : "")
      + (section.pending ? ' data-pending="true"' : "");
  };

  // Hero visual (burn5): the first viewport must show what the
  // supplier sells, from evidence only. Customer/virtual product
  // imagery leads (caption = the matched product name, virtual
  // assets labeled); with no imagery the panel becomes a product-line
  // index (supplied names + first supplied spec per line) instead of
  // an empty gradient; with neither, an honest Pending card. The
  // sp-hero-panel class stays for preset layout rules.
  const heroPanel = () => {
    const assets = (Array.isArray(project.assets) ? project.assets : [])
      .filter((asset) => asset && typeof asset.fileName === "string" && asset.fileName.trim())
      .filter((asset) => assetUsableAsPhoto(asset, HERO_IMAGE_MIN_WIDTH));
    const productFor = (asset) => m.products.find((prod) => prod.assetId && prod.assetId === asset.id);
    if (assets.length) {
      const [main, second] = assets;
      const caption = productFor(main)?.name || main.alt || "";
      const virtualChip = (asset) => asset.kind === "virtual"
        ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : "";
      const secondCard = second
        ? `<figure class="sp-hero-figure-second">${imgTag(second, { src: `${assetPrefixCore}assets/${second.fileName}`, alt: second.alt || productFor(second)?.name || companyName })}${virtualChip(second)}</figure>`
        : "";
      return `<div class="sp-hero-panel sp-hero-visual"><figure class="sp-hero-figure">${imgTag(main, { src: `${assetPrefixCore}assets/${main.fileName}`, alt: main.alt || caption || companyName, lcp: true })}${caption ? `<figcaption class="sp-hero-caption"><span class="sp-hero-caption-name">${esc(caption)}</span>${virtualChip(main)}</figcaption>` : virtualChip(main)}</figure>${secondCard}</div>`;
    }
    if (m.products.length) {
      const rows = m.products.slice(0, 4).map((prod) => {
        const spec = prod.specs?.[0];
        return `<li><span class="sp-hero-index-name">${esc(prod.name)}</span>${spec ? `<span class="sp-hero-index-spec">${esc(spec.label)} · ${esc(spec.value)}</span>` : ""}</li>`;
      }).join("");
      return `<div class="sp-hero-panel sp-hero-visual"><div class="sp-hero-index"><p class="sp-hero-index-head">${esc(L.productLines || L.productsTitle)}</p><ul>${rows}</ul><a class="sp-hero-index-link" href="./products">${esc(L.viewCatalog)}</a></div></div>`;
    }
    return `<div class="sp-hero-panel sp-hero-visual"><div class="sp-hero-index sp-hero-index--pending"><span class="sp-pending-tag">Pending</span><h2>${esc(L.productsTitle)}</h2><p>${esc(L.pendingBody)}</p></div></div>`;
  };

  // contactVisibility (CMS settings) is enforced in the generated
  // artifact itself: a hidden channel never appears in static HTML,
  // meta description or evidence-driven contact facts.
  const contactVisibility = project.cms?.settings?.contactVisibility
    || { email: true, phone: true, address: true };
  const visibleContact = {
    email: contactVisibility.email !== false ? m.company.contactEmail : "",
    phone: contactVisibility.phone !== false ? m.company.phone : "",
    address: contactVisibility.address !== false ? m.company.address : "",
  };
  const contactLines = () => {
    const lines = [];
    if (visibleContact.email) lines.push(`<li>${esc(L.emailLabel)}${esc(L.labelColon)}<a href="mailto:${esc(visibleContact.email)}">${esc(visibleContact.email)}</a></li>`);
    if (visibleContact.phone) lines.push(`<li>${esc(L.phone)}${esc(L.labelColon)}${esc(visibleContact.phone)}</li>`);
    if (visibleContact.address) lines.push(`<li>${esc(L.address)}${esc(L.labelColon)}${esc(visibleContact.address)}</li>`);
    return lines;
  };

  // Inner-page structure from the composer: pagehead + anchor bar
  // over the page's own sections (2026-12-22). Anchor labels are the
  // sections' localized titles; Pending sections anchor to their
  // Pending label so the bar never promises content that is absent.
  const anchorLabel = (section) => (section.pending
    ? (L[section.labelKey] || L.introPending)
    : ({
      "content-intro": L.companyIntroTitle, "content-audience": L.audience,
      "content-history": L.historyTitle, "content-team": L.teamTitle,
      "product-grid": L.productsCatalogTitle, "content-factory": L.factoryTitle,
      "factory-ledger": m.factory?.processes?.length ? L.processesTitle : L.qualityTitle, "factory-disclosure": L.certificationsTitle,
      "content-contact": L.contactDetails, "contact-form": L.inquiryTitle,
      cta: L.ctaTitles?.[section.page] || L.inquiryTitle,
    }[section.role] || L[section.page]));
  const structures = {};
  const anchorIdBySection = new Map();
  for (const page of DELIVERY_PAGES) {
    const pageSections = bound.sections.filter((section) => section.page === page);
    const structure = innerPageStructure({
      page, displayName: L[page], homeLabel: L.home,
      // CTA and Pending sections are not anchor targets: the bar
      // must not promise absent content or duplicate the inquiry ask.
      items: pageSections.filter((section) => !["hero-home", "cta"].includes(section.role) && !section.pending)
        .map((section) => ({ key: section.pending ? `pending-${section.labelKey}` : section.role, label: anchorLabel(section) })),
    });
    structures[page] = structure;
    const anchorable = pageSections.filter((section) => !["hero-home", "pagehead", "cta"].includes(section.role) && !section.pending);
    structure.anchors.forEach((anchor, i) => {
      if (anchorable[i]) anchorIdBySection.set(anchorable[i], anchor.id);
    });
  }
  const anchorBar = (page) => {
    const structure = structures[page];
    if (!structure?.anchorBar) return "";
    return `<nav class="sp-anchorbar" data-role="anchorbar" data-siteatlas-chrome="true" aria-label="${esc(L.anchorNavLabel)}"><div class="sp-anchorbar-inner">${structure.anchors.map((anchor) => `<a href="#${esc(anchor.id)}">${esc(anchor.label)}</a>`).join("")}</div></nav>`;
  };
  const factGrid = (facts) => (facts.length
    ? `<div class="sp-fact-grid">${facts.map((fact) => `<div class="sp-fact"><span class="sp-fact-label">${esc(fact.label)}</span><span class="sp-fact-value">${esc(fact.value)}</span>${fact.note ? `<span class="sp-fact-note">${esc(fact.note)}</span>` : ""}</div>`).join("")}</div>`
    : "");
  const ledgerTable = (caption, rows, headLabel = L.nameLabel) => (rows.length
    ? `<div class="sp-ledger-wrap"><table class="sp-ledger"><caption>${esc(caption)}</caption><thead><tr><th scope="col">${esc(headLabel)}</th><th scope="col">${esc(L.detailLabel)}</th></tr></thead><tbody>${rows.map((row) => `<tr><th scope="row">${esc(row.head)}</th><td>${row.title ? `<strong>${esc(row.title)}</strong>` : ""}${esc(row.body || "")}</td></tr>`).join("")}</tbody></table></div>`
    : "");

  const renderSection = (section) => {
    const anchorId = anchorIdBySection.get(section);
    const attrs = sectionAttrs(section) + (anchorId ? ` id="${esc(anchorId)}"` : "");
    if (section.pending) {
      return `<section class="sp-section sp-pending-section"${attrs}>${pendingPanel(L[section.labelKey] || L.introPending, L, section.labelKey)}</section>`;
    }
    switch (section.role) {
      case "hero-home": {
        // Admin-edited hero intro is customer-supplied evidence and
        // renders verbatim (excerpted only if it would duplicate the
        // about intro verbatim across pages); otherwise model /
        // verbatim copy fills the slot as before.
        const heroIntro = m.pages?.homeHeroIntro || "";
        const aboutText = m.pages?.aboutIntro || m.company.intro || "";
        const overlapsAbout = (text) => Boolean(text) && [aboutText, m.audience].some((other) => {
          if (!other) return false;
          const a = text.replace(/\s+/g, ""); const b = other.replace(/\s+/g, "");
          // A short lede excerpting the intro is normal hero copy;
          // dropping it left a bare company-name hero the visual
          // gate flagged (prod 2027-01-01: "buyers must piece
          // together capabilities"). Only long near-duplicates drop.
          if (a.length > 80 && (b.includes(a) || a.includes(b))) return true;
          return text.length > 80 && other.length >= 40
            && jaccard(bigramSet(text), bigramSet(other)) >= 0.82;
        });
        const heroCandidate = heroIntro || copy.heroLede?.text || "";
        const heroText = overlapsAbout(heroCandidate) ? "" : heroCandidate;
        // No hero copy: omit the lede entirely (burn8). The old
        // fallback rendered the about-page kicker ("公司介绍与服务
        // 对象") as the hero subtitle, which read as a placeholder
        // on every no-model generation; splicing selling points or
        // repeating the audience eyebrow would invent or duplicate
        // copy. The gap stays explicitly Pending on the about page.
        const ledeText = typeof heroText === "string" ? heroText.trim() : "";
        const lede = ledeText ? `<p class="sp-hero-lede">${esc(ledeText)}</p>` : "";
        const heroTitle = m.pages?.homeHeroTitle || companyName;
        const counters = evidencedCounters(m.products, [m.company.intro, m.audience, ...m.sellingPoints, ...m.products.flatMap((prod) => [prod.name, prod.description, ...prod.specs.map((spec) => spec.value)])].join(" "), L.productLines);
        const counterRow = counters.length ? `<div class="sp-counter-row" data-reveal>${counters.map((c) => `<div class="sp-counter"><span class="sp-counter-value" data-counter="${c.value}" data-counter-suffix="${esc(c.suffix)}">${c.value}${esc(c.suffix)}</span><span class="sp-counter-label">${esc(c.label)}</span></div>`).join("")}</div>` : "";
        if (project.style === "gallery") {
          return galleryHero({ project, heroTitle, companyName, heroText, attrs, L, assetPrefix: assetPrefixCore });
        }
        // Eyebrow = supplied audience (first clause if long); with no
        // audience it is omitted rather than filled with a nav label.
        const audienceClause = (m.audience || "").split(/[，、；;]/)[0].trim();
        const eyebrow = audienceClause.length <= (language === "en" ? 48 : 28)
          ? audienceClause : "";
        const marqueeItems = m.products.map((prod) => prod.name).filter(Boolean);
        const marquee = marqueeItems.length >= 5 ? `<div class="sp-marquee" aria-hidden="true"><div class="sp-marquee-track">${[...marqueeItems, ...marqueeItems].map((name) => `<span class="sp-marquee-item">${esc(name)}</span>`).join("")}</div></div>` : "";        return `<section class="sp-hero sp-hero-banner"${attrs}><div class="sp-hero-grid">
<div data-reveal-group>${eyebrow ? `<span class="sp-eyebrow" data-reveal>${esc(eyebrow)}</span>` : ""}<h1 class="sp-hero-title" data-reveal>${esc(heroTitle)}</h1>
${lede}
<div class="sp-hero-actions" data-reveal><a class="sp-button" href="./products">${esc(L.viewProducts)}</a><a class="sp-button sp-button-ghost" href="./contact">${esc(L.sendInquiry)}</a></div>${counterRow}</div>
${heroPanel()}
</div></section>${marquee}`;
      }
      case "pagehead": {
        // Typographic pagehead band (crumb / kicker / title / rule /
        // lede / supplied facts), NOT a compact hero. Title and
        // kicker are page chrome; the only customer facts allowed
        // here are the supplied founded/location facts, cited in
        // this section's evidenceIds.
        const title = L[section.page];
        const kicker = L.heroKickers?.[section.page];
        const facts = [];
        if (section.page === "about" && m.history?.founded) {
          facts.push({ label: L.foundedLabel, value: m.history.founded });
        }
        if (section.page === "factory-quality" && m.factory?.location) {
          facts.push({ label: L.factoryLocationLabel, value: m.factory.location });
        }
        return `<section class="sp-pagehead sp-pagehead-variant-${section.variant % 4}"${attrs}><div class="sp-pagehead-inner"><nav class="sp-crumb" data-siteatlas-chrome="true" aria-label="${esc(L.ariaBreadcrumb)}"><a href="./">${esc(L.home)}</a><span class="sp-crumb-sep" aria-hidden="true">/</span><span aria-current="page">${esc(title)}</span></nav><span class="sp-eyebrow">${esc(companyName)}</span><h1 class="sp-pagehead-title">${esc(title)}</h1><div class="sp-pagehead-rule" aria-hidden="true"></div>${kicker ? `<p class="sp-pagehead-lede">${esc(kicker)}</p>` : ""}${facts.length ? `<div class="sp-pagehead-facts">${factGrid(facts)}</div>` : ""}</div></section>${anchorBar(section.page)}`;
      }
      case "content-history": {
        const his = m.history;
        const ledger = his.milestones.length
          ? `<div style="margin-top:28px">${ledgerTable(L.milestonesTitle, his.milestones.map((item) => ({ head: item.period || item.title, title: item.period ? item.title : "", body: item.description })), L.periodLabel)}</div>`
          : "";
        if (!his.intro && !ledger) return `<section class="sp-section sp-pending-section"${attrs}>${pendingPanel(L.companyDetailsPending, L, "companyDetailsPending")}</section>`;
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.historyTitle)}</h2></div>${his.intro ? `<p style="max-width:46rem;font-size:1.125rem">${esc(his.intro)}</p>` : ""}${ledger}</section>`;
      }
      case "content-team":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.teamTitle)}</h2></div>${factGrid(m.history.team.map((member) => ({ label: member.role || L.teamTitle, value: member.name || member.role, note: member.description })))}</section>`;
      case "content-factory": {
        const fac = m.factory;
        const equipment = fac.equipment.length
          ? `<div style="margin-top:28px"><div class="sp-section-head" data-reveal><h2>${esc(L.equipmentTitle)}</h2></div>${factGrid(fac.equipment.map((item) => ({ label: L.equipmentTitle, value: item.name || item.description, note: item.name ? item.description : "" })))}</div>`
          : "";
        if (!fac.intro && !equipment) return `<section class="sp-section sp-pending-section"${attrs}>${pendingPanel(L.factoryPending, L, "factoryPending")}</section>`;
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.factoryTitle)}</h2></div>${fac.intro ? `<p style="max-width:46rem;font-size:1.125rem">${esc(fac.intro)}</p>` : ""}${equipment}</section>`;
      }
      case "factory-ledger": {
        const fac = m.factory;
        const processes = ledgerTable(L.processesTitle, fac.processes.map((item) => ({ head: item.name || item.description, body: item.name ? item.description : "" })));
        const quality = ledgerTable(L.qualityTitle, fac.qualityChecks.map((item) => ({ head: item.name || item.description, body: item.name ? item.description : "" })));
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(fac.processes.length ? L.processesTitle : L.qualityTitle)}</h2></div><div style="display:grid;gap:28px">${processes}${quality}</div></section>`;
      }
      case "factory-disclosure":
        // Certifications render exactly as supplied, behind disclosure
        // rows; the system adds no certifying language of its own.
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.certificationsTitle)}</h2></div><div class="sp-disclosure">${m.factory.certifications.map((item) => `<details><summary>${esc(item.name || L.certificationsTitle)}</summary><p>${esc(item.description || item.name)}</p></details>`).join("")}</div></section>`;
      case "feature":
        if (!m.sellingPoints.length) return `<section class="sp-section sp-pending-section"${attrs}>${pendingPanel(L.sellingPending, L, "sellingPending")}</section>`;
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.sellingPoints)}</h2></div><div class="sp-grid" data-reveal-group>${m.sellingPoints.map((point) => `<article class="sp-card"><p>${esc(point)}</p></article>`).join("")}</div></section>`;
      case "feature-alt":
        if (!m.sellingPoints.length) return `<section class="sp-section sp-pending-section"${attrs}>${pendingPanel(L.sellingPending, L, "sellingPending")}</section>`;
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.sellingPoints)}</h2></div><div class="sp-chip-row">${m.sellingPoints.map((point) => `<span class="sp-chip">${esc(point)}</span>`).join("")}</div></section>`;
      case "product-preview":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><span class="sp-eyebrow">${esc(L.products)}</span><h2>${esc(L.productsPreviewTitle)}</h2></div><div class="sp-grid" data-reveal-group>${m.products.map((p) => productCard(project, p, L, { compact: true, assetPrefix: assetPrefixCore })).join("")}</div></section>`;
      case "product-grid":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.productsCatalogTitle)}</h2></div><div class="sp-grid" data-reveal-group>${m.products.map((p) => productCard(project, p, L, { full: true, assetPrefix: assetPrefixCore })).join("")}</div></section>`;
      case "content-intro": {
        const introText = m.pages?.aboutIntro || copy.aboutIntro?.text || m.company.intro;
        if (!introText) return `<section class="sp-section sp-pending-section"${attrs}>${pendingPanel(L.introPending, L, "introPending")}</section>`;
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.companyIntroTitle)}</h2></div><p style="max-width:46rem;font-size:1.125rem">${esc(introText)}</p></section>`;
      }
      case "content-audience": {
        const audienceText = copy.audienceText?.text || m.audience;
        if (!audienceText) return `<section class="sp-section sp-pending-section"${attrs}>${pendingPanel(L.audience, L, "")}</section>`;
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.audience)}</h2><p>${esc(audienceText)}</p></div></section>`;
      }
      case "specs": {
        const rows = m.products.flatMap((p) => p.specs.map((s) => ({ product: p.name, ...s })));
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.specsTitle)}</h2></div>${ledgerTable(L.specsTitle, rows.map((row) => ({ head: `${row.product} · ${row.label}`, body: row.value })))}</section>`;
      }
      case "media":
        return `<section class="sp-section"${attrs}><div class="sp-grid" data-reveal-group>${project.assets.filter((a) => assetUsableAsPhoto(a, CARD_IMAGE_MIN_WIDTH)).map((a) => `<figure class="sp-media">${imgTag(a, { src: `${assetPrefixCore}assets/${a.fileName}`, alt: a.alt || companyName })}${a.kind === "virtual" ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : ""}</figure>`).join("")}</div></section>`;
      case "content-contact": {
        const facts = [
          ...(visibleContact.email ? [{ label: L.emailLabel, value: visibleContact.email }] : []),
          ...(visibleContact.phone ? [{ label: L.phone, value: visibleContact.phone }] : []),
          ...(visibleContact.address ? [{ label: L.address, value: visibleContact.address }] : []),
        ];
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.contactDetails)}</h2><p>${esc(companyName)}</p></div>${factGrid(facts)}<ul class="sp-spec-list" style="margin-top:16px">${contactLines().join("")}</ul></section>`;
      }
      case "contact-form":
        return `<section class="sp-section"${attrs}><div class="sp-form-card" id="contact"><h2 style="margin-bottom:20px">${esc(L.inquiryTitle)}</h2>${inquiryForm(project, L, language)}</div></section>`;
      case "cms-banners": {
        const banners = project.cms.banners.map((b) => {
          const img = b.image ? `<figure class="sp-media" style="position:relative">${imgTag(b.image, { src: `${assetPrefixCore}assets/${b.image.fileName}`, alt: b.image.alt || b.title })}${b.image.kind === "virtual" ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : ""}</figure>` : "";
          return `<article class="sp-card">${img}<h3>${esc(b.title)}</h3>${b.subtitle ? `<p>${esc(b.subtitle)}</p>` : ""}${/^https?:\/\//.test(b.linkUrl) ? `<p><a href="${esc(b.linkUrl)}" target="_blank" rel="noopener noreferrer">${esc(b.title)}</a></p>` : ""}</article>`;
        }).join("");
        return `<section class="sp-section"${attrs}><div class="sp-grid" data-reveal-group>${banners}</div></section>`;
      }
      case "cms-articles": {
        // Cards link to the article detail route; column chips link
        // to the column route only when that column actually has a
        // route (>=1 published article), otherwise plain text.
        const columnChip = (a) => {
          if (!a.columnName) return "";
          return a.columnPath
            ? `<p><a class="sp-chip" href=".${esc(a.columnPath)}">${esc(a.columnName)}</a></p>`
            : `<p><span class="sp-chip">${esc(a.columnName)}</span></p>`;
        };
        const columns = articleRoutes.columns.length
          ? `<p>${articleRoutes.columns.map((c) => `<a class="sp-chip" href=".${esc(c.path)}">${esc(c.name)}</a>`).join(" ")}</p>` : "";
        const articles = articleRoutes.articles.slice(0, 6).map((a) => {
          const cover = a.cover ? `<figure class="sp-media" style="position:relative">${imgTag(a.cover, { src: `${assetPrefixCore}assets/${a.cover.fileName}`, alt: a.cover.alt || a.title })}${a.cover.kind === "virtual" ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : ""}</figure>` : "";
          return `<article class="sp-card">${cover}${columnChip(a)}<h3><a href=".${esc(a.path)}">${esc(a.title)}</a></h3>${a.summary ? `<p>${esc(a.summary)}</p>` : ""}${a.tags.length ? `<p>${a.tags.map((t) => `<span class="sp-chip">${esc(t)}</span>`).join(" ")}</p>` : ""}<p><a class="sp-card-link" href=".${esc(a.path)}">${esc(L.readMore)}</a></p></article>`;
        }).join("");
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.articlesTitle)}</h2>${columns}</div><div class="sp-grid" data-reveal-group>${articles}</div>${articleRoutes.index ? `<p style="margin-top:24px"><a class="sp-card-link" href="./articles">${esc(L.viewAllArticles)}</a></p>` : ""}</section>`;
      }
      case "cta": {
        const lede = section.page === "products" ? L.productsCtaLede : section.page === "factory-quality" ? L.qualityCtaLede : L.inquiryLede;
        const title = L.ctaTitles?.[section.page] || L.inquiryTitle;
        return `<section class="sp-section sp-cta-variant-${section.variant % 3}"${attrs}><div class="sp-cta"><div><h2>${esc(title)}</h2><p>${esc(lede)}</p></div><a class="sp-button" href="./contact">${esc(L.sendInquiry)}</a></div></section>`;
      }
      default:
        throw fail(`No renderer for section role: ${section.role}`, "DELIVERY_RENDER_FAILED");
    }
  };

  const sectionsByPage = new Map(DELIVERY_PAGES.map((page) => [page, []]));
  for (const section of bound.sections) sectionsByPage.get(section.page).push(section);

  // LCP preload derived from the rendered main itself: the single
  // fetchpriority="high" img (hero / gallery lead / article cover)
  // is preloaded with the exact same relative path, so preload and
  // img can never point at different files or depths. No LCP img
  // (no imagery) -> no preload, nothing wasted.
  const lcpPreload = (main) => {
    const match = String(main).match(/<img src="([^"]+)"[^>]*fetchpriority="high"/);
    if (!match) return "";
    const type = /\.webp$/i.test(match[1]) ? "image/webp"
      : /\.png$/i.test(match[1]) ? "image/png"
      : /\.jpe?g$/i.test(match[1]) ? "image/jpeg" : "";
    return `\n<link rel="preload" as="image" href="${match[1]}" fetchpriority="high"${type ? ` type="${type}"` : ""}>`;
  };
  // pageKey = logical page segments inside this language tree
  // ([] home, ["about"], ["articles"], ["articles", slug], ...);
  // depth = directory depth inside the tree (detail pages 1).
  // The switcher links the SAME logical page in the other language;
  // hreflang alternates are relative at generation time (the publish
  // base is unknown here) and are rewritten to absolute URLs by the
  // console publish path from the actual file set — the
  // data-siteatlas-hreflang marker makes that rewrite idempotent.
  const pageShell = ({ title, description, main, prefix = "./", gallery = false, pageKey = [], depth = 0 }) => {
    const fromDir = [...baseSegs(language), ...(depth ? [pageKey[0]] : [])];
    const assetPrefix = "../".repeat(baseDepth + depth);
    const other = otherLanguage(language);
    const switcher = bilingual
      ? `<a class="sp-lang-switch" href="${esc(relativeHref(fromDir, [...baseSegs(other), ...pageKey]))}" hreflang="${HTML_LANG[other]}" lang="${HTML_LANG[other]}" aria-label="${esc(L.switcherLabel)}">${esc(L.switchTo)}</a>`
      : "";
    const alternates = bilingual
      ? ["zh", "en"].map((lang) => `<link rel="alternate" hreflang="${HTML_LANG[lang]}" data-siteatlas-hreflang="1" href="${esc(relativeHref(fromDir, [...baseSegs(lang), ...pageKey]))}">`).join("\n")
        + `\n<link rel="alternate" hreflang="x-default" data-siteatlas-hreflang="1" href="${esc(relativeHref(fromDir, [...baseSegs(primaryLanguage), ...pageKey]))}">`
      : "";
    return `<!doctype html>
<html lang="${HTML_LANG[language]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:locale" content="${OG_LOCALE[language]}">${bilingual ? `
<meta property="og:locale:alternate" content="${OG_LOCALE[other]}">` : ""}${alternates ? `
${alternates}` : ""}${project.cms?.settings?.seoKeywords ? `
<meta name="keywords" content="${esc(excerpt(project.cms.settings.seoKeywords, 300))}">` : ""}${project.cms?.settings?.favicon ? `
<link rel="icon" href="${assetPrefix}assets/${esc(project.cms.settings.favicon.fileName)}">` : ""}
${lcpPreload(main)}\n<style>${css}${roleCss}</style>
</head>
<body class="sp-preset-${esc(project.style)}">
<header class="sp-header" data-component-id="${esc(bound.header.id)}" data-component-kind="${esc(bound.header.kind)}" data-role="header"${companyEvidenceAttr}><a class="sp-wordmark" href="${prefix}">${esc(wordmark)}</a><nav class="sp-nav" aria-label="${esc(L.ariaPrimary)}">${navFor(prefix)}${switcher}</nav><details class="sp-menu"><summary aria-label="${esc(L.ariaMenu)}"><span></span></summary><div class="sp-menu-panel">${navFor(prefix)}${switcher}<a class="sp-menu-cta" href="${prefix}contact">${esc(L.sendInquiry)}</a></div></details></header><main class="sp-main">${main}</main>
<footer class="sp-footer" data-component-id="${esc(bound.footer.id)}" data-component-kind="${esc(bound.footer.kind)}" data-role="footer"${companyEvidenceAttr}><div class="sp-footer-inner">
<div><span class="sp-footer-name">${esc(wordmark)}</span><p class="sp-footer-note">${esc(L.footerNote)}</p>
<p style="margin-top:20px"><a class="sp-button" href="${prefix}contact">${esc(L.sendInquiry)}</a></p></div>
<nav class="sp-nav" aria-label="${esc(L.ariaFooter)}">${navFor(prefix)}${switcher}</nav>
${project.cms?.links?.length?`<div><span class="sp-footer-name">${esc(L.friendLinks)}</span><nav class="sp-nav" aria-label="${esc(L.friendLinks)}">${project.cms.links.map(l=>`<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`).join("")}</nav></div>`:""}
</div><div class="sp-footer-legal"><span>© ${esc(companyName)}</span>${project.cms?.settings?.footerText?`<span>${esc(project.cms.settings.footerText)}</span>`:""}${project.cms?.settings?.icp?`<span>${esc(project.cms.settings.icp)}</span>`:""}</div></footer>
<script>${dynamicMotionScript()}</script>${gallery ? `<script>${galleryCollageScript()}</script>` : ""}
</body>
</html>`;
  };

  const pages = {};
  for (const page of DELIVERY_PAGES) {
    const title = page === "home" ? (project.cms?.settings?.seoTitle || companyName) : `${L[page]} | ${companyName}`;
    const pageDescription = {
      home: m.company.intro || m.audience,
      about: m.audience || m.company.intro,
      products: m.products.map((prod) => prod.name).filter(Boolean).join(L.listJoiner) || m.company.intro,
      // Specs do not substantiate a Factory & Quality page (see
      // planPages), so its meta stays a neutral label + company name
      // rather than borrowing product specifications as proof.
      "factory-quality": m.factory?.intro || `${companyName} · ${L.heroKickers["factory-quality"]}`,
      contact: (visibleContact.email || visibleContact.phone)
        ? [companyName, visibleContact.email, visibleContact.phone].filter(Boolean).join(" · ")
        : `${L.contact} | ${companyName}`,
    }[page];
    const seoDescription = project.cms?.settings?.seoDescription;
    const description = excerpt(seoDescription
      ? (page === "home" ? seoDescription : `${L[page]} | ${seoDescription}`)
      : pageDescription || (page === "home" ? companyName : `${L[page]} | ${companyName}`), 150);
    const main = sectionsByPage.get(page).map(renderSection).join("\n");
    pages[page] = pageShell({
      title, description, main,
      gallery: project.style === "gallery" && page === "home",
      pageKey: page === "home" ? [] : [page],
    });
  }

  // ---- article index / detail / column pages (extraPages) --------
  // Same shell, same bound archive component as the home
  // cms-articles section, evidence ids traced per article. Body is
  // customer text rendered verbatim (escaped, blank-line
  // paragraphs); nothing is summarized or invented here.
  const extraPages = {};
  if (articleRoutes.index) {
    const archiveSection = bound.sections.find((section) => section.role === "cms-articles");
    const componentAttrs = (role, evidenceIds) =>
      ` data-component-id="${esc(archiveSection?.componentId || "")}" data-component-kind="${esc(archiveSection?.componentKind || "archive")}" data-role="${esc(role)}"`
      + (evidenceIds.length ? ` data-evidence-ids="${esc([...new Set(evidenceIds)].join(" "))}"` : "");
    const evidenceIdsFor = (article) => evidence
      .filter((record) => record.source.startsWith(`cms.articles[${article.frontIndex}].`))
      .map((record) => record.id);
    const columnEvidenceIds = evidence
      .filter((record) => record.role === "cmsColumn" || record.role === "articleColumn")
      .map((record) => record.id);
    const dateLabel = (article) => (article.lastmod
      ? `${L.updatedLabel} ${article.lastmod.slice(0, 10)}` : "");
    const articleCard = (a, prefix, assetPrefix) => {
      const cover = a.cover ? `<figure class="sp-media" style="position:relative">${imgTag(a.cover, { src: `${assetPrefix}assets/${a.cover.fileName}`, alt: a.cover.alt || a.title })}${a.cover.kind === "virtual" ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : ""}</figure>` : "";
      const column = a.columnName
        ? (a.columnPath
          ? `<p><a class="sp-chip" href="${prefix}${esc(a.columnPath.slice(1))}">${esc(a.columnName)}</a></p>`
          : `<p><span class="sp-chip">${esc(a.columnName)}</span></p>`)
        : "";
      return `<article class="sp-card">${cover}${column}<h3><a href="${prefix}${esc(a.path.slice(1))}">${esc(a.title)}</a></h3>${a.summary ? `<p>${esc(a.summary)}</p>` : ""}${dateLabel(a) ? `<p>${esc(dateLabel(a))}</p>` : ""}<p><a class="sp-card-link" href="${prefix}${esc(a.path.slice(1))}">${esc(L.readMore)}</a></p></article>`;
    };
    const columnChips = (prefix) => (articleRoutes.columns.length
      ? `<p>${articleRoutes.columns.map((c) => `<a class="sp-chip" href="${prefix}${esc(c.path.slice(1))}">${esc(c.name)}</a>`).join(" ")}</p>` : "");

    // Index: /articles
    {
      const ids = articleRoutes.articles.flatMap(evidenceIdsFor);
      const main = `<section class="sp-section"${componentAttrs("cms-articles-index", [...ids, ...columnEvidenceIds])}><div class="sp-section-head" data-reveal><h1>${esc(L.articlesTitle)}</h1>${columnChips("./")}</div><div class="sp-grid" data-reveal-group>${articleRoutes.articles.map((a) => articleCard(a, "./", assetPrefixCore)).join("")}</div></section>`;
      extraPages[articleRoutes.index.file] = pageShell({
        title: `${L.articlesTitle} | ${companyName}`,
        description: excerpt(articleRoutes.articles.map((a) => a.title).join(L.listJoiner) || L.articlesTitle, 150),
        main, pageKey: ["articles"],
      });
    }
    // Columns: /columns/<slug>
    for (const column of articleRoutes.columns) {
      const inColumn = articleRoutes.articles.filter((a) => a.columnId === column.id);
      const ids = [...inColumn.flatMap(evidenceIdsFor), ...columnEvidenceIds];
      const main = `<section class="sp-section"${componentAttrs("cms-column", ids)}><nav class="sp-crumb" data-siteatlas-chrome="true" aria-label="${esc(L.ariaBreadcrumb)}"><a href="../">${esc(L.home)}</a><span class="sp-crumb-sep" aria-hidden="true">/</span><a href="../articles">${esc(L.articlesTitle)}</a><span class="sp-crumb-sep" aria-hidden="true">/</span><span aria-current="page">${esc(column.name)}</span></nav><div class="sp-section-head" data-reveal><h1>${esc(column.name)}</h1>${columnChips("../")}</div><div class="sp-grid" data-reveal-group>${inColumn.map((a) => articleCard(a, "../", "../".repeat(baseDepth + 1))).join("")}</div><p style="margin-top:24px"><a class="sp-card-link" href="../articles">${esc(L.backToArticles)}</a></p></section>`;
      extraPages[column.file] = pageShell({
        title: `${column.name} | ${companyName}`,
        description: excerpt(inColumn.map((a) => a.title).join(L.listJoiner) || column.name, 150),
        main, prefix: "../", pageKey: ["columns", column.routeSlug], depth: 1,
      });
    }
    // Details: /articles/<slug>
    for (const a of articleRoutes.articles) {
      const related = articleRoutes.articles
        .filter((other) => other !== a && a.columnId && other.columnId === a.columnId)
        .slice(0, 3);
      const ids = [...evidenceIdsFor(a), ...related.flatMap(evidenceIdsFor)];
      const cover = a.cover ? `<figure class="sp-article-cover">${imgTag(a.cover, { src: `${"../".repeat(baseDepth + 1)}assets/${a.cover.fileName}`, alt: a.cover.alt || a.title, lcp: true })}${a.cover.kind === "virtual" ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : ""}</figure>` : "";
      const meta = [
        a.columnName
          ? (a.columnPath
            ? `<a class="sp-chip" href="..${esc(a.columnPath)}">${esc(a.columnName)}</a>`
            : `<span class="sp-chip">${esc(a.columnName)}</span>`)
          : "",
        dateLabel(a) ? `<span>${esc(dateLabel(a))}</span>` : "",
        ...(a.tags || []).map((t) => `<span class="sp-chip">${esc(t)}</span>`),
      ].filter(Boolean).join("");
      const paragraphs = String(a.body || "")
        .split(/\n{2,}/).map((para) => para.trim()).filter(Boolean)
        .map((para) => `<p>${esc(para).replace(/\n/g, "<br>")}</p>`).join("");
      const bodyHtml = paragraphs
        || (a.summary ? "" : `<p>${esc(L.articleBodyPending)}</p>`);
      const relatedHtml = related.length
        ? `<div class="sp-article-related"><h2>${esc(L.relatedArticles)}</h2><div class="sp-grid" data-reveal-group>${related.map((r) => articleCard(r, "../", "../".repeat(baseDepth + 1))).join("")}</div></div>` : "";
      const main = `<section class="sp-section"${componentAttrs("cms-article", ids)}><article class="sp-article"><nav class="sp-crumb" data-siteatlas-chrome="true" aria-label="${esc(L.ariaBreadcrumb)}"><a href="../">${esc(L.home)}</a><span class="sp-crumb-sep" aria-hidden="true">/</span><a href="../articles">${esc(L.articlesTitle)}</a>${a.columnName ? `<span class="sp-crumb-sep" aria-hidden="true">/</span>${a.columnPath ? `<a href="..${esc(a.columnPath)}">${esc(a.columnName)}</a>` : `<span>${esc(a.columnName)}</span>`}` : ""}</nav><h1>${esc(a.title)}</h1>${meta ? `<div class="sp-article-meta">${meta}</div>` : ""}${cover}${a.summary ? `<p class="sp-article-lede">${esc(a.summary)}</p>` : ""}<div class="sp-article-body">${bodyHtml}</div>${relatedHtml}<p style="margin-top:32px"><a class="sp-card-link" href="../articles">${esc(L.backToArticles)}</a></p></article></section>`;
      extraPages[a.file] = pageShell({
        title: `${a.title} | ${companyName}`,
        description: excerpt(a.summary || a.body || a.title, 150),
        main, prefix: "../", pageKey: ["articles", a.routeSlug], depth: 1,
      });
    }
  }
  return { pages, extraPages, articleRoutes };
}

// --------------------------------------------------------------- review

function deterministicReview(project, pages, bound, evidence, plan, copy, forbidden, extraPages = {}) {
  const findings = [];
  const libraryIds = new Set(bound.library.entries.map((entry) => entry.id));
  const evidenceIds = new Set(evidence.map((record) => record.id));
  const renderedComponentIds = new Set();
  const evidenceText = evidence.map((record) => record.text).join("\n");
  // Article/column pages are factual surfaces too: component
  // binding, evidence citation, price/cert, number and forbidden
  // scans cover them. Only the verbatim-repetition rule stays
  // core-pages-only — a listing summary repeating on index/column/
  // detail is normal editorial form, not template repetition.
  const allPages = { ...pages, ...extraPages };
  const allVisible = Object.values(allPages).map((html) => stripTags(html)).join("\n");

  for (const [page, html] of Object.entries(allPages)) {
    for (const match of html.matchAll(/<section\b([^>]*)>/g)) {
      const attrs = match[1];
      const componentId = attrs.match(/data-component-id="([^"]+)"/)?.[1];
      if (!componentId) findings.push(`${page}: a <section> carries no data-component-id`);
      else if (!libraryIds.has(componentId)) findings.push(`${page}: section component ${componentId} is not in the reviewed library`);
      const role = attrs.match(/data-role="([^"]+)"/)?.[1] || "";
      const pending = /data-pending="true"/.test(attrs);
      const cited = attrs.match(/data-evidence-ids="([^"]*)"/)?.[1]?.split(/\s+/).filter(Boolean) || [];
      for (const id of cited) {
        if (!evidenceIds.has(id)) findings.push(`${page}: section ${role} cites unknown evidence ${id}`);
      }
      if (!pending && !["cta", "contact-form", "pagehead"].includes(role) && cited.length === 0 && evidence.length > 0) { // pagehead title/crumb/kicker are page chrome; supplied facts inside it still cite via section evidenceIds
        findings.push(`${page}: factual section ${role} cites no evidence`);
      }
    }
    for (const match of html.matchAll(/data-component-id="([^"]+)"/g)) {
      renderedComponentIds.add(match[1]);
      if (!libraryIds.has(match[1])) findings.push(`${page}: rendered component ${match[1]} is not in the reviewed library`);
    }
    if (!/<title>[^<]+<\/title>/.test(html) || !/<meta name="description" content="[^"]+"/.test(html)) {
      findings.push(`${page}: missing title or meta description`);
    }
    for (const marker of findScaffoldText(stripTags(html))) {
      findings.push(`${page}: scaffold text reached the render: "${marker}"`);
    }
  }
  const reportedIds = new Set(bound.componentsUsed.map((component) => component.id));
  for (const id of renderedComponentIds) {
    if (!reportedIds.has(id)) findings.push(`rendered component ${id} is missing from componentsUsed`);
  }
  for (const id of reportedIds) {
    if (!renderedComponentIds.has(id)) findings.push(`reported component ${id} was not rendered`);
  }

  // Pending honesty: every planned gap is rendered as Pending, and a
  // page with no material behind a slot never silently fills it.
  const pendingRendered = DELIVERY_PAGES.reduce(
    (total, page) => total + (pages[page].match(/data-pending="true"/g) || []).length, 0,
  );
  if (pendingRendered < plan.pending.length) {
    findings.push(`planned ${plan.pending.length} Pending sections but rendered ${pendingRendered}`);
  }
  if (plan.pending.length && !allVisible.includes("Pending")) {
    findings.push("missing material is not marked Pending in the rendered text");
  }

  // Evidence red line over the whole visible render. Cross-language
  // equivalence (burn7 i18n): evidence 认证 supports rendered
  // "certification" and evidence 十年 supports rendered "10" — the
  // guard groups in src/i18n.js decide, not literal string matching.
  for (const problem of unsupportedClaims(allVisible, evidenceText)) {
    findings.push(`rendered ${problem}`);
  }
  const evidenceNumbers = new Set(assertedNumbers(`${evidenceText}\n${project.name}`));
  for (const token of new Set(assertedNumbers(allVisible))) {
    if (!evidenceNumbers.has(token)) {
      findings.push(`rendered number "${token}" does not trace to customer evidence`);
    }
  }
  for (const term of forbidden) {
    if (allVisible.toLowerCase().includes(term.toLowerCase())) {
      findings.push(`rendered forbidden content "${term}"`);
    }
  }

  // Copy-slot citations must be the ones rendered on their sections.
  for (const [slot, value] of Object.entries(copy)) {
    for (const id of value.evidenceIds) {
      if (!evidenceIds.has(id)) findings.push(`copy slot ${slot} cites unknown evidence ${id}`);
    }
  }

  // Cross-page verbatim long-paragraph repetition (console QA rule).
  const seen = new Map();
  for (const page of DELIVERY_PAGES) {
    const contentHtml = pages[page]
      .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
      .replace(/<section class="sp-section sp-pending-section"[\s\S]*?<\/section>/gi, " ");
    for (const match of contentHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
      const text = stripTags(match[1]);
      if (text.length < 40) continue;
      if (seen.has(text) && seen.get(text) !== page) {
        findings.push(`paragraph repeated verbatim across ${seen.get(text)} and ${page}: "${text.slice(0, 40)}…"`);
      } else seen.set(text, page);
    }
  }

  if (!pages.contact.includes(`action="/api/sites/${project.slug}/inquiry"`)
    || !pages.contact.includes('name="email"') || !pages.contact.includes('name="consent"')) {
    findings.push("contact page inquiry form is missing or does not post to the site inquiry endpoint with email+consent");
  }

  // I18n structure (burn7): every page declares its own language;
  // bilingual sites carry a same-page switcher + hreflang alternates
  // on every page, and the secondary contact form posts to the same
  // inquiry endpoint with its language recorded.
  const primaryLang = HTML_LANG[project.language];
  const secondary = otherLanguage(project.language);
  for (const [page, html] of Object.entries(allPages)) {
    const expected = page.startsWith(`${secondary}/`) ? HTML_LANG[secondary] : primaryLang;
    if (!html.includes(`<html lang="${expected}">`)) {
      findings.push(`${page}: html lang is not ${expected}`);
    }
    if (project.bilingual) {
      if (!html.includes('class="sp-lang-switch"')) {
        findings.push(`${page}: bilingual page has no language switcher`);
      }
      if (!html.includes('hreflang="zh-CN"') || !html.includes('hreflang="en"')
        || !html.includes('hreflang="x-default"')) {
        findings.push(`${page}: bilingual page is missing hreflang alternates`);
      }
    }
  }
  if (project.bilingual) {
    const secondaryContact = extraPages[`${secondary}/contact.html`] || "";
    if (!secondaryContact.includes(`action="/api/sites/${project.slug}/inquiry"`)
      || !secondaryContact.includes(`name="language" value="${secondary}"`)) {
      findings.push("secondary-language contact page inquiry form is missing or does not record its language");
    }
  }
  return findings;
}

function reviewPrompt(project, evidence, copy, pages, forbidden, extraPages = {}) {
  const visible = DELIVERY_PAGES.map((page) => `## ${page}\n${excerpt(stripTags(pages[page]), 3000)}`).join("\n")
    + (Object.keys(extraPages).length
      ? `\n## article/column pages (titles only; bodies are customer CMS text verbatim)\n${Object.entries(extraPages).map(([file, html]) => `${file}: ${(html.match(/<title>([^<]*)<\/title>/) || [])[1] || ""}`).join("\n")}`
      : "");
  return [
    "TASK: REVIEW",
    "You are the independent reviewer for a generated customer website. Check the rendered text against the customer evidence ONLY.",
    "Report a finding for every customer fact, number, price, certification, customer/case claim or location that is not supported by the evidence, and for any forbidden content.",
    "The site may be bilingual: secondary-language pages are translations of the same evidence fields. Judge translated facts against the evidence meaning, not literal wording; a field shown as translation-pending / Pending is correct, not a finding. DO report any translated number, price, certification or location that changes the evidence fact.",
    "Do NOT report: navigation/form labels, inquiry invitations, sections marked Pending (missing material shown as Pending is correct), or platform chrome text: the inquiry privacy note and consent label (\"We use the details you submit only to respond to your inquiry\" / \"I agree that my details may be used to respond to my inquiry\" and Chinese equivalents) are SiteAtlas platform policy shown on every site, not customer facts. Also do NOT report the footer note, inquiry-section lede, or Pending-panel inquiry invitation (template chrome inviting an inquiry, in Chinese or English) as unsupported promises.",
    ...(forbidden.length ? [`Forbidden content: ${forbidden.join("; ")}`] : []),
    "Evidence:",
    JSON.stringify(evidence.map(({ id, source, text }) => ({ id, source, text })), null, 2),
    "Copy slots with citations:",
    JSON.stringify(copy, null, 2),
    "Rendered pages (visible text):",
    visible,
    'Reply with JSON only: {"findings":[{"message":"..."}]} — an empty findings array means the site passes.',
  ].join("\n");
}

// ------------------------------------------------- repetition analysis
//
// Warning-level cross-page repetition report (2026-12-22). The hard
// gate stays deterministicReview's exact long-paragraph rule; this
// analyzer surfaces the softer repetition the visual review scores
// (near-duplicate copy, repeated headings, component reuse where the
// library had alternatives, identical CTA panels, duplicate meta,
// similar section sequences) without failing sparse-material sites
// whose Pending panels are honest. Chrome (header/footer/nav) and
// Pending panels are excluded from copy metrics; Pending is counted
// separately as material state, never as copy repetition.

function bigramSet(text) {
  const clean = String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
  const grams = new Set();
  const cjk = clean.replace(/[^一-鿿]/g, "");
  for (let i = 0; i + 1 < cjk.length; i += 1) grams.add(cjk[i] + cjk[i + 1]);
  const words = clean.match(/[a-z0-9]+/g) || [];
  for (let i = 0; i + 1 < words.length; i += 1) grams.add(`${words[i]} ${words[i + 1]}`);
  if (!grams.size && words.length) words.forEach((word) => grams.add(word));
  return grams;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let hits = 0;
  for (const gram of a) if (b.has(gram)) hits += 1;
  return hits / (a.size + b.size - hits);
}

function pageBodyHtml(html) {
  return String(html)
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<section class="sp-section sp-pending-section"[\s\S]*?<\/section>/gi, " ");
}

export function analyzeRepetition(pages, bound = null, plan = null) {
  const findings = [];
  const paragraphs = []; // {page, text, grams}
  const headings = new Map(); // normalized -> [{page, level}]
  const metas = new Map();
  for (const page of DELIVERY_PAGES) {
    const html = pages?.[page] || "";
    const meta = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || "";
    if (meta) {
      if (!metas.has(meta)) metas.set(meta, []);
      metas.get(meta).push(page);
    }
    const body = pageBodyHtml(html);
    for (const match of body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
      const text = stripTags(match[1]);
      if (text.length >= 40) paragraphs.push({ page, text, grams: bigramSet(text) });
    }
    for (const match of body.matchAll(/<h([12])[^>]*>([\s\S]*?)<\/h\1>/gi)) {
      const text = stripTags(match[2]);
      if (!text) continue;
      if (!headings.has(text)) headings.set(text, []);
      headings.get(text).push({ page, level: Number(match[1]) });
    }
  }
  let nearDuplicates = 0;
  for (let i = 0; i < paragraphs.length; i += 1) {
    for (let j = i + 1; j < paragraphs.length; j += 1) {
      const a = paragraphs[i]; const b = paragraphs[j];
      if (a.page === b.page) continue;
      const similarity = jaccard(a.grams, b.grams);
      if (similarity >= 0.82 && a.text !== b.text) {
        nearDuplicates += 1;
        findings.push({
          kind: "near_duplicate_paragraph", severity: "warning",
          pages: [a.page, b.page], similarity: Math.round(similarity * 100) / 100,
          detail: `「${a.text.slice(0, 40)}…」与「${b.text.slice(0, 40)}…」高度相似`,
        });
      }
    }
  }
  let duplicateHeadings = 0;
  for (const [text, uses] of headings) {
    const pagesUsed = [...new Set(uses.map((use) => use.page))];
    if (pagesUsed.length > 1) {
      duplicateHeadings += 1;
      findings.push({
        kind: "duplicate_heading", severity: "warning", pages: pagesUsed,
        detail: `标题「${text}」出现在 ${pagesUsed.join("、")} 多页`,
      });
    }
  }
  let duplicateMetas = 0;
  for (const [meta, pagesUsed] of metas) {
    if (pagesUsed.length > 1) {
      duplicateMetas += 1;
      findings.push({
        kind: "duplicate_meta_description", severity: "warning", pages: pagesUsed,
        detail: `meta description 在 ${pagesUsed.join("、")} 多页相同`,
      });
    }
  }
  // Component reuse outside chrome, only counted where the bound role
  // had another reviewed candidate (sole-candidate reuse is a library
  // limit, reported as such, not scored against the site).
  let componentReuse = 0;
  const reuseDetail = [];
  if (bound?.sections) {
    const byComponent = new Map();
    for (const section of bound.sections) {
      if (!byComponent.has(section.componentId)) byComponent.set(section.componentId, []);
      byComponent.get(section.componentId).push(section);
    }
    for (const [componentId, sections] of byComponent) {
      const pagesUsed = [...new Set(sections.map((section) => section.page))];
      if (pagesUsed.length < 2) continue;
      const roles = [...new Set(sections.map((section) => section.role))];
      // Only same-role reuse is scored: one entry serving different
      // roles (content-intro vs content-contact, both bound to the
      // library's sole content entry) is a library limit, and a
      // pending section rotating onto the content entry is the
      // rotation working, not repetition.
      const alternatives = roles.some((role) => {
        const spec = ROLE_COMPONENTS[role];
        if (!spec) return false;
        const sameRole = bound.sections.filter((section) => section.role === role);
        const sameRolePages = new Set(sections.filter((section) => section.role === role).map((section) => section.page));
        if (sameRolePages.size < 2) return false;
        // Alternatives count only inside the chosen style taxonomy,
        // and reuse is not scored when occurrences exceed the
        // taxonomy-matched candidates (sparse sites with many
        // Pending sections cannot rotate beyond the library).
        const homeHeroId = bound.sections.find((section) => section.role === "hero-home")?.componentId;
        const matched = bound.library.entries.filter((entry) => spec.kinds.includes(entry.kind)
          && (!bound.taxonomy || entry.styles.includes(bound.taxonomy))
          && !(role === "pagehead" && entry.id === homeHeroId)
          && !(role !== "hero-home" && entry.id === "siteatlas--gallery-collage-hero"));
        return matched.length > 1 && sameRole.length <= matched.length;
      });
      reuseDetail.push({ componentId, pages: pagesUsed, roles, alternativesAvailable: alternatives });
      if (alternatives) {
        componentReuse += 1;
        findings.push({
          kind: "component_reuse", severity: "warning", pages: pagesUsed,
          detail: `组件 ${componentId}（${roles.join("/")}）在 ${pagesUsed.join("、")} 重复绑定，库内有替代组件`,
        });
      }
    }
  }
  // Section-role sequence similarity (LCS), Pending excluded.
  let sequenceSimilarity = 0;
  if (bound?.sections) {
    const sequences = Object.fromEntries(DELIVERY_PAGES.map((page) => [
      page, bound.sections.filter((section) => section.page === page && !section.pending)
        .map((section) => section.role),
    ]));
    const lcs = (a, b) => {
      const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
      for (let i = 1; i <= a.length; i += 1) {
        for (let j = 1; j <= b.length; j += 1) {
          dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
      return dp[a.length][b.length];
    };
    for (let i = 0; i < DELIVERY_PAGES.length; i += 1) {
      for (let j = i + 1; j < DELIVERY_PAGES.length; j += 1) {
        const a = sequences[DELIVERY_PAGES[i]]; const b = sequences[DELIVERY_PAGES[j]];
        if (a.length < 3 || b.length < 3) continue;
        const similarity = lcs(a, b) / Math.max(a.length, b.length);
        sequenceSimilarity = Math.max(sequenceSimilarity, similarity);
        if (similarity >= 0.8) {
          findings.push({
            kind: "similar_section_sequence", severity: "warning",
            pages: [DELIVERY_PAGES[i], DELIVERY_PAGES[j]],
            similarity: Math.round(similarity * 100) / 100,
            detail: `${DELIVERY_PAGES[i]} 与 ${DELIVERY_PAGES[j]} 的区块序列高度相似（${a.join("→")} / ${b.join("→")}）`,
          });
        }
      }
    }
  }
  // h3 duplication (e.g. product names on home preview + catalogue)
  // is reported as a metric only: preview names are navigation, and
  // scoring them would punish the compact-preview design itself.
  const h3Pages = new Map();
  for (const page of DELIVERY_PAGES) {
    for (const match of pageBodyHtml(pages?.[page] || "").matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)) {
      const text = stripTags(match[1]);
      if (!text) continue;
      if (!h3Pages.has(text)) h3Pages.set(text, new Set());
      h3Pages.get(text).add(page);
    }
  }
  const duplicateH3 = [...h3Pages.values()].filter((set) => set.size > 1).length;
  const pendingByLabel = {};
  for (const item of plan?.pending || []) {
    pendingByLabel[item.labelKey] = (pendingByLabel[item.labelKey] || 0) + 1;
  }
  // Internal heuristic index (100 = no scored repetition found).
  // This is NOT the visual-review score; it only tracks whether the
  // mechanisms above are firing, so regressions are visible in report.
  const index = Math.max(0, 100
    - nearDuplicates * 12 - duplicateHeadings * 6 - duplicateMetas * 4
    - componentReuse * 5
    - findings.filter((finding) => finding.kind === "similar_section_sequence").length * 8);
  return {
    index,
    findings,
    metrics: {
      nearDuplicateParagraphs: nearDuplicates,
      duplicateHeadings, duplicateMetaDescriptions: duplicateMetas,
      componentReuseWithAlternatives: componentReuse,
      componentReuse: reuseDetail,
      maxSectionSequenceSimilarity: Math.round(sequenceSimilarity * 100) / 100,
      pendingByLabel,
      duplicateH3Headings: duplicateH3,
    },
    note: "重复度内部指标（非视觉评审分数）：近重复/标题/组件复用/序列相似只告警不阻断；逐字长段落重复仍由确定性审查硬拦截；Pending 为资料状态不计入文案重复。",
  };
}

// ----------------------------------------------------- recovery guidance
//
// Structured, specific failure guidance (2026-12-22): every failure
// path and every material gap carries a machine-readable recovery
// object — what happened, what the system already tried, ONE specific
// next action (exact field or choice, never generic 补材料), whether
// retrying unchanged can succeed, and what not to do — in zh and en.
// The console renders this without parsing error.message. Pending
// gaps are status "pending" on a successful report, not failures;
// gaps with no editable field in the materials model say so honestly
// (action.available=false) instead of pointing at a field that does
// not exist.

const PENDING_GUIDANCE = {
  sellingPending: {
    fieldPath: "materials.sellingPoints", page: "home",
    zh: { happened: "还没有可引用的卖点资料，首页优势区以 Pending 呈现，系统没有替您编写卖点。", action: "在「目标客户与卖点」填写 3–5 条真实卖点（例如交付方式、加工能力），每条一句。" },
    en: { happened: "No selling points have been supplied, so the home advantages section shows Pending; the system did not write selling points for you.", action: "Add 3–5 real selling points (one sentence each) under Audience & selling points." },
  },
  productsPending: {
    fieldPath: "materials.products", page: "products",
    zh: { happened: "产品列表为空，产品区以 Pending 呈现，没有用示例产品填充。", action: "在「产品与服务」新增至少一条真实产品，填写产品名；规格与图片可随后补。" },
    en: { happened: "The product list is empty, so the product section shows Pending; no sample products were substituted.", action: "Add at least one real product with its name under Products & services; specs and photos can follow." },
  },
  introPending: {
    fieldPath: "materials.company.intro", page: "about",
    zh: { happened: "公司简介未填写，关于页以 Pending 呈现。", action: "在「企业资料」填写公司简介：做什么、为谁做、在哪里，一段即可。" },
    en: { happened: "The company introduction is empty, so the About page shows Pending.", action: "Fill in the company introduction under Company details: what you make, for whom, and where — one paragraph is enough." },
  },
  contactPending: {
    fieldPath: "materials.company.contactEmail", page: "contact",
    zh: { happened: "联系方式未填写，联系页只保留询盘表单。", action: "在「企业资料」填写至少一个可公开的联系邮箱或电话。" },
    en: { happened: "No contact details have been supplied, so the Contact page keeps only the inquiry form.", action: "Add at least one public contact email or phone under Company details." },
  },
  companyDetailsPending: {
    fieldPath: "materials.history", page: "about",
    zh: { happened: "还没有公司历程与团队资料，该区以 Pending 呈现，系统没有替您编写历程。", action: "在「公司历程」填写创立时间与重要节点（时间＋事项）；团队成员只填同意公开展示的姓名与岗位。" },
    en: { happened: "No company history or team material has been supplied, so this section shows Pending; the system did not write a history for you.", action: "Add the founding date and milestones (period + event) under Company history; list only team members who agree to be shown publicly (name and role)." },
  },
  factoryPending: {
    fieldPath: "materials.factory", page: "factory-quality",
    zh: { happened: "还没有工厂与质检资料，该页以 Pending 呈现；产品规格和产品图不会被当作工厂证明。", action: "在「工厂与品质」填写工厂介绍、生产工艺与质检方式（每项一句）；认证只填已取得的，不要把产能写进产品规格来填充此页。" },
    en: { happened: "No factory or quality material has been supplied, so this page shows Pending; product specs and photos are not treated as factory proof.", action: "Add the factory introduction, production processes and quality checks (one line each) under Factory & quality; list only certifications actually held, and do not put capacity claims into product specs." },
  },
};

function guidanceItem({ code, cls, phase, severity = "error", retryable = false,
  unchangedRetry = "will_not_help", attempted = [], affected = [], zh, en }) {
  return {
    code, class: cls, phase, severity, retryable, unchangedRetry,
    attempted, affected,
    guidance: {
      zh: { happened: zh.happened, tried: zh.tried || "", action: zh.action, avoid: zh.avoid || "" },
      en: { happened: en.happened, tried: en.tried || "", action: en.action, avoid: en.avoid || "" },
    },
  };
}

export function pendingRecovery(plan, language = "zh") {
  const items = (plan?.pending || []).map((gap) => {
    const spec = PENDING_GUIDANCE[gap.labelKey] || {};
    return guidanceItem({
      code: `PENDING_${gap.labelKey}`, cls: "material_gap", phase: "planning",
      severity: "pending", retryable: false, unchangedRetry: "will_not_help",
      attempted: [{ step: "plan_from_evidence", result: "rendered_pending" }],
      affected: [{ page: gap.page, labelKey: gap.labelKey, fieldPath: spec.fieldPath ?? null }],
      zh: {
        happened: spec.zh?.happened || "该部分资料尚未提供，以 Pending 呈现。",
        tried: "系统已按现有资料规划页面，缺口以 Pending 明示，未编造内容。",
        action: { kind: spec.available === false ? "none_available" : "edit_field", target: spec.fieldPath ?? null, available: spec.available !== false, label: spec.zh?.action || "补充该部分真实资料后重新生成。" },
        avoid: "不要填写未经确认的价格、认证、客户案例或产能数字。",
      },
      en: {
        happened: spec.en?.happened || "This material has not been supplied and shows as Pending.",
        tried: "The system planned the site from the available evidence and marked the gap Pending instead of inventing content.",
        action: { kind: spec.available === false ? "none_available" : "edit_field", target: spec.fieldPath ?? null, available: spec.available !== false, label: spec.en?.action || "Add the real material and regenerate." },
        avoid: "Do not enter unconfirmed prices, certifications, customer cases or capacity figures.",
      },
    });
  });
  return { schemaVersion: 1, status: items.length ? "pending" : "clear", locale: language === "en" ? "en" : "zh-CN", items };
}

// Classify a pipeline failure into specific recovery guidance.
// context: {language, style, attempts, findings, phase}
export function deliveryRecovery(error, context = {}) {
  const code = error?.code || "DELIVERY_FAILED";
  const attempts = context.attempts ?? error?.report?.modelCopy?.attempts ?? null;
  const findings = context.findings || error?.findings || [];
  const item = (() => {
    switch (code) {
      case "INVALID_INPUT": {
        const slugFailed = error?.field === "project.slug" || /slug/i.test(error?.message || "");
        return guidanceItem({
          code, cls: "invalid_input", phase: "intake",
          attempted: [{ step: "validate_input", result: "rejected_before_generation" }],
          affected: [{ fieldPath: error?.field || null }],
          zh: slugFailed
            ? { happened: `项目标识未通过校验（${error.message}），生成在开始前停止，没有产生任何页面。`, tried: "系统只做了输入校验，未调用模型、未生成页面。", action: { kind: "edit_field", target: "project.slug", available: true, label: "把项目标识（slug）改为小写字母、数字与连字符组成（例如 lanfeng-machinery），再重新生成。" }, avoid: "不要用中文或空格作项目标识。" }
            : { happened: `项目资料未通过校验（${error.message}），生成在开始前停止，没有产生任何页面。`, tried: "系统只做了输入校验，未调用模型、未生成页面。", action: { kind: "contact_support", target: null, available: true, label: "复制错误信息联系支持；校验未指明具体字段时不要猜测改动资料。" }, avoid: "不要在未定位字段前批量改动资料。" },
          en: slugFailed
            ? { happened: `The project slug failed validation (${error.message}); generation stopped before any page was produced.`, tried: "Only input validation ran; no model call or page generation happened.", action: { kind: "edit_field", target: "project.slug", available: true, label: "Change the project slug to lowercase letters, digits and hyphens (e.g. lanfeng-machinery), then regenerate." }, avoid: "Do not use spaces or non-ASCII characters in the slug." }
            : { happened: `Project input failed validation (${error.message}); generation stopped before any page was produced.`, tried: "Only input validation ran; no model call or page generation happened.", action: { kind: "contact_support", target: null, available: true, label: "Copy the error and contact support; do not guess-edit materials when no field is named." }, avoid: "Do not bulk-edit materials before the field is identified." },
        });
      }
      case "CAP_EXCEEDED": {
        return guidanceItem({
          code, cls: "invalid_input", phase: "intake",
          attempted: [{ step: "validate_input", result: "rejected_before_generation" }],
          affected: [{ fieldPath: error?.field || null }],
          zh: { happened: `内容数量超过本站上限（${error.message}），生成在开始前停止，没有静默截断、没有产生页面。`, tried: "系统只做了上限校验，未调用模型、未生成页面。", action: { kind: "edit_field", target: error?.field || null, available: true, label: "删除超出上限的产品或图片，或联系服务方提高本站上限，再重新生成。" }, avoid: "不要以为超出的内容会出现在网站上；上限内的内容也不会被自动挑选。" },
          en: { happened: `Content count exceeds this site's cap (${error.message}); generation stopped before any page was produced and nothing was silently truncated.`, tried: "Only the cap check ran; no model call or page generation happened.", action: { kind: "edit_field", target: error?.field || null, available: true, label: "Remove the over-cap products or images, or ask the operator to raise this site's cap, then regenerate." }, avoid: "Do not assume over-cap content appears on the site; the system does not pick a subset for you." },
        });
      }
      case "COMPONENT_BINDING_FAILED":
        return guidanceItem({
          code, cls: "component_binding", phase: "components",
          attempted: [{ step: "bind_reviewed_components", result: "no_approved_binding" }],
          affected: [{ style: context.style || null }],
          zh: { happened: `当前风格「${context.style || ""}」下有页面区块找不到已审核组件，系统在渲染前停止，没有使用未审核模板。`, tried: "系统已在审核组件库内按角色与风格查找候选。", action: { kind: "change_style", target: "project.style", available: true, label: "换一个风格预设后重新生成；若换风格仍失败，复制错误信息联系支持（属组件库问题，不是资料问题）。" }, avoid: "补图片或改文案不能修复组件绑定，不要为此改客户资料。" },
          en: { happened: `A page section has no reviewed component under the current style "${context.style || ""}"; generation stopped before rendering and no unreviewed template was used.`, tried: "The reviewed library was searched by role and style taxonomy.", action: { kind: "change_style", target: "project.style", available: true, label: "Switch to another style preset and regenerate; if it still fails, copy the error and contact support (a library issue, not a materials issue)." }, avoid: "Adding photos or editing copy cannot fix component binding; do not change customer materials for this." },
        });
      case "DELIVERY_MODEL_FAILED":
        return guidanceItem({
          code, cls: "model_call", phase: context.phase || "generating",
          retryable: true, unchangedRetry: "may_succeed",
          attempted: [{ step: "model_call", count: attempts ?? 1, result: "call_failed" }],
          zh: { happened: "模型请求失败，未收到可校验的文案；没有接受任何未校验输出，页面未发布。", tried: `系统已发出 ${attempts ?? 1} 次模型请求。`, action: { kind: "retry", target: null, available: true, label: "直接再次点击生成（资料无需改动）；连续失败两次以上再联系支持。" }, avoid: "不要为修复网络/模型故障而改写客户事实。" },
          en: { happened: "The model request failed before validated copy was returned; no unvalidated output was accepted and nothing was published.", tried: `${attempts ?? 1} model request(s) were sent.`, action: { kind: "retry", target: null, available: true, label: "Click generate again (no material changes needed); contact support only after two consecutive failures." }, avoid: "Do not rewrite customer facts to fix a network/model failure." },
        });
      case "DELIVERY_COPY_INVALID": {
        const invented = findings.some((f) => /not present in cited evidence|unsupported|forbidden/i.test(f));
        const slotFields = { heroLede: "materials.company.intro", aboutIntro: "materials.company.intro", audienceText: "materials.audience" };
        const slotsHit = [...new Set(findings.map((f) => String(f).split(":")[0].trim()).filter((slot) => slotFields[slot]))];
        const targetField = slotsHit.length === 1 ? slotFields[slotsHit[0]] : null;
        return guidanceItem({
          code, cls: "copy_validation", phase: "generating",
          attempted: [{ step: "model_call", count: attempts ?? 2, result: "returned_invalid_copy" },
            { step: "regenerate_with_reasons", result: "still_invalid" }],
          affected: findings.slice(0, 5).map((finding) => ({ finding })),
          zh: { happened: invented ? "模型文案连续两次包含资料中没有的价格/认证/数字/地名等内容，已被证据校验拦截并丢弃，没有写进页面。" : "模型文案连续两次未通过证据校验（引用或格式问题），已被丢弃，没有写进页面。", tried: "系统已把具体拦截原因反馈给模型并自动重新生成一次，仍未通过。", action: targetField ? { kind: "edit_field", target: targetField, available: true, label: `检查${targetField === "materials.audience" ? "「目标客户与卖点」中的目标客户" : "「企业资料」中的公司简介"}是否写了无法证实的价格、认证、客户名或数字，删改后重新生成；资料无误则直接重试一次，仍失败联系支持。` } : { kind: "retry", target: null, available: true, label: "直接重新生成一次；仍失败则复制问题清单联系支持，不要猜测改动资料。" }, avoid: "不要为了通过校验而补写没有来源的价格、认证或规格。" },
          en: { happened: invented ? "Model copy twice contained prices/certifications/numbers/places absent from your materials; evidence validation rejected and discarded it." : "Model copy twice failed evidence validation (citation or format) and was discarded.", tried: "The specific rejection reasons were fed back and copy was regenerated once, still failing.", action: targetField ? { kind: "edit_field", target: targetField, available: true, label: `Check ${targetField === "materials.audience" ? "the audience text under Audience & selling points" : "the company introduction under Company details"} for unprovable prices, certifications, customer names or numbers, fix it and regenerate; if clean, retry once, then contact support.` } : { kind: "retry", target: null, available: true, label: "Regenerate once; if it still fails, copy the findings and contact support instead of guess-editing materials." }, avoid: "Do not add unsourced prices, certifications or specs to pass validation." },
        });
      }
      case "DELIVERY_REVIEW_FAILED": {
        const repetition = findings.some((f) => /repeated verbatim/i.test(f));
        const forbiddenHit = findings.some((f) => /forbidden/i.test(f));
        return guidanceItem({
          code, cls: "review", phase: "review",
          attempted: [{ step: "deterministic_review", result: "findings" }],
          affected: findings.slice(0, 5).map((finding) => ({ finding })),
          zh: { happened: `独立审查发现 ${findings.length} 项阻断问题，站点未发布。${repetition ? "其中包含跨页逐字重复段落。" : ""}${forbiddenHit ? "其中包含您在「禁止出现内容」中列出的词。" : ""}`, tried: "系统已运行证据追溯、禁用词与重复段落检查，并保留具体问题清单。", action: { kind: forbiddenHit ? "edit_field" : "retry", target: forbiddenHit ? "materials.forbiddenContent" : null, available: true, label: forbiddenHit ? "检查「禁止出现内容」与公司简介/产品描述是否冲突（同一词既被禁止又出现在资料里），改一处后重新生成。" : repetition ? "直接重新生成一次（系统会换一种文案组织）；仍重复则缩短公司简介中与首页介绍相同的句子后重试。" : "直接重新生成一次；同一问题连续出现两次，复制问题清单联系支持。" }, avoid: "不要靠增加材料掩盖审查问题；问题清单已指明具体页面与内容。" },
          en: { happened: `Independent review found ${findings.length} blocking issue(s); the site was not published.${repetition ? " This includes a paragraph repeated verbatim across pages." : ""}${forbiddenHit ? " This includes a term from your forbidden-content list." : ""}`, tried: "Evidence tracing, forbidden-term and repetition checks ran; the specific findings are preserved.", action: { kind: forbiddenHit ? "edit_field" : "retry", target: forbiddenHit ? "materials.forbiddenContent" : null, available: true, label: forbiddenHit ? "Check whether forbidden content conflicts with the introduction/product descriptions (same term banned and present), fix one side and regenerate." : repetition ? "Regenerate once (copy will be reorganized); if it repeats, shorten the introduction sentence duplicated on the home page and retry." : "Regenerate once; if the same issue appears twice, copy the findings and contact support." }, avoid: "Do not add material to mask a review issue; the findings name the exact page and content." },
        });
      }
      case "VISUAL_REVIEW_FAILED": {
        // Screenshot visual gate failed (burn8 production finding):
        // sparse materials leave about/factory-quality as Pending
        // panels, placeholder floor blocks publish, and the customer
        // saw raw JSON. Name the missing material groups from the
        // plan's pending gaps (context.pending) in plain language;
        // never suggest inventing history/factory facts or lowering
        // the gate. Callers must render this guidance, not the
        // verdict JSON.
        const pendingKeys = (context.pending || []).map((gap) => gap?.labelKey || gap).filter(Boolean);
        const missing = pendingKeys.filter((key) => PENDING_GUIDANCE[key]);
        const zhNames = { companyDetailsPending: "公司历程与团队", factoryPending: "工厂与品质", introPending: "公司简介", sellingPending: "卖点", productsPending: "产品", contactPending: "联系方式" };
        const enNames = { companyDetailsPending: "company history & team", factoryPending: "factory & quality", introPending: "company introduction", sellingPending: "selling points", productsPending: "products", contactPending: "contact details" };
        const first = missing[0];
        return guidanceItem({
          code, cls: "visual_review", phase: "visual_review",
          attempted: [{ step: "visual_review", result: "below_threshold" }],
          affected: [
            ...missing.map((key) => ({ page: PENDING_GUIDANCE[key].page, labelKey: key, fieldPath: PENDING_GUIDANCE[key].fieldPath })),
            ...findings.slice(0, 5).map((finding) => ({ finding: typeof finding === "string" ? finding : finding?.message || String(finding) })),
          ],
          zh: {
            happened: `页面已生成，但视觉验收未通过，站点未发布。${missing.length ? `主要原因是${missing.map((key) => `「${zhNames[key] || key}」`).join("、")}资料尚未提供，相关页面只能以「待补充」呈现，看起来像未完成的占位页。` : "评审认为页面呈现未达到可交付标准，具体问题见清单。"}`,
            tried: "系统已按现有资料生成全部页面并完成截图视觉验收；缺失资料没有被编造填充。",
            action: first
              ? { kind: "edit_field", target: PENDING_GUIDANCE[first].fieldPath, available: true, label: `${PENDING_GUIDANCE[first].zh.action}补齐后重新生成；其余缺项见「待补充资料」清单。` }
              : { kind: "retry", target: null, available: true, label: "按问题清单调整资料或风格后重新生成；连续两次同一问题，复制清单联系支持。" },
            avoid: "不要填写未经确认的历程、产能、认证或客户案例来填充页面；也不要要求降低视觉验收标准。",
          },
          en: {
            happened: `Pages were generated but failed the visual acceptance gate; nothing was published.${missing.length ? ` The main cause: ${missing.map((key) => enNames[key] || key).join(", ")} material has not been supplied, so those pages show "to be supplied" panels and read as unfinished placeholders.` : " The reviewer judged the presentation below the deliverable bar; see the findings list."}`,
            tried: "All pages were generated from the available evidence and screenshot-reviewed; missing material was not invented.",
            action: first
              ? { kind: "edit_field", target: PENDING_GUIDANCE[first].fieldPath, available: true, label: `${PENDING_GUIDANCE[first].en.action} Then regenerate; remaining gaps are listed under pending material.` }
              : { kind: "retry", target: null, available: true, label: "Adjust materials or style per the findings and regenerate; if the same issue repeats, copy the list and contact support." },
            avoid: "Do not enter unconfirmed history, capacity, certifications or customer cases to fill pages, and do not ask for the visual bar to be lowered.",
          },
        });
      }
      case "DELIVERY_RENDER_FAILED":
        return guidanceItem({
          code, cls: "render", phase: "generating",
          attempted: [{ step: "render_sections", result: "no_renderer" }],
          zh: { happened: "页面生成器无法渲染某个区块，已停止输出，没有用未绑定组件凑数。", tried: "系统已完成资料规划与组件绑定，失败在渲染一步。", action: { kind: "contact_support", target: null, available: true, label: "复制错误信息联系支持（属系统问题）；换风格重试一次也可。" }, avoid: "改产品事实不能修复渲染问题。" },
          en: { happened: "The renderer could not build a section and stopped; no unbound component was substituted.", tried: "Planning and component binding completed; rendering failed.", action: { kind: "contact_support", target: null, available: true, label: "Copy the error and contact support (a system issue); switching style and retrying once is also reasonable." }, avoid: "Changing product facts cannot fix a rendering failure." },
        });
      default:
        return guidanceItem({
          code, cls: "unknown", phase: context.phase || "generating", retryable: true, unchangedRetry: "may_succeed",
          attempted: [{ step: "pipeline", result: "failed" }],
          zh: { happened: `生成失败（${error?.message || code}），站点未发布。`, tried: "系统已保留失败阶段与错误信息。", action: { kind: "retry", target: null, available: true, label: "重新生成一次；连续失败则复制错误信息联系支持。" }, avoid: "不要在未定位原因前批量改动资料。" },
          en: { happened: `Generation failed (${error?.message || code}); nothing was published.`, tried: "The failing stage and error were preserved.", action: { kind: "retry", target: null, available: true, label: "Regenerate once; if it keeps failing, copy the error and contact support." }, avoid: "Do not bulk-edit materials before the cause is known." },
        });
    }
  })();
  return { schemaVersion: 1, status: "blocked", locale: context.language === "en" ? "en" : "zh-CN", items: [item] };
}

// ------------------------------------------------------------ pipeline

/**
 * Run the delivery pipeline for one console project.
 *
 * @param {object} input
 * @param {object} input.project {id, slug, name, language, style,
 *   colors, materials, assets} in the console project shape.
 * @param {null|((prompt: string) => Promise<string|null>)} [input.chat]
 *   Model chat for copy + independent review; null (or a chat that
 *   resolves null) means "not configured" and copy falls back to
 *   evidence-verbatim with modelCopy.state "not_configured". A chat
 *   function may carry a `.model` string, reported in modelCopy.model.
 * @param {(state: string, message: string) => Promise<void>} [input.onStage]
 *   Called once per stage, in order: evidence, planning, components,
 *   generating, review.
 * @returns {Promise<{pages: object, extraPages: object, report: object}>}
 *   pages keyed by home/about/products/factory-quality/contact;
 *   extraPages keyed by relative file path (articles.html,
 *   articles/<slug>.html, columns/<slug>.html) for published CMS
 *   articles only, empty when none; report carries
 *   evidence, componentsUsed, libraryVersion, review, modelCopy and
 *   stages (plus plan/pending/retrieval detail). Throws (fail closed)
 *   on component-binding failure, invalid model copy after one
 *   regeneration, or any review finding; the error carries `.findings`
 *   and a partial `.report` where available. QA is the caller's stage.
 */
export async function runDeliveryPipeline({ project: rawProject, chat = null, onStage = null, componentOverlay = null } = {}) {
  let project;
  try {
    project = normalizeProject(rawProject);
  } catch (error) {
    error.recovery = deliveryRecovery(error, { language: rawProject?.language });
    throw error;
  }
  const forbidden = forbiddenTerms(project);
  const stageLog = [];
  const emitStage = async (state, message) => {
    stageLog.push({ state, message, at: new Date().toISOString() });
    if (typeof onStage === "function") await onStage(state, message);
  };
  const baseReport = () => ({
    stages: stageLog.map((entry) => entry.state),
    stageLog: [...stageLog],
  });

  // -- evidence ------------------------------------------------------
  await emitStage("evidence", "从客户资料抽取证据并建立检索索引…");
  const { evidence } = buildEvidence(project);
  const evidenceById = new Map(evidence.map((record) => [record.id, record]));
  const index = buildEvidenceIndex(evidence);

  // -- planning ------------------------------------------------------
  await emitStage("planning", `根据资料完整度与风格「${project.style}」规划 5 个页面…`);
  const taxonomy = taxonomyForStyle(project.style);
  let plan;
  try {
    plan = planPages(project, evidence, index);
  } catch (error) {
    error.recovery = deliveryRecovery(error, { language: project.language, style: project.style, phase: "planning" });
    error.report = { ...baseReport(), evidence, review: { state: "not_run", findings: [] }, modelCopy: { state: "not_run" }, recovery: error.recovery };
    throw error;
  }

  // -- components ----------------------------------------------------
  await emitStage("components", "从审核组件库绑定页面组件…");
  let bound;
  try {
    bound = bindComponents(project, plan, taxonomy, componentOverlay);
  } catch (error) {
    error.recovery = deliveryRecovery(error, { language: project.language, style: project.style });
    error.report = { ...baseReport(), evidence, review: { state: "not_run", findings: [] }, modelCopy: { state: "not_run" }, recovery: error.recovery };
    throw error;
  }

  // -- generating ----------------------------------------------------
  await emitStage("generating", plan.pending.length
    ? `生成页面文案（${plan.pending.length} 处资料缺口将以 Pending 呈现）…`
    : "生成页面文案…");
  const chatFn = typeof chat === "function" ? chat : null;
  const modelName = chatFn && typeof chatFn.model === "string" ? chatFn.model : undefined;
  let copy;
  let modelCopy;
  let chatConfigured = false;
  if (!chatFn || Object.keys(plan.slots).length === 0) {
    copy = verbatimCopy(project, plan, evidenceById);
    // No copy slots (every factual section is Pending) with a model
    // configured: copy validation passes vacuously — there was
    // nothing to invent — while chat === null stays not_configured
    // so the caller's publish gate can tell the two apart.
    modelCopy = chatFn
      ? { state: "passed", ...(modelName ? { model: modelName } : {}), attempts: 0, slots: Object.keys(copy), note: "无需要模型生成的文案槽位，资料缺口以 Pending 呈现。" }
      : { state: "not_configured", attempts: 0, slots: Object.keys(copy), note: "未配置模型，文案为客户资料原文。" };
  } else {
    let problems = null;
    let attempts = 0;
    for (attempts = 1; attempts <= 2; attempts += 1) {
      let reply;
      try {
        reply = await chatFn(copyPrompt(project, plan, evidence, forbidden, problems));
      } catch (error) {
        const failure = fail(`Model copy call failed: ${error.message}`, "DELIVERY_MODEL_FAILED", {
          report: { ...baseReport(), evidence, componentsUsed: bound.componentsUsed, libraryVersion: bound.library.version, modelCopy: { state: "failed", attempts }, review: { state: "not_run", findings: [] } },
        });
        failure.recovery = deliveryRecovery(failure, { language: project.language, attempts, phase: "generating" });
        failure.report.recovery = failure.recovery;
        throw failure;
      }
      if (reply === null || reply === undefined) {
        // Chat present but unconfigured upstream: same honest state
        // as chat === null, evidence-verbatim copy.
        copy = verbatimCopy(project, plan, evidenceById);
        modelCopy = { state: "not_configured", attempts: 0, slots: Object.keys(copy), note: "模型未配置（chat 返回 null），文案为客户资料原文。" };
        break;
      }
      chatConfigured = true;
      const parsed = extractJson(reply);
      const validated = validateModelCopy(parsed?.slots, plan, evidenceById, forbidden);
      if (!validated.problems.length) {
        copy = validated.copy;
        modelCopy = {
          // "passed": model copy was generated AND passed evidence
          // validation — the state the console publish gate requires.
          state: "passed",
          ...(modelName ? { model: modelName } : {}),
          attempts,
          slots: Object.keys(copy),
          note: "模型文案已生成并通过证据校验。",
        };
        break;
      }
      problems = validated.problems;
      if (attempts === 2) {
        const failure = fail(
          `Model copy failed evidence validation after regeneration: ${problems.join("; ")}`,
          "DELIVERY_COPY_INVALID",
          {
            findings: problems,
            report: { ...baseReport(), evidence, componentsUsed: bound.componentsUsed, libraryVersion: bound.library.version, modelCopy: { state: "invalid", attempts }, review: { state: "not_run", findings: problems } },
          },
        );
        failure.recovery = deliveryRecovery(failure, { language: project.language, attempts, findings: problems });
        failure.report.recovery = failure.recovery;
        throw failure;
      }
    }
  }

  // -- i18n localization (burn7) -----------------------------------
  // Each rendered language gets a localized view: fields already in
  // that language render verbatim, other-language prose renders only
  // from guard-passed model translation, the rest degrades to
  // Pending / retained proper nouns with report.i18n accounting.
  // This also fixes single-language en sites built from Chinese
  // materials (previously Chinese prose直出 on English pages).
  const primaryLanguage = project.language;
  const secondaryLanguage = otherLanguage(primaryLanguage);
  const renderLanguages = project.bilingual
    ? [primaryLanguage, secondaryLanguage] : [primaryLanguage];
  const sharedArticleRoutes = buildArticleRoutes(project.cms || {});
  const i18nByLanguage = {};
  const views = {};
  for (const language of renderLanguages) {
    const translated = await translateFields({
      project, target: language,
      chatFn: chatConfigured || !chatFn || Object.keys(plan.slots).length === 0 ? chatFn : null,
      forbidden, evidence,
    });
    const view = localizedView(project, language, translated.translations);
    views[language] = view;
    i18nByLanguage[language] = {
      state: translated.state,
      attempts: translated.attempts,
      neededFields: translated.needed.map((field) => field.id),
      translatedFields: view.translated,
      pendingFields: view.pending,
    };
  }
  const i18nPending = renderLanguages.flatMap((language) =>
    i18nByLanguage[language].pendingFields.map((field) => ({ language, ...field })));
  const i18nReport = {
    primaryLanguage,
    secondaryLanguage: project.bilingual ? secondaryLanguage : null,
    bilingual: project.bilingual === true,
    state: i18nPending.length === 0 ? "passed"
      : renderLanguages.some((language) => i18nByLanguage[language].state === "not_configured")
        ? "not_configured" : "partial",
    byLanguage: i18nByLanguage,
    pendingFields: i18nPending,
    pendingCore: i18nPending.filter((field) => field.core)
      .map((field) => `${field.language}:${field.id}`),
    translatedCount: renderLanguages
      .reduce((sum, language) => sum + i18nByLanguage[language].translatedFields.length, 0),
    note: project.bilingual
      ? "双语生成：副语言事实字段仅来自通过翻译守卫的证据译文，未译字段以 Pending/专有名词保留并记录；核心字段未译完时发布门禁拦截。"
      : "单语言生成：与站点语言不一致的材料散文仅以通过翻译守卫的译文呈现，未译字段以 Pending 呈现并记录。",
  };

  let pages;
  let extraPages = {};
  let articleRoutes = sharedArticleRoutes;
  try {
    const primaryRender = renderPages(views[primaryLanguage].project, plan, bound, copy, evidence, {
      language: primaryLanguage, primaryLanguage,
      bilingual: project.bilingual, articleRoutes: sharedArticleRoutes,
    });
    pages = primaryRender.pages;
    extraPages = { ...primaryRender.extraPages };
    if (project.bilingual) {
      // Secondary copy slots derive from the localized fields
      // themselves (intro/audience/hero already translated or
      // pending in the view), so no second copy invention channel.
      const secondaryRender = renderPages(views[secondaryLanguage].project, plan, bound, {}, evidence, {
        language: secondaryLanguage, primaryLanguage,
        bilingual: true, articleRoutes: sharedArticleRoutes,
      });
      const fileFor = (page) => (page === "home" ? "index.html" : `${page}.html`);
      for (const page of DELIVERY_PAGES) {
        extraPages[`${secondaryLanguage}/${fileFor(page)}`] = secondaryRender.pages[page];
      }
      for (const [file, html] of Object.entries(secondaryRender.extraPages)) {
        extraPages[`${secondaryLanguage}/${file}`] = html;
      }
    }
  } catch (error) {
    error.recovery = deliveryRecovery(error, { language: project.language, phase: "generating" });
    error.report = { ...baseReport(), evidence, componentsUsed: bound.componentsUsed, libraryVersion: bound.library.version, modelCopy, review: { state: "not_run", findings: [] }, recovery: error.recovery };
    throw error;
  }
  let repetition;
  try {
    repetition = analyzeRepetition(pages, bound, plan);
  } catch (error) {
    // Warning-level analysis must never block a valid site.
    repetition = { index: null, findings: [], metrics: {}, note: `重复度分析失败（${error.message}），不影响生成结果。` };
  }

  // -- review --------------------------------------------------------
  await emitStage("review", "独立审查：核对页面事实与证据引用…");
  const findings = deterministicReview(project, pages, bound, evidence, plan, copy, forbidden, extraPages);
  let reviewMode = "deterministic";
  let reviewNote = "未配置模型审查，仅执行确定性证据追溯检查。";
  if (chatFn && (chatConfigured || Object.keys(plan.slots).length === 0)) {
    let reply;
    try {
      reply = await chatFn(reviewPrompt(project, evidence, copy, pages, forbidden, extraPages));
    } catch (error) {
      const failure = fail(`Independent review call failed: ${error.message}`, "DELIVERY_MODEL_FAILED", {
        report: { ...baseReport(), evidence, componentsUsed: bound.componentsUsed, libraryVersion: bound.library.version, modelCopy, review: { state: "failed", findings: [`review call failed: ${error.message}`] } },
      });
      failure.recovery = deliveryRecovery(failure, { language: project.language, attempts: 1, phase: "review" });
      failure.report.recovery = failure.recovery;
      failure.report.repetition = repetition;
      throw failure;
    }
    if (reply === null || reply === undefined) {
      reviewNote = "模型审查未配置（chat 返回 null），仅执行确定性证据追溯检查。";
    } else {
      const parsed = extractJson(reply);
      if (!parsed || !Array.isArray(parsed.findings)) {
        findings.push("independent review returned malformed output (expected JSON findings) — failing closed");
      } else {
        reviewMode = "model+deterministic";
        reviewNote = "模型独立审查与确定性证据追溯检查均已执行。";
        for (const finding of parsed.findings) {
          const message = typeof finding === "string" ? finding : str(finding?.message, 500);
          findings.push(message || "independent review reported an unspecified finding");
        }
      }
    }
  }

  const report = {
    evidence,
    componentsUsed: bound.componentsUsed,
    libraryVersion: bound.library.version,
    review: {
      state: findings.length ? "failed" : "passed",
      findings,
      mode: reviewMode,
      note: reviewNote,
    },
    modelCopy,
    ...baseReport(),
    plan: {
      style: project.style,
      taxonomy,
      pages: Object.fromEntries(DELIVERY_PAGES.map((page) => [page, bound.sections
        .filter((section) => section.page === page)
        .map(({ role, componentId, evidenceIds, pending }) => ({ role, componentId, evidenceIds, pending }))])),
      pending: plan.pending,
    },
    retrieval: {
      mode: "lexical",
      variant: DEFAULT_RETRIEVAL_VARIANT,
      embedding: resolveEmbeddingProvider(),
      note: "modules/retrieval is a Python service with no in-process JS API; evidence retrieval here is a lexical token/CJK-bigram index over the customer's own materials, not embedding/semantic RAG. Semantic retrieval is P2 until the frozen lexical eval or a real customer failure proves lexical retrieval is the bottleneck (docs/retrieval-eval-report.md).",
      evidenceRecords: evidence.length,
      slots: Object.fromEntries(Object.entries(plan.slots)
        .map(([slot, spec]) => [slot, spec.retrievalHits])),
    },
    rendering: "static-html-bound-to-library-components",
    // Route table actually rendered (published CMS only); the
    // console writes/serves/sitemaps exactly these files.
    articleRoutes: {
      index: articleRoutes.index,
      articles: articleRoutes.articles.map((a) => ({
        id: a.id, title: a.title, slug: a.routeSlug, path: a.path,
        file: a.file, columnPath: a.columnPath || null, lastmod: a.lastmod || null,
      })),
      columns: articleRoutes.columns.map((c) => ({
        id: c.id, name: c.name, slug: c.routeSlug, path: c.path,
        file: c.file, articleCount: c.articleCount,
      })),
    },
    repetition,
    i18n: i18nReport,
    // Static performance budget audit (src/perf-budget.js): measured
    // bytes/LCP hints + graded findings. Warnings (oversized legacy
    // images, non-WebP) never block generation; the console QA gate
    // fails only on severity:"fail" contract violations.
    performance: auditGeneratedSite({ pages, extraPages, assets: project.assets }),
    recovery: pendingRecovery(plan, project.language),
  };
  if (findings.length) {
    const failure = fail(`Delivery review failed: ${findings.join("; ")}`, "DELIVERY_REVIEW_FAILED", { findings, report });
    failure.recovery = deliveryRecovery(failure, { language: project.language, findings });
    report.recovery = failure.recovery;
    throw failure;
  }
  return { pages, extraPages, report };
}
