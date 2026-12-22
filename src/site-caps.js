// Site content caps — single source of truth (burn5 payload-caps).
//
// Historically the 12-product / 20-image caps were hardcoded in four
// layers (console sanitize, delivery normalize, web materials form,
// legacy console SPA), so raising one layer silently truncated in
// another. Every layer now resolves through here:
//
//   project.limits.{maxProducts,maxAssets}  (operator-set per site;
//     NOT writable through the materials/site-admin APIs — those
//     sanitizers whitelist fields and never copy `limits` from client
//     input, so a tenant cannot raise its own cap)
//   > SITEATLAS_MAX_PRODUCTS / SITEATLAS_MAX_ASSETS_PER_PROJECT env
//   > defaults 12 / 20 (unchanged behaviour when nothing is set)
//
// Values are clamped to hard ceilings so a typo'd env/override cannot
// turn a per-site cap into an unbounded store. Invalid values (non-
// integer, <= 0) fall back to the next layer instead of failing the
// request path: caps are a product limit, not a security boundary,
// and a bad env must not take generation down.

export const DEFAULT_MAX_PRODUCTS = 12;
export const DEFAULT_MAX_ASSETS_PER_PROJECT = 20;
export const HARD_MAX_PRODUCTS = 200;
export const HARD_MAX_ASSETS_PER_PROJECT = 500;

function parseCap(value, hardMax) {
  const n = typeof value === "number" ? value
    : typeof value === "string" && value.trim() !== "" ? Number(value)
    : NaN;
  if (!Number.isInteger(n) || n <= 0) return null;
  return Math.min(n, hardMax);
}

// resolveSiteCaps({ env, project }) -> frozen
// { maxProducts, maxAssets, source: { maxProducts, maxAssets } }
// source is "project" | "env" | "default" per cap, for honest UI /
// audit display of where a limit came from.
export function resolveSiteCaps({ env = process.env, project = null } = {}) {
  const limits = project && typeof project === "object"
    && project.limits && typeof project.limits === "object"
    ? project.limits : {};
  const pick = (projectValue, envValue, fallback, hardMax) => {
    const fromProject = parseCap(projectValue, hardMax);
    if (fromProject !== null) return { value: fromProject, source: "project" };
    const fromEnv = parseCap(envValue, hardMax);
    if (fromEnv !== null) return { value: fromEnv, source: "env" };
    return { value: fallback, source: "default" };
  };
  const products = pick(limits.maxProducts, env?.SITEATLAS_MAX_PRODUCTS,
    DEFAULT_MAX_PRODUCTS, HARD_MAX_PRODUCTS);
  const assets = pick(limits.maxAssets, env?.SITEATLAS_MAX_ASSETS_PER_PROJECT,
    DEFAULT_MAX_ASSETS_PER_PROJECT, HARD_MAX_ASSETS_PER_PROJECT);
  return Object.freeze({
    maxProducts: products.value,
    maxAssets: assets.value,
    source: Object.freeze({
      maxProducts: products.source,
      maxAssets: assets.source,
    }),
  });
}

// Public/API shape: plain numbers + provenance, safe to expose to the
// owning tenant (it describes only their own site's limits).
export function publicSiteCaps(project, env = process.env) {
  const caps = resolveSiteCaps({ env, project });
  return {
    maxProducts: caps.maxProducts,
    maxAssets: caps.maxAssets,
    source: { ...caps.source },
  };
}
