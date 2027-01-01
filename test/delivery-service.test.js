import assert from "node:assert/strict";
import test from "node:test";

import { runDeliveryPipeline, DELIVERY_PAGES } from "../src/delivery-service.js";
import { loadComponentLibrary } from "../src/component-library.js";

const library = loadComponentLibrary();
const libraryIds = new Set(library.entries.map((entry) => entry.id));

function fullProject(overrides = {}) {
  return {
    id: "project_acme",
    slug: "acme-widgets",
    name: "Acme Widgets",
    language: "en",
    style: "modern",
    colors: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" },
    materials: {
      company: {
        name: "Acme Widgets Ltd",
        intro: "Acme Widgets Ltd makes industrial widgets for equipment manufacturers and ships from its Suzhou workshop to distributors.",
        contactEmail: "sales@acme.example",
        phone: "+86 512 5555 0100",
        address: "12 Workshop Road, Suzhou",
      },
      brand: { logoText: "ACME", primaryColor: "" },
      products: [
        {
          name: "Widget A",
          description: "Widget A is a machined widget for equipment frames with a drilled mounting face.",
          specs: [
            { label: "Material", value: "Aluminium" },
            { label: "Weight", value: "2 kg" },
          ],
          imageAlt: "Widget A on a bench",
          assetId: "asset_1",
        },
        {
          name: "Widget B",
          description: "Widget B is a cast widget for conveyor guides.",
          specs: [],
          imageAlt: "",
          assetId: "",
        },
      ],
      audience: "Equipment manufacturers and distributors who need machined widgets in small batches.",
      sellingPoints: ["Small-batch machining", "Drilled mounting faces", "Workshop inspection before packing"],
      forbiddenContent: "competitor-x",
    },
    assets: [{ id: "asset_1", fileName: "widget-a.jpg", alt: "Widget A on a bench" }],
    ...overrides,
  };
}

function sparseProject() {
  return {
    id: "project_sparse",
    slug: "sparse-co",
    name: "Sparse Co",
    language: "zh",
    style: "tech",
    colors: {},
    materials: {
      company: { name: "", intro: "", contactEmail: "", phone: "", address: "" },
      brand: { logoText: "", primaryColor: "" },
      products: [],
      audience: "",
      sellingPoints: [],
      forbiddenContent: "",
    },
    assets: [],
  };
}

// Faux model: copy slots echo the first allowed evidence record for
// each slot (faithful by construction), review passes. Records every
// prompt so tests can assert what the model was constrained by.
function goodChat(prompts = []) {
  const chat = async (prompt) => {
    prompts.push(prompt);
    if (prompt.startsWith("TASK: REVIEW")) return JSON.stringify({ findings: [] });
    const evidence = JSON.parse(prompt.match(/Evidence:\n(\[[\s\S]*?\])\nSlots:/)[1]);
    const byId = new Map(evidence.map((record) => [record.id, record]));
    const slots = {};
    for (const line of prompt.split("\n")) {
      const match = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
      if (!match) continue;
      const ids = match[2].split(", ");
      slots[match[1]] = { text: byId.get(ids[0]).text.slice(0, 300), evidenceIds: [ids[0]] };
    }
    if (slots.heroLede) slots.heroLede.text = slots.heroLede.text.slice(0, 50);
    return JSON.stringify({ slots });
  };
  chat.model = "faux-model-1";
  return chat;
}

function inventedChat(prompts = []) {
  // Every copy attempt invents a price, a certification, a number and
  // a place that appear nowhere in the materials.
  return async (prompt) => {
    prompts.push(prompt);
    if (prompt.startsWith("TASK: REVIEW")) return JSON.stringify({ findings: [] });
    const evidence = JSON.parse(prompt.match(/Evidence:\n(\[[\s\S]*?\])\nSlots:/)[1]);
    const slots = {};
    for (const line of prompt.split("\n")) {
      const match = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
      if (!match) continue;
      const ids = match[2].split(", ");
      slots[match[1]] = {
        text: "ISO 9001 certified widgets from $9, exported to Europe for 500 happy customers.",
        evidenceIds: [ids[0]],
      };
    }
    void evidence;
    return JSON.stringify({ slots });
  };
}

test("stages run in order and all five pages render with the inquiry form", async () => {
  const seen = [];
  const { pages, report } = await runDeliveryPipeline({
    project: fullProject(),
    chat: null,
    onStage: async (state, message) => { seen.push([state, message]); },
  });
  assert.deepEqual(seen.map(([state]) => state),
    ["evidence", "planning", "components", "generating", "review"]);
  assert.ok(seen.every(([, message]) => typeof message === "string" && message.length > 0));
  assert.deepEqual(report.stages, ["evidence", "planning", "components", "generating", "review"]);
  assert.deepEqual(Object.keys(pages), [...DELIVERY_PAGES]);
  for (const page of DELIVERY_PAGES) {
    assert.match(pages[page], /<title>[^<]+<\/title>/, page);
    assert.match(pages[page], /--sp-primary: #2457a7/, `${page} uses themeCss tokens`);
  }
  assert.ok(pages.contact.includes('method="post" action="/api/sites/acme-widgets/inquiry"'));
  assert.ok(pages.contact.includes('name="email"'));
  assert.ok(pages.contact.includes('name="consent"'));
  assert.ok(pages.contact.includes('name="message"'));
  assert.equal(report.review.state, "passed");
  assert.deepEqual(report.review.findings, []);
});

test("evidence records trace to materials and rendered sections cite them", async () => {
  const project = fullProject();
  const { pages, report } = await runDeliveryPipeline({ project, chat: null });
  const bySource = new Map(report.evidence.map((record) => [record.source, record]));
  assert.equal(bySource.get("materials.company.intro").text, project.materials.company.intro);
  assert.equal(bySource.get("materials.products[0].name").text, "Widget A");
  assert.match(bySource.get("materials.products[0].specs[1]").text, /Weight · 2 kg/);
  // Forbidden content is an instruction, never evidence.
  assert.ok(!report.evidence.some((record) => record.text.includes("competitor-x")));
  assert.ok(!Object.values(pages).join("").includes("competitor-x"));
  assert.equal(report.retrieval.mode, "lexical");
  assert.match(report.retrieval.note, /not embedding\/semantic RAG/);

  const evidenceIds = new Set(report.evidence.map((record) => record.id));
  for (const page of DELIVERY_PAGES) {
    for (const match of pages[page].matchAll(/data-evidence-ids="([^"]*)"/g)) {
      for (const id of match[1].split(/\s+/).filter(Boolean)) {
        assert.ok(evidenceIds.has(id), `${page} cites unknown evidence ${id}`);
      }
    }
  }
  // Customer facts on the pages are the materials, verbatim.
  assert.ok(pages.about.includes(project.materials.company.intro));
  assert.ok(pages.products.includes("Widget A is a machined widget"));
  assert.ok(!pages["factory-quality"].includes("Aluminium"));
  assert.ok(pages.contact.includes("sales@acme.example"));
  assert.ok(pages.products.includes('src="assets/widget-a.jpg"'));
});

test("every rendered section is bound to a reviewed library component", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: fullProject(), chat: null });
  assert.equal(report.libraryVersion, library.version);
  const rendered = new Set();
  for (const page of DELIVERY_PAGES) {
    const sections = [...pages[page].matchAll(/<section\b([^>]*)>/g)];
    assert.ok(sections.length >= 2, `${page} has sections`);
    for (const [, attrs] of sections) {
      const componentId = attrs.match(/data-component-id="([^"]+)"/)?.[1];
      assert.ok(componentId, `${page} section without data-component-id: ${attrs}`);
      assert.ok(libraryIds.has(componentId), `${page} component ${componentId} not in library`);
    }
    for (const match of pages[page].matchAll(/data-component-id="([^"]+)"/g)) rendered.add(match[1]);
  }
  assert.deepEqual(
    new Set(report.componentsUsed.map((component) => component.id)), rendered,
  );
  for (const component of report.componentsUsed) {
    assert.equal(component.version, library.version);
    const entry = library.entries.find((item) => item.id === component.id);
    assert.equal(entry.review.status, "approved", component.id);
    assert.equal(component.license, entry.source.license);
    assert.ok(component.pages.length >= 1, component.id);
  }
  // No fact-implying component kinds the materials cannot support.
  assert.ok(!report.componentsUsed.some((c) => ["stats", "testimonials", "logo-cloud", "faq"].includes(c.kind)));
});

test("missing material renders Pending and invents nothing", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: sparseProject(), chat: null });
  assert.equal(report.modelCopy.state, "not_configured");
  assert.ok(report.plan.pending.length >= 5, JSON.stringify(report.plan.pending));
  const all = Object.values(pages).join("\n");
  assert.ok((all.match(/data-pending="true"/g) || []).length >= 5);
  assert.ok(all.includes("Pending"));
  const visible = all.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ");
  assert.ok(!/price|pricing|certified|certification|价格|报价|认证/i.test(visible));
  // The inquiry form still works on a sparse site.
  assert.ok(pages.contact.includes('action="/api/sites/sparse-co/inquiry"'));
  assert.equal(report.review.state, "passed");
  assert.equal(report.review.mode, "deterministic");
});

test("chat null and chat resolving null both mean evidence-verbatim, not_configured", async () => {
  const verbatim = await runDeliveryPipeline({ project: fullProject(), chat: null });
  assert.equal(verbatim.report.modelCopy.state, "not_configured");
  assert.ok(verbatim.pages.about.includes(fullProject().materials.company.intro));

  let calls = 0;
  const unconfigured = await runDeliveryPipeline({
    project: fullProject(),
    chat: async () => { calls += 1; return null; },
  });
  assert.equal(unconfigured.report.modelCopy.state, "not_configured");
  assert.equal(calls, 1, "review model is not called once copy reports unconfigured");
  assert.equal(unconfigured.report.review.mode, "deterministic");
});

test("faux model copy is constrained to evidence ids and independently reviewed", async () => {
  const prompts = [];
  const { pages, report } = await runDeliveryPipeline({
    project: fullProject(),
    chat: goodChat(prompts),
  });
  assert.equal(report.modelCopy.state, "passed");
  assert.equal(report.modelCopy.model, "faux-model-1");
  assert.equal(report.modelCopy.attempts, 1);
  assert.equal(report.review.state, "passed");
  assert.equal(report.review.mode, "model+deterministic");
  assert.equal(prompts.length, 2);
  assert.ok(prompts[0].startsWith("TASK: COPY"));
  assert.ok(prompts[0].includes("allowed evidence ids:"));
  assert.ok(prompts[0].includes(report.evidence[0].id), "copy prompt carries evidence ids");
  assert.ok(prompts[1].startsWith("TASK: REVIEW"));
  assert.ok(pages.home.includes("Acme Widgets Ltd makes industrial widgets"));
});

test("invented-fact copy is rejected and regenerated with the reasons", async () => {
  const prompts = [];
  const bad = inventedChat(prompts);
  const good = goodChat(prompts);
  let copyCalls = 0;
  const chat = async (prompt) => {
    if (prompt.startsWith("TASK: COPY")) {
      copyCalls += 1;
      return copyCalls === 1 ? bad(prompt) : good(prompt);
    }
    return good(prompt);
  };
  const { pages, report } = await runDeliveryPipeline({ project: fullProject(), chat });
  assert.equal(report.modelCopy.state, "passed");
  assert.equal(report.modelCopy.attempts, 2);
  const regeneration = prompts.find((prompt) => prompt.includes("previous attempt was rejected"));
  assert.ok(regeneration, "second copy prompt carries rejection reasons");
  assert.match(regeneration, /certif|ISO|Europe|500/);
  const all = Object.values(pages).join("\n");
  assert.ok(!all.includes("ISO 9001"));
  assert.ok(!all.includes("exported to Europe"));
});

test("invented-fact copy that stays invented fails the pipeline closed", async () => {
  const prompts = [];
  await assert.rejects(
    () => runDeliveryPipeline({ project: fullProject(), chat: inventedChat(prompts) }),
    (error) => {
      assert.equal(error.code, "DELIVERY_COPY_INVALID");
      assert.ok(error.findings.length > 0);
      assert.ok(error.findings.some((finding) => /certif|ISO|number|proper noun/i.test(finding)));
      assert.equal(error.report.modelCopy.state, "invalid");
      return true;
    },
  );
  assert.equal(prompts.filter((prompt) => prompt.startsWith("TASK: COPY")).length, 2);
  assert.equal(prompts.filter((prompt) => prompt.startsWith("TASK: REVIEW")).length, 0);
});

test("independent review findings fail the pipeline", async () => {
  const good = goodChat([]);
  const chat = async (prompt) => (prompt.startsWith("TASK: REVIEW")
    ? JSON.stringify({ findings: [{ message: "hero claims a location with no evidence" }] })
    : good(prompt));
  await assert.rejects(
    () => runDeliveryPipeline({ project: fullProject(), chat }),
    (error) => {
      assert.equal(error.code, "DELIVERY_REVIEW_FAILED");
      assert.equal(error.report.review.state, "failed");
      assert.ok(error.findings.some((finding) => finding.includes("no evidence")));
      return true;
    },
  );
});

test("malformed review output fails closed instead of passing", async () => {
  const good = goodChat([]);
  const chat = async (prompt) => (prompt.startsWith("TASK: REVIEW") ? "looks fine to me" : good(prompt));
  await assert.rejects(
    () => runDeliveryPipeline({ project: fullProject(), chat }),
    (error) => error.code === "DELIVERY_REVIEW_FAILED"
      && error.findings.some((finding) => finding.includes("malformed")),
  );
});

test("style changes component selection through the library taxonomy", async () => {
  const modern = await runDeliveryPipeline({ project: fullProject(), chat: null });
  const tech = await runDeliveryPipeline({
    project: fullProject({ style: "tech" }), chat: null,
  });
  assert.equal(modern.report.plan.taxonomy, "business-steady");
  assert.equal(tech.report.plan.taxonomy, "tech");
  const componentOf = (result, page, role) => result.report.plan.pages[page]
    .find((section) => section.role === role).componentId;
  // The high-impact hero is tagged for both taxonomies, so it may
  // legitimately serve both; style must still move other bindings.
  const techHero = library.entries.find((entry) => entry.id === componentOf(tech, "home", "hero-home"));
  assert.ok(techHero.styles.includes("tech"), techHero.id);
  assert.notEqual(
    componentOf(modern, "home", "feature"), componentOf(tech, "home", "feature"),
  );
  assert.notEqual(
    componentOf(modern, "about", "pagehead"), componentOf(tech, "about", "pagehead"),
  );
  assert.notDeepEqual(
    modern.report.componentsUsed.map((c) => c.id),
    tech.report.componentsUsed.map((c) => c.id),
  );
});

test("unsafe asset paths are dropped, never rendered", async () => {
  const project = fullProject({
    assets: [{ id: "asset_1", fileName: "../secret.jpg", alt: "x" }],
  });
  const { pages } = await runDeliveryPipeline({ project, chat: null });
  assert.ok(!Object.values(pages).join("").includes("secret.jpg"));
});

test("invalid project input fails before any stage", async () => {
  const seen = [];
  await assert.rejects(
    () => runDeliveryPipeline({
      project: { slug: "Bad Slug!" },
      chat: null,
      onStage: async (state) => { seen.push(state); },
    }),
    (error) => error.code === "INVALID_INPUT",
  );
  assert.deepEqual(seen, []);
});

test("about/factory pages differentiate and mark unsupplied detail Pending", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: fullProject(), chat: null });
  // Selling points anchor home only; About must not repeat them.
  assert.ok(pages.home.includes("Small-batch machining"));
  assert.ok(!pages.about.includes("Small-batch machining"));
  assert.match(pages.about, /Company history and team details to be supplied/);
  assert.match(pages["factory-quality"], /Factory and quality details to be supplied/);
  assert.ok(report.plan.pending.some((item) => item.page === "about" && item.labelKey === "companyDetailsPending"));
  assert.ok(report.plan.pending.some((item) => item.page === "factory-quality" && item.labelKey === "factoryPending"));
});

test("mobile header has hamburger menu, no marquee repetition under 5 products, pending has no duplicate CTA (2026-12-20 visual gate)", async () => {
  const result = await runDeliveryPipeline({ project: fullProject(), library, chat: goodChat() });
  const home = result.pages.home;
  assert.match(home, /<details class="sp-menu">/);
  assert.match(home, /\.sp-header > \.sp-nav \{ display: none; \}/);
  assert.doesNotMatch(home, /class="sp-marquee"/);
  assert.doesNotMatch(home, /rgb\(12 43 28/);
  const factory = result.pages["factory-quality"] || "";
  const pending = factory.match(/class="sp-pending-panel"[\s\S]*?<\/div>/)?.[0] || "";
  assert.doesNotMatch(pending, /sp-button/);
});

// Gallery collage preset （画廊拼贴， 2026-12-21): original scroll-collage
// hero bound to the siteatlas--gallery-collage-hero library entry.
function galleryProject(assetCount) {
  const project = fullProject({
    style: "gallery",
    colors: { primary: "#705a48", surface: "#f5f2ec", text: "#252420" },
    assets: Array.from({ length: assetCount }, (_, i) => ({
      id: `asset_g${i + 1}`, fileName: `gallery-${i + 1}.jpg`,
      alt: `Gallery test image ${i + 1}`, kind: i === 1 ? "virtual" : "image",
    })),
  });
  return project;
}

test("gallery preset renders the scroll-collage hero bound to the original library entry", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: galleryProject(5), chat: null });
  assert.match(pages.home, /data-sp-gallery-stage/);
  assert.match(pages.home, /sp-gallery-board/);
  assert.match(pages.home, /data-component-id="siteatlas--gallery-collage-hero"/);
  assert.match(pages.home, /sp-preset-gallery/);
  assert.match(pages.home, /prefers-reduced-motion/);
  assert.match(pages.home, /assets\/gallery-1\.jpg/);
  assert.ok(report.componentsUsed.some((c) => c.id === "siteatlas--gallery-collage-hero"));
  // Collage script is home-only; inner pages keep the light gallery theme.
  assert.doesNotMatch(pages.about, /data-sp-gallery-stage=""/);
  assert.match(pages.about, /sp-preset-gallery/);
});

test("gallery preset with fewer than 3 images degrades to the static layout", async () => {
  const { pages } = await runDeliveryPipeline({ project: galleryProject(2), chat: null });
  assert.match(pages.home, /sp-gallery-static/);
  assert.doesNotMatch(pages.home, /data-sp-gallery-stage=""/);
});

test("non-gallery presets render no gallery markup", async () => {
  const { pages } = await runDeliveryPipeline({ project: fullProject(), chat: null });
  assert.doesNotMatch(pages.home, /sp-gallery-/);
});

test("generated inquiry form carries the honeypot field the server drops on", async () => {
  const { pages } = await runDeliveryPipeline({ project: fullProject(), chat: null });
  const contact = pages.contact || Object.values(pages).join("\n");
  // Server contract (console/server.mjs): a filled websiteUrl is a bot,
  // silently dropped. The form must actually emit the trap field,
  // visually hidden and out of the tab order / a11y tree.
  assert.match(contact, /class="sp-honeypot" aria-hidden="true"/);
  assert.match(contact, /<input type="text" name="websiteUrl" tabindex="-1" autocomplete="off">/);
  assert.match(contact, /\.sp-form \.sp-honeypot \{ position: absolute; left: -9999px;/);
});

test("home compact product card carries a one-line excerpt, not hero repeat", async () => {
  const { pages } = await runDeliveryPipeline({ project: fullProject(), chat: null });
  assert.match(pages.home, /sp-card-excerpt/);
  assert.match(pages.home, /sp-card-compact \.sp-image-placeholder \{ aspect-ratio: 16 \/ 7; \}/);
});

test("contact page shows each contact channel once, linked", async () => {
  const { pages } = await runDeliveryPipeline({ project: fullProject(), chat: null });
  const contact = pages.contact;
  assert.equal(contact.split("sales@acme.example").length - 1, 3); // fact href + text + footer
  assert.match(contact, /href="mailto:sales@acme\.example"/);
  assert.match(contact, /href="tel:\+8651255550100"/);
});
