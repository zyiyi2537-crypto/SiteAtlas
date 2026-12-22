import crypto from "node:crypto";

import { PolicyError } from "./core.js";

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;

function pageName(value) {
  if (typeof value !== "string" || !SAFE_NAME.test(value)) {
    throw new PolicyError(`Invalid page name: ${value || "missing"}`, "INVALID_INPUT");
  }
  return value;
}


// Per-page block selection (2026-12-16 quality upgrade): every page
// previously received the identical global block list, so Home, About,
// Products, Factory and Contact all rendered Hero+ProductGrid+
// TechnicalProof+full inquiry form — five copies of one page. Pages
// now keep only the blocks their role needs; the full inquiry form
// lives on conversion pages (home/products/contact), other pages get
// a CTA band linking to it. Unknown blocks are kept on home only.
//
// KGU-pattern pass (2026-12-18, patterns only — no copied content or
// trade dress): mature B2B sites sequence the home page as a funnel
// (claim → offerings → buyer-stage guidance → comparison → process →
// evidence → conversion) and give every inner page its own trust +
// conversion tail, because inner pages are landing pages too. The
// role lists below encode that sequencing for sparse-material
// exporters: CompanyContext (who/where/who-for, evidence only),
// BuyerGuide (buyer self-identification by sourcing stage),
// ProductCompare (line-by-line comparison structure), ProcessSteps
// (the inquiry process as a numbered chain — certainty, not scale),
// TrustStrip (evidence-only facts strip; never logos, counts or
// credentials the customer did not supply) and FAQ (objection
// handling + GEO citation surface) join the vocabulary. Blocks only
// render when the strategy carries them, so a customer without the
// evidence for a block simply never gets it.
const PAGE_ROLE_BLOCKS = [
  [/^home$/, null], // null = all strategy blocks (minus redundant CTA, below)
  [/contact/, ["Hero", "ContactForm", "FAQ"]],
  [/product/, ["Hero", "ProductGrid", "ProductCompare", "TechnicalProof", "FAQ", "ContactForm"]],
  // Factory/quality before about/company: a "company-quality" route
  // is a factory page, not an about page (2026-12-22 repetition audit).
  [/factory|quality|manufactur|process/, ["Hero", "TrustStrip", "TechnicalProof", "FAQ", "CTA"]],
  [/about|company|story/, ["Hero", "CompanyContext", "TechnicalProof", "FAQ", "CTA"]],
  [/faq|support|help/, ["Hero", "FAQ", "CTA"]],
];
export function blocksForPage(page, rawBlockNames) {
  // Duplicate strategy blocks would render the same section twice on
  // one page; first occurrence wins, order preserved.
  const blockNames = [...new Set(rawBlockNames)];
  for (const [pattern, allowed] of PAGE_ROLE_BLOCKS) {
    if (pattern.test(page)) {
      if (!allowed) {
        // Home is the full funnel; when it already carries the inquiry
        // form, a CTA band repeating the same ask is conversion noise
        // (form + sticky CTA + footer already cover it). Likewise the
        // evidence trust strip is the inner-page tail (pattern C2):
        // on home the CompanyContext section already carries those
        // facts, and repeating them scored as duplication in the
        // 2026-12-18 visual review. ProcessSteps likewise lives on
        // home only — products/contact convert via compare table,
        // expectation list and form, not a repeated process chain.
        return blockNames.filter((name) =>
          !(name === "CTA" && blockNames.includes("ContactForm"))
          && !(name === "TrustStrip" && blockNames.includes("CompanyContext")));
      }
      // No silent fallback: when the role allowlist matches nothing,
      // returning blockNames[0] would smuggle a disallowed block
      // (e.g. ContactForm onto About) onto the page. An empty list
      // is the honest result; composePagePlan fails closed on it.
      return blockNames.filter((name) => allowed.includes(name));
    }
  }
  return blockNames.filter((name) => !["ContactForm", "ProductGrid", "ProductCompare", "BuyerGuide"].includes(name));
}


// ------------------------------------------------------------------
// Inner-page structure (2026-12-22, Lanfeng inner-page system ported
// generic): the pilot's inner pages were NOT compact heroes — they
// opened with a typographic pagehead band (breadcrumb, kicker, large
// title, rule), a sticky anchor bar over the page's own sections,
// fact blocks, ledger tables and disclosure rows. That system lived
// only in pilot CSS (87 selectors, hardcoded pilot colors/facts), so
// generated inner pages reused the hero. The composer now emits the
// structure as data; renderers (delivery-service static HTML,
// code-generator TSX scaffold) realize it with the shared sp-*
// theme, whose colors come only from preset CSS variables.
//
// `items` are the page's anchorable sections in render order:
// {key, label} where key is a block name (composer) or a section
// role (delivery). The pagehead itself is never an anchor target.
// Anchor ids are deterministic and unique per page; labels are the
// caller's (already localized) section titles — the composer never
// invents customer copy, it only sequences structure.
const BLOCK_ANCHOR_LABELS = {
  CompanyContext: "Company context",
  BuyerGuide: "Buyer guide",
  ProductGrid: "Products",
  ProductCompare: "Compare",
  ProcessSteps: "How it works",
  TrustStrip: "At a glance",
  TechnicalProof: "Specifications",
  FAQ: "FAQ",
  CTA: "Send an inquiry",
  ContactForm: "Send an inquiry",
};

export function anchorIdFor(key, seen = new Map()) {
  const base = `sp-sec-${String(key || "section")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "section"}`;
  const count = (seen.get(base) || 0) + 1;
  seen.set(base, count);
  return count === 1 ? base : `${base}-${count}`;
}

export function innerPageStructure({ page, displayName, items = [], homeLabel = "Home" } = {}) {
  const name = pageName(page);
  const title = typeof displayName === "string" && displayName.trim() ? displayName.trim() : name;
  const seen = new Map();
  const anchors = (Array.isArray(items) ? items : [])
    .filter((item) => item && item.key && !["Hero", "hero-home", "pagehead", "CTA", "cta"].includes(item.key))
    .map((item) => ({
      id: anchorIdFor(item.key, seen),
      key: item.key,
      label: typeof item.label === "string" && item.label.trim()
        ? item.label.trim()
        : (BLOCK_ANCHOR_LABELS[item.key] || String(item.key).replace(/([a-z0-9])([A-Z])/g, "$1 $2")),
    }));
  if (name === "home") {
    // Home keeps the hero; no pagehead, no crumb, no anchor bar.
    return Object.freeze({ kind: "home", pagehead: null, anchors: Object.freeze([]) });
  }
  return Object.freeze({
    kind: "inner-page",
    pagehead: Object.freeze({
      title,
      crumb: Object.freeze([
        Object.freeze({ label: homeLabel, route: "/" }),
        Object.freeze({ label: title, route: `/${name}`, current: true }),
      ]),
    }),
    // An anchor bar over a single section is chrome without a job,
    // and the contact page's form is its one obvious destination;
    // ids are always emitted so sections keep stable fragments.
    anchors: Object.freeze(anchors.map((anchor) => Object.freeze(anchor))),
    anchorBar: anchors.length >= 2 && !/contact/.test(name),
  });
}

export function composePagePlan({ strategy, registry, projectId, runId } = {}) {
  if (!strategy || !registry) throw new PolicyError("Strategy and block registry are required", "CONFIG_REQUIRED");
  const pages = Array.isArray(strategy.pageHierarchy) ? strategy.pageHierarchy : [];
  if (new Set(pages).size !== pages.length) throw new PolicyError("Page hierarchy contains duplicate pages", "INVALID_INPUT");
  const blockNames = (strategy.blocks || []).map((value) => typeof value === "string" ? value : value?.name);
  const approved = registry.select({ locales: strategy.locales || [] });
  const byName = new Map(approved.map((block) => [block.name, block]));
  const missing = blockNames.filter((name) => !byName.has(name));
  if (missing.length) {
    const error = new PolicyError(`Strategy blocks are not approved: ${missing.join(", ")}`, "COMPONENTS_NOT_APPROVED");
    error.recovery = {
      schemaVersion: 1, status: "blocked",
      items: [{
        code: "COMPONENTS_NOT_APPROVED", class: "component_binding", phase: "planning",
        severity: "error", retryable: false, unchangedRetry: "will_not_help",
        attempted: [{ step: "select_approved_blocks", result: "unapproved_blocks_in_strategy" }],
        affected: missing.map((name) => ({ block: name })),
        guidance: {
          zh: { happened: `策略里包含未通过审核的区块（${missing.join("、")}），系统已停止生成，没有使用未审核组件。`, tried: "系统已按审核组件库核对策略区块。", action: { kind: "contact_support", target: null, available: true, label: "复制错误信息联系支持（属组件库/策略问题）；补材料不能修复。" }, avoid: "不要为此改客户资料。" },
          en: { happened: `The strategy contains unapproved blocks (${missing.join(", ")}); generation stopped and no unreviewed component was used.`, tried: "Strategy blocks were checked against the reviewed library.", action: { kind: "contact_support", target: null, available: true, label: "Copy the error and contact support (a library/strategy issue); adding materials cannot fix it." }, avoid: "Do not change customer materials for this." },
        },
      }],
    };
    throw error;
  }
  const routes = pages.map((page) => {
    const name = pageName(page);
    if (!blocksForPage(name, blockNames).length) {
      const error = new PolicyError(`Page ${name} has no blocks allowed for its role in the strategy`, "PAGE_ROLE_BLOCKS_EMPTY");
      error.recovery = {
        schemaVersion: 1, status: "blocked",
        items: [{
          code: "PAGE_ROLE_BLOCKS_EMPTY", class: "planning", phase: "planning",
          severity: "error", retryable: false, unchangedRetry: "will_not_help",
          attempted: [{ step: "select_page_blocks", result: "role_allowlist_matched_nothing" }],
          affected: [{ page: name }],
          guidance: {
            zh: { happened: `页面「${name}」在当前策略里没有符合其角色的区块，系统已停止生成，没有把其他页面的区块硬塞进来。`, tried: "系统已按页面角色筛选策略区块，结果为空。", action: { kind: "contact_support", target: null, available: true, label: "复制错误信息联系支持；补材料不能修复策略缺口。" }, avoid: "不要用其他页面的内容填充该页。" },
            en: { happened: `Page "${name}" has no strategy blocks allowed for its role; generation stopped instead of borrowing another page's blocks.`, tried: "Strategy blocks were filtered by page role and matched nothing.", action: { kind: "contact_support", target: null, available: true, label: "Copy the error and contact support; adding materials cannot fix a strategy gap." }, avoid: "Do not fill this page with another page's content." },
          },
        }],
      };
      throw error;
    }
    return {
      page: name,
      // The customer's own page name (strategy.pageDisplayNames, kept by
      // the F-strategy-pages slugification) rides on the route so the
      // generator can build the shared layout's navigation from it
      // (LANFENG pilot review #2, finding 2); the slug stays the route.
      displayName: typeof strategy.pageDisplayNames?.[name] === "string" && strategy.pageDisplayNames[name].trim() ? strategy.pageDisplayNames[name].trim() : name,
      route: name === "home" ? "/" : `/${name}`,
      structure: innerPageStructure({
        page: name,
        displayName: typeof strategy.pageDisplayNames?.[name] === "string" && strategy.pageDisplayNames[name].trim() ? strategy.pageDisplayNames[name].trim() : name,
        items: blocksForPage(name, blockNames).map((blockName) => ({ key: blockName })),
      }),
      file: name === "home" ? "src/app/(frontend)/page.tsx" : `src/app/(frontend)/${name}/page.tsx`,
      components: blocksForPage(name, blockNames).map((blockName) => ({
        name: blockName,
        registryId: byName.get(blockName).id,
        source: {
          repository: byName.get(blockName).repository,
          commit: byName.get(blockName).commit,
          path: byName.get(blockName).path,
        },
      })),
    };
  });
  const plan = {
    planVersion: "page-plan-v1",
    projectId: projectId || null,
    runId: runId || null,
    siteName: typeof strategy.siteName === "string" && strategy.siteName.trim() ? strategy.siteName.trim() : null,
    locales: Array.isArray(strategy.locales) ? [...strategy.locales] : [],
    routes,
    files: routes.map((route) => route.file),
    sourceManifestHash: crypto.createHash("sha256").update(JSON.stringify(routes)).digest("hex"),
    writesAllowed: false,
  };
  return Object.freeze(plan);
}
