import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { EntityMapStore } from "../src/entity-map.js";
import { OpsStore } from "../src/ops-store.js";
import { SERVER_SKUS, createSkuOrder, getSku, listSkus } from "../src/sku-catalog.js";

// Phase 4 (PRD §7): server registry, SKU catalog skeleton (O-1) and
// orders landing in the contract ledger (O-2 / P-5). New module, no
// existing flow depends on it yet.

function tmpStores(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-store-"));
  const entityMap = new EntityMapStore(path.join(dir, "entity-map.db"));
  const org = entityMap.createOrganization({ name: "Acme 工业" });
  const ops = new OpsStore(path.join(dir, "ops.db"), { orgExists: (id) => { try { entityMap.getOrganization(id); return true; } catch { return false; } } });
  t.after(() => { try { ops.close(); entityMap.close(); } catch { /* already closed */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return { ops, entityMap, org };
}

test("register a provisioned server for an organization, credential by reference only", (t) => {
  const { ops, org } = tmpStores(t);
  const server = ops.registerServer({
    orgId: org.id, name: "acme-prod-1", host: "203.0.113.10", region: "cn-hangzhou",
    connection: { user: "deploy", port: 22, credentialRef: "vault:ssh/acme-prod-1" },
  });
  assert.equal(server.status, "provisioned");
  assert.equal(server.connection.credentialRef, "vault:ssh/acme-prod-1");
  const fetched = ops.getServer(server.id);
  assert.equal(fetched.orgId, org.id);
  assert.equal(ops.listServers(org.id).length, 1);
  const audit = ops.listAudit({ orgId: org.id });
  assert.equal(audit.at(-1).type, "server.registered");
  assert.equal(audit.at(-1).actor, "api-operator");
});

test("plaintext secrets in a connection profile are rejected (P-4)", (t) => {
  const { ops, org } = tmpStores(t);
  for (const field of ["password", "privateKey", "token"]) {
    assert.throws(
      () => ops.registerServer({ orgId: org.id, name: "x", host: "203.0.113.11", connection: { credentialRef: "vault:ssh/x", [field]: "hunter2" } }),
      /plaintext secret field/,
    );
  }
  assert.throws(
    () => ops.registerServer({ orgId: org.id, name: "x", host: "203.0.113.11", connection: { credentialRef: "-----BEGIN OPENSSH PRIVATE KEY----- abc" } }),
    /does not look like a reference/,
  );
  assert.equal(ops.listServers().length, 0);
});

test("servers and orders for unknown organizations are rejected via the entity map (P-2)", (t) => {
  const { ops } = tmpStores(t);
  assert.throws(
    () => ops.registerServer({ orgId: "org_missing", name: "x", host: "203.0.113.12", connection: { credentialRef: "vault:ssh/x" } }),
    /Organization not found in entity map/,
  );
  assert.throws(() => createSkuOrder(ops, { orgId: "org_missing", skuId: "srv-entry" }), /Organization not found in entity map/);
});

test("SKU catalog carries the tier structure with prices explicitly pending — never invented", () => {
  assert.ok(listSkus().length >= 3);
  for (const sku of SERVER_SKUS) {
    assert.equal(sku.price, null, `${sku.id} must not carry an invented price`);
    assert.equal(sku.currency, null);
    assert.equal(sku.priceStatus, "待定");
    assert.ok(sku.vcpu > 0 && sku.memoryGb > 0 && sku.diskGb > 0);
    assert.ok(sku.regions.length >= 1);
  }
  assert.throws(() => getSku("srv-nonexistent"), /Unknown server SKU/);
});

test("an order lands in the contract ledger as a draft, unpriced record (O-2 / P-5)", (t) => {
  const { ops, org } = tmpStores(t);
  const order = createSkuOrder(ops, { orgId: org.id, skuId: "srv-standard", projectId: "proj-1", region: "cn-shanghai" });
  assert.equal(order.status, "draft");
  assert.equal(order.ledger, "contract");
  assert.deepEqual({ ...order.pricing }, { status: "unpriced", amount: null, currency: null, priceStatus: "待定" });
  const fetched = ops.getOrder(order.id);
  assert.equal(fetched.orgId, org.id);
  assert.equal(fetched.projectId, "proj-1");
  assert.equal(ops.listOrders(org.id).length, 1);
  const audit = ops.listAudit({ orgId: org.id });
  assert.equal(audit.at(-1).type, "order.created");
  assert.throws(() => createSkuOrder(ops, { orgId: org.id, skuId: "srv-entry", region: "eu-west-1" }), /not offered/);
});
