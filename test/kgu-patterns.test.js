import assert from "node:assert/strict";
import test from "node:test";

import { materializePagePlan, themeCss, layoutSource, findScaffoldText, GENERATED_LAYOUT_FILE, GENERATED_THEME_FILE } from "../src/code-generator.js";
import { composePagePlan, blocksForPage } from "../src/page-composer.js";
import { BlockRegistry } from "../src/registry.js";

// KGU-pattern pass (2026-12-18): patterns learned from a mature B2B
// site's information architecture, adapted to sparse-material
// exporters with an evidence gate — funnel sequencing, buyer-stage
// guidance, inquiry-process certainty, evidence-only trust, numbered
// section rhythm, persistent inquiry entry, richer footer. No copied
// content, assets or trade dress; blocks render only when the
// strategy carries them.

const ALL_BLOCKS = ["Hero", "CompanyContext", "BuyerGuide", "ProductGrid", "ProductCompare", "ProcessSteps", "TrustStrip", "TechnicalProof", "ContactForm", "FAQ", "CTA"];

test("page roles sequence the funnel and give inner pages a trust+conversion tail", () => {
  // Home: full funnel, CTA dropped because the form is the conversion.
  assert.deepEqual(blocksForPage("home", ALL_BLOCKS), ALL_BLOCKS.filter((name) => name !== "CTA" && name !== "TrustStrip"));
  assert.deepEqual(blocksForPage("products", ALL_BLOCKS),
    ["Hero", "ProductGrid", "ProductCompare", "TechnicalProof", "ContactForm", "FAQ"]);
  assert.deepEqual(blocksForPage("about-us", ALL_BLOCKS),
    ["Hero", "CompanyContext", "TechnicalProof", "FAQ", "CTA"]);
  assert.deepEqual(blocksForPage("factory-quality", ALL_BLOCKS),
    ["Hero", "TrustStrip", "TechnicalProof", "FAQ", "CTA"]);
  assert.deepEqual(blocksForPage("contact", ALL_BLOCKS),
    ["Hero", "ContactForm", "FAQ"]);
  // A strategy without the new blocks keeps the old shape (no forced
  // sections a customer has no evidence for).
  const legacy = ["Hero", "ProductGrid", "TechnicalProof", "ContactForm"];
  assert.deepEqual(blocksForPage("home", legacy), legacy);
  assert.deepEqual(blocksForPage("about-us", legacy), ["Hero", "TechnicalProof"]);
});

async function materializeLanfengShape() {
  const commit = "f".repeat(40);
  const registry = new BlockRegistry();
  for (const name of ALL_BLOCKS) {
    const block = registry.register({ name, kind: "section", repository: "payloadcms/payload", commit, path: `templates/website/src/blocks/${name}`, license: "MIT", supportedLocales: ["en"] });
    registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  }
  const plan = composePagePlan({
    registry,
    strategy: {
      pageHierarchy: ["home", "about-us", "products", "factory-quality", "contact"],
      pageDisplayNames: { home: "Home", "about-us": "About Us", products: "Products", "factory-quality": "Factory & Quality", contact: "Contact" },
      siteName: "LANFENG OUTDOORS",
      blocks: ALL_BLOCKS,
      locales: ["en"],
    },
    projectId: "lanfeng-kgu",
    runId: "kgu-patterns-test",
  });
  const writes = {};
  await materializePagePlan({
    plan, grant: { level: "L2" },
    worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } },
    designDraft: {
      id: "design_kgu", designHash: "b".repeat(64), parentId: null,
      designTokens: { color: { primary: "#14532d", surface: "#faf5eb", text: "#1c2a21" }, spacing: { unit: 4, section: 64 }, typography: { body: "system-ui, sans-serif", heading: "system-ui, sans-serif" } },
      pageTree: plan.routes.map((route) => ({ page: route.page, route: route.route, components: route.components.map((component, index) => ({ instanceId: `${route.page}:${index}`, registryId: component.registryId, name: component.name, source: component.source, props: {} })) })),
    },
  });
  return { plan, writes };
}

test("scaffold renders the new pattern blocks with numbered section rhythm", async () => {
  const { writes } = await materializeLanfengShape();
  const home = writes["src/app/(frontend)/page.tsx"];
  for (const hook of ["sp-mechanism", "sp-context-strip", "sp-fact", "sp-guide-card", "sp-compare", "sp-steps", "sp-expect-list", "data-component=\"CompanyContext\"", "data-component=\"BuyerGuide\"", "data-component=\"ProductCompare\"", "data-component=\"ProcessSteps\""]) {
    assert.ok(home.includes(hook), `home scaffold includes ${hook}`);
  }
  // Section indices are the real funnel sequence, starting after hero.
  const indices = [...home.matchAll(/sp-section-index" aria-hidden="true">(\d+)</g)].map((match) => match[1]);
  assert.deepEqual(indices, ["01", "02", "03", "04", "05", "06", "07", "08"]);
  // No CTA band on home (form present), FAQ carries three slots.
  assert.equal(home.includes("data-component=\"CTA\""), false);
  assert.equal((home.match(/<details>/g) || []).length, 3);
  const about = writes["src/app/(frontend)/about-us/page.tsx"];
  assert.ok(about.includes("data-component=\"CTA\""), "about keeps CTA tail");
  assert.equal(about.includes("sp-mechanism"), false, "mechanism chain is home-only");
  assert.ok(home.includes("sp-mechanism"), "home hero carries the mechanism chain");
  assert.equal(about.includes("data-component=\"ContactForm\""), false, "about converts via CTA + sticky entry, not a second form");
  const contact = writes["src/app/(frontend)/contact/page.tsx"];
  assert.equal(contact.includes("data-component=\"ProcessSteps\""), false, "contact goes straight to the form; expectation list carries guidance");
  assert.ok(contact.includes("sp-form-required-note"), "required fields are stated before the form");
  // Scaffold copy stays honest staging language everywhere.
  for (const [file, content] of Object.entries(writes)) {
    assert.deepEqual(findScaffoldText(content), [], `${file} must not contain scaffold markers`);
  }
});

test("layout ships header CTA, sitemap+inquiry footer and sticky entry from plan routes", async () => {
  const { plan, writes } = await materializeLanfengShape();
  const layout = writes[GENERATED_LAYOUT_FILE];
  assert.match(layout, /className="sp-header-cta" href="\/contact"/);
  assert.match(layout, /className="sp-sticky-cta"/);
  assert.match(layout, /className="sp-sticky-primary" href="\/contact"/);
  assert.match(layout, /<a href="\/products">View products<\/a>/);
  assert.match(layout, /sp-footer-heading">Pages</);
  assert.match(layout, /sp-footer-heading">Start an inquiry</);
  // A plan without products/contact pages ships no dead chrome links.
  const bare = layoutSource({ plan: { planVersion: "page-plan-v1", sourceManifestHash: "x", routes: [{ page: "home", route: "/", displayName: "Home" }] }, wordmark: "ACME", lang: "en" });
  assert.equal(bare.includes("View products"), false);
  assert.match(bare, /sp-sticky-primary" href="\/#contact"/);
  assert.ok(plan.routes.length === 5);
});

test("theme defines every new pattern hook, mobile bar and reduced motion", () => {
  const css = themeCss({ color: { primary: "#14532d", surface: "#faf5eb", text: "#1c2a21" } });
  for (const hook of [".sp-mechanism", ".sp-context-grid", ".sp-context-item", ".sp-guide-card", ".sp-steps", ".sp-step::before", ".sp-trust-strip", ".sp-compare-wrap", ".sp-compare", ".sp-expect-list", ".sp-sticky-cta", ".sp-header-cta", ".sp-section-kicker", ".sp-section-index", ".sp-footer-heading", "env(safe-area-inset-bottom)", "body:has(main[data-sitepilot-page=\"contact\"]) .sp-sticky-cta"]) {
    assert.ok(css.includes(hook), `theme includes ${hook}`);
  }
  // Brand stays token-derived: no hard-coded Lanfeng green in rules.
  // The primary hex may repeat only in :root token/derived variables
  // (primary-strong / primary-text bake the gated scale in).
  const rootBlock = css.slice(0, css.indexOf("}"));
  assert.equal((css.slice(rootBlock.length).match(/#14532d/g) || []).length, 0, "primary hex appears only in :root variables");
});
