import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";

import {
  OPS_AUDIT_TYPES,
  assertTaskTransition,
  buildTraceCorpus,
  computeMissingFacts,
  isTraced,
  untracedFields,
} from "../src/site-ops-policy.js";
import { createSiteOpsTools, runSiteOpsTask } from "../src/site-ops-agent.js";
import { bindSiteOpsLayer, piDependencyVersions, verifySiteOpsBinding } from "../src/site-ops-binding.js";

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

function fakeModelRuntime(responses) {
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(responses);
  return { model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) };
}

const toolUse = (name, args) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });

// In-memory CMS port with the draft/published split the real Payload
// adapter implements: a published snapshot and a working (draft) copy.
function fakeCms() {
  const collections = { pages: new Map(), products: new Map() };
  const globals = new Map();
  let sequence = 0;
  const cms = {
    collections,
    globals,
    seedPublished(collection, doc) {
      collections[collection].set(doc.slug, { published: { id: `doc_${++sequence}`, _status: "published", ...structuredClone(doc) }, working: null });
    },
    async findBySlug({ collection, slug, draft }) {
      const entry = collections[collection].get(slug);
      if (!entry) return null;
      if (draft) return entry.working || entry.published;
      return entry.published;
    },
    async createDraft({ collection, data }) {
      const doc = { id: `doc_${++sequence}`, _status: "draft", ...structuredClone(data) };
      collections[collection].set(data.slug, { published: null, working: doc });
      return doc;
    },
    async updateDraft({ collection, id, data }) {
      for (const entry of collections[collection].values()) {
        const base = entry.working || entry.published;
        if (base && String(base.id) === String(id)) {
          entry.working = { ...base, ...structuredClone(data), _status: "draft" };
          return entry.working;
        }
      }
      throw new Error(`doc not found: ${id}`);
    },
    async findGlobal({ slug, draft }) {
      const entry = globals.get(slug);
      if (!entry) return null;
      return draft ? (entry.working || entry.published) : entry.published;
    },
    async updateGlobalDraft({ slug, data }) {
      const entry = globals.get(slug) || { published: null, working: null };
      entry.working = { ...(entry.working || entry.published || {}), ...structuredClone(data) };
      globals.set(slug, entry);
      return entry.working;
    },
  };
  return cms;
}

function auditCollector() {
  const events = [];
  return { events, sink: (event) => events.push(event) };
}

const baseTask = { id: "task_1", requestedBy: "owner@example.com" };

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

test("ops task state machine allows the confirmation flow and refuses skips", () => {
  assert.equal(assertTaskTransition("received", "running"), true);
  assert.equal(assertTaskTransition("running", "awaiting_confirmation"), true);
  assert.equal(assertTaskTransition("awaiting_confirmation", "published"), true);
  assert.equal(assertTaskTransition("awaiting_confirmation", "rejected"), true);
  assert.equal(assertTaskTransition("received", "needs_material"), true);
  assert.throws(() => assertTaskTransition("received", "published"), /cannot move/);
  assert.throws(() => assertTaskTransition("published", "running"), /cannot move/);
  assert.throws(() => assertTaskTransition("running", "published"), /cannot move/);
});

test("fact tracing: values must come from material, instruction or existing content", () => {
  const corpus = buildTraceCorpus({
    material: { name: "CY-P01 工业泵", price: 1299, features: ["不锈钢泵体"] },
    instruction: "把联系电话改成 021-5555-0101",
    existingDocs: [{ slug: "home", hero: { richText: { root: { children: [{ type: "heading", children: [{ type: "text", text: "老牌水泵厂" }] }] } } } }],
  });
  assert.equal(isTraced(1299, corpus), true);
  assert.equal(isTraced("CY-P01 工业泵", corpus), true);
  assert.equal(isTraced("021-5555-0101", corpus), true);
  assert.equal(isTraced("老牌水泵厂", corpus), true);
  assert.equal(isTraced(9999, corpus), false);
  assert.equal(isTraced("钛合金泵体", corpus), false);
  assert.deepEqual(untracedFields({ price: 9999, name: "CY-P01 工业泵" }, corpus), ["price"]);
  assert.deepEqual(untracedFields({ features: ["不锈钢泵体", "钛合金叶轮"] }, corpus), ["features"]);
});

test("missing facts: pre-flight requires the facts of record in the material", () => {
  assert.deepEqual(computeMissingFacts({ type: "add_product", material: {} }).map((m) => m.field), ["name"]);
  assert.deepEqual(computeMissingFacts({ type: "add_product", material: { name: "CY-P01 工业泵" } }), []);
  assert.deepEqual(computeMissingFacts({ type: "update_page", material: {}, target: null }).map((m) => m.field), ["target", "change"]);
  assert.deepEqual(computeMissingFacts({ type: "update_page", material: { heroTitle: "新标题" }, target: { slug: "home" } }), []);
  assert.deepEqual(computeMissingFacts({ type: "update_contact", material: {} }).map((m) => m.field), ["contact"]);
  assert.deepEqual(computeMissingFacts({ type: "update_contact", material: { phone: "021-5555-0101" } }), []);
});

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

test("agent toolset has no publish capability (confirmation gate is structural)", () => {
  const cms = fakeCms();
  const tools = createSiteOpsTools({
    cms,
    task: { ...baseTask, type: "add_product", instruction: "x", material: {} },
    corpus: buildTraceCorpus({}),
    state: { draftRefs: [], untraced: [], requestedMaterial: null, completedSummary: null },
    emitDraft: () => {},
  });
  const names = tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, ["complete_task", "create_product_draft", "inspect_site_content", "request_material", "update_contact_draft", "update_page_draft", "update_product_draft"]);
  assert.equal(names.some((name) => /publish|promote|approve/i.test(name)), false);
});

test("add_product: agent drafts from material only; nothing is published", async () => {
  const cms = fakeCms();
  const audit = auditCollector();
  const material = { name: "CY-P01 工业泵", summary: "用于工厂循环水系统", features: ["不锈钢泵体", "低噪音"], price: 1299 };
  const result = await runSiteOpsTask({
    task: { ...baseTask, type: "add_product", instruction: "上架新产品 CY-P01 工业泵", material },
    cms,
    modelRuntime: fakeModelRuntime([
      toolUse("create_product_draft", { slug: "cy-p01", name: "CY-P01 工业泵", summary: "用于工厂循环水系统", features: ["不锈钢泵体", "低噪音"], price: 1299 }),
      toolUse("complete_task", { summary: "已创建 CY-P01 草稿" }),
    ]),
    audit: audit.sink,
  });
  assert.equal(result.status, "awaiting_confirmation");
  assert.equal(result.draftRefs.length, 1);
  const draft = await cms.findBySlug({ collection: "products", slug: "cy-p01", draft: true });
  assert.equal(draft._status, "draft");
  assert.equal(draft.name, "CY-P01 工业泵");
  assert.equal(draft.price, 1299);
  assert.deepEqual(draft.features, [{ feature: "不锈钢泵体" }, { feature: "低噪音" }]);
  assert.equal(await cms.findBySlug({ collection: "products", slug: "cy-p01", draft: false }), null);
  const types = audit.events.map((event) => event.type);
  assert.ok(types.includes(OPS_AUDIT_TYPES.agentStarted));
  assert.ok(types.includes(OPS_AUDIT_TYPES.toolRequested));
  assert.ok(types.includes(OPS_AUDIT_TYPES.draftCreated));
  assert.equal(types.at(-1), OPS_AUDIT_TYPES.awaitingConfirmation);
  assert.ok(audit.events.every((event) => event.actor === "owner@example.com" && event.data.taskId === "task_1"));
});

test("add_product without a name in material ends needs_material before the agent starts", async () => {
  const cms = fakeCms();
  const audit = auditCollector();
  const result = await runSiteOpsTask({
    task: { ...baseTask, type: "add_product", instruction: "上架一款新产品", material: { summary: "很好的产品" } },
    cms,
    modelRuntime: fakeModelRuntime([]),
    audit: audit.sink,
  });
  assert.equal(result.status, "needs_material");
  assert.deepEqual(result.missingFacts.map((m) => m.field), ["name"]);
  assert.equal(audit.events.some((event) => event.type === OPS_AUDIT_TYPES.agentStarted), false);
  assert.equal(audit.events.at(-1).type, OPS_AUDIT_TYPES.needsMaterial);
  assert.equal(await cms.findBySlug({ collection: "products", slug: "anything", draft: true }), null);
});

test("an untraceable price is refused by the tool; the task ends needs_material with no draft", async () => {
  const cms = fakeCms();
  const material = { name: "CY-V02 阀门", summary: "工业阀门" };
  const result = await runSiteOpsTask({
    task: { ...baseTask, type: "add_product", instruction: "上架 CY-V02 阀门", material },
    cms,
    modelRuntime: fakeModelRuntime([
      toolUse("create_product_draft", { slug: "cy-v02", name: "CY-V02 阀门", summary: "工业阀门", price: 9999 }),
      toolUse("request_material", { missing: [{ field: "price", question: "请提供 CY-V02 阀门的价格。" }] }),
    ]),
    audit: auditCollector().sink,
  });
  assert.equal(result.status, "needs_material");
  assert.deepEqual(result.missingFacts.map((m) => m.field), ["price"]);
  assert.equal(result.draftRefs.length, 0);
  assert.equal(await cms.findBySlug({ collection: "products", slug: "cy-v02", draft: true }), null);
});

test("update_page: hero draft changes while the published page is untouched", async () => {
  const cms = fakeCms();
  const hero = { type: "lowImpact", richText: { root: { type: "root", children: [{ type: "heading", tag: "h1", children: [{ type: "text", text: "老标题", detail: 0, format: 0, mode: "normal", style: "", version: 1 }], direction: "ltr", format: "", indent: 0, version: 1 }], direction: "ltr", format: "", indent: 0, version: 1 } }, links: [] };
  cms.seedPublished("pages", { slug: "home", title: "首页", hero, layout: [{ blockType: "content", columns: [{ size: "full", richText: null }] }] });
  const result = await runSiteOpsTask({
    task: { ...baseTask, type: "update_page", instruction: "把首页标题改成：三十年水泵制造", target: { slug: "home" }, material: { heroTitle: "三十年水泵制造" } },
    cms,
    modelRuntime: fakeModelRuntime([
      toolUse("update_page_draft", { slug: "home", heroTitle: "三十年水泵制造" }),
      toolUse("complete_task", { summary: "首页标题草稿已更新" }),
    ]),
    audit: auditCollector().sink,
  });
  assert.equal(result.status, "awaiting_confirmation");
  const working = await cms.findBySlug({ collection: "pages", slug: "home", draft: true });
  assert.equal(working._status, "draft");
  assert.equal(working.hero.richText.root.children[0].children[0].text, "三十年水泵制造");
  const published = await cms.findBySlug({ collection: "pages", slug: "home", draft: false });
  assert.equal(published.hero.richText.root.children[0].children[0].text, "老标题");
});

test("update_contact: contact draft is staged on the global, published global unchanged", async () => {
  const cms = fakeCms();
  cms.globals.set("site-settings", { published: { siteName: "长屿水泵", contactPhone: "021-0000-0000" }, working: null });
  const result = await runSiteOpsTask({
    task: { ...baseTask, type: "update_contact", instruction: "联系电话换成 021-5555-0101", material: { phone: "021-5555-0101" } },
    cms,
    modelRuntime: fakeModelRuntime([
      toolUse("update_contact_draft", { phone: "021-5555-0101" }),
      toolUse("complete_task", { summary: "联系电话草稿已更新" }),
    ]),
    audit: auditCollector().sink,
  });
  assert.equal(result.status, "awaiting_confirmation");
  assert.deepEqual(result.draftRefs, [{ kind: "global", slug: "site-settings" }]);
  assert.equal((await cms.findGlobal({ slug: "site-settings", draft: true })).contactPhone, "021-5555-0101");
  assert.equal((await cms.findGlobal({ slug: "site-settings", draft: false })).contactPhone, "021-0000-0000");
});

// ---------------------------------------------------------------------------
// Delivery binding (the layer ships with the site)
// ---------------------------------------------------------------------------

async function fixtureWebsite() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "siteops-website-"));
  await fs.mkdir(path.join(root, "src", "plugins"), { recursive: true });
  await fs.mkdir(path.join(root, "src", "generated"), { recursive: true });
  await fs.writeFile(path.join(root, "package.json"), `${JSON.stringify({ name: "website", version: "1.0.0", dependencies: { payload: "3.x" } }, null, 2)}\n`);
  await fs.writeFile(
    path.join(root, "src", "plugins", "index.ts"),
    ["import { Plugin } from 'payload'", "", "export const plugins: Plugin[] = [", "  // existing plugins", "]", ""].join("\n"),
  );
  return root;
}

test("binding copies the layer, registers the plugin, pins Pi deps and records provenance", async () => {
  const websiteRoot = await fixtureWebsite();
  const report = await bindSiteOpsLayer({ websiteRoot });
  assert.equal(report.schemaVersion, "siteops-binding-v1");
  assert.equal(report.files.length, 12);
  const versions = await piDependencyVersions();
  assert.deepEqual(report.dependencies, versions);

  const websitePackage = JSON.parse(await fs.readFile(path.join(websiteRoot, "package.json"), "utf8"));
  for (const [name, version] of Object.entries(versions)) assert.equal(websitePackage.dependencies[name], version);

  const plugins = await fs.readFile(path.join(websiteRoot, "src", "plugins", "index.ts"), "utf8");
  assert.ok(plugins.includes("import { siteOpsPlugin } from '@/siteops/plugin'"));
  assert.ok(plugins.includes("siteOpsPlugin(),"));

  const agentCopy = await fs.readFile(path.join(websiteRoot, "src", "siteops", "engine", "site-ops-agent.mjs"), "utf8");
  assert.ok(agentCopy.includes('from "./site-ops-policy.mjs"'));
  assert.equal(agentCopy.includes('from "./site-ops-policy.js"'), false);
  const pluginFile = await fs.readFile(path.join(websiteRoot, "src", "siteops", "plugin.ts"), "utf8");
  assert.ok(pluginFile.includes("siteOpsPlugin"));

  const verified = await verifySiteOpsBinding({ websiteRoot });
  assert.equal(verified.files.length, 12);
  await assert.rejects(() => bindSiteOpsLayer({ websiteRoot }), /already bound/);
});
