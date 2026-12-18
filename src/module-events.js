// SiteAtlas cross-module event interfaces D-I2 / D-I3
// (docs/PRD-SITEATLAS.md §4.3).
//
//   D-I2  site.ready_for_publish — delivery core -> ops module.
//         A reviewed candidate is packaged and may go live (S4).
//         Carries project/org identity, the version hash the publish
//         must bind to, and the evidence refs the candidate rests on,
//         so the ops side can trace "which version is running" back
//         to S3 without guessing.
//   D-I3  site.assets_for_geo — ops module -> GEO module.
//         After go-live (and on later incremental updates) the site
//         domain plus its published pages/products/keywords flow back
//         to GEO as owned-source registration input (G-14). GEO only
//         ever registers what this event lists; it never crawls.
//
// This module is the typed contract + transport seam only: schema
// validation (fail closed), an in-process subscriber bus, and an
// outbox (in-memory or append-only JSONL) so a publish is recorded
// before subscribers run and can be replayed after a restart.
// Wiring into console/server.mjs is deliberately NOT done here; the
// console decides when a generation/publish emits which event.
//
// Delivery semantics:
//   - publish() validates, appends to the outbox, then dispatches to
//     subscribers in registration order. A throwing subscriber does
//     not lose the event (it is already in the outbox) and does not
//     block later subscribers; its failure is reported in the
//     returned deliveries list. Nothing is silently swallowed.
//   - Idempotency: every event carries an idempotencyKey (caller
//     supplied or derived deterministically from type+identity).
//     Re-publishing the same key with the same payload returns the
//     recorded event with duplicate:true and does NOT re-dispatch.
//     Reusing the key with a different payload is a conflict error.
//   - Payloads must never carry secrets: secret-shaped keys are
//     rejected recursively before anything is persisted.

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { PolicyError } from "./core.js";

export const SITE_READY_FOR_PUBLISH = "site.ready_for_publish";
export const SITE_ASSETS_FOR_GEO = "site.assets_for_geo";
export const MODULE_EVENT_TYPES = Object.freeze([SITE_READY_FOR_PUBLISH, SITE_ASSETS_FOR_GEO]);
export const MODULE_EVENT_SCHEMA_VERSION = 1;

export class ModuleEventError extends PolicyError {
  constructor(message, code = "EVENT_INVALID", issues = []) {
    super(message, code);
    this.issues = issues;
  }
}

// Declarative schema descriptors: documentation + introspection for
// consumers. The validators below are the enforcement; keep both in
// sync (test/module-events.test.js asserts every required field here
// is actually enforced).
export const EVENT_SCHEMAS = Object.freeze({
  [SITE_READY_FOR_PUBLISH]: Object.freeze({
    prd: "D-I2",
    from: "delivery-core",
    to: "ops",
    description: "Reviewed candidate packaged; site may go live (S4). Publish must bind to versionHash.",
    required: Object.freeze(["projectId", "orgId", "versionHash", "evidenceRefs"]),
    optional: Object.freeze([
      "siteSlug", "domain", "previewUrl", "candidateId", "buildIdentity",
      "components", "pages", "locale", "visualReview", "actor",
    ]),
  }),
  [SITE_ASSETS_FOR_GEO]: Object.freeze({
    prd: "D-I3",
    from: "ops",
    to: "geo",
    description: "Published site assets returned to GEO for owned-source registration (G-14).",
    required: Object.freeze(["projectId", "orgId", "pages"]),
    requiredOneOf: Object.freeze([["siteUrl", "domain"]]),
    optional: Object.freeze([
      "siteUrl", "domain", "versionHash", "geoBrandId", "products",
      "keywords", "locale", "publishedAt", "actor",
    ]),
  }),
});

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const VERSION_HASH = /^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/;
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const LOCALE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;
const SECRET_KEY = /(password|passwd|secret|token|api[-_]?key|authorization|credential|private[-_]?key)/i;

const LIMITS = Object.freeze({
  evidenceRefs: 1000,
  components: 200,
  pages: 500, // G-14: <=500 owned articles per brand
  products: 500,
  keywords: 200,
  keywordsPerItem: 50,
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function findSecretKeys(value, trail, issues) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findSecretKeys(item, `${trail}[${index}]`, issues));
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) issues.push(`${trail}.${key}: secret-shaped keys must not ride module events`);
      findSecretKeys(child, `${trail}.${key}`, issues);
    }
  }
}

class Validator {
  constructor(type, payload) {
    this.type = type;
    this.payload = payload;
    this.issues = [];
    this.schema = EVENT_SCHEMAS[type];
  }

  issue(message) {
    this.issues.push(message);
  }

  unknownFields() {
    const allowed = new Set([...this.schema.required, ...this.schema.optional]);
    for (const key of Object.keys(this.payload)) {
      if (!allowed.has(key)) this.issue(`${key}: unknown field for ${this.type}`);
    }
  }

  string(field, { required = false, max = 500, pattern = null } = {}) {
    const value = this.payload[field];
    if (value === undefined || value === null || value === "") {
      if (required) this.issue(`${field}: required`);
      return undefined;
    }
    if (typeof value !== "string") {
      this.issue(`${field}: must be a string`);
      return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      if (required) this.issue(`${field}: required`);
      return undefined;
    }
    if (trimmed.length > max) this.issue(`${field}: exceeds ${max} chars`);
    if (pattern && !pattern.test(trimmed)) this.issue(`${field}: malformed value ${JSON.stringify(trimmed.slice(0, 80))}`);
    return trimmed;
  }

  id(field, opts = {}) {
    return this.string(field, { max: 128, pattern: ID, ...opts });
  }

  locale() {
    const value = this.string("locale", { max: 16, pattern: LOCALE });
    return value || "zh-CN"; // generated sites default to Chinese (user rule 2026-12-18)
  }

  domain() {
    const value = this.string("domain", { max: 253 });
    if (!value) return undefined;
    const host = value.toLowerCase();
    if (!HOSTNAME.test(host)) this.issue(`domain: not a valid hostname ${JSON.stringify(value.slice(0, 80))}`);
    return host;
  }

  httpUrl(field, { required = false } = {}) {
    const value = this.string(field, { required, max: 2048 });
    if (!value) return undefined;
    let url;
    try {
      url = new URL(value);
    } catch {
      this.issue(`${field}: not a valid URL`);
      return undefined;
    }
    if (!["http:", "https:"].includes(url.protocol)) this.issue(`${field}: only http/https URLs allowed`);
    if (url.username || url.password) this.issue(`${field}: URLs with credentials are not allowed`);
    return value;
  }

  stringArray(field, { required = false, maxItems, maxItem = 500 } = {}) {
    const value = this.payload[field];
    if (value === undefined || value === null) {
      if (required) this.issue(`${field}: required`);
      return undefined;
    }
    if (!Array.isArray(value)) {
      this.issue(`${field}: must be an array`);
      return undefined;
    }
    if (required && value.length === 0) this.issue(`${field}: must not be empty`);
    if (maxItems && value.length > maxItems) this.issue(`${field}: exceeds ${maxItems} items`);
    const out = [];
    value.forEach((item, index) => {
      if (typeof item !== "string" || !item.trim()) {
        this.issue(`${field}[${index}]: must be a non-empty string`);
      } else if (item.trim().length > maxItem) {
        this.issue(`${field}[${index}]: exceeds ${maxItem} chars`);
      } else {
        out.push(item.trim());
      }
    });
    return out;
  }

  keywords(field, owner) {
    const raw = owner[field];
    if (raw === undefined || raw === null) return undefined;
    if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string" || !item.trim())) {
      this.issue(`${field}: must be an array of non-empty strings`);
      return undefined;
    }
    if (raw.length > LIMITS.keywordsPerItem) this.issue(`${field}: exceeds ${LIMITS.keywordsPerItem} keywords`);
    return [...new Set(raw.map((item) => item.trim().slice(0, 100)))];
  }

  finish(normalized) {
    if (this.issues.length) {
      throw new ModuleEventError(
        `Invalid ${this.type} payload: ${this.issues.join("; ")}`,
        "EVENT_INVALID",
        [...this.issues],
      );
    }
    // Drop undefined so envelopes serialize cleanly.
    return Object.fromEntries(Object.entries(normalized).filter(([, v]) => v !== undefined));
  }
}

function validateReadyForPublish(payload) {
  const v = new Validator(SITE_READY_FOR_PUBLISH, payload);
  v.unknownFields();

  const buildIdentityRaw = payload.buildIdentity;
  let buildIdentity;
  if (buildIdentityRaw !== undefined && buildIdentityRaw !== null) {
    if (!isPlainObject(buildIdentityRaw)) {
      v.issue("buildIdentity: must be an object {patchId, commit, lockHash}");
    } else {
      buildIdentity = {};
      for (const key of Object.keys(buildIdentityRaw)) {
        if (!["patchId", "commit", "lockHash"].includes(key)) v.issue(`buildIdentity.${key}: unknown field`);
      }
      for (const key of ["patchId", "commit", "lockHash"]) {
        const value = buildIdentityRaw[key];
        if (value === undefined || value === null || value === "") continue;
        if (typeof value !== "string" || value.trim().length > 128) v.issue(`buildIdentity.${key}: must be a string <=128 chars`);
        else buildIdentity[key] = value.trim();
      }
      if (Object.keys(buildIdentity).length === 0) buildIdentity = undefined;
    }
  }

  let components;
  if (payload.components !== undefined && payload.components !== null) {
    if (!Array.isArray(payload.components)) {
      v.issue("components: must be an array of {id, commit?}");
    } else {
      if (payload.components.length > LIMITS.components) v.issue(`components: exceeds ${LIMITS.components} items`);
      components = [];
      payload.components.forEach((item, index) => {
        if (!isPlainObject(item) || typeof item.id !== "string" || !ID.test(item.id.trim())) {
          v.issue(`components[${index}]: requires a valid component id`);
          return;
        }
        const entry = { id: item.id.trim() };
        if (item.commit !== undefined && item.commit !== null && item.commit !== "") {
          if (typeof item.commit !== "string" || !/^[0-9a-f]{7,64}$/i.test(item.commit.trim())) {
            v.issue(`components[${index}].commit: must be a hex commit/version`);
          } else entry.commit = item.commit.trim();
        }
        components.push(entry);
      });
    }
  }

  let pages;
  if (payload.pages !== undefined && payload.pages !== null) {
    pages = v.stringArray("pages", { maxItems: LIMITS.pages, maxItem: 512 });
    if (pages) {
      for (const page of pages) {
        if (!page.startsWith("/") && !/^https?:\/\//.test(page)) v.issue(`pages: ${JSON.stringify(page.slice(0, 80))} must be a path or http(s) URL`);
      }
      pages = [...new Set(pages)];
    }
  }

  let visualReview;
  if (payload.visualReview !== undefined && payload.visualReview !== null) {
    const raw = payload.visualReview;
    if (!isPlainObject(raw)) {
      v.issue("visualReview: must be an object {overall, trust, deliverable}");
    } else {
      visualReview = {};
      for (const key of ["overall", "trust"]) {
        if (raw[key] === undefined) continue;
        if (!Number.isFinite(raw[key]) || raw[key] < 0 || raw[key] > 10) v.issue(`visualReview.${key}: must be a number 0..10`);
        else visualReview[key] = raw[key];
      }
      if (raw.deliverable !== undefined) {
        if (typeof raw.deliverable !== "boolean") v.issue("visualReview.deliverable: must be a boolean");
        else visualReview.deliverable = raw.deliverable;
      }
      // A ready-for-publish event carrying a failed visual gate is a
      // contradiction: the gate is fail-closed, so refuse to emit.
      if (visualReview.deliverable === false) {
        v.issue("visualReview.deliverable: false — a site that failed the visual gate is not ready_for_publish");
      }
    }
  }

  return v.finish({
    projectId: v.id("projectId", { required: true }),
    orgId: v.id("orgId", { required: true }),
    versionHash: v.string("versionHash", { required: true, max: 128, pattern: VERSION_HASH }),
    evidenceRefs: v.stringArray("evidenceRefs", { required: true, maxItems: LIMITS.evidenceRefs, maxItem: 256 }),
    siteSlug: v.string("siteSlug", { max: 63, pattern: /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/ }),
    domain: v.domain(),
    previewUrl: v.httpUrl("previewUrl"),
    candidateId: v.id("candidateId"),
    buildIdentity,
    components,
    pages,
    locale: v.locale(),
    visualReview,
    actor: v.string("actor", { max: 128 }),
  });
}

function validateAssetsForGeo(payload) {
  const v = new Validator(SITE_ASSETS_FOR_GEO, payload);
  v.unknownFields();

  const siteUrl = v.httpUrl("siteUrl");
  const domain = v.domain();
  if (!payload.siteUrl && !payload.domain) {
    v.issue("siteUrl/domain: one of siteUrl or domain is required (GEO owned-source registration needs the site identity)");
  }

  let pages;
  if (!Array.isArray(payload.pages)) {
    v.issue("pages: required array of {path|url, title?, keywords?}");
  } else {
    if (payload.pages.length === 0) v.issue("pages: must not be empty");
    if (payload.pages.length > LIMITS.pages) v.issue(`pages: exceeds ${LIMITS.pages} items (G-14 per-brand cap)`);
    pages = [];
    const seen = new Set();
    payload.pages.forEach((item, index) => {
      if (!isPlainObject(item)) {
        v.issue(`pages[${index}]: must be an object {path|url, title?, keywords?}`);
        return;
      }
      for (const key of Object.keys(item)) {
        if (!["path", "url", "title", "keywords"].includes(key)) v.issue(`pages[${index}].${key}: unknown field`);
      }
      const entry = {};
      if (typeof item.path === "string" && item.path.trim()) {
        const pagePath = item.path.trim();
        if (!pagePath.startsWith("/") || pagePath.includes("..") || /\s/.test(pagePath)) {
          v.issue(`pages[${index}].path: must be an absolute site path`);
        } else entry.path = pagePath.slice(0, 512);
      }
      if (typeof item.url === "string" && item.url.trim()) {
        let url;
        try { url = new URL(item.url.trim()); } catch { url = null; }
        if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
          v.issue(`pages[${index}].url: must be an http/https URL without credentials`);
        } else entry.url = item.url.trim().slice(0, 2048);
      }
      if (!entry.path && !entry.url) v.issue(`pages[${index}]: path or url is required`);
      if (item.title !== undefined && item.title !== null && item.title !== "") {
        if (typeof item.title !== "string") v.issue(`pages[${index}].title: must be a string`);
        else entry.title = item.title.trim().slice(0, 300);
      }
      const keywords = v.keywords(`pages[${index}].keywords`, { [`pages[${index}].keywords`]: item.keywords });
      if (keywords) entry.keywords = keywords;
      const identity = entry.url || entry.path;
      if (identity) {
        if (seen.has(identity)) v.issue(`pages[${index}]: duplicate page ${identity} (GEO registration dedupes by normalized URL)`);
        seen.add(identity);
      }
      pages.push(entry);
    });
  }

  let products;
  if (payload.products !== undefined && payload.products !== null) {
    if (!Array.isArray(payload.products)) {
      v.issue("products: must be an array of {id?, name, path?|url?, keywords?}");
    } else {
      if (payload.products.length > LIMITS.products) v.issue(`products: exceeds ${LIMITS.products} items`);
      products = [];
      payload.products.forEach((item, index) => {
        if (!isPlainObject(item) || typeof item.name !== "string" || !item.name.trim()) {
          v.issue(`products[${index}]: requires a non-empty name`);
          return;
        }
        for (const key of Object.keys(item)) {
          if (!["id", "name", "path", "url", "keywords"].includes(key)) v.issue(`products[${index}].${key}: unknown field`);
        }
        const entry = { name: item.name.trim().slice(0, 200) };
        if (item.id !== undefined && item.id !== null && item.id !== "") {
          if (typeof item.id !== "string" || !ID.test(item.id.trim())) v.issue(`products[${index}].id: malformed`);
          else entry.id = item.id.trim();
        }
        if (typeof item.path === "string" && item.path.trim()) {
          if (!item.path.trim().startsWith("/")) v.issue(`products[${index}].path: must be an absolute site path`);
          else entry.path = item.path.trim().slice(0, 512);
        }
        if (typeof item.url === "string" && item.url.trim()) {
          let url;
          try { url = new URL(item.url.trim()); } catch { url = null; }
          if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
            v.issue(`products[${index}].url: must be an http/https URL without credentials`);
          } else entry.url = item.url.trim().slice(0, 2048);
        }
        const keywords = v.keywords(`products[${index}].keywords`, { [`products[${index}].keywords`]: item.keywords });
        if (keywords) entry.keywords = keywords;
        products.push(entry);
      });
    }
  }

  let publishedAt;
  if (payload.publishedAt !== undefined && payload.publishedAt !== null && payload.publishedAt !== "") {
    const when = new Date(payload.publishedAt);
    if (Number.isNaN(when.getTime())) v.issue("publishedAt: must be an ISO timestamp");
    else publishedAt = when.toISOString();
  }

  const keywords = v.stringArray("keywords", { maxItems: LIMITS.keywords, maxItem: 100 });

  return v.finish({
    projectId: v.id("projectId", { required: true }),
    orgId: v.id("orgId", { required: true }),
    siteUrl,
    domain,
    versionHash: v.string("versionHash", { max: 128, pattern: VERSION_HASH }),
    geoBrandId: v.id("geoBrandId"),
    pages,
    products,
    keywords: keywords ? [...new Set(keywords)] : undefined,
    locale: v.locale(),
    publishedAt,
    actor: v.string("actor", { max: 128 }),
  });
}

const VALIDATORS = {
  [SITE_READY_FOR_PUBLISH]: validateReadyForPublish,
  [SITE_ASSETS_FOR_GEO]: validateAssetsForGeo,
};

/** Validate + normalize a payload for a known event type. Throws ModuleEventError. */
export function validateEventPayload(type, payload) {
  if (!MODULE_EVENT_TYPES.includes(type)) {
    throw new ModuleEventError(`Unknown module event type: ${type}`, "EVENT_UNKNOWN_TYPE");
  }
  if (!isPlainObject(payload)) {
    throw new ModuleEventError(`Invalid ${type} payload: payload must be an object`, "EVENT_INVALID", ["payload: must be an object"]);
  }
  const secretIssues = [];
  findSecretKeys(payload, "payload", secretIssues);
  if (secretIssues.length) {
    throw new ModuleEventError(`Invalid ${type} payload: ${secretIssues.join("; ")}`, "EVENT_INVALID", secretIssues);
  }
  return VALIDATORS[type](clone(payload));
}

function payloadDigest(payload) {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function defaultIdempotencyKey(type, payload) {
  if (type === SITE_READY_FOR_PUBLISH) {
    return `${type}:${payload.projectId}:${payload.versionHash}`;
  }
  return `${type}:${payload.projectId}:${payload.versionHash || payloadDigest(payload).slice(0, 32)}`;
}

/**
 * Build a validated, frozen event envelope without dispatching it.
 * Envelope: {id, type, schemaVersion, occurredAt, source,
 *            idempotencyKey, payload}
 */
export function createModuleEvent(type, payload, { id, occurredAt, source, idempotencyKey } = {}) {
  const normalized = validateEventPayload(type, payload);
  const when = occurredAt ? new Date(occurredAt) : new Date();
  if (Number.isNaN(when.getTime())) {
    throw new ModuleEventError("occurredAt must be an ISO timestamp", "EVENT_INVALID", ["occurredAt: invalid"]);
  }
  const key = idempotencyKey === undefined || idempotencyKey === null || idempotencyKey === ""
    ? defaultIdempotencyKey(type, normalized)
    : String(idempotencyKey).trim();
  if (!key || key.length > 256) {
    throw new ModuleEventError("idempotencyKey must be 1..256 chars", "EVENT_INVALID", ["idempotencyKey: invalid"]);
  }
  return deepFreeze({
    id: id && String(id).trim() ? String(id).trim() : `evt_${crypto.randomUUID().replaceAll("-", "")}`,
    type,
    schemaVersion: MODULE_EVENT_SCHEMA_VERSION,
    occurredAt: when.toISOString(),
    source: source ? String(source).slice(0, 128) : EVENT_SCHEMAS[type].from,
    idempotencyKey: key,
    payload: normalized,
  });
}

/** Validate a full envelope (e.g. read back from a JSONL outbox). */
export function validateModuleEvent(event) {
  if (!isPlainObject(event)) throw new ModuleEventError("Event envelope must be an object", "EVENT_INVALID");
  if (!MODULE_EVENT_TYPES.includes(event.type)) {
    throw new ModuleEventError(`Unknown module event type: ${event.type}`, "EVENT_UNKNOWN_TYPE");
  }
  if (event.schemaVersion !== MODULE_EVENT_SCHEMA_VERSION) {
    throw new ModuleEventError(
      `Unsupported ${event.type} schemaVersion: ${event.schemaVersion} (this build speaks ${MODULE_EVENT_SCHEMA_VERSION})`,
      "EVENT_SCHEMA_VERSION",
    );
  }
  if (typeof event.id !== "string" || !event.id.trim()) throw new ModuleEventError("Event id is required", "EVENT_INVALID");
  if (typeof event.idempotencyKey !== "string" || !event.idempotencyKey.trim()) {
    throw new ModuleEventError("Event idempotencyKey is required", "EVENT_INVALID");
  }
  if (Number.isNaN(new Date(event.occurredAt).getTime())) {
    throw new ModuleEventError("Event occurredAt must be an ISO timestamp", "EVENT_INVALID");
  }
  validateEventPayload(event.type, event.payload);
  return event;
}

// ---------------------------------------------------------------- outbox

/** In-memory outbox (tests, ephemeral processes). Same async shape as JSONL. */
export function createMemoryOutbox(initial = []) {
  const events = [];
  for (const event of initial) {
    validateModuleEvent(event);
    events.push(deepFreeze(clone(event)));
  }
  return {
    kind: "memory",
    async append(event) {
      validateModuleEvent(event);
      events.push(deepFreeze(clone(event)));
      return event;
    },
    async list() {
      return [...events];
    },
  };
}

/**
 * Append-only JSONL outbox file (one envelope per line, 0600).
 * Reads fail loud on a corrupt line — a torn outbox must surface,
 * never silently drop events. Appends are serialized in-process;
 * cross-process writers must use separate files or their own lock.
 */
export function createJsonlOutbox(filePath) {
  if (!filePath || typeof filePath !== "string") {
    throw new ModuleEventError("JSONL outbox requires a file path", "EVENT_INVALID");
  }
  const resolved = path.resolve(filePath);
  let chain = Promise.resolve();
  return {
    kind: "jsonl",
    filePath: resolved,
    append(event) {
      validateModuleEvent(event);
      const line = `${JSON.stringify(event)}\n`;
      chain = chain.then(async () => {
        await fsp.mkdir(path.dirname(resolved), { recursive: true });
        await fsp.appendFile(resolved, line, { encoding: "utf8", mode: 0o600 });
        await fsp.chmod(resolved, 0o600).catch(() => {});
      });
      return chain.then(() => event);
    },
    async list() {
      await chain;
      let text;
      try {
        text = await fsp.readFile(resolved, "utf8");
      } catch (error) {
        if (error.code === "ENOENT") return [];
        throw error;
      }
      const events = [];
      text.split("\n").forEach((line, index) => {
        if (!line.trim()) return;
        let parsed;
        try {
          parsed = JSON.parse(line);
        } catch {
          throw new ModuleEventError(`Outbox ${resolved} line ${index + 1} is not valid JSON`, "EVENT_OUTBOX_CORRUPT");
        }
        try {
          validateModuleEvent(parsed);
        } catch (error) {
          throw new ModuleEventError(`Outbox ${resolved} line ${index + 1}: ${error.message}`, "EVENT_OUTBOX_CORRUPT");
        }
        events.push(deepFreeze(parsed));
      });
      return events;
    },
  };
}

// ------------------------------------------------------------------- bus

export class ModuleEventBus {
  constructor({ outbox = createMemoryOutbox(), now = () => new Date(), idFactory } = {}) {
    if (!outbox || typeof outbox.append !== "function" || typeof outbox.list !== "function") {
      throw new ModuleEventError("ModuleEventBus requires an outbox with append()/list()", "EVENT_INVALID");
    }
    this.outbox = outbox;
    this.now = now;
    this.idFactory = idFactory;
    this.subscribers = []; // {type, name, handler}
    this.byIdempotencyKey = new Map();
    this.loaded = null;
  }

  /** Register a handler for one event type, or "*" for all. Returns unsubscribe(). */
  subscribe(type, handler, { name } = {}) {
    if (type !== "*" && !MODULE_EVENT_TYPES.includes(type)) {
      throw new ModuleEventError(`Cannot subscribe to unknown module event type: ${type}`, "EVENT_UNKNOWN_TYPE");
    }
    if (typeof handler !== "function") throw new ModuleEventError("Subscriber handler must be a function", "EVENT_INVALID");
    const entry = { type, name: name ? String(name).slice(0, 128) : handler.name || "anonymous", handler };
    this.subscribers.push(entry);
    return () => {
      this.subscribers = this.subscribers.filter((item) => item !== entry);
    };
  }

  on(type, handler, options) {
    return this.subscribe(type, handler, options);
  }

  async ensureLoaded() {
    if (!this.loaded) {
      this.loaded = (async () => {
        for (const event of await this.outbox.list()) {
          if (!this.byIdempotencyKey.has(event.idempotencyKey)) {
            this.byIdempotencyKey.set(event.idempotencyKey, event);
          }
        }
      })();
    }
    return this.loaded;
  }

  /** Events recorded in the outbox (optionally filtered by type). */
  async history(type) {
    await this.ensureLoaded();
    const events = await this.outbox.list();
    return type ? events.filter((event) => event.type === type) : events;
  }

  /**
   * Validate, persist to the outbox, then dispatch.
   * Returns {event, duplicate, deliveries:[{subscriber, status, error?}]}.
   * Subscriber failures are reported, never thrown and never hidden;
   * the event stays in the outbox for replay.
   */
  async publish(type, payload, options = {}) {
    await this.ensureLoaded();
    const event = createModuleEvent(type, payload, {
      ...options,
      occurredAt: options.occurredAt || this.now(),
      id: options.id || (this.idFactory ? this.idFactory() : undefined),
    });

    const existing = this.byIdempotencyKey.get(event.idempotencyKey);
    if (existing) {
      if (existing.type !== event.type || payloadDigest(existing.payload) !== payloadDigest(event.payload)) {
        throw new ModuleEventError(
          `Idempotency key ${event.idempotencyKey} was reused with a different payload`,
          "IDEMPOTENCY_CONFLICT",
        );
      }
      return { event: existing, duplicate: true, deliveries: [] };
    }

    await this.outbox.append(event);
    this.byIdempotencyKey.set(event.idempotencyKey, event);

    const deliveries = [];
    for (const subscriber of this.subscribers) {
      if (subscriber.type !== "*" && subscriber.type !== type) continue;
      try {
        await subscriber.handler(event);
        deliveries.push({ subscriber: subscriber.name, status: "delivered" });
      } catch (error) {
        deliveries.push({
          subscriber: subscriber.name,
          status: "failed",
          error: String(error?.message || error).slice(0, 500),
        });
      }
    }
    return { event, duplicate: false, deliveries };
  }

  /** D-I2 convenience publisher. */
  publishSiteReadyForPublish(payload, options) {
    return this.publish(SITE_READY_FOR_PUBLISH, payload, options);
  }

  /** D-I3 convenience publisher. */
  publishSiteAssetsForGeo(payload, options) {
    return this.publish(SITE_ASSETS_FOR_GEO, payload, options);
  }

  /**
   * Re-dispatch recorded events to current subscribers (restart
   * recovery). Does not re-append. Returns per-event deliveries.
   */
  async replay({ type } = {}) {
    const events = await this.history(type);
    const results = [];
    for (const event of events) {
      const deliveries = [];
      for (const subscriber of this.subscribers) {
        if (subscriber.type !== "*" && subscriber.type !== event.type) continue;
        try {
          await subscriber.handler(event);
          deliveries.push({ subscriber: subscriber.name, status: "delivered" });
        } catch (error) {
          deliveries.push({ subscriber: subscriber.name, status: "failed", error: String(error?.message || error).slice(0, 500) });
        }
      }
      results.push({ event, deliveries });
    }
    return results;
  }
}

export function createModuleEventBus(options) {
  return new ModuleEventBus(options);
}

// Sync existence probe for wiring code that wants to know whether an
// outbox file is already present without opening it.
export function jsonlOutboxExists(filePath) {
  return Boolean(filePath) && fs.existsSync(path.resolve(filePath));
}
