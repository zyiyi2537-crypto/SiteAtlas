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
import { overlayScorePenalty } from "./component-feedback.js";
import { EvidenceStore } from "./evidence.js";
import {
  libraryEvidence,
  loadComponentLibrary,
  seedBlockRegistry,
} from "./component-library.js";
import { planComponents } from "./component-planner.js";
import { BlockRegistry } from "./registry.js";
import { dynamicMotionScript, evidencedCounters, findScaffoldText, galleryCollageScript, themeCss } from "./code-generator.js";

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

// Excerpt that can never be byte-identical to the full text rendered on
// another page (the console QA gate rejects verbatim long-paragraph
// repetition across pages): long sources excerpt at `max`, short ones
// excerpt below the QA paragraph threshold.
function distinctExcerpt(text, max = 90) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length > max) return excerpt(clean, max);
  if (clean.length <= 39) return clean;
  return excerpt(clean, 36);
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
    throw fail("Delivery pipeline requires a project", "INVALID_INPUT");
  }
  const slug = str(project.slug, 63).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
    throw fail(`Delivery pipeline requires a valid project slug, got: ${project.slug || "(missing)"}`, "INVALID_INPUT");
  }
  const m = project.materials && typeof project.materials === "object" ? project.materials : {};
  const company = m.company && typeof m.company === "object" ? m.company : {};
  const brand = m.brand && typeof m.brand === "object" ? m.brand : {};
  const deleted = Array.isArray(project.deletedProducts) ? project.deletedProducts : [];
  const products = (Array.isArray(m.products) ? m.products : []).slice(0, 12)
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
  const assets = (Array.isArray(project.assets) ? project.assets : [])
    .map((asset) => {
      const a = asset && typeof asset === "object" ? asset : {};
      return {
        id: str(a.id, 80), fileName: str(a.fileName, 200), alt: str(a.alt, 200),
        kind: ["real", "virtual"].includes(a.kind) ? a.kind : "",
        visibility: a.visibility === "internal" ? "internal" : "public",
        provenance: a.provenance && typeof a.provenance === "object" ? a.provenance : null,
      };
    })
    // Only plain file names may be rendered under assets/; anything with
    // a path separator is dropped rather than rendered broken/escaping.
    .filter((a) => a.fileName && !/[\\/]/.test(a.fileName) && !a.fileName.includes(".."))
    .filter((a) => a.visibility !== "internal");
  const colors = project.colors && typeof project.colors === "object" ? project.colors : {};
  const pagesInput = m.pages && typeof m.pages === "object" ? m.pages : {};
  const pages = {
    homeHeroTitle: str(pagesInput.homeHeroTitle, 200),
    homeHeroIntro: str(pagesInput.homeHeroIntro, 2000),
    aboutIntro: str(pagesInput.aboutIntro, 4000),
  };
  const cmsIn = project.cms && typeof project.cms === "object" ? project.cms : {};
  const cmsList = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const cms = {
    articles: cmsList(cmsIn.articles, 50).filter(a=>a?.status!=="draft").map(a=>({title:str(a?.title,200),summary:str(a?.summary,500),body:str(a?.body,8000),tags:cmsList(a?.tags,10).map(t=>str(t,60)).filter(Boolean)})).filter(a=>a.title),
    links: cmsList(cmsIn.links,30).filter(l=>l?.visible!==false).map(l=>({name:str(l?.name,120),url:str(l?.url,500)})).filter(l=>l.name&&/^https?:\/\//.test(l.url)),
    banners: cmsList(cmsIn.banners,10).filter(b=>b?.visible!==false).map(b=>({title:str(b?.title,200),subtitle:str(b?.subtitle,500),linkUrl:str(b?.linkUrl,500)})).filter(b=>b.title),
    settings: { seoTitle:str(cmsIn.settings?.seoTitle,200), seoDescription:str(cmsIn.settings?.seoDescription,500), footerText:str(cmsIn.settings?.footerText,500), icp:str(cmsIn.settings?.icp,100) },
  };
  return {
    cms,
    id: str(project.id, 120) || slug,
    slug,
    name: str(project.name, 120),
    language: project.language === "en" ? "en" : "zh",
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
      pages,
    },
    assets,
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
  project.assets.forEach((asset, i) => add(`assets[${i}].alt`, "assetAlt", asset.alt));
  (project.cms?.articles||[]).forEach((a,i)=>{add(`cms.articles[${i}].title`,"articleTitle",a.title);add(`cms.articles[${i}].summary`,"articleSummary",a.summary);});
  (project.cms?.banners||[]).forEach((b,i)=>add(`cms.banners[${i}].title`,"bannerTitle",b.title));
  (project.cms?.links||[]).forEach((l,i)=>add(`cms.links[${i}].name`,"friendLink",l.name));
  add("cms.settings.seoTitle","seoTitle",project.cms?.settings?.seoTitle);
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

// Lexical evidence index (see header honesty note): latin word tokens
// plus CJK unigrams/bigrams, TF-IDF-ish scoring over the customer's
// own evidence records. Used to rank which evidence a copy slot may
// cite; structured field roles remain the primary constraint.
function tokenize(text) {
  const lower = String(text || "").toLowerCase();
  const tokens = lower.match(/[a-z0-9]+/g) || [];
  const cjk = lower.match(/[一-鿿]/g) || [];
  tokens.push(...cjk);
  for (let i = 0; i + 1 < cjk.length; i += 1) tokens.push(cjk[i] + cjk[i + 1]);
  return tokens;
}

export function buildEvidenceIndex(evidence) {
  const docs = evidence.map((record) => {
    const counts = new Map();
    for (const token of tokenize(`${record.source} ${record.text}`)) {
      counts.set(token, (counts.get(token) || 0) + 1);
    }
    return { record, counts };
  });
  const df = new Map();
  for (const doc of docs) for (const token of doc.counts.keys()) df.set(token, (df.get(token) || 0) + 1);
  return {
    size: docs.length,
    retrieve(query, { limit = 5, roles = null } = {}) {
      const queryTokens = [...new Set(tokenize(query))];
      return docs
        .filter((doc) => !roles || roles.includes(doc.record.role))
        .map((doc) => {
          let score = 0;
          for (const token of queryTokens) {
            const tf = doc.counts.get(token) || 0;
            if (tf) score += tf * (1 + Math.log((docs.length + 1) / ((df.get(token) || 0) + 1)));
          }
          return { evidence: doc.record, score: Math.round(score * 1000) / 1000 };
        })
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    },
  };
}

// ------------------------------------------------------------- planning

const LABELS = {
  zh: {
    home: "首页", about: "关于我们", products: "产品中心",
    "factory-quality": "工厂与品质", contact: "联系我们",
    pendingBody: "这部分资料尚未提供。如需现在了解，请通过询盘说明您的问题。", pendingBodyFactory: "工厂与品质资料尚未提供。如需了解生产与质检安排，请通过询盘说明您的问题。", pendingBodyAbout: "公司历程与团队资料尚未提供。如需了解公司背景，请通过询盘说明您的问题。",
    photoPending: "产品图片待补充",
    virtualLabel: "虚拟产品仅供浏览",
    productsTitle: "产品与服务", sellingPoints: "我们的优势", audience: "服务对象",
    specsTitle: "规格参数", specsPending: "规格参数待补充",
    descriptionPending: "产品介绍待补充", introPending: "公司简介待补充",
    contactPending: "联系方式待补充", contactDetails: "联系方式",
    productsPending: "产品资料待补充", sellingPending: "优势说明待补充",
    companyDetailsPending: "公司历史与团队资料待补充", factoryPending: "工厂与质量资料待补充",
    inquiryTitle: "发送询盘", inquiryLede: "告诉我们您的需求与联系方式。",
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
  },
  en: {
    home: "Home", about: "About", products: "Products",
    "factory-quality": "Factory & Quality", contact: "Contact",
    pendingBody: "These details have not been supplied yet. Send an inquiry if you need this information now.", pendingBodyFactory: "Factory and quality details have not been supplied yet. Use the inquiry form to ask about production and quality arrangements.", pendingBodyAbout: "Company history and team details have not been supplied yet. Use the inquiry form to ask about our background.",
    photoPending: "Product photo to be supplied",
    virtualLabel: "Virtual product — for browsing only",
    productsTitle: "Products & Services", sellingPoints: "Why work with us", audience: "Who we serve",
    specsTitle: "Specifications", specsPending: "Specifications to be supplied",
    descriptionPending: "Product description to be supplied", introPending: "Company introduction to be supplied",
    contactPending: "Contact details to be supplied", contactDetails: "Contact details",
    productsPending: "Product information to be supplied", sellingPending: "Selling points to be supplied",
    companyDetailsPending: "Company history and team details to be supplied", factoryPending: "Factory and quality details to be supplied",
    inquiryTitle: "Send an inquiry", inquiryLede: "Tell us what you need and how to reach you.",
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
  const hasContact = contactIds.length > 0;
  const hasAssets = project.assets.length > 0;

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
      hasProducts
        ? section("home", "product-preview", [...productIds, ...assetAltIds])
        : pendingSection("home", "productsPending"),
      ...(project.cms?.banners?.length ? [section("home", "cms-banners", ids(byRole("bannerTitle")))] : []),
      ...(project.cms?.articles?.length ? [section("home", "cms-articles", ids([...byRole("articleTitle"), ...byRole("articleSummary")]))] : []),
      section("home", "cta", []),
    ],
    about: [
      section("about", "hero-inner", companyIds),
      hasIntro
        ? section("about", "content-intro", introIds, { slot: "aboutIntro" })
        : pendingSection("about", "introPending"),
      ...(hasAudience
        ? [section("about", "content-audience", audienceIds, { slot: "audienceText" })]
        : []),
      // Selling points already anchor the home page; repeating them
      // here was a visual-review repetition finding. About instead
      // honestly marks the company detail customers rarely supply in
      // round one (history/team) as Pending.
      pendingSection("about", "companyDetailsPending"),
    ],
    products: [
      section("products", "hero-inner", companyIds),
      hasProducts
        ? section("products", "product-grid", [...productIds, ...specIds, ...assetAltIds])
        : pendingSection("products", "productsPending"),
      section("products", "cta", []),
    ],
    "factory-quality": [
      section("factory-quality", "hero-inner", companyIds),
      // Specs alone do not substantiate a Factory & Quality page:
      // until factory/QC material exists in the materials model, the
      // gap leads as an explicit designed Pending state, never implied.
      pendingSection("factory-quality", "factoryPending"),
      ...(project.assets.some((a) => a.kind !== "virtual") ? [section("factory-quality", "media", assetAltIds)] : []),
      section("factory-quality", "cta", []),
    ],
    contact: [
      section("contact", "hero-inner", companyIds),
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
  "hero-inner": {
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

function pickComponent(library, role, taxonomy, { excludeIds = new Set(), boosts = {}, overlay = null } = {}) {
  const spec = ROLE_COMPONENTS[role];
  if (!spec) throw fail(`No component role mapping for section role: ${role}`, "COMPONENT_BINDING_FAILED");
  const candidates = library.entries.filter((entry) => spec.kinds.includes(entry.kind));
  if (!candidates.length) {
    throw fail(`Component library has no reviewed component for role ${role} (kinds: ${spec.kinds.join(", ")})`, "COMPONENT_BINDING_FAILED");
  }
  const scored = candidates.map((entry) => {
    const preference = spec.preferred.indexOf(entry.id);
    let score = preference === -1 ? 0 : (spec.preferred.length - preference);
    if (entry.styles.includes(taxonomy)) score += 20;
    if (excludeIds.has(entry.id)) score -= 100;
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

  const usedByRolePage = new Map(); // `${page}:${role}` -> entry (hero-inner/cta repeat)
  const chosenByRole = new Map();
  const sections = [];
  for (const page of DELIVERY_PAGES) {
    for (const planned of plan.pages[page]) {
      const key = `${page}:${planned.role}`;
      let entry = usedByRolePage.get(key);
      if (!entry) {
        // Differentiate repeated roles across pages where the library
        // offers an alternative (home hero vs inner heroes, home vs
        // about feature, preview vs full product grid, the two CTAs).
        const excludeIds = new Set();
        if (planned.role === "hero-inner" && chosenByRole.has("hero-home")) excludeIds.add(chosenByRole.get("hero-home").id);
        if (planned.role === "feature-alt" && chosenByRole.has("feature")) excludeIds.add(chosenByRole.get("feature").id);
        if (planned.role === "product-grid" && chosenByRole.has("product-preview")) excludeIds.add(chosenByRole.get("product-preview").id);
        if (planned.role === "cta" && page !== "home" && chosenByRole.has("cta")) excludeIds.add(chosenByRole.get("cta").id);
        entry = pickComponent(library, planned.role, taxonomy, {
          excludeIds, boosts: boostsByRole[planned.role] || {}, overlay,
        });
        usedByRolePage.set(key, entry);
        if (!chosenByRole.has(planned.role)) chosenByRole.set(planned.role, entry);
      }
      sections.push({ ...planned, componentId: entry.id, componentKind: entry.kind });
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
  return { library, sections, header, footer, componentsUsed };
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
  cite("heroLede", distinctExcerpt(m.company.intro || m.audience, 90));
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
    for (const pattern of [...PRICE_CERT_PATTERNS, ...SUPERLATIVE_PATTERNS]) {
      const match = text.match(pattern);
      if (match && !citedText.toLowerCase().includes(match[0].toLowerCase())) {
        problems.push(`${slot}: unsupported price/certification/superlative claim "${match[0]}" not present in cited evidence`);
      }
    }
    const citedNumbers = new Set(numberTokens(citedText));
    for (const token of numberTokens(text)) {
      if (!citedNumbers.has(token)) {
        problems.push(`${slot}: number "${token}" is not present in cited evidence`);
      }
    }
    // Chinese-numeral quantities （十年经验， 三家工厂…) are facts too.
    for (const match of text.matchAll(/[零一二三四五六七八九十百千万两]+(?:年|家|个|款|项|人|台|套|平方米|㎡|%)/g)) {
      if (!citedText.includes(match[0])) {
        problems.push(`${slot}: quantity "${match[0]}" is not present in cited evidence`);
      }
    }
    // Capitalized proper nouns the evidence never mentions are the
    // classic invented-fact tell ("exports to Europe", "based in
    // Shenzhen" when the materials say neither).
    const citedLower = citedText.toLowerCase();
    for (const match of text.matchAll(/(?<![.!?。！？]\s|^)\b[A-Z][a-z]{2,}\b/g)) {
      if (!citedLower.includes(match[0].toLowerCase())) {
        problems.push(`${slot}: proper noun "${match[0]}" is not present in cited evidence`);
      }
    }
    for (const term of forbidden) {
      if (text.toLowerCase().includes(term.toLowerCase())) {
        problems.push(`${slot}: contains forbidden content "${term}"`);
      }
    }
    const ratio = overlapRatio(text, citedText);
    if (ratio < 0.18) {
      problems.push(`${slot}: copy overlaps cited evidence by only ${Math.round(ratio * 100)}% — rewrite staying close to the evidence wording`);
    }
    copy[slot] = { text, evidenceIds, source: "model" };
  }
  // Cross-slot verbatim repetition would fail the console QA gate.
  const slotNames = Object.keys(copy);
  for (let i = 0; i < slotNames.length; i += 1) {
    for (let j = i + 1; j < slotNames.length; j += 1) {
      const a = copy[slotNames[i]].text;
      const b = copy[slotNames[j]].text;
      if (a.length >= 40 && a === b) {
        problems.push(`${slotNames[i]} and ${slotNames[j]} are identical long paragraphs`);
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

function pendingPanel(label, L) {
  const body = /factory|quality|工厂|品质/i.test(label) ? (L.pendingBodyFactory || L.pendingBody)
    : /history|team|历程|团队/i.test(label) ? (L.pendingBodyAbout || L.pendingBody) : L.pendingBody;
  return `<div class="sp-pending-panel"><span class="sp-pending-tag">Pending</span><h3 style="margin-top:12px">${esc(label)}</h3><p style="margin-top:8px">${esc(body)}</p></div>`;
}

function productMedia(project, product, L) {
  const asset = project.assets.find((a) => a.id && a.id === product.assetId)
    || (product.imageAlt ? project.assets.find((a) => a.alt && a.alt === product.imageAlt) : null);
  // Effective provenance: explicit product kind wins, then the asset's
  // own kind. Virtual imagery (asset or placeholder) always carries
  // the visible label; a real replacement removes it.
  const kind = product.imageKind || asset?.kind || "";
  const virtualLabel = kind === "virtual"
    ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : "";
  if (asset) {
    return `<figure class="sp-media"><img src="assets/${esc(asset.fileName)}" alt="${esc(product.imageAlt || asset.alt || product.name)}" loading="lazy">${virtualLabel}</figure>`;
  }
  if (kind === "virtual") {
    return `<div class="sp-image-placeholder" style="position:relative" role="img" aria-label="${esc(L.virtualLabel)}">${esc(L.photoPending)}${virtualLabel}</div>`;
  }
  return `<div class="sp-image-placeholder" role="img" aria-label="${esc(L.photoPending)}">${esc(L.photoPending)}</div>`;
}

function productCard(project, product, L, { full = false } = {}) {
  const description = full
    ? (product.description
      ? `<p>${esc(product.description)}</p>`
      : `<p><span class="sp-pending-tag">Pending</span> ${esc(L.descriptionPending)}</p>`)
    : (product.specs.length
      ? `<ul class="sp-spec-list">${product.specs.slice(0, 3).map((s) => `<li>${esc(s.label)}: ${esc(s.value)}</li>`).join("")}</ul>`
      : `<p><span class="sp-pending-tag">Pending</span> ${esc(L.specsPending)}</p>`);
  let specs = "";
  if (full) {
    specs = product.specs.length
      ? `<table class="sp-spec-table"><tbody>${product.specs.map((s) => `<tr><th>${esc(s.label)}</th><td>${esc(s.value)}</td></tr>`).join("")}</tbody></table>`
      : `<p style="margin-top:16px"><span class="sp-pending-tag">Pending</span> ${esc(L.specsPending)}</p>`;
  }
  return `<article class="sp-card" data-reveal>${productMedia(project, product, L)}<h3>${esc(product.name)}</h3>${description}${specs}</article>`;
}

function inquiryForm(project, L) {
  const f = L.form;
  const field = (name, label, type = "text", required = false, maxLength = 200) => (
    `<label>${esc(label)}${required ? " *" : ""}<input name="${name}" type="${type}" maxlength="${maxLength}"${required ? " required" : ""}></label>`
  );
  return `<form class="sp-form" method="post" action="/api/sites/${esc(project.slug)}/inquiry" data-siteatlas-form="inquiry">
<div data-siteatlas-inquiry-status data-sitepilot-inquiry-status hidden role="status"></div>
${field("company", f.company)}
${field("contactPerson", f.contactPerson, "text", false, 120)}
${field("email", f.email, "email", true)}
${field("countryRegion", f.countryRegion, "text", false, 120)}
${field("productLine", f.productLine)}
<label>${esc(f.message)} *<textarea name="message" rows="5" maxlength="4000" required></textarea></label>
<label class="sp-consent"><input name="consent" type="checkbox" value="yes" required><span>${esc(f.consent)}</span></label>
<p data-siteatlas-privacy-note data-sitepilot-privacy-note>${esc(f.privacy)}</p>
<button type="submit">${esc(f.submit)}</button>
</form>
<script>(function(){var p=new URLSearchParams(location.search);var s=p.get("inquiry");if(s!=="received"&&s!=="error")return;document.querySelectorAll("[data-siteatlas-inquiry-status]").forEach(function(el){el.textContent=s==="received"?${JSON.stringify(L.received)}:${JSON.stringify(L.failed)};el.hidden=false;el.scrollIntoView({block:"center"});});var u=new URL(location.href);u.searchParams.delete("inquiry");history.replaceState(null,"",u.toString());})();</script>`;
}

// Gallery collage hero (画廊拼贴): customer assets only; fewer than
// 3 images degrade to a static gallery layout, none to copy-only.
function galleryHero({ project, heroTitle, companyName, heroText, attrs, L }) {
  const assets = (Array.isArray(project.assets) ? project.assets : [])
    .filter((asset) => asset && typeof asset.fileName === "string" && asset.fileName.trim())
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
      <img src="assets/${esc(asset.fileName)}" alt="${esc(asset.alt || "")}" loading="${index === 0 ? "eager" : "lazy"}" decoding="async"${index === 0 ? ' fetchpriority="high"' : ""}>
      ${virtualLabel}
    </figure>`;
  };

  const copy = `<div class="sp-gallery-copy">
    <p class="sp-gallery-eyebrow">GALLERY</p>
    <h1 class="sp-gallery-title">${esc(title)}</h1>
    ${description
      ? `<p class="sp-gallery-description">${esc(description)}</p>`
      : `<p class="sp-gallery-description"><span class="sp-pending-tag">Pending</span> ${esc(L.introPending)}</p>`}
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

function renderPages(project, plan, bound, copy) {
  const m = project.materials;
  const L = LABELS[project.language];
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
  }, project.style);
  // Small component-role treatments on top of the shared theme so the
  // bound component kind is visible in the static rendering, not only
  // in data attributes.
  const roleCss = `
.sp-section[data-component-kind="banner"] .sp-pending-panel { border-style: solid; }
.sp-section[data-role="feature-alt"] .sp-chip { font-size: 1rem; padding: 10px 18px; }
.sp-section[data-component-kind="archive"] .sp-card { padding: clamp(20px, 4vw, 40px); }
.sp-section[data-component-kind="media"] .sp-media { aspect-ratio: 16 / 10; }
.sp-hero[data-component-kind="hero"] .sp-hero-panel img { width: 100%; height: 100%; object-fit: cover; border-radius: 14px; }`;

  const nav = DELIVERY_PAGES.map((page) => `<a href="./${page === "home" ? "" : page}">${esc(L[page])}</a>`).join("");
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

  const heroPanel = () => {
    const asset = project.assets[0];
    if (asset) {
      const virtualLabel = asset.kind === "virtual"
        ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : "";
      return `<div class="sp-hero-panel" style="position:relative"><img src="assets/${esc(asset.fileName)}" alt="${esc(asset.alt || companyName)}" loading="lazy">${virtualLabel}</div>`;
    }
    if (m.products.length) return "";
    return `<div class="sp-hero-panel"><span class="sp-pending-tag">Pending</span><h2 style="margin-top:12px">${esc(L.productsTitle)}</h2><p style="margin-top:8px">${esc(L.pendingBody)}</p></div>`;
  };

  const contactLines = () => {
    const lines = [];
    if (m.company.contactEmail) lines.push(`<li>${esc(L.emailLabel)}：<a href="mailto:${esc(m.company.contactEmail)}">${esc(m.company.contactEmail)}</a></li>`);
    if (m.company.phone) lines.push(`<li>${esc(L.phone)}：${esc(m.company.phone)}</li>`);
    if (m.company.address) lines.push(`<li>${esc(L.address)}：${esc(m.company.address)}</li>`);
    return lines;
  };

  const renderSection = (section) => {
    const attrs = sectionAttrs(section);
    if (section.pending) {
      return `<section class="sp-section"${attrs}>${pendingPanel(L[section.labelKey] || L.introPending, L)}</section>`;
    }
    switch (section.role) {
      case "hero-home": {
        // Admin-edited hero intro is customer-supplied evidence and
        // renders verbatim (excerpted only if it would duplicate the
        // about intro verbatim across pages); otherwise model /
        // verbatim copy fills the slot as before.
        const heroIntro = m.pages?.homeHeroIntro || "";
        const heroText = heroIntro
          ? (heroIntro === (m.pages?.aboutIntro || m.company.intro) ? distinctExcerpt(heroIntro, 90) : heroIntro)
          : copy.heroLede?.text || "";
        const lede = heroText
          ? `<p class="sp-hero-lede">${esc(heroText)}</p>`
          : `<p class="sp-hero-lede"><span class="sp-pending-tag">Pending</span> ${esc(L.introPending)}</p>`;
        const heroTitle = m.pages?.homeHeroTitle || companyName;
        const counters = evidencedCounters(m.products, [m.company.intro, m.audience, ...m.sellingPoints, ...m.products.flatMap((prod) => [prod.name, prod.description, ...prod.specs.map((spec) => spec.value)])].join(" "));
        const counterRow = counters.length ? `<div class="sp-counter-row" data-reveal>${counters.map((c) => `<div class="sp-counter"><span class="sp-counter-value" data-counter="${c.value}" data-counter-suffix="${esc(c.suffix)}">${c.value}${esc(c.suffix)}</span><span class="sp-counter-label">${esc(c.label)}</span></div>`).join("")}</div>` : "";
        if (project.style === "gallery") {
          return galleryHero({ project, heroTitle, companyName, heroText, attrs, L });
        }
        const marqueeItems = m.products.map((prod) => prod.name).filter(Boolean);
        const marquee = marqueeItems.length >= 5 ? `<div class="sp-marquee" aria-hidden="true"><div class="sp-marquee-track">${[...marqueeItems, ...marqueeItems].map((name) => `<span class="sp-marquee-item">${esc(name)}</span>`).join("")}</div></div>` : "";        return `<section class="sp-hero sp-hero-banner"${attrs}><div class="sp-hero-grid">
<div data-reveal-group><span class="sp-eyebrow" data-reveal>${esc(L.home)}</span><h1 class="sp-hero-title" data-reveal>${esc(heroTitle)}</h1>
${lede}
<div class="sp-hero-actions" data-reveal><a class="sp-button" href="./products">${esc(L.viewProducts)}</a><a class="sp-button sp-button-ghost" href="./contact">${esc(L.sendInquiry)}</a></div>${counterRow}</div>
${heroPanel()}
</div></section>${marquee}`;
      }
      case "hero-inner": {
        const title = section.page === "about" ? companyName : L[section.page];
        const eyebrow = section.page === "about" ? L[section.page] : companyName;
        return `<section class="sp-hero sp-hero-compact"${attrs}><div class="sp-hero-grid"><span class="sp-eyebrow">${esc(eyebrow)}</span><h1 class="sp-hero-title">${esc(title)}</h1></div></section>`;
      }
      case "feature":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.sellingPoints)}</h2></div><div class="sp-grid" data-reveal-group>${m.sellingPoints.map((point) => `<article class="sp-card"><p>${esc(point)}</p></article>`).join("")}</div></section>`;
      case "feature-alt":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.sellingPoints)}</h2></div><div class="sp-chip-row">${m.sellingPoints.map((point) => `<span class="sp-chip">${esc(point)}</span>`).join("")}</div></section>`;
      case "product-preview":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><span class="sp-eyebrow">${esc(L.products)}</span><h2>${esc(L.productsTitle)}</h2></div><div class="sp-grid" data-reveal-group>${m.products.map((p) => productCard(project, p, L)).join("")}</div></section>`;
      case "product-grid":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.productsTitle)}</h2></div><div class="sp-grid" data-reveal-group>${m.products.map((p) => productCard(project, p, L, { full: true })).join("")}</div></section>`;
      case "content-intro":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.about)}</h2></div><p style="max-width:46rem;font-size:1.125rem">${esc(m.pages?.aboutIntro || copy.aboutIntro?.text || m.company.intro)}</p></section>`;
      case "content-audience":
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.audience)}</h2><p>${esc(copy.audienceText?.text || m.audience)}</p></div></section>`;
      case "specs": {
        const rows = m.products.flatMap((p) => p.specs.map((s) => ({ product: p.name, ...s })));
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.specsTitle)}</h2></div><div class="sp-card"><table class="sp-spec-table"><tbody>${rows.map((s) => `<tr><th>${esc(s.product)} · ${esc(s.label)}</th><td>${esc(s.value)}</td></tr>`).join("")}</tbody></table></div></section>`;
      }
      case "media":
        return `<section class="sp-section"${attrs}><div class="sp-grid" data-reveal-group>${project.assets.map((a) => `<figure class="sp-media"><img src="assets/${esc(a.fileName)}" alt="${esc(a.alt || companyName)}" loading="lazy">${a.kind === "virtual" ? `<span class="sp-virtual-label">${esc(L.virtualLabel)}</span>` : ""}</figure>`).join("")}</div></section>`;
      case "content-contact":
        return `<section class="sp-section"${attrs}><div class="sp-contact-grid"><aside class="sp-contact-aside"><h2>${esc(companyName)}</h2><ul class="sp-spec-list" style="margin-top:16px">${contactLines().join("")}</ul></aside></div></section>`;
      case "contact-form":
        return `<section class="sp-section"${attrs}><div class="sp-form-card" id="contact"><h2 style="margin-bottom:20px">${esc(L.inquiryTitle)}</h2>${inquiryForm(project, L)}</div></section>`;
      case "cms-banners": {
        const banners = project.cms.banners.map(b=>`<article class="sp-card"><h3>${esc(b.title)}</h3>${b.subtitle?`<p>${esc(b.subtitle)}</p>`:""}${/^https?:\/\//.test(b.linkUrl)?`<p><a href="${esc(b.linkUrl)}" target="_blank" rel="noopener noreferrer">${esc(b.title)}</a></p>`:""}</article>`).join("");
        return `<section class="sp-section"${attrs}><div class="sp-grid" data-reveal-group>${banners}</div></section>`;
      }
      case "cms-articles": {
        const articles = project.cms.articles.slice(0,6).map(a=>`<article class="sp-card"><h3>${esc(a.title)}</h3>${a.summary?`<p>${esc(a.summary)}</p>`:""}${a.tags.length?`<p>${a.tags.map(t=>`<span class="sp-chip">${esc(t)}</span>`).join(" ")}</p>`:""}</article>`).join("");
        return `<section class="sp-section"${attrs}><div class="sp-section-head" data-reveal><h2>${esc(L.articlesTitle)}</h2></div><div class="sp-grid" data-reveal-group>${articles}</div></section>`;
      }
      case "cta": {
        const lede = section.page === "products" ? L.productsCtaLede : section.page === "factory-quality" ? L.qualityCtaLede : L.inquiryLede;
        return `<section class="sp-section"${attrs}><div class="sp-cta"><div><h2>${esc(L.inquiryTitle)}</h2><p>${esc(lede)}</p></div><a class="sp-button" href="./contact">${esc(L.sendInquiry)}</a></div></section>`;
      }
      default:
        throw fail(`No renderer for section role: ${section.role}`, "DELIVERY_RENDER_FAILED");
    }
  };

  const sectionsByPage = new Map(DELIVERY_PAGES.map((page) => [page, []]));
  for (const section of bound.sections) sectionsByPage.get(section.page).push(section);

  const pages = {};
  for (const page of DELIVERY_PAGES) {
    const title = page === "home" ? (project.cms?.settings?.seoTitle || companyName) : `${L[page]} | ${companyName}`;
    const description = excerpt(project.cms?.settings?.seoDescription || m.company.intro || companyName, 150);
    const main = sectionsByPage.get(page).map(renderSection).join("\n");
    pages[page] = `<!doctype html>
<html lang="${project.language === "en" ? "en" : "zh-CN"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<style>${css}${roleCss}</style>
</head>
<body class="sp-preset-${esc(project.style)}">
<header class="sp-header" data-component-id="${esc(bound.header.id)}" data-component-kind="${esc(bound.header.kind)}" data-role="header"${companyEvidenceAttr}><a class="sp-wordmark" href="./">${esc(wordmark)}</a><nav class="sp-nav" aria-label="Primary">${nav}</nav><details class="sp-menu"><summary aria-label="Menu"><span></span></summary><div class="sp-menu-panel">${nav}<a class="sp-menu-cta" href="./contact">${esc(L.sendInquiry)}</a></div></details></header><main class="sp-main">${main}</main>
<footer class="sp-footer" data-component-id="${esc(bound.footer.id)}" data-component-kind="${esc(bound.footer.kind)}" data-role="footer"${companyEvidenceAttr}><div class="sp-footer-inner">
<div><span class="sp-footer-name">${esc(wordmark)}</span><p class="sp-footer-note">${esc(L.footerNote)}</p>
<p style="margin-top:20px"><a class="sp-button" href="./contact">${esc(L.sendInquiry)}</a></p></div>
<nav class="sp-nav" aria-label="Footer">${nav}</nav>
${project.cms?.links?.length?`<div><span class="sp-footer-name">${esc(L.friendLinks)}</span><nav class="sp-nav" aria-label="${esc(L.friendLinks)}">${project.cms.links.map(l=>`<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`).join("")}</nav></div>`:""}
</div><div class="sp-footer-legal"><span>© ${esc(companyName)}</span>${project.cms?.settings?.footerText?`<span>${esc(project.cms.settings.footerText)}</span>`:""}${project.cms?.settings?.icp?`<span>${esc(project.cms.settings.icp)}</span>`:""}</div></footer>
<script>${dynamicMotionScript()}</script>${project.style === "gallery" && page === "home" ? `<script>${galleryCollageScript()}</script>` : ""}
</body>
</html>`;
  }
  return pages;
}

// --------------------------------------------------------------- review

function deterministicReview(project, pages, bound, evidence, plan, copy, forbidden) {
  const findings = [];
  const libraryIds = new Set(bound.library.entries.map((entry) => entry.id));
  const evidenceIds = new Set(evidence.map((record) => record.id));
  const renderedComponentIds = new Set();
  const evidenceText = evidence.map((record) => record.text).join("\n");
  const allVisible = DELIVERY_PAGES.map((page) => stripTags(pages[page])).join("\n");

  for (const page of DELIVERY_PAGES) {
    const html = pages[page];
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
      if (!pending && !["cta", "contact-form"].includes(role) && cited.length === 0 && evidence.length > 0) {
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

  // Evidence red line over the whole visible render.
  for (const pattern of PRICE_CERT_PATTERNS) {
    const match = allVisible.match(pattern);
    if (match && !evidenceText.toLowerCase().includes(match[0].toLowerCase())) {
      findings.push(`rendered price/certification language "${match[0]}" has no evidence`);
    }
  }
  const evidenceNumbers = new Set(numberTokens(`${evidenceText}\n${project.name}`));
  for (const token of new Set(numberTokens(allVisible))) {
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
      .replace(/<div class="sp-pending-panel">[\s\S]*?<\/div>/gi, " ");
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
  return findings;
}

function reviewPrompt(project, evidence, copy, pages, forbidden) {
  const visible = DELIVERY_PAGES.map((page) => `## ${page}\n${excerpt(stripTags(pages[page]), 3000)}`).join("\n");
  return [
    "TASK: REVIEW",
    "You are the independent reviewer for a generated customer website. Check the rendered text against the customer evidence ONLY.",
    "Report a finding for every customer fact, number, price, certification, customer/case claim or location that is not supported by the evidence, and for any forbidden content.",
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
 * @returns {Promise<{pages: object, report: object}>} pages keyed by
 *   home/about/products/factory-quality/contact; report carries
 *   evidence, componentsUsed, libraryVersion, review, modelCopy and
 *   stages (plus plan/pending/retrieval detail). Throws (fail closed)
 *   on component-binding failure, invalid model copy after one
 *   regeneration, or any review finding; the error carries `.findings`
 *   and a partial `.report` where available. QA is the caller's stage.
 */
export async function runDeliveryPipeline({ project: rawProject, chat = null, onStage = null, componentOverlay = null } = {}) {
  const project = normalizeProject(rawProject);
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
  const plan = planPages(project, evidence, index);

  // -- components ----------------------------------------------------
  await emitStage("components", "从审核组件库绑定页面组件…");
  let bound;
  try {
    bound = bindComponents(project, plan, taxonomy, componentOverlay);
  } catch (error) {
    error.report = { ...baseReport(), evidence, review: { state: "not_run", findings: [] }, modelCopy: { state: "not_run" } };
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
        throw fail(`Model copy call failed: ${error.message}`, "DELIVERY_MODEL_FAILED", {
          report: { ...baseReport(), evidence, componentsUsed: bound.componentsUsed, libraryVersion: bound.library.version, modelCopy: { state: "failed", attempts }, review: { state: "not_run", findings: [] } },
        });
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
        throw fail(
          `Model copy failed evidence validation after regeneration: ${problems.join("; ")}`,
          "DELIVERY_COPY_INVALID",
          {
            findings: problems,
            report: { ...baseReport(), evidence, componentsUsed: bound.componentsUsed, libraryVersion: bound.library.version, modelCopy: { state: "invalid", attempts }, review: { state: "not_run", findings: problems } },
          },
        );
      }
    }
  }

  const pages = renderPages(project, plan, bound, copy);

  // -- review --------------------------------------------------------
  await emitStage("review", "独立审查：核对页面事实与证据引用…");
  const findings = deterministicReview(project, pages, bound, evidence, plan, copy, forbidden);
  let reviewMode = "deterministic";
  let reviewNote = "未配置模型审查，仅执行确定性证据追溯检查。";
  if (chatFn && (chatConfigured || Object.keys(plan.slots).length === 0)) {
    let reply;
    try {
      reply = await chatFn(reviewPrompt(project, evidence, copy, pages, forbidden));
    } catch (error) {
      throw fail(`Independent review call failed: ${error.message}`, "DELIVERY_MODEL_FAILED", {
        report: { ...baseReport(), evidence, componentsUsed: bound.componentsUsed, libraryVersion: bound.library.version, modelCopy, review: { state: "failed", findings: [`review call failed: ${error.message}`] } },
      });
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
      note: "modules/retrieval is a Python service with no in-process JS API; evidence retrieval here is a lexical token/CJK-bigram index over the customer's own materials, not embedding/semantic RAG.",
      evidenceRecords: evidence.length,
      slots: Object.fromEntries(Object.entries(plan.slots)
        .map(([slot, spec]) => [slot, spec.retrievalHits])),
    },
    rendering: "static-html-bound-to-library-components",
  };
  if (findings.length) {
    throw fail(`Delivery review failed: ${findings.join("; ")}`, "DELIVERY_REVIEW_FAILED", { findings, report });
  }
  return { pages, report };
}
