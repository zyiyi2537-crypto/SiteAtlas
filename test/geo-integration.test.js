import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { listConfigEntries, findPlaintextSecretFiles } from "../src/config-registry.js";
import { EntityMapStore } from "../src/entity-map.js";

// Phase 3 (PRD-SITEATLAS §9) GEO integration contracts on the delivery
// core side:
//  - P-4: the GEO module's integrated-mode config (env-only credentials,
//    entity-map path) is registered on the one config surface.
//  - P-2: the entity-map store schema is the contract the GEO module's
//    Python reader (monitor_service/tenant_mapping.py) relies on —
//    tables organizations(id, name, created_at) and entity_links(kind,
//    external_id, org_id, label, created_at), with geo_brand links
//    resolving an upstream brand id to its owning organization.
//  - P-4: the shipped GEO module tree contains no plaintext secret
//    files (unicorn-settings.json / ai-settings.json).

const repoRoot = path.dirname(fileURLToPath(new URL("../package.json", import.meta.url)));

test("Phase 3 GEO wiring is registered on the P-4 config surface", () => {
  const geo = listConfigEntries("geo");
  const envOnly = geo.find((e) => e.name === "UNICORN_GEO_ENV_ONLY");
  assert.ok(envOnly, "UNICORN_GEO_ENV_ONLY registered");
  assert.equal(envOnly.secret, false);
  assert.equal(envOnly.group, "platform-upstream");
  const mapFile = geo.find((e) => e.name === "SITEATLAS_ENTITY_MAP_FILE");
  assert.ok(mapFile, "SITEATLAS_ENTITY_MAP_FILE registered");
  assert.equal(mapFile.secret, false);
  const key = geo.find((e) => e.name === "UNICORN_GEO_API_KEY");
  assert.equal(key.delivery, "vault-ref", "upstream key is delivered only as a credential reference (P-4)");
});

test("entity-map schema is the P-2 contract the GEO tenant resolver reads", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geo-integration-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "entity-map.db");
  const store = new EntityMapStore(file);
  const org = store.createOrganization({ name: "Acme 客户" });
  store.link({ orgId: org.id, kind: "geo_brand", externalId: "brand-uuid-1", label: "Acme 品牌" });
  store.close();

  // Read the file exactly the way the Python resolver does: plain
  // SQLite, the two contract tables, geo_brand kind rows.
  const db = new DatabaseSync(file, { readOnly: true });
  const orgCols = db.prepare("PRAGMA table_info(organizations)").all().map((r) => r.name);
  assert.deepEqual(orgCols, ["id", "name", "created_at"]);
  const linkCols = db.prepare("PRAGMA table_info(entity_links)").all().map((r) => r.name);
  assert.deepEqual(linkCols, ["kind", "external_id", "org_id", "label", "created_at"]);
  const row = db.prepare("SELECT org_id FROM entity_links WHERE kind='geo_brand' AND external_id=?").get("brand-uuid-1");
  assert.equal(row.org_id, org.id);
  const orgRow = db.prepare("SELECT id, name FROM organizations WHERE id=?").get(org.id);
  assert.equal(orgRow.name, "Acme 客户");
  db.close();
});

test("the shipped GEO module tree carries no plaintext secret files (P-4)", () => {
  const found = findPlaintextSecretFiles(path.join(repoRoot, "modules", "geo"), { maxDepth: 8, maxResults: 10 });
  assert.deepEqual(found, []);
});
