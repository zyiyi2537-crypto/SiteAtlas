import assert from "node:assert/strict";
import test from "node:test";

import { themeCss } from "../src/code-generator.js";
import { runDeliveryPipeline } from "../src/delivery-service.js";

// Burn5 hero upgrade regression tests. Calibration finding: hero
// 4.5/10 weakest, motion probe 32/40 static, empty-gradient heroes on
// dark presets (panel display:none), dark-on-dark text on light
// presets (base dark banner ::before never re-tinted).

function project(overrides = {}) {
  return {
    id: "project_hero",
    slug: "hero-co",
    name: "衡力精机",
    language: "zh",
    style: "modern",
    colors: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" },
    materials: {
      company: {
        name: "衡力精机制造有限公司",
        intro: "衡力精机生产数控机床附件，服务机床整机厂与经销商，车间完成加工与装配后整批发出。",
        contactEmail: "sales@hengli.example",
        phone: "0512-5555-0100",
        address: "苏州工业园区示例路1号",
      },
      brand: { logoText: "衡力", primaryColor: "" },
      products: [
        {
          name: "精密虎钳",
          description: "精密虎钳用于数控加工装夹，钳口经磨削处理。",
          specs: [{ label: "钳口宽度", value: "125 mm" }],
          imageAlt: "精密虎钳产品图",
          assetId: "asset_1",
        },
        {
          name: "分度盘",
          description: "分度盘用于回转分度加工。",
          specs: [{ label: "回转直径", value: "200 mm" }],
          imageAlt: "",
          assetId: "asset_2",
        },
      ],
      audience: "机床整机厂与经销商",
      sellingPoints: ["小批量加工", "出厂逐件检验"],
      forbiddenContent: "",
    },
    assets: [
      { id: "asset_1", fileName: "vise.jpg", alt: "精密虎钳产品图", kind: "virtual" },
      { id: "asset_2", fileName: "table.jpg", alt: "分度盘产品图", kind: "virtual" },
    ],
    ...overrides,
  };
}

test("hero shows supplied imagery with product caption and virtual labels", async () => {
  const { pages } = await runDeliveryPipeline({ project: project(), chat: null });
  const home = pages.home;
  assert.match(home, /sp-hero-visual/);
  assert.match(home, /sp-hero-figure"><img src="assets\/vise\.jpg"/);
  assert.match(home, /sp-hero-caption"><span class="sp-hero-caption-name">精密虎钳<\/span>/);
  // Both virtual images carry the label (main caption + second card).
  assert.equal(home.split("虚拟产品仅供浏览").length - 1 >= 2, true);
  assert.match(home, /sp-hero-figure-second/);
  // Eyebrow is the supplied audience, not the nav label 首页.
  assert.match(home, /sp-eyebrow" data-reveal>机床整机厂与经销商</);
  // Evidenced spec counters render (125 mm / 200 mm supplied verbatim).
  assert.match(home, /sp-counter-row/);
  assert.match(home, /data-counter="125"/);
});

test("hero without imagery falls back to product-line index, not empty gradient", async () => {
  const noAssets = project({ assets: [] });
  noAssets.materials.products.forEach((p) => { p.assetId = ""; });
  const { pages } = await runDeliveryPipeline({ project: noAssets, chat: null });
  assert.match(pages.home, /sp-hero-index/);
  assert.match(pages.home, /sp-hero-index-name">精密虎钳</);
  assert.match(pages.home, /钳口宽度 · 125 mm/);
  assert.doesNotMatch(pages.home, /sp-hero-figure"/);
});

test("hero with no products or imagery stays honest Pending", async () => {
  const empty = project({ assets: [] });
  empty.materials.products = [];
  const { pages } = await runDeliveryPipeline({ project: empty, chat: null });
  assert.match(pages.home, /sp-hero-index--pending/);
  assert.match(pages.home, /Pending/);
});

test("theme hero motion layers are visible-scale and reduced-motion safe", () => {
  const css = themeCss({});
  // Glow drift + grid drift + Ken Burns replace the invisible 24s drift.
  assert.match(css, /@keyframes sp-banner-drift \{ from \{ transform: translate3d\(-3.5%/);
  assert.match(css, /@keyframes sp-grid-drift/);
  assert.match(css, /@keyframes sp-hero-kenburns/);
  assert.match(css, /\.sp-hero-figure img \{[^}]*animation: sp-hero-kenburns 14s ease-in-out -7s/);
  // Motion starts mid-cycle (negative delay), not in the ease dead zone.
  assert.match(css, /sp-hero-sheen 9s ease-in-out -4\.5s/);
  assert.match(css, /sp-banner-drift 13s ease-in-out -6\.5s/);
  // Grid drift only where it fits preset character.
  assert.match(css, /\.sp-preset-tech \.sp-hero-banner::after[^}]*animation: sp-grid-drift/);
  assert.match(themeCss({}, "clay"), /\.sp-preset-clay \.sp-hero-banner::after \{ display: none; \}/);
  // Panel/counters no longer display:none in the base theme.
  assert.doesNotMatch(css, /\.sp-hero-panel, \.sp-counter-row[^{]*\{ display: none; \}/);
  assert.match(css, /\.sp-counter-row \{ display: flex/);
  // Reduced motion kills every hero layer.
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\.sp-hero-banner::before, \.sp-marquee-track \{ animation: none; \}/);
  assert.match(reduced, /\.sp-hero-banner::after, \.sp-hero-figure img/);
  // Mobile: single column, second card hidden, CTA column first in DOM order.
  assert.match(css, /@media \(max-width: 900px\) \{[\s\S]*?\.sp-hero-grid:has\(> \.sp-hero-visual\) \{ grid-template-columns: minmax\(0, 1fr\)/);
});

test("light presets re-tint hero layers and show the index card", () => {
  for (const style of ["clay", "catalog", "nameplate", "frost", "vista"]) {
    const css = themeCss({}, style);
    assert.match(css, new RegExp(`\\.sp-preset-${style} \\.sp-hero-banner::before \\{ background:\\s*radial-gradient`),
      `${style} banner re-tinted light`);
    assert.match(css, new RegExp(`\\.sp-preset-${style} \\.sp-hero-panel:has\\(\\.sp-hero-index\\) \\{ display: block; \\}`),
      `${style} index card visible`);
    assert.match(css, new RegExp(`\\.sp-preset-${style} \\.sp-counter-label \\{ color: var\\(--sp-muted\\)`),
      `${style} counter label readable`);
  }
  // Catalog/vista title and image sizing keep CTAs in the first viewport.
  assert.match(themeCss({}, "catalog"), /font-size: clamp\(42px, 5\.6vw, 66px\)/);
  assert.match(themeCss({}, "vista"), /aspect-ratio: 21 \/ 9;\s*max-height: 38vh/);
});

test("dark presets keep dark banner and two-column hero", () => {
  const css = themeCss({}, "modern");
  assert.match(css, /\.sp-hero-grid:has\(> \.sp-hero-visual\) \{ display: grid; grid-template-columns: minmax\(0, 1\.04fr\)/);
  assert.doesNotMatch(css, /sp-preset-modern \.sp-hero-banner::before \{ background:\s*radial-gradient\(42rem 30rem at 82% 12%, color-mix\(in srgb, var\(--sp-primary\) 20%/);
});

// Burn8 hero quality: lede placeholder, sparse card, long-copy wrap.
test("hero without model copy omits lede instead of about-page kicker", async () => {
  const { pages } = await runDeliveryPipeline({ project: project(), chat: null });
  assert.doesNotMatch(pages.home, /<p class="sp-hero-lede">/);
  assert.doesNotMatch(pages.home, /公司介绍与服务对象/);
});

test("admin-supplied hero intro still renders as lede verbatim", async () => {
  const p = project();
  p.materials.pages = { homeHeroIntro: "为整机厂提供可复检的装夹附件。" };
  const { pages } = await runDeliveryPipeline({ project: p, chat: null });
  assert.match(pages.home, /sp-hero-lede">为整机厂提供可复检的装夹附件。</);
});

test("hero long-copy and sparse-card CSS guards are in base theme", () => {
  const css = themeCss({});
  // Overflow protection at base layer, not only <=480px.
  assert.match(css, /\.sp-hero-title \{[^}]*overflow-wrap: anywhere; \}/);
  assert.match(css, /\.sp-hero \.sp-eyebrow \{[^}]*letter-spacing: 0\.14em;[^}]*overflow-wrap: anywhere; \}/);
  // Caption name shrinkable/wrapping; virtual label never squeezed.
  assert.match(css, /\.sp-hero-caption \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.sp-hero-caption-name \{ flex: 1 1 10rem; min-width: 0; overflow-wrap: anywhere;/);
  // Sparse index/pending card has designed height, centered content.
  assert.match(css, /\.sp-hero-index \{ display: flex; flex-direction: column; justify-content: center; min-height: clamp\(11rem, 20vw, 15rem\);/);
  assert.match(css, /\.sp-hero-index:has\(> ul > li:only-child\) li \{ padding-block: 22px; \}/);
  // Counters shrink and wrap full evidence labels (no truncation).
  assert.match(css, /\.sp-counter \{ flex: 1 1 8\.5rem; min-width: 0; \}/);
  assert.match(css, /\.sp-counter-label \{[^}]*overflow-wrap: anywhere; \}/);
  assert.doesNotMatch(css, /\.sp-counter-label \{[^}]*line-clamp/);
});

test("known-tiny upload never stretches across the hero (prod blind 2027-01-01)", async () => {
  const tiny = project({
    assets: [{ id: "asset_1", fileName: "widget.png", alt: "精密虎钳", kind: "real", width: 1, height: 1 }],
  });
  const { pages } = await runDeliveryPipeline({ project: tiny, chat: null });
  // Hero falls back to the designed product-line index, no 1px figure.
  assert.match(pages.home, /sp-hero-index/);
  assert.doesNotMatch(pages.home, /class="sp-hero-figure"/);
  assert.doesNotMatch(pages.home, /assets\/widget\.png/);
  // Product card shows the honest photo-pending placeholder instead.
  assert.match(pages.products, /sp-image-placeholder/);
  assert.doesNotMatch(pages.products, /assets\/widget\.png/);
});

test("real-sized upload still leads the hero; unknown dims stay usable", async () => {
  const real = project({
    assets: [{ id: "asset_1", fileName: "vise.jpg", alt: "精密虎钳产品图", kind: "real", width: 1600, height: 1200 }],
  });
  const { pages } = await runDeliveryPipeline({ project: real, chat: null });
  assert.match(pages.home, /sp-hero-figure"><img src="assets\/vise\.jpg"/);
});

test("hero lede from intro first sentence, never bare company name", async () => {
  const p = project();
  p.materials.company.intro = "衡力精机生产数控机床附件，服务机床整机厂与经销商。车间完成加工与装配后整批发出，出厂前逐件检验并留存记录。";
  const { pages } = await runDeliveryPipeline({ project: p, chat: null });
  assert.match(pages.home, /sp-hero-lede">衡力精机生产数控机床附件，服务机床整机厂与经销商。</);
});

test("no-photo home omits product preview (hero index covers it, no repeat)", async () => {
  const noAssets = project({ assets: [] });
  noAssets.materials.products.forEach((p) => { p.assetId = ""; });
  const { pages } = await runDeliveryPipeline({ project: noAssets, chat: null });
  assert.match(pages.home, /sp-hero-index/);
  assert.doesNotMatch(pages.home, /class="sp-card sp-card-compact"/);
  // Catalog page still carries the full product cards.
  assert.match(pages.products, /精密虎钳/);
});

test("photo home keeps product preview cards", async () => {
  const { pages } = await runDeliveryPipeline({ project: project(), chat: null });
  assert.match(pages.home, /class="sp-card sp-card-compact"/);
});
