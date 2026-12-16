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
const PAGE_ROLE_BLOCKS = [
  [/^home$/, null], // null = all strategy blocks
  [/contact/, ["Hero", "FAQ", "ContactForm"]],
  [/product/, ["Hero", "ProductGrid", "TechnicalProof", "ContactForm"]],
  [/about|company|story/, ["Hero", "TechnicalProof", "CTA"]],
  [/factory|quality|manufactur|process/, ["Hero", "TechnicalProof", "FAQ", "CTA"]],
  [/faq|support|help/, ["Hero", "FAQ", "CTA"]],
];
export function blocksForPage(page, blockNames) {
  for (const [pattern, allowed] of PAGE_ROLE_BLOCKS) {
    if (pattern.test(page)) {
      if (!allowed) return [...blockNames];
      const kept = blockNames.filter((name) => allowed.includes(name));
      return kept.length ? kept : blockNames.slice(0, 1);
    }
  }
  const kept = blockNames.filter((name) => name !== "ContactForm" && name !== "ProductGrid");
  return kept.length ? kept : blockNames.slice(0, 1);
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
    throw new PolicyError(`Strategy blocks are not approved: ${missing.join(", ")}`, "COMPONENTS_NOT_APPROVED");
  }
  const routes = pages.map((page) => {
    const name = pageName(page);
    return {
      page: name,
      // The customer's own page name (strategy.pageDisplayNames, kept by
      // the F-strategy-pages slugification) rides on the route so the
      // generator can build the shared layout's navigation from it
      // (LANFENG pilot review #2, finding 2); the slug stays the route.
      displayName: typeof strategy.pageDisplayNames?.[name] === "string" && strategy.pageDisplayNames[name].trim() ? strategy.pageDisplayNames[name].trim() : name,
      route: name === "home" ? "/" : `/${name}`,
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
