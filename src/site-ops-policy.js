// Site operations policy — PRD-SITEATLAS §7.4 / O-12.
//
// This module is the canonical, environment-agnostic policy for the
// customer-site operations agent (the agent that ships inside every
// delivered Payload site). It is deliberately self-contained (no
// delivery-core imports): the delivery binding copies this file and
// src/site-ops-agent.js verbatim into the delivered website tree, the
// same way ci copies src/core.js into the website for seed scripts.
//
// What lives here:
//   - the operations task types and their state machine;
//   - the evidence red line as code: a value may only be written to
//     the CMS when it is traceable to the task's customer-provided
//     material, the operator's instruction text, or the site's
//     existing content (D-R1 / §7.4 运营纪律);
//   - the missing-fact computation that ends a task in
//     "needs_material" instead of inventing facts;
//   - the P-6 audit event shape ({id, actor, type, data, at}).

import crypto from "node:crypto";

export class SiteOpsError extends Error {
  constructor(message, code = "SITEOPS_ERROR") {
    super(message);
    this.name = "SiteOpsError";
    this.code = code;
  }
}

export const OPS_TASK_TYPES = Object.freeze(["add_product", "update_product", "update_page", "update_contact"]);

export const OPS_TASK_STATUSES = Object.freeze([
  "received", "running", "awaiting_confirmation", "needs_material", "published", "rejected", "failed",
]);

const TRANSITIONS = Object.freeze({
  received: Object.freeze(["running", "needs_material", "failed"]),
  running: Object.freeze(["awaiting_confirmation", "needs_material", "failed"]),
  awaiting_confirmation: Object.freeze(["published", "rejected"]),
  needs_material: Object.freeze(["running"]),
  published: Object.freeze([]),
  rejected: Object.freeze([]),
  failed: Object.freeze([]),
});

export function assertTaskTransition(from, to) {
  if (!OPS_TASK_STATUSES.includes(from) || !OPS_TASK_STATUSES.includes(to)) {
    throw new SiteOpsError(`Unknown ops task status: ${from} -> ${to}`, "INVALID_INPUT");
  }
  if (from === to) return true;
  if (!TRANSITIONS[from].includes(to)) {
    throw new SiteOpsError(`Ops task cannot move from ${from} to ${to}`, "STATE_CONFLICT");
  }
  return true;
}

// ---------------------------------------------------------------------------
// Fact tracing (the evidence red line)
// ---------------------------------------------------------------------------

function isScalar(value) {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function collectScalars(value, out) {
  if (isScalar(value)) {
    if (value !== null && value !== "") out.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectScalars(item, out);
    return;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value)) collectScalars(item, out);
  }
}

// Rich-text documents (Payload lexical JSON) carry their copy in text
// leaves; flatten them so existing page copy counts as a trace source.
function collectRichText(value, out) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectRichText(item, out);
    return;
  }
  if (value.type === "text" && typeof value.text === "string") out.push(value.text);
  for (const item of Object.values(value)) collectRichText(item, out);
}

// Build the trace corpus for one task: every scalar the customer
// provided (material), the operator's instruction text, and the site's
// existing content for the collections the task may touch.
export function buildTraceCorpus({ material = {}, instruction = "", existingDocs = [] } = {}) {
  const scalars = [];
  collectScalars(material, scalars);
  const texts = [];
  collectScalars(material, texts);
  if (instruction) texts.push(String(instruction));
  for (const doc of existingDocs) {
    collectScalars(doc, scalars);
    collectScalars(doc, texts);
    collectRichText(doc, texts);
  }
  return Object.freeze({
    scalars: new Set(scalars.map((value) => value.trim()).filter(Boolean)),
    texts: Object.freeze(texts.filter((value) => typeof value === "string" && value.trim())),
  });
}

function numberTokens(text) {
  return String(text).match(/\d+(?:\.\d+)?/g) || [];
}

// A value is traceable when it appears, verbatim, in the corpus:
// numbers must match a provided scalar or a numeric token of a
// provided text; strings must equal a provided scalar or appear as a
// substring of a provided text (instruction / copy / existing copy).
export function isTraced(value, corpus) {
  if (value === null || value === undefined || value === "") return false;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return false;
    const needle = String(value);
    if (corpus.scalars.has(needle)) return true;
    return corpus.texts.some((text) => numberTokens(text).includes(needle));
  }
  const needle = String(value).trim();
  if (!needle) return false;
  if (corpus.scalars.has(needle)) return true;
  return corpus.texts.some((text) => text.includes(needle));
}

// Check a proposed field set against the corpus. Returns the list of
// fields whose values cannot be traced — the caller must not write
// any of the set when this list is non-empty.
export function untracedFields(fields, corpus) {
  const missing = [];
  for (const [field, value] of Object.entries(fields || {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.some((item) => !isTraced(item, corpus))) missing.push(field);
      continue;
    }
    if (!isTraced(value, corpus)) missing.push(field);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Missing facts (pre-flight)
// ---------------------------------------------------------------------------

const MATERIAL_QUESTIONS = Object.freeze({
  name: "请提供这款产品的名称（以您提供的资料为准）。",
  target: "请指明要修改的目标（页面或产品的 slug）。",
  change: "请提供要变更的内容（新文案或新的产品信息），内容需来自您的资料。",
  contact: "请提供新的联系方式（电话、邮箱或地址）。",
});

// Deterministic pre-flight: facts that must be present before the
// agent is even started. Required facts come from the task material
// (explicit fields) — the instruction alone does not satisfy them,
// because extraction from prose is the agent's job, not a fact source
// of record. Returns [{field, question}].
export function computeMissingFacts({ type, material = {}, target = null } = {}) {
  if (!OPS_TASK_TYPES.includes(type)) throw new SiteOpsError(`Unknown ops task type: ${type}`, "INVALID_INPUT");
  const missing = [];
  const has = (field) => typeof material[field] === "string" ? material[field].trim().length > 0 : material[field] !== undefined && material[field] !== null && material[field] !== "";
  if (type === "add_product") {
    if (!has("name")) missing.push({ field: "name", question: MATERIAL_QUESTIONS.name });
  }
  if (type === "update_product" || type === "update_page") {
    if (!target?.slug || typeof target.slug !== "string" || !target.slug.trim()) {
      missing.push({ field: "target", question: MATERIAL_QUESTIONS.target });
    }
    const changeFields = ["name", "summary", "features", "price", "heroTitle", "heroDescription", "contentText"];
    if (!changeFields.some(has)) missing.push({ field: "change", question: MATERIAL_QUESTIONS.change });
  }
  if (type === "update_contact") {
    if (!["phone", "email", "address"].some(has)) {
      missing.push({ field: "contact", question: MATERIAL_QUESTIONS.contact });
    }
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Audit events (P-6 shape, same as core.js event() / ops-store)
// ---------------------------------------------------------------------------

export function opsAuditEvent({ actor, type, taskId = null, data = {} } = {}) {
  if (!actor || typeof actor !== "string") throw new SiteOpsError("Audit actor is required", "INVALID_INPUT");
  if (!type || typeof type !== "string") throw new SiteOpsError("Audit event type is required", "INVALID_INPUT");
  return Object.freeze({
    id: `event_${crypto.randomUUID().replaceAll("-", "")}`,
    actor,
    type,
    data: Object.freeze({ ...(taskId ? { taskId } : {}), ...data }),
    at: new Date().toISOString(),
  });
}

export const OPS_AUDIT_TYPES = Object.freeze({
  taskReceived: "ops.task.received",
  agentStarted: "ops.agent.started",
  toolRequested: "ops.agent.tool.requested",
  toolCompleted: "ops.agent.tool.completed",
  draftCreated: "ops.draft.created",
  awaitingConfirmation: "ops.task.awaiting_confirmation",
  needsMaterial: "ops.task.needs_material",
  confirmed: "ops.task.confirmed",
  rejected: "ops.task.rejected",
  published: "ops.content.published",
  failed: "ops.task.failed",
});
