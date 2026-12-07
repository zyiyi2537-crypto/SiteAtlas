import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { EntityMapStore, ENTITY_LINK_KINDS } from "../src/entity-map.js";

// P-2 minimal implementation tests (PRD §9 Phase 1): the entity mapping
// store is the single source of truth for organization <-> project /
// GEO brand / retrieval space alignment. New module, no existing flow
// depends on it yet.

function tmpStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "entity-map-"));
  const file = path.join(dir, "entity-map.db");
  const store = new EntityMapStore(file);
  t.after(() => { try { store.close(); } catch { /* already closed */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return { store, file };
}

test("create organization and link all three entity kinds", (t) => {
  const { store } = tmpStore(t);
  const org = store.createOrganization({ name: "Acme 工业" });
  assert.match(org.id, /^org_[0-9a-f]{32}$/);
  store.link({ orgId: org.id, kind: "project", externalId: "proj-1" });
  store.link({ orgId: org.id, kind: "geo_brand", externalId: "unicorn-brand-42" });
  store.link({ orgId: org.id, kind: "retrieval_space", externalId: "space-7" });
  const full = store.getOrganization(org.id);
  assert.equal(full.name, "Acme 工业");
  assert.deepEqual(full.links.map((l) => l.kind).sort(), [...ENTITY_LINK_KINDS].sort());
});

test("resolve by any entity id returns the owning organization and all its links", (t) => {
  const { store } = tmpStore(t);
  const org = store.createOrganization({ name: "Beta" });
  store.link({ orgId: org.id, kind: "project", externalId: "proj-9" });
  store.link({ orgId: org.id, kind: "geo_brand", externalId: "brand-9" });
  const byBrand = store.resolve({ kind: "geo_brand", externalId: "brand-9" });
  assert.equal(byBrand.id, org.id);
  assert.equal(byBrand.links.length, 2);
  const byProject = store.resolve({ kind: "project", externalId: "proj-9" });
  assert.equal(byProject.id, org.id);
});

test("one external id cannot be mapped to two organizations", (t) => {
  const { store } = tmpStore(t);
  const a = store.createOrganization({ name: "A" });
  const b = store.createOrganization({ name: "B" });
  store.link({ orgId: a.id, kind: "geo_brand", externalId: "brand-1" });
  assert.throws(
    () => store.link({ orgId: b.id, kind: "geo_brand", externalId: "brand-1" }),
    (err) => err.code === "MAPPING_CONFLICT",
  );
  // Re-linking to the SAME organization is idempotent.
  const again = store.link({ orgId: a.id, kind: "geo_brand", externalId: "brand-1" });
  assert.equal(again.orgId, a.id);
});

test("an organization can hold multiple projects and brands (P-2 cardinality)", (t) => {
  const { store } = tmpStore(t);
  const org = store.createOrganization({ name: "Multi" });
  store.link({ orgId: org.id, kind: "project", externalId: "p1" });
  store.link({ orgId: org.id, kind: "project", externalId: "p2" });
  store.link({ orgId: org.id, kind: "geo_brand", externalId: "b1" });
  store.link({ orgId: org.id, kind: "geo_brand", externalId: "b2" });
  assert.equal(store.getOrganization(org.id).links.length, 4);
});

test("unlink removes the mapping and frees the external id", (t) => {
  const { store } = tmpStore(t);
  const a = store.createOrganization({ name: "A" });
  const b = store.createOrganization({ name: "B" });
  store.link({ orgId: a.id, kind: "retrieval_space", externalId: "space-1" });
  store.unlink({ kind: "retrieval_space", externalId: "space-1" });
  assert.throws(() => store.resolve({ kind: "retrieval_space", externalId: "space-1" }), (err) => err.code === "RESOURCE_NOT_FOUND");
  store.link({ orgId: b.id, kind: "retrieval_space", externalId: "space-1" });
  assert.equal(store.resolve({ kind: "retrieval_space", externalId: "space-1" }).id, b.id);
});

test("invalid kinds, missing organizations and unknown ids are policy errors", (t) => {
  const { store } = tmpStore(t);
  assert.throws(() => store.link({ orgId: "org_missing", kind: "project", externalId: "p" }), (err) => err.code === "RESOURCE_NOT_FOUND");
  const org = store.createOrganization({ name: "X" });
  assert.throws(() => store.link({ orgId: org.id, kind: "server", externalId: "s1" }), (err) => err.code === "INVALID_INPUT");
  assert.throws(() => store.createOrganization({ name: " " }), (err) => err.code === "INVALID_INPUT");
  assert.throws(() => store.createOrganization({ id: org.id, name: "dup" }), (err) => err.code === "MAPPING_CONFLICT");
});

test("mappings persist across store reopen", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "entity-map-"));
  const file = path.join(dir, "entity-map.db");
  const first = new EntityMapStore(file);
  const org = first.createOrganization({ name: "Persisted" });
  first.link({ orgId: org.id, kind: "geo_brand", externalId: "brand-p" });
  first.close();
  const second = new EntityMapStore(file);
  t.after(() => { second.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.equal(second.resolve({ kind: "geo_brand", externalId: "brand-p" }).name, "Persisted");
  assert.equal(second.listOrganizations().length, 1);
});
