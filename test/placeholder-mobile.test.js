import assert from "node:assert/strict";
import test from "node:test";

import { themeCss } from "../src/code-generator.js";
import { runDeliveryPipeline } from "../src/delivery-service.js";

// Burn6 placeholder/mobile regression tests. Calibration finding:
// placeholder mean fell 5.63 -> 5.13 after the burn5 hero fix (sparse
// sites read as styled holding pages: whole routes of empty dashed
// Pending panels, product cards with three stacked Pending marks),
// and catalog mobile stayed 3 (card children landing in the
// thumbnail-width grid column, virtual label clipped on 128px media).

function sparseProject(overrides = {}) {
  return {
    id: "project_sparse",
    slug: "sparse-co",
    name: "见澜传感",
    language: "zh",
    style: "frost",
    colors: { primary: "#6b5ca5", surface: "#f5f3fa", text: "#26223a" },
    materials: {
      company: { name: "见澜传感有限公司", intro: "", contactEmail: "", phone: "", address: "" },
      brand: { logoText: "见澜", primaryColor: "" },
      products: [{ name: "压力变送器", description: "", specs: [], imageAlt: "", assetId: "" }],
      audience: "",
      sellingPoints: [],
      forbiddenContent: "",
    },
    assets: [],
    ...overrides,
  };
}

test("pending sections render as designed topic ledgers, still honest", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: sparseProject(), chat: null });
  const factory = pages["factory-quality"];
  // Topic title + honest body + confirm-via-inquiry checklist.
  assert.match(factory, /data-pending-topic="factoryPending"/);
  assert.match(factory, /sp-pending-kicker"><span class="sp-pending-tag">Pending<\/span><span>资料状态<\/span>/);
  assert.match(factory, /<h3>工厂与品质<\/h3>/);
  assert.match(factory, /工厂与质量资料待补充/);
  assert.match(factory, /sp-pending-checklist-title">询盘可确认 · 尚未披露</);
  for (const topic of ["生产工艺", "质量检验", "生产设备", "体系与文件"]) {
    assert.match(factory, new RegExp(`<li><span>${topic}</span><span class="sp-pending-status">待补充</span></li>`));
  }
  // No duplicate CTA inside the pending panel.
  const panel = factory.match(/<div class="sp-pending-panel"[\s\S]*?<\/section>/)?.[0] || "";
  assert.doesNotMatch(panel, /sp-button/);
  // Every planned gap is still a rendered Pending section.
  assert.ok(report.plan.pending.length >= 4);
  const about = pages.about;
  assert.match(about, /data-pending-topic="introPending"/);
  assert.match(about, /data-pending-topic="companyDetailsPending"/);
  assert.match(pages.home, /data-pending-topic="sellingPending"/);
  assert.match(pages.contact, /data-pending-topic="contactPending"/);
  // Hero does not headline a Pending lede; the intro gap is pending
  // on the about page instead.
  assert.doesNotMatch(pages.home, /公司简介待补充/);
  assert.match(pages.about, /公司简介待补充/);
});

test("product card consolidates missing detail into one pending ledger", async () => {
  const { pages } = await runDeliveryPipeline({ project: sparseProject(), chat: null });
  const products = pages.products;
  assert.match(products, /sp-pending-mini-title"><span class="sp-pending-tag">Pending<\/span><span>资料确认<\/span>/);
  assert.match(products, /<li><span>产品介绍<\/span><span class="sp-pending-status">待补充<\/span><\/li>/);
  assert.match(products, /<li><span>规格参数<\/span><span class="sp-pending-status">待补充<\/span><\/li>/);
  // The old stacked Pending lines are gone.
  assert.doesNotMatch(products, /产品介绍待补充/);
  assert.doesNotMatch(products, /规格参数待补充/);
  // Photo placeholder is a designed state: monogram + note.
  assert.match(products, /sp-image-placeholder-mark" aria-hidden="true">压<\/span>/);
  assert.match(products, /sp-image-placeholder-note">产品图片待补充<\/span>/);
});

test("supplied product detail renders no pending ledger", async () => {
  const project = sparseProject();
  project.materials.products = [{
    name: "压力变送器",
    description: "压力变送器用于工业过程压力测量。",
    specs: [{ label: "量程", value: "0-10 MPa" }],
    imageAlt: "",
    assetId: "",
  }];
  const { pages } = await runDeliveryPipeline({ project, chat: null });
  assert.doesNotMatch(pages.products, /class="sp-pending-mini"/);
  assert.match(pages.products, /sp-spec-table/);
});

test("english pending ledger keeps the honest to-be-supplied phrases", async () => {
  const project = sparseProject({ language: "en", style: "catalog" });
  project.materials.company.name = "Kelvoryn Filter Works";
  const { pages } = await runDeliveryPipeline({ project, chat: null });
  assert.match(pages["factory-quality"], /Factory and quality details to be supplied/);
  assert.match(pages["factory-quality"], /Confirm via inquiry/);
  assert.match(pages.about, /Company history and team details to be supplied/);
});

test("catalog card pins body copy to the text column, full width on mobile", () => {
  const css = themeCss({}, "catalog");
  // Desktop: 220px thumbnail + text column, non-media children pinned.
  assert.match(css, /\.sp-preset-catalog \.sp-card \{\s*display: grid;\s*grid-template-columns: 220px minmax\(0, 1fr\)/);
  assert.match(css, /\.sp-preset-catalog \.sp-card > :not\(\.sp-media\):not\(\.sp-image-placeholder\) \{\s*grid-column: 2;/);
  // Feature (text-only) cards run full width, never the thumbnail column.
  assert.match(css, /\.sp-preset-catalog \.sp-card:has\(> p:only-child\) \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  // Mobile: thumbnail + title row, body/spec full width below.
  assert.match(css, /grid-template-columns: 112px minmax\(0, 1fr\)/);
  assert.match(css, /\.sp-preset-catalog \.sp-card > :not\(\.sp-media\):not\(\.sp-image-placeholder\):not\(h3\) \{\s*grid-column: 1 \/ -1;/);
  // Virtual label wraps inside the thumbnail instead of clipping.
  assert.match(css, /\.sp-preset-catalog \.sp-media \.sp-virtual-label \{[^}]*max-width: calc\(100% - 16px\)/);
  assert.match(css, /\.sp-virtual-label \{[^}]*max-width: calc\(100% - 28px\)/);
});

test("pending panel and ledger CSS are designed, not empty panels", () => {
  const css = themeCss({});
  assert.match(css, /\.sp-pending-panel \{ display: grid; grid-template-columns: minmax\(0, 1\.12fr\) minmax\(15\.5rem, 0\.88fr\)/);
  assert.match(css, /\.sp-pending-panel \{[^}]*border-inline-start: 4px solid var\(--sp-amber\)/);
  assert.doesNotMatch(css, /\.sp-pending-panel \{[^}]*border: 1px dashed/);
  // Mobile pending stacks with a top-ruled checklist.
  assert.match(css, /@media \(max-width: 760px\) \{\s*\.sp-pending-panel \{ grid-template-columns: minmax\(0, 1fr\)/);
  // Ledger labels no longer split words anywhere; phones stack rows.
  assert.doesNotMatch(css, /\.sp-ledger tbody th \{[^}]*overflow-wrap: anywhere/);
  assert.match(css, /\.sp-ledger tbody tr \{ display: block; padding: 14px 18px/);
  // Topic variants keep stacked pending panels from reading as one
  // repeated card on sparse sites.
  assert.match(css, /data-pending-topic="sellingPending"\][^{]*\{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /data-pending-topic="companyDetailsPending"\] \.sp-pending-main \{ order: 2; \}/);
});
