import assert from "node:assert/strict";
import test from "node:test";

import {
  runDeliveryPipeline, analyzeRepetition, deliveryRecovery, pendingRecovery,
} from "../src/delivery-service.js";
import { blocksForPage, composePagePlan } from "../src/page-composer.js";
import { BlockRegistry } from "../src/registry.js";
import { loadComponentLibrary } from "../src/component-library.js";

// 2026-12-22 burn worker: cross-page repetition reduction + specific
// failure guidance. Repetition findings are warnings; the exact
// long-paragraph gate stays in deterministic review.

function zhProject(overrides = {}) {
  return {
    id: "p1", slug: "lanfeng-test", name: "岚峰机械", language: "zh", style: "modern", colors: {},
    materials: {
      company: {
        name: "苏州岚峰机械有限公司",
        intro: "苏州岚峰机械有限公司专注于精密钣金与机加工，为设备制造商提供小批量定制加工服务，产品涵盖机架、护罩与安装支架，支持来图加工与表面处理。",
        contactEmail: "sales@example.com", phone: "0512-00000000", address: "苏州市工业园区示例路1号",
      },
      brand: { logoText: "岚峰", primaryColor: "" },
      products: [
        { name: "精密机架", description: "精密机架采用冷轧钢板折弯焊接，适用于设备支撑与安装。", specs: [{ label: "材质", value: "冷轧钢板" }], imageAlt: "", assetId: "" },
        { name: "防护罩", description: "防护罩用于设备传动部位的安全防护，可按图纸定制尺寸。", specs: [{ label: "材质", value: "不锈钢" }], imageAlt: "", assetId: "" },
      ],
      audience: "设备制造商与自动化集成商",
      sellingPoints: ["小批量定制", "来图加工", "出货前检验"],
      forbiddenContent: "",
    },
    assets: [],
    ...overrides,
  };
}

function sparseProject() {
  return {
    id: "s", slug: "sparse-co", name: "Sparse Co", language: "zh", style: "tech", colors: {},
    materials: {
      company: { name: "", intro: "", contactEmail: "", phone: "", address: "" },
      brand: { logoText: "", primaryColor: "" },
      products: [], audience: "", sellingPoints: [], forbiddenContent: "",
    },
    assets: [],
  };
}

test("inner pageheads and CTAs rotate across reviewed components with layout variants", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: zhProject() });
  const heroIds = ["about", "products", "factory-quality", "contact"].map((page) =>
    report.plan.pages[page].find((section) => section.role === "pagehead").componentId);
  assert.equal(new Set(heroIds).size, 4, `inner pageheads distinct: ${heroIds}`);
  assert.ok(!heroIds.includes("siteatlas--gallery-collage-hero"));
  const ctaIds = ["home", "products", "factory-quality"].map((page) =>
    report.plan.pages[page].find((section) => section.role === "cta").componentId);
  assert.equal(new Set(ctaIds).size, 3, `CTAs distinct: ${ctaIds}`);
  // Layout variants are rendered, not only different component ids.
  assert.match(pages.about, /sp-pagehead-variant-0/);
  assert.match(pages.products, /sp-pagehead-variant-1/);
  assert.match(pages["factory-quality"], /sp-pagehead-variant-2/);
  assert.match(pages.contact, /sp-pagehead-variant-3/);
  assert.match(pages.products, /sp-cta-variant-1/);
});

test("headings, CTA titles and meta descriptions differ per page", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: zhProject() });
  assert.match(pages.home, /<h2>产品一览<\/h2>/);
  assert.match(pages.products, /<h2>产品目录<\/h2>/);
  assert.match(pages.home, /<h2>开始询盘<\/h2>/);
  assert.match(pages.products, /<h2>咨询产品规格<\/h2>/);
  assert.match(pages["factory-quality"], /<h2>咨询生产与质检<\/h2>/);
  assert.match(pages.about, /<h2>公司简介<\/h2>/);
  assert.match(pages.contact, /<h2>联系方式<\/h2>/);
  const metas = Object.values(pages).map((html) => html.match(/name="description" content="([^"]*)"/)[1]);
  assert.equal(new Set(metas).size, 5, `metas distinct: ${metas}`);
  // Factory meta must not borrow product specs as quality proof.
  assert.ok(!pages["factory-quality"].includes("冷轧钢板"));
  assert.equal(report.repetition.metrics.duplicateHeadings, 0);
  assert.equal(report.repetition.metrics.duplicateMetaDescriptions, 0);
  assert.equal(report.repetition.metrics.componentReuseWithAlternatives, 0);
});

test("home product preview is compact; specs and descriptions live on products page", async () => {
  const { pages } = await runDeliveryPipeline({ project: zhProject() });
  assert.ok(pages.home.includes("精密机架"));
  // Burn5: the hero product-line index (no imagery supplied) carries
  // one evidenced spec per line as first-viewport substance; the
  // compact preview cards below it still must not repeat specs.
  const preview = pages.home.split('data-role="product-preview"')[1] || "";
  assert.ok(!preview.includes("冷轧钢板"), "specs not repeated in home preview cards");
  assert.ok(!pages.home.includes("折弯焊接"), "description not repeated on home");
  assert.ok(pages.products.includes("冷轧钢板"));
  assert.ok(pages.products.includes("折弯焊接"));
});

test("sparse site: Pending is honest, repetition index does not punish material gaps", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: sparseProject() });
  assert.ok(Object.values(pages).join("").includes("Pending"));
  assert.equal(report.repetition.findings.filter((f) => f.kind === "component_reuse").length, 0);
  assert.ok(report.repetition.metrics.pendingByLabel.sellingPending >= 1);
  // Recovery names exact fields, including the factory/history intake.
  assert.equal(report.recovery.status, "pending");
  const byCode = new Map(report.recovery.items.map((item) => [item.code, item]));
  assert.equal(byCode.get("PENDING_sellingPending").guidance.zh.action.target, "materials.sellingPoints");
  assert.equal(byCode.get("PENDING_productsPending").guidance.zh.action.target, "materials.products");
  assert.equal(byCode.get("PENDING_factoryPending").guidance.zh.action.available, true);
  assert.equal(byCode.get("PENDING_factoryPending").guidance.zh.action.target, "materials.factory");
  assert.match(byCode.get("PENDING_factoryPending").guidance.zh.action.label, /工厂与品质/);
  for (const item of report.recovery.items) {
    assert.ok(item.guidance.zh.happened && item.guidance.zh.tried && item.guidance.zh.action.label);
    assert.ok(item.guidance.en.happened && item.guidance.en.action.label);
    assert.ok(!/^补材料/.test(item.guidance.zh.action.label));
  }
});

test("analyzeRepetition flags near-duplicates and duplicate headings as warnings", () => {
  const para = "我们专注于精密钣金与机加工，为设备制造商提供小批量定制加工服务，支持来图加工与表面处理，欢迎询盘。";
  const near = "我们专注于精密钣金与机加工，为设备制造商提供小批量定制加工服务，支持来图加工与表面处理，欢迎联系。";
  const pages = {
    home: `<html><head><meta name="description" content="a"></head><body><h1>标题</h1><p>${para}</p></body></html>`,
    about: `<html><head><meta name="description" content="b"></head><body><h1>标题</h1><p>${near}</p></body></html>`,
    products: `<html><head><meta name="description" content="c"></head><body><h1>产品</h1></body></html>`,
    "factory-quality": `<html><head><meta name="description" content="d"></head><body><h1>工厂</h1></body></html>`,
    contact: `<html><head><meta name="description" content="e"></head><body><h1>联系</h1></body></html>`,
  };
  const result = analyzeRepetition(pages);
  assert.ok(result.findings.some((f) => f.kind === "near_duplicate_paragraph" && f.severity === "warning"));
  assert.ok(result.findings.some((f) => f.kind === "duplicate_heading"));
  assert.ok(result.index < 100);
});

test("failure guidance is specific per class with tried/action/retry semantics", async () => {
  // Invalid input: exact slug rule, retry unchanged will not help.
  await assert.rejects(
    () => runDeliveryPipeline({ project: { slug: "Bad Slug!" } }),
    (error) => {
      assert.equal(error.code, "INVALID_INPUT");
      const item = error.recovery.items[0];
      assert.equal(item.retryable, false);
      assert.equal(item.unchangedRetry, "will_not_help");
      assert.match(item.guidance.zh.action.label, /slug/);
      assert.ok(item.attempted.length >= 1);
      return true;
    },
  );
  // Model call failure: retryable, materials unchanged.
  const modelError = Object.assign(new Error("boom"), { code: "DELIVERY_MODEL_FAILED" });
  const modelRecovery = deliveryRecovery(modelError, { attempts: 1, phase: "generating" });
  assert.equal(modelRecovery.items[0].retryable, true);
  assert.equal(modelRecovery.items[0].unchangedRetry, "may_succeed");
  assert.match(modelRecovery.items[0].guidance.zh.action.label, /再次点击生成/);
  // Copy invalid with invented facts: names the field to check.
  const copyError = Object.assign(new Error("invalid"), { code: "DELIVERY_COPY_INVALID" });
  const copyRecovery = deliveryRecovery(copyError, {
    attempts: 2, findings: ['heroLede: number "500" is not present in cited evidence'],
  });
  assert.match(copyRecovery.items[0].guidance.zh.happened, /连续两次/);
  assert.equal(copyRecovery.items[0].guidance.zh.action.target, "materials.company.intro");
  assert.equal(copyRecovery.items[0].attempted.length, 2);
  // Component binding: change style, not materials.
  const bindError = Object.assign(new Error("no component"), { code: "COMPONENT_BINDING_FAILED" });
  const bindRecovery = deliveryRecovery(bindError, { style: "modern" });
  assert.equal(bindRecovery.items[0].guidance.zh.action.kind, "change_style");
  assert.match(bindRecovery.items[0].guidance.zh.avoid, /不能修复组件绑定/);
  // Pending recovery standalone shape.
  const pending = pendingRecovery({ pending: [{ page: "home", labelKey: "sellingPending" }] }, "en");
  assert.equal(pending.locale, "en");
  assert.equal(pending.items[0].severity, "pending");
});

test("invented copy failure carries recovery on error and report", async () => {
  const chat = async (prompt) => {
    if (prompt.startsWith("TASK: REVIEW")) return JSON.stringify({ findings: [] });
    const slots = {};
    for (const line of prompt.split("\n")) {
      const match = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
      if (match) slots[match[1]] = { text: "ISO 9001 认证，价格 500 元，出口欧洲。", evidenceIds: [match[2].split(", ")[0]] };
    }
    return JSON.stringify({ slots });
  };
  await assert.rejects(
    () => runDeliveryPipeline({ project: zhProject(), chat }),
    (error) => {
      assert.equal(error.code, "DELIVERY_COPY_INVALID");
      assert.equal(error.recovery.status, "blocked");
      assert.equal(error.report.recovery, error.recovery);
      assert.ok(error.recovery.items[0].affected.length >= 1);
      return true;
    },
  );
});

test("page-composer dedupes blocks, routes company-quality to factory, never smuggles disallowed blocks", () => {
  const all = ["Hero", "CompanyContext", "BuyerGuide", "ProductGrid", "ProductCompare", "ProcessSteps", "TrustStrip", "TechnicalProof", "ContactForm", "FAQ", "CTA"];
  assert.deepEqual(blocksForPage("company-quality", all),
    ["Hero", "TrustStrip", "TechnicalProof", "FAQ", "CTA"]);
  assert.deepEqual(blocksForPage("products", [...all, "Hero", "FAQ"]),
    ["Hero", "ProductGrid", "ProductCompare", "TechnicalProof", "ContactForm", "FAQ"]);
  // About with only ContactForm in strategy: empty, not ContactForm.
  assert.deepEqual(blocksForPage("about-us", ["ContactForm"]), []);
  const registry = new BlockRegistry();
  for (const name of ["ContactForm"]) {
    const block = registry.register({ name, kind: "section", repository: "r", commit: "f".repeat(40), path: `blocks/${name}`, license: "MIT", supportedLocales: ["zh-CN", "en"] });
    registry.transition(block.id, "approved", { reviewerId: "r", licenseVerified: true, testsPassed: true });
  }
  assert.throws(
    () => composePagePlan({ registry, strategy: { pageHierarchy: ["about-us"], blocks: ["ContactForm"], locales: ["zh-CN"] }, projectId: "p", runId: "r" }),
    (error) => error.code === "PAGE_ROLE_BLOCKS_EMPTY" && error.recovery.items[0].guidance.zh.action.label.length > 0,
  );
  assert.throws(
    () => composePagePlan({ registry, strategy: { pageHierarchy: ["home"], blocks: ["InventedBlock"], locales: ["zh-CN"] }, projectId: "p", runId: "r" }),
    (error) => error.code === "COMPONENTS_NOT_APPROVED" && Boolean(error.recovery),
  );
});

test("binding matrix: gallery hero never leaves home; rotation stays in taxonomy", async () => {
  const library = loadComponentLibrary();
  const byId = new Map(library.entries.map((entry) => [entry.id, entry]));
  for (const style of ["modern", "tech", "industrial", "retail", "gallery", "minimal"]) {
    const { report } = await runDeliveryPipeline({ project: zhProject({ style }) });
    const taxonomy = report.plan.taxonomy;
    for (const page of ["about", "products", "factory-quality", "contact"]) {
      const hero = report.plan.pages[page].find((section) => section.role === "pagehead");
      assert.notEqual(hero.componentId, "siteatlas--gallery-collage-hero", `${style}/${page}`);
      // Where the taxonomy has hero candidates, the bound hero is one.
      const matched = library.entries.filter((e) => e.kind === "hero" && e.styles.includes(taxonomy)
        && e.id !== "siteatlas--gallery-collage-hero");
      if (matched.length) {
        assert.ok(byId.get(hero.componentId).styles.includes(taxonomy),
          `${style}/${page} hero ${hero.componentId} in taxonomy ${taxonomy}`);
      }
    }
  }
});

test("copy-invalid guidance follows the failing slot, unknown slots do not guess a field", () => {
  const error = Object.assign(new Error("invalid"), { code: "DELIVERY_COPY_INVALID" });
  const audience = deliveryRecovery(error, { attempts: 2, findings: ['audienceText: number "9" is not present in cited evidence'] });
  assert.equal(audience.items[0].guidance.zh.action.target, "materials.audience");
  const unknown = deliveryRecovery(error, { attempts: 2, findings: ["model copy is not a JSON object with slots"] });
  assert.equal(unknown.items[0].guidance.zh.action.kind, "retry");
  assert.equal(unknown.items[0].guidance.zh.action.target, null);
  const nonSlug = deliveryRecovery(
    Object.assign(new Error("Delivery pipeline requires a project"), { code: "INVALID_INPUT", field: "project" }), {});
  assert.equal(nonSlug.items[0].guidance.zh.action.kind, "contact_support");
});

test("factory page shows no untagged asset media; hero lede never excerpts About text", async () => {
  const project = zhProject({
    assets: [
      { id: "a1", fileName: "real.jpg", alt: "车间", kind: "real" },
      { id: "a2", fileName: "virt.jpg", alt: "虚拟", kind: "virtual" },
    ],
  });
  project.materials.products[0].assetId = "a1";
  const { pages, report } = await runDeliveryPipeline({ project });
  assert.ok(!report.plan.pages["factory-quality"].some((section) => section.role === "media"));
  assert.ok(!pages["factory-quality"].includes("real.jpg"));
  assert.ok(!pages["factory-quality"].includes("virt.jpg"));
  assert.match(pages["factory-quality"], /Pending/);
  // No-model hero: intro excerpt must not repeat About; neutral kicker instead.
  const homeBody = pages.home.replace(/<head>[\s\S]*?<\/head>/, "");
  assert.ok(!homeBody.includes("专注于精密钣金与机加工，为设备制造商提供小批量定制加工服务，产品涵盖"));
  assert.ok(pages.about.includes("专注于精密钣金与机加工"));
  assert.ok(!pages.home.includes("公司简介待补充"), "no false Pending when intro exists");
});

test("model copy near-duplicate slots are rejected for regeneration", async () => {
  let copyCalls = 0;
  const chat = async (prompt) => {
    if (prompt.startsWith("TASK: REVIEW")) return JSON.stringify({ findings: [] });
    copyCalls += 1;
    const slots = {};
    for (const line of prompt.split("\n")) {
      const match = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
      if (!match) continue;
      const intro = "苏州岚峰机械有限公司专注于精密钣金与机加工，为设备制造商提供小批量定制加工服务，支持来图加工。";
      slots[match[1]] = match[1] === "audienceText"
        ? { text: "设备制造商与自动化集成商", evidenceIds: [match[2].split(", ")[0]] }
        : { text: copyCalls === 1 || match[1] === "aboutIntro" ? intro : "为设备制造商提供小批量定制加工，专注精密钣金与机加工。", evidenceIds: [match[2].split(", ")[0]] };
    }
    return JSON.stringify({ slots });
  };
  const { report } = await runDeliveryPipeline({ project: zhProject(), chat });
  assert.equal(report.modelCopy.state, "passed");
  assert.equal(report.modelCopy.attempts, 2, "near-duplicate first attempt regenerated");
});

// Burn8: visual-gate failure guidance names missing material groups
// in plain language instead of raw verdict JSON.
test("visual review failure guidance names pending history/factory gaps", () => {
  const error = Object.assign(new Error("visualReview failed"), { code: "VISUAL_REVIEW_FAILED" });
  const recovery = deliveryRecovery(error, {
    language: "zh",
    pending: [
      { page: "about", labelKey: "companyDetailsPending" },
      { page: "factory-quality", labelKey: "factoryPending" },
    ],
    findings: [{ severity: "high", route: "/factory-quality", message: "pending panel dominates" }],
  });
  const item = recovery.items[0];
  assert.equal(item.code, "VISUAL_REVIEW_FAILED");
  assert.match(item.guidance.zh.happened, /视觉验收未通过/);
  assert.match(item.guidance.zh.happened, /公司历程与团队/);
  assert.match(item.guidance.zh.happened, /工厂与品质/);
  assert.equal(item.guidance.zh.action.target, "materials.history");
  assert.match(item.guidance.zh.avoid, /不要填写未经确认/);
  assert.ok(item.affected.some((a) => a.fieldPath === "materials.factory"));
  // No pending context: still human guidance, never raw JSON.
  const bare = deliveryRecovery(error, { language: "zh", findings: [] });
  assert.match(bare.items[0].guidance.zh.happened, /视觉验收未通过/);
  assert.doesNotMatch(JSON.stringify(bare.items[0].guidance), /visualReview failed/);
});
