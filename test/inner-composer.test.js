// Inner-page system (2026-12-22): pagehead/crumb/anchorbar/fact/
// ledger/disclosure ported generic from the Lanfeng pilot, plus
// factory/history intake fields with evidence tracing.
import assert from "node:assert/strict";
import test from "node:test";

import { composePagePlan, innerPageStructure, anchorIdFor } from "../src/page-composer.js";
import { themeCss, materializePagePlan } from "../src/code-generator.js";
import { runDeliveryPipeline } from "../src/delivery-service.js";
import { BlockRegistry } from "../src/registry.js";

function registryWith(names) {
  const registry = new BlockRegistry();
  for (const name of names) {
    const block = registry.register({
      name, kind: "content", repository: "payload", commit: "a".repeat(40),
      path: `src/${name}.tsx`, license: "MIT", supportedLocales: ["zh-CN", "en"],
    });
    registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  }
  return registry;
}

function project(overrides = {}) {
  const base = {
    id: "p_inner", slug: "inner-co", name: "示例机械", language: "zh", style: "modern",
    colors: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" },
    materials: {
      company: {
        name: "示例机械有限公司", intro: "示例机械为设备制造商提供机架与钣金件，小批量定制。",
        contactEmail: "sales@example.com", phone: "0512-0000", address: "苏州工业园区示例路",
      },
      brand: { logoText: "示例机械", primaryColor: "" },
      products: [{ name: "精密机架", description: "冷轧钢板折弯焊接机架。", specs: [{ label: "材料", value: "冷轧钢板" }], imageAlt: "", assetId: "" }],
      audience: "设备制造商", sellingPoints: ["小批量定制", "来图加工", "出厂检验"], forbiddenContent: "",
      factory: {
        intro: "工厂位于苏州，专注钣金与机加工。", location: "苏州工业园区",
        processes: [{ name: "激光切割", description: "按图纸下料。" }, "折弯焊接"],
        equipment: [{ name: "激光切割机", description: "用于板材下料。" }],
        qualityChecks: [{ name: "尺寸检验", description: "出厂前逐件量测关键尺寸。" }],
        certifications: [{ name: "质量管理体系", description: "按客户要求提供检验记录。" }],
      },
      history: {
        intro: "从钣金加工起步，逐步扩展到机架总成。", founded: "2016年",
        milestones: [
          { period: "2016年", title: "公司成立", description: "开始钣金加工。" },
          { year: "2021年", title: "新增机加工", description: "机架总成上线。" },
        ],
        team: [{ name: "张工", role: "生产负责人", description: "负责排产与检验。" }],
      },
    },
    assets: [],
  };
  return { ...base, ...overrides, materials: { ...base.materials, ...(overrides.materials || {}) } };
}

test("composer emits inner-page structure: pagehead, crumb, deduped anchors; home has none", () => {
  const plan = composePagePlan({
    registry: registryWith(["Hero", "CompanyContext", "TechnicalProof", "FAQ", "CTA", "ContactForm"]),
    strategy: {
      pageHierarchy: ["home", "about", "contact"],
      pageDisplayNames: { about: "关于我们", contact: "联系我们" },
      blocks: ["Hero", "CompanyContext", "TechnicalProof", "FAQ", "CTA", "ContactForm"],
      locales: ["zh-CN"],
    },
  });
  const [home, about, contact] = plan.routes;
  assert.equal(home.structure.kind, "home");
  assert.equal(home.structure.pagehead, null);
  assert.equal(about.structure.kind, "inner-page");
  assert.equal(about.structure.pagehead.title, "关于我们");
  assert.deepEqual(about.structure.pagehead.crumb.map((c) => c.route), ["/", "/about"]);
  assert.equal(about.structure.pagehead.crumb[1].current, true);
  assert.ok(about.structure.anchorBar);
  const ids = about.structure.anchors.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!ids.some((id) => id.includes("hero")), "pagehead is not an anchor target");
  assert.ok(contact.structure.anchors.some((a) => a.key === "ContactForm"));

  // Single-section inner page: ids exist, no anchor bar chrome.
  const single = innerPageStructure({ page: "about", displayName: "About", items: [{ key: "FAQ" }, { key: "FAQ" }] });
  assert.equal(single.anchorBar, true); // two targets after dedupe
  assert.deepEqual(single.anchors.map((a) => a.id), ["sp-sec-faq", "sp-sec-faq-2"]);
  const one = innerPageStructure({ page: "about", items: [{ key: "FAQ" }] });
  assert.equal(one.anchorBar, false);
  assert.equal(anchorIdFor("factory-ledger"), "sp-sec-factory-ledger");
});

test("theme inner-page CSS is tokenized: selectors exist, no hardcoded colors in the block", () => {
  for (const style of ["modern", "clay", "tech", "gallery"]) {
    const css = themeCss({ color: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" } }, style);
    for (const selector of [".sp-pagehead", ".sp-crumb", ".sp-anchorbar", ".sp-fact", ".sp-ledger", ".sp-disclosure"]) {
      assert.ok(css.includes(selector), `${style} ${selector}`);
    }
    const start = css.indexOf("Inner-page system");
    const block = css.slice(start, css.indexOf("/* ---------- Responsive", start));
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(block), `${style} inner block has no hex`);
    assert.ok(!/rgb\(/.test(block), `${style} inner block has no rgb literal`);
    assert.ok(block.includes("var(--sp-primary)") && block.includes("var(--sp-surface)"));
    assert.ok(block.includes("position: sticky"), "anchorbar sticks");
    assert.ok(block.includes("scroll-margin-top"), "fragments clear header+anchorbar");
  }
  // Different preset primary -> different derived pagehead colors,
  // proving tokenization rather than a pilot palette.
  const a = themeCss({ color: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" } }, "modern");
  const b = themeCss({ color: { primary: "#7a2e1d", surface: "#faf3ec", text: "#2b1a12" } }, "modern");
  assert.ok(a.includes("--sp-primary: #2457a7") && b.includes("--sp-primary: #7a2e1d"));
});

test("delivery inner pages render pagehead+anchorbar, not compact hero; home keeps hero", async () => {
  const { pages } = await runDeliveryPipeline({ project: project() });
  assert.match(pages.home, /class="sp-hero /);
  assert.ok(!pages.home.includes('class="sp-pagehead '), "home has no pagehead markup");
  for (const page of ["about", "products", "factory-quality", "contact"]) {
    assert.match(pages[page], /class="sp-pagehead sp-pagehead-variant-\d"/, page);
    assert.match(pages[page], /class="sp-crumb"/, page);
    assert.match(pages[page], /aria-current="page"/, page);
    assert.ok(!pages[page].includes('class="sp-hero sp-hero-compact'), `${page} no compact hero markup`);
  }
  // Anchor bar only where 2+ content sections exist and the page is
  // not contact (form is the destination); CTA/Pending never anchor.
  for (const page of ["about", "factory-quality"]) {
    assert.match(pages[page], /class="sp-anchorbar"/, page);
    const hrefs = [...pages[page].matchAll(/class="sp-anchorbar"[\s\S]*?<\/nav>/g)]
      .flatMap((m) => [...m[0].matchAll(/href="#([^"]+)"/g)].map((x) => x[1]));
    assert.ok(hrefs.length >= 2, `${page} anchorbar targets`);
    for (const href of hrefs) assert.ok(pages[page].includes(`id="${href}"`), `${page} #${href} exists`);
  }
  for (const page of ["products", "contact"]) {
    assert.ok(!pages[page].includes('class="sp-anchorbar"'), `${page} no anchorbar chrome`);
  }
});

test("factory/history intake renders fact/ledger/disclosure with evidence tracing, no Pending", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: project() });
  assert.deepEqual(report.plan.pending, []);
  const sources = report.evidence.map((e) => e.source);
  for (const source of [
    "materials.factory.intro", "materials.factory.location", "materials.factory.processes[0]",
    "materials.factory.equipment[0]", "materials.factory.qualityChecks[0]", "materials.factory.certifications[0]",
    "materials.history.intro", "materials.history.founded", "materials.history.milestones[1]",
    "materials.history.team[0]",
  ]) assert.ok(sources.includes(source), source);

  const factory = pages["factory-quality"];
  assert.match(factory, /sp-fact-grid/);
  assert.match(factory, /激光切割机/);
  assert.match(factory, /class="sp-ledger"/);
  assert.match(factory, /尺寸检验/);
  assert.match(factory, /class="sp-disclosure"/);
  assert.match(factory, /质量管理体系/);
  assert.match(factory, /苏州工业园区/, "location fact in pagehead");
  assert.ok(!factory.includes(">Pending<"), "supplied factory page has no Pending panel");

  const about = pages.about;
  assert.match(about, /2016年/, "founded fact / milestone");
  assert.match(about, /新增机加工/, "milestone ledger row (year alias accepted)");
  assert.match(about, /张工/, "team fact");
  assert.match(about, /生产负责人/);
  assert.ok(!about.includes(">Pending<"));

  // Sections cite the exact intake evidence.
  const factorySection = report.plan.pages["factory-quality"].find((s) => s.role === "factory-ledger");
  const citedSources = factorySection.evidenceIds
    .map((id) => report.evidence.find((e) => e.id === id)?.source);
  assert.ok(citedSources.includes("materials.factory.processes[0]"));
  assert.ok(citedSources.includes("materials.factory.qualityChecks[0]"));
});

test("partial factory/history supply renders supplied groups only; wholly absent stays Pending with field guidance", async () => {
  const partial = project({ materials: { factory: { processes: ["激光切割"] }, history: { founded: "2016年" } } });
  const { pages, report } = await runDeliveryPipeline({ project: partial });
  assert.match(pages["factory-quality"], /激光切割/);
  assert.ok(!pages["factory-quality"].includes('class="sp-disclosure"'), "no certifications supplied, none rendered");
  assert.ok(!report.plan.pending.some((p) => p.labelKey === "factoryPending"));
  assert.ok(!report.plan.pending.some((p) => p.labelKey === "companyDetailsPending"));
  assert.match(pages.about, /2016年/);

  const absent = project({ materials: { factory: undefined, history: undefined } });
  const sparse = await runDeliveryPipeline({ project: absent });
  assert.ok(sparse.report.plan.pending.some((p) => p.labelKey === "factoryPending"));
  assert.ok(sparse.report.plan.pending.some((p) => p.labelKey === "companyDetailsPending"));
  const byCode = new Map(sparse.report.recovery.items.map((item) => [item.code, item]));
  assert.equal(byCode.get("PENDING_factoryPending").guidance.zh.action.target, "materials.factory");
  assert.equal(byCode.get("PENDING_factoryPending").guidance.zh.action.available, true);
  assert.equal(byCode.get("PENDING_companyDetailsPending").guidance.zh.action.target, "materials.history");
  // Pagehead still renders on the Pending factory page.
  assert.match(sparse.pages["factory-quality"], /class="sp-pagehead /);
});

test("factory/history text is escaped and caps are enforced", async () => {
  const evil = project({
    materials: {
      factory: { intro: '<script>alert(1)</script>', processes: Array.from({ length: 30 }, (_, i) => `工艺${i}`) },
      history: { team: [{ name: '<img src=x onerror=alert(1)>', role: "负责人" }] },
    },
  });
  const { pages, report } = await runDeliveryPipeline({ project: evil });
  assert.ok(!pages["factory-quality"].includes("<script>alert(1)</script>"));
  assert.ok(!pages.about.includes("<img src=x"));
  assert.equal(report.evidence.filter((e) => e.source.startsWith("materials.factory.processes")).length, 12);
});

test("code-generator scaffold: inner route is pagehead+anchorbar+fact/ledger/disclosure, home stays hero", async () => {
  const plan = composePagePlan({
    registry: registryWith(["Hero", "CompanyContext", "TechnicalProof", "FAQ", "CTA", "ContactForm", "ProductGrid"]),
    strategy: {
      pageHierarchy: ["home", "about", "contact"],
      pageDisplayNames: { about: "About us", contact: "Contact" },
      blocks: ["Hero", "CompanyContext", "ProductGrid", "TechnicalProof", "FAQ", "CTA", "ContactForm"],
      locales: ["en"],
    },
  });
  const writes = {};
  await materializePagePlan({
    plan, grant: { level: "L2" },
    worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } },
  });
  const home = writes["src/app/(frontend)/page.tsx"];
  const about = writes["src/app/(frontend)/about/page.tsx"];
  const contact = writes["src/app/(frontend)/contact/page.tsx"];
  assert.match(home, /className="sp-hero"/);
  assert.ok(!home.includes("sp-pagehead"));
  assert.match(about, /className="sp-pagehead"/);
  assert.match(about, /className="sp-crumb"/);
  assert.match(about, /className="sp-anchorbar"/);
  assert.match(about, /className="sp-fact-grid"/);
  assert.match(about, /className="sp-ledger"/);
  assert.match(about, /className="sp-disclosure"/);
  assert.ok(!about.includes("sp-hero-compact"));
  assert.match(about, /id="sp-sec-company-context"/);
  assert.match(about, /href="#sp-sec-company-context"/);
  // Contact page: no anchor bar (form is the destination), form
  // keeps its single #contact id.
  assert.ok(!contact.includes("sp-anchorbar"));
  assert.equal((contact.match(/id="contact"/g) || []).length, 1);
  assert.ok(!/id="sp-sec-contact-form"/.test(contact));
});
