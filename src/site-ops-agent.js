// Site operations agent — PRD-SITEATLAS §7.4 / O-12.
//
// The agent that runs INSIDE every delivered customer site's Payload
// backend. It is built on the same Agent runtime as the delivery
// pipeline — Pi Agent Core (@earendil-works/pi-agent-core) with pi-ai
// Type tool schemas and the P-6 audit event shape — so the delivery
// agents and the operations agent share one runtime, one tool
// contract style and one audit model, per the §7.4 decision (this is
// why Pi Agent Core was chosen). This file and site-ops-policy.js are
// self-contained and are copied verbatim into the delivered website
// tree by the delivery binding (src/site-ops-binding.js).
//
// Structural disciplines (not prompts — code):
//   - The agent's CMS port has NO publish operation. Tools can only
//     create/update DRAFTS. Publishing happens exclusively through
//     the site owner's confirmation action in the site service.
//   - Every value a write tool submits is checked against the fact
//     trace corpus (material / instruction / existing content) by
//     site-ops-policy.js; untraceable values are refused before any
//     CMS write, and the refusal is reported so the task can end in
//     needs_material instead of inventing facts.
//   - A deterministic pre-flight (computeMissingFacts) ends a task
//     in needs_material before the model is even started when the
//     required facts were never provided.

import { Agent } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";

import {
  OPS_AUDIT_TYPES,
  SiteOpsError,
  buildTraceCorpus,
  computeMissingFacts,
  opsAuditEvent,
  untracedFields,
} from "./site-ops-policy.js";

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

const textResult = (details, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(details) }],
  details,
  structuredContent: details,
  ...(details?.terminate === true ? { terminate: true } : {}),
  ...(isError ? { isError: true } : {}),
});

// --- lexical helpers (same node shape the delivery planner emits) ---

function textNode(text, type = "paragraph", headingLevel = 1) {
  const node = { type, children: [{ type: "text", text: String(text), detail: 0, format: 0, mode: "normal", style: "", version: 1 }], direction: "ltr", format: "", indent: 0, version: 1 };
  if (type === "heading") node.tag = `h${headingLevel}`;
  return node;
}

function heroRichText(title, description = "") {
  const children = [textNode(title, "heading", 1)];
  if (description) children.push(textNode(description));
  return { root: { type: "root", children, direction: "ltr", format: "", indent: 0, version: 1 } };
}

function paragraphsRichText(text) {
  const paragraphs = String(text).split(/\n{2,}|\n/).map((part) => part.trim()).filter(Boolean);
  return { root: { type: "root", children: paragraphs.map((part) => textNode(part)), direction: "ltr", format: "", indent: 0, version: 1 } };
}

function richTextLeaves(value, out = []) {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const item of value) richTextLeaves(item, out);
    return out;
  }
  if (value.type === "text" && typeof value.text === "string") out.push(value.text);
  for (const item of Object.values(value)) richTextLeaves(item, out);
  return out;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const decisionless = {
  inspect_site_content: "Read the site's current pages/products (published view and working draft) so edits are grounded in existing content.",
  create_product_draft: "Create a NEW product as a draft. Every fact (name, summary, features, price) must come from the task material or instruction — untraceable values are refused.",
  update_product_draft: "Update an existing product's draft with values traced to the task material or instruction.",
  update_page_draft: "Update an existing page's draft (hero title/description or the first content block's text) with copy traced to the task material or instruction.",
  update_contact_draft: "Update the site contact information draft (site-settings global). Values must be traced to the task material or instruction.",
  request_material: "Stop and ask the customer for missing facts. Use this whenever a needed fact is not in the provided material — never invent it.",
  complete_task: "Finish the task after the draft changes are in place. Drafts stay unpublished until the site owner confirms them.",
};

function toolSchemas() {
  return {
    inspect_site_content: Type.Object({
      collection: Type.Union([Type.Literal("pages"), Type.Literal("products")]),
      slug: Type.String({ minLength: 1, maxLength: 64 }),
    }),
    create_product_draft: Type.Object({
      slug: Type.String({ minLength: 1, maxLength: 64 }),
      name: Type.String({ minLength: 1, maxLength: 200 }),
      summary: Type.Optional(Type.String({ maxLength: 2000 })),
      features: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 20 })),
      price: Type.Optional(Type.Number({ minimum: 0 })),
    }),
    update_product_draft: Type.Object({
      slug: Type.String({ minLength: 1, maxLength: 64 }),
      name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
      summary: Type.Optional(Type.String({ maxLength: 2000 })),
      features: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 20 })),
      price: Type.Optional(Type.Number({ minimum: 0 })),
    }),
    update_page_draft: Type.Object({
      slug: Type.String({ minLength: 1, maxLength: 64 }),
      heroTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
      heroDescription: Type.Optional(Type.String({ maxLength: 2000 })),
      contentText: Type.Optional(Type.String({ minLength: 1, maxLength: 8000 })),
    }),
    update_contact_draft: Type.Object({
      phone: Type.Optional(Type.String({ minLength: 3, maxLength: 64 })),
      email: Type.Optional(Type.String({ minLength: 3, maxLength: 200 })),
      address: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
    }),
    request_material: Type.Object({
      missing: Type.Array(Type.Object({
        field: Type.String({ minLength: 1, maxLength: 64 }),
        question: Type.String({ minLength: 1, maxLength: 300 }),
      }), { minItems: 1, maxItems: 10 }),
    }),
    complete_task: Type.Object({
      summary: Type.String({ minLength: 1, maxLength: 1000 }),
    }),
  };
}

export function createSiteOpsTools({ cms, task, corpus, state, emitDraft }) {
  if (!cms || !task || !corpus || !state) throw new SiteOpsError("Site ops tools require cms, task, corpus and state", "CONFIG_REQUIRED");
  const schemas = toolSchemas();
  const make = (name, execute) => ({
    name,
    label: `SiteOps ${name}`,
    description: decisionless[name],
    parameters: schemas[name],
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      try {
        return textResult(await execute(params || {}));
      } catch (error) {
        return textResult({ code: error.code || "TOOL_FAILED", message: error.message || "Tool failed" }, true);
      }
    },
  });
  const refuseUntraced = (fields) => {
    const untraced = untracedFields(fields, corpus);
    if (untraced.length) {
      state.untraced.push(...untraced);
      throw new SiteOpsError(`Values for ${untraced.join(", ")} are not traceable to the provided material, instruction or existing site content; ask for the material instead of inventing facts`, "FACT_NOT_TRACED");
    }
  };

  return [
    make("inspect_site_content", async ({ collection, slug }) => {
      const published = await cms.findBySlug({ collection, slug, draft: false });
      const working = await cms.findBySlug({ collection, slug, draft: true });
      return {
        exists: Boolean(published || working),
        published: published ? { id: published.id, slug: published.slug, status: published._status || "published" } : null,
        workingDraft: working ? { id: working.id, slug: working.slug, status: working._status || "draft" } : null,
      };
    }),
    make("create_product_draft", async ({ slug, name, summary, features, price }) => {
      if (!SLUG.test(slug)) throw new SiteOpsError(`Product slug is invalid: ${slug}`, "INVALID_INPUT");
      refuseUntraced({ name, summary, features, price });
      const existing = await cms.findBySlug({ collection: "products", slug, draft: true });
      if (existing) throw new SiteOpsError(`A product with slug ${slug} already exists; use update_product_draft`, "STATE_CONFLICT");
      const data = { slug, name };
      if (summary !== undefined) data.summary = summary;
      if (features !== undefined) data.features = features.map((feature) => ({ feature }));
      if (price !== undefined) data.price = price;
      const doc = await cms.createDraft({ collection: "products", data });
      const ref = { kind: "collection", collection: "products", id: String(doc.id), slug };
      state.draftRefs.push(ref);
      emitDraft(ref);
      return { created: ref, status: "draft" };
    }),
    make("update_product_draft", async ({ slug, name, summary, features, price }) => {
      if (!SLUG.test(slug)) throw new SiteOpsError(`Product slug is invalid: ${slug}`, "INVALID_INPUT");
      refuseUntraced({ name, summary, features, price });
      const working = await cms.findBySlug({ collection: "products", slug, draft: true });
      if (!working) throw new SiteOpsError(`Product not found: ${slug}`, "RESOURCE_NOT_FOUND");
      const data = {};
      if (name !== undefined) data.name = name;
      if (summary !== undefined) data.summary = summary;
      if (features !== undefined) data.features = features.map((feature) => ({ feature }));
      if (price !== undefined) data.price = price;
      if (!Object.keys(data).length) throw new SiteOpsError("update_product_draft requires at least one field to change", "INVALID_INPUT");
      const doc = await cms.updateDraft({ collection: "products", id: working.id, data });
      const ref = { kind: "collection", collection: "products", id: String(doc.id), slug };
      if (!state.draftRefs.some((item) => item.kind === ref.kind && item.id === ref.id)) state.draftRefs.push(ref);
      emitDraft(ref);
      return { updated: ref, status: "draft" };
    }),
    make("update_page_draft", async ({ slug, heroTitle, heroDescription, contentText }) => {
      if (!SLUG.test(slug)) throw new SiteOpsError(`Page slug is invalid: ${slug}`, "INVALID_INPUT");
      refuseUntraced({ heroTitle, heroDescription, contentText });
      const working = await cms.findBySlug({ collection: "pages", slug, draft: true });
      if (!working) throw new SiteOpsError(`Page not found: ${slug}`, "RESOURCE_NOT_FOUND");
      const data = {};
      if (heroTitle !== undefined || heroDescription !== undefined) {
        const leaves = richTextLeaves(working.hero?.richText);
        const title = heroTitle ?? leaves[0];
        if (!title) throw new SiteOpsError("Page hero has no title to preserve; provide heroTitle", "NEEDS_INPUT");
        const description = heroDescription ?? leaves.slice(1).join(" ");
        data.hero = { ...(working.hero || {}), type: working.hero?.type || "lowImpact", richText: heroRichText(title, description || ""), links: working.hero?.links || [] };
      }
      if (contentText !== undefined) {
        const layout = Array.isArray(working.layout) ? structuredClone(working.layout) : [];
        const blockIndex = layout.findIndex((block) => block?.blockType === "content");
        if (blockIndex < 0) throw new SiteOpsError(`Page ${slug} has no content block to update`, "TEMPLATE_CAPABILITY_MISSING");
        const block = layout[blockIndex];
        const columns = Array.isArray(block.columns) && block.columns.length ? block.columns : [{ size: "full", richText: null }];
        columns[0] = { ...columns[0], richText: paragraphsRichText(contentText) };
        layout[blockIndex] = { ...block, columns };
        data.layout = layout;
      }
      if (!Object.keys(data).length) throw new SiteOpsError("update_page_draft requires at least one field to change", "INVALID_INPUT");
      const doc = await cms.updateDraft({ collection: "pages", id: working.id, data });
      const ref = { kind: "collection", collection: "pages", id: String(doc.id), slug };
      if (!state.draftRefs.some((item) => item.kind === ref.kind && item.id === ref.id)) state.draftRefs.push(ref);
      emitDraft(ref);
      return { updated: ref, status: "draft" };
    }),
    make("update_contact_draft", async ({ phone, email, address }) => {
      refuseUntraced({ phone, email, address });
      const data = {};
      if (phone !== undefined) data.contactPhone = phone;
      if (email !== undefined) data.contactEmail = email;
      if (address !== undefined) data.contactAddress = address;
      if (!Object.keys(data).length) throw new SiteOpsError("update_contact_draft requires at least one field to change", "INVALID_INPUT");
      await cms.updateGlobalDraft({ slug: "site-settings", data });
      const ref = { kind: "global", slug: "site-settings" };
      if (!state.draftRefs.some((item) => item.kind === "global" && item.slug === ref.slug)) state.draftRefs.push(ref);
      emitDraft(ref);
      return { updated: ref, status: "draft" };
    }),
    make("request_material", async ({ missing }) => {
      state.requestedMaterial = Array.isArray(missing) ? missing : [];
      return { status: "needs_material", missing: state.requestedMaterial, terminate: true };
    }),
    make("complete_task", async ({ summary }) => {
      state.completedSummary = summary;
      return { status: "awaiting_confirmation", draftRefs: state.draftRefs, terminate: true };
    }),
  ];
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = [
  "You are the operations agent inside a customer's own website backend (SiteAtlas O-12).",
  "You carry out one bounded operations task against this site's Payload CMS using only the provided tools.",
  "Every change you make is a DRAFT. You cannot publish; the site owner confirms drafts before they go live.",
  "Customer facts (product names, prices, specifications, contact details, claims) may only come from the task material, the operator's instruction, or the site's existing content. If a needed fact is missing, call request_material — never invent it.",
  "Work in as few steps as possible: inspect first if you need existing content, then write the draft, then call complete_task.",
].join(" ");

export async function runSiteOpsTask({ task, cms, modelRuntime, audit = null, maxTurns = 8, maxToolCalls = 12 } = {}) {
  if (!task?.id || !task?.type || typeof task?.instruction !== "string") throw new SiteOpsError("An ops task with id, type and instruction is required", "INVALID_INPUT");
  if (!cms || typeof cms.findBySlug !== "function" || typeof cms.createDraft !== "function") throw new SiteOpsError("A site CMS port is required", "CONFIG_REQUIRED");
  const actor = task.requestedBy || "site-operator";
  const emit = (type, data = {}) => audit?.(opsAuditEvent({ actor, type, taskId: task.id, data }));

  // Pre-flight: required facts must have been provided. The agent is
  // not started at all when they are missing (§7.4 evidence red line).
  const missingFacts = computeMissingFacts({ type: task.type, material: task.material || {}, target: task.target || null });
  if (missingFacts.length) {
    emit(OPS_AUDIT_TYPES.needsMaterial, { missingFacts, stage: "preflight" });
    return Object.freeze({ taskId: task.id, status: "needs_material", missingFacts, draftRefs: Object.freeze([]), summary: null });
  }
  if (!modelRuntime?.model || typeof modelRuntime.streamFn !== "function") throw new SiteOpsError("A Pi model runtime is required to run an ops task", "CONFIG_REQUIRED");

  // Ground the trace corpus in the site's existing content for the
  // task's target, so carrying over existing copy stays traceable.
  const existingDocs = [];
  if ((task.type === "update_product" || task.type === "update_page") && task.target?.slug) {
    const collection = task.type === "update_product" ? "products" : "pages";
    const existing = await cms.findBySlug({ collection, slug: task.target.slug, draft: true });
    if (existing) existingDocs.push(existing);
  }
  if (task.type === "update_contact" && typeof cms.findGlobal === "function") {
    const global = await cms.findGlobal({ slug: "site-settings", draft: true });
    if (global) existingDocs.push(global);
  }
  const corpus = buildTraceCorpus({ material: task.material || {}, instruction: task.instruction, existingDocs });

  const state = { draftRefs: [], untraced: [], requestedMaterial: null, completedSummary: null };
  const tools = createSiteOpsTools({
    cms,
    task,
    corpus,
    state,
    emitDraft: (ref) => emit(OPS_AUDIT_TYPES.draftCreated, { ref }),
  });

  emit(OPS_AUDIT_TYPES.agentStarted, { type: task.type });
  let toolCallCount = 0;
  let turnCount = 0;
  let finishRequested = false;
  const agent = new Agent({
    streamFn: modelRuntime.streamFn,
    initialState: { model: modelRuntime.model, systemPrompt: SYSTEM_PROMPT, tools },
    toolExecution: "sequential",
    beforeToolCall: async ({ toolCall }) => {
      if (++toolCallCount > maxToolCalls) return { block: true, reason: "Ops agent tool-call budget exhausted", terminate: true };
      if (!tools.some((tool) => tool.name === toolCall.name)) return { block: true, reason: `Tool ${toolCall.name} is not available to the site ops agent`, terminate: true };
      emit(OPS_AUDIT_TYPES.toolRequested, { tool: toolCall.name });
      return undefined;
    },
    afterToolCall: async ({ toolCall, isError, result }) => {
      if (result?.terminate || result?.details?.terminate) finishRequested = true;
      emit(OPS_AUDIT_TYPES.toolCompleted, { tool: toolCall.name, isError: Boolean(isError) });
      return undefined;
    },
    finishTurn: () => {
      turnCount += 1;
      if (finishRequested || turnCount >= maxTurns) return { action: "end" };
      return undefined;
    },
  });
  const prompt = [
    `Task type: ${task.type}`,
    `Operator instruction: ${task.instruction}`,
    `Target: ${task.target ? JSON.stringify(task.target) : "none"}`,
    `Customer-provided material (the only fact source, besides existing site content): ${JSON.stringify(task.material || {})}`,
    "Produce the draft changes with the tools, then call complete_task. If a fact you need is not in the material, call request_material.",
  ].join("\n");
  await agent.prompt(prompt);

  if (state.requestedMaterial) {
    const missing = state.requestedMaterial.map((item) => ({ field: item.field, question: item.question }));
    emit(OPS_AUDIT_TYPES.needsMaterial, { missingFacts: missing, stage: "agent" });
    return Object.freeze({ taskId: task.id, status: "needs_material", missingFacts: missing, draftRefs: Object.freeze([...state.draftRefs]), summary: null });
  }
  if (state.draftRefs.length) {
    emit(OPS_AUDIT_TYPES.awaitingConfirmation, { draftRefs: state.draftRefs });
    return Object.freeze({ taskId: task.id, status: "awaiting_confirmation", missingFacts: Object.freeze([]), draftRefs: Object.freeze([...state.draftRefs]), summary: state.completedSummary });
  }
  emit(OPS_AUDIT_TYPES.failed, { code: "AGENT_NO_OUTPUT" });
  return Object.freeze({ taskId: task.id, status: "failed", missingFacts: Object.freeze([]), draftRefs: Object.freeze([]), summary: null, code: "AGENT_NO_OUTPUT" });
}
