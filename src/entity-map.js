import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { PolicyError } from "./core.js";

// Entity mapping store — PRD-SITEATLAS decision P-2, Phase 1 minimal
// implementation (PRD §9). P-2 makes ONE mapping table the single source of
// truth aligning the three modules' primary entities:
//
//   customer organization (platform layer, the top-level entity)
//     <-> delivery project        (delivery core: a website delivery)
//     <-> GEO brand               (GEO module: upstream 独角兽 brand id)
//     <-> retrieval space         (retrieval module: CodeAtlas space id)
//
// Modules reference each other only through this mapping; none of them
// guesses another module's keys (P-2 decision 2). This module is new in
// Phase 1 and is not wired into any existing flow — it changes no existing
// behavior. Uniqueness is enforced in the store: one external id of a kind
// can belong to exactly one organization, so the mapping can never fork
// into two versions of the truth.

export const ENTITY_LINK_KINDS = Object.freeze(["project", "geo_brand", "retrieval_space"]);

const newOrgId = () => `org_${crypto.randomUUID().replaceAll("-", "")}`;

function requireText(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new PolicyError(`Entity map requires ${field}`, "INVALID_INPUT");
  return value.trim();
}

function requireKind(kind) {
  if (!ENTITY_LINK_KINDS.includes(kind)) throw new PolicyError(`Unknown entity link kind: ${kind}`, "INVALID_INPUT");
  return kind;
}

export class EntityMapStore {
  constructor(file) {
    if (typeof file !== "string" || !file.startsWith("/")) throw new PolicyError("Entity map SQLite path must be absolute", "INVALID_INPUT");
    this.db = new DatabaseSync(file);
    fs.chmodSync(file, 0o600);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS entity_links (
        kind TEXT NOT NULL,
        external_id TEXT NOT NULL,
        org_id TEXT NOT NULL REFERENCES organizations(id),
        label TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (kind, external_id)
      );
      CREATE INDEX IF NOT EXISTS entity_links_by_org ON entity_links (org_id, kind);`);
  }

  createOrganization({ id, name } = {}) {
    const org = Object.freeze({
      id: id === undefined ? newOrgId() : requireText(id, "organization id"),
      name: requireText(name, "organization name"),
      createdAt: new Date().toISOString(),
    });
    const clash = this.db.prepare("SELECT id FROM organizations WHERE id=?").get(org.id);
    if (clash) throw new PolicyError(`Organization already exists: ${org.id}`, "MAPPING_CONFLICT");
    this.db.prepare("INSERT INTO organizations (id, name, created_at) VALUES (?, ?, ?)").run(org.id, org.name, org.createdAt);
    return org;
  }

  #orgRow(orgId) {
    return this.db.prepare("SELECT id, name, created_at AS createdAt FROM organizations WHERE id=?").get(orgId);
  }

  #linksOf(orgId) {
    return this.db.prepare("SELECT kind, external_id AS externalId, label, created_at AS createdAt FROM entity_links WHERE org_id=? ORDER BY kind, external_id")
      .all(orgId).map((row) => Object.freeze(row));
  }

  getOrganization(orgId) {
    const org = this.#orgRow(requireText(orgId, "organization id"));
    if (!org) throw new PolicyError(`Organization not found: ${orgId}`, "RESOURCE_NOT_FOUND");
    return Object.freeze({ ...org, links: this.#linksOf(org.id) });
  }

  listOrganizations() {
    return this.db.prepare("SELECT id FROM organizations ORDER BY created_at, id").all()
      .map((row) => this.getOrganization(row.id));
  }

  link({ orgId, kind, externalId, label } = {}) {
    const org = this.#orgRow(requireText(orgId, "organization id"));
    if (!org) throw new PolicyError(`Organization not found: ${orgId}`, "RESOURCE_NOT_FOUND");
    const link = Object.freeze({
      orgId: org.id,
      kind: requireKind(kind),
      externalId: requireText(externalId, "external id"),
      label: label === undefined ? null : requireText(label, "label"),
      createdAt: new Date().toISOString(),
    });
    const existing = this.db.prepare("SELECT org_id AS orgId FROM entity_links WHERE kind=? AND external_id=?").get(link.kind, link.externalId);
    if (existing && existing.orgId !== link.orgId) {
      throw new PolicyError(`${link.kind} ${link.externalId} is already mapped to organization ${existing.orgId}`, "MAPPING_CONFLICT");
    }
    if (existing) return this.#linkRow(link.kind, link.externalId);
    this.db.prepare("INSERT INTO entity_links (kind, external_id, org_id, label, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(link.kind, link.externalId, link.orgId, link.label, link.createdAt);
    return link;
  }

  #linkRow(kind, externalId) {
    const row = this.db.prepare("SELECT kind, external_id AS externalId, org_id AS orgId, label, created_at AS createdAt FROM entity_links WHERE kind=? AND external_id=?")
      .get(kind, externalId);
    return row ? Object.freeze(row) : null;
  }

  unlink({ kind, externalId } = {}) {
    const link = this.#linkRow(requireKind(kind), requireText(externalId, "external id"));
    if (!link) throw new PolicyError(`No mapping for ${kind} ${externalId}`, "RESOURCE_NOT_FOUND");
    this.db.prepare("DELETE FROM entity_links WHERE kind=? AND external_id=?").run(link.kind, link.externalId);
    return link;
  }

  // Resolve any one entity id to the full mapping: the owning organization
  // plus every link the organization has. This is the only supported way
  // for one module to find another module's entity (P-2 decision 2).
  resolve({ kind, externalId } = {}) {
    const link = this.#linkRow(requireKind(kind), requireText(externalId, "external id"));
    if (!link) throw new PolicyError(`No mapping for ${kind} ${externalId}`, "RESOURCE_NOT_FOUND");
    return this.getOrganization(link.orgId);
  }

  close() { this.db.close(); }
}
