import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { PolicyError } from "./core.js";

// Operations store — PRD-SITEATLAS module 4 (deployment & managed
// hosting), Phase 4. One SQLite store for the ops module's own facts:
// provisioned servers, deployments, backups, health records, alerts,
// domains/certificates, orders — plus the unified audit trail.
//
// Boundaries honored here:
//   - P-2: a server/order belongs to a customer ORGANIZATION; org
//     existence is checked through an injected resolver (the entity
//     map stays the single source of truth — this store never keeps
//     its own copy of organizations).
//   - P-4: connection profiles carry credential REFERENCES only
//     (vault refs / env var names). A plaintext password or private
//     key in a registration payload is rejected outright.
//   - P-5: orders are tagged with their ledger ("contract"); points
//     and wallet facts never land in this store.
//   - P-6: audit events use the delivery core's event shape
//     ({id, actor, type, data, at}).

const newId = (prefix) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

function requireText(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new PolicyError(`Ops store requires ${field}`, "INVALID_INPUT");
  return value.trim();
}

// Fields that would mean a plaintext secret is being registered.
// P-4: secrets live in credential storage; the registry only ever
// holds a reference to them.
const PLAINTEXT_SECRET_FIELDS = Object.freeze(["password", "privateKey", "private_key", "secret", "token", "apiKey", "api_key"]);

function requireConnectionProfile(connection) {
  if (!connection || typeof connection !== "object" || Array.isArray(connection)) {
    throw new PolicyError("Server registration requires a connection profile", "INVALID_INPUT");
  }
  for (const field of PLAINTEXT_SECRET_FIELDS) {
    if (connection[field] !== undefined) {
      throw new PolicyError(`Connection profile must not carry plaintext secret field "${field}"; pass credentialRef instead (P-4)`, "POLICY_DENIED");
    }
  }
  const credentialRef = requireText(connection.credentialRef, "connection.credentialRef (a vault/env reference, never a secret value)");
  if (/^(ssh-rsa|ssh-ed25519|-----BEGIN)/.test(credentialRef) || credentialRef.length > 512) {
    throw new PolicyError("connection.credentialRef does not look like a reference", "POLICY_DENIED");
  }
  return Object.freeze({
    user: connection.user === undefined ? "root" : requireText(connection.user, "connection.user"),
    port: connection.port === undefined ? 22 : connection.port,
    credentialRef,
    authType: connection.authType === undefined ? "key" : requireText(connection.authType, "connection.authType"),
  });
}

export class OpsStore {
  constructor(file, { orgExists = null, now = () => new Date() } = {}) {
    if (typeof file !== "string" || !file.startsWith("/")) throw new PolicyError("Ops store SQLite path must be absolute", "INVALID_INPUT");
    this.db = new DatabaseSync(file);
    fs.chmodSync(file, 0o600);
    this.orgExists = orgExists;
    this.now = now;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS servers (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL,
        region TEXT, connection TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deployments (
        id TEXT PRIMARY KEY, deployment_key TEXT NOT NULL UNIQUE, org_id TEXT NOT NULL,
        project_id TEXT, server_id TEXT NOT NULL REFERENCES servers(id), domain TEXT,
        image_ref TEXT NOT NULL, build_identity TEXT, status TEXT NOT NULL,
        steps TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY, actor TEXT NOT NULL, type TEXT NOT NULL, org_id TEXT,
        data TEXT NOT NULL, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS backups (
        id TEXT PRIMARY KEY, site_ref TEXT NOT NULL, server_id TEXT NOT NULL, target_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS health_records (
        id TEXT PRIMARY KEY, site_ref TEXT NOT NULL, domain TEXT NOT NULL, ok INTEGER NOT NULL,
        status_code INTEGER, latency_ms INTEGER, cert_days_remaining INTEGER, detail TEXT, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY, site_ref TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS domains (
        domain TEXT PRIMARY KEY, org_id TEXT NOT NULL, registrar TEXT, expires_at TEXT, auto_renew INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS certificates (
        domain TEXT PRIMARY KEY, issuer TEXT, not_after TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, sku_id TEXT NOT NULL, project_id TEXT, region TEXT,
        status TEXT NOT NULL, ledger TEXT NOT NULL, pricing TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS audit_by_org ON audit_events (org_id, at);
      CREATE INDEX IF NOT EXISTS deployments_by_org ON deployments (org_id, created_at);
      CREATE INDEX IF NOT EXISTS backups_by_site ON backups (site_ref, created_at);`);
  }

  #requireOrg(orgId) {
    const id = requireText(orgId, "organization id");
    if (this.orgExists && !this.orgExists(id)) {
      throw new PolicyError(`Organization not found in entity map: ${id}`, "RESOURCE_NOT_FOUND");
    }
    return id;
  }

  // ---- audit (P-6) ----
  recordAudit(actor, type, data = {}, orgId = null) {
    const event = Object.freeze({
      id: newId("event"), actor: requireText(actor, "audit actor"), type: requireText(type, "audit type"),
      orgId, data: Object.freeze({ ...data }), at: this.now().toISOString(),
    });
    this.db.prepare("INSERT INTO audit_events (id, actor, type, org_id, data, at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(event.id, event.actor, event.type, event.orgId, JSON.stringify(event.data), event.at);
    return event;
  }

  listAudit({ orgId = null } = {}) {
    const rows = orgId === null
      ? this.db.prepare("SELECT id, actor, type, org_id AS orgId, data, at FROM audit_events ORDER BY at, id").all()
      : this.db.prepare("SELECT id, actor, type, org_id AS orgId, data, at FROM audit_events WHERE org_id=? ORDER BY at, id").all(orgId);
    return rows.map((row) => Object.freeze({ ...row, data: Object.freeze(JSON.parse(row.data)) }));
  }

  // ---- servers (registry; v1 starts from "server in hand") ----
  registerServer({ orgId, name, host, region = null, connection, actor = "api-operator" } = {}) {
    const server = Object.freeze({
      id: newId("srv"),
      orgId: this.#requireOrg(orgId),
      name: requireText(name, "server name"),
      host: requireText(host, "server host"),
      region,
      connection: requireConnectionProfile(connection),
      status: "provisioned",
      createdAt: this.now().toISOString(),
    });
    this.db.prepare("INSERT INTO servers (id, org_id, name, host, region, connection, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(server.id, server.orgId, server.name, server.host, server.region, JSON.stringify(server.connection), server.status, server.createdAt);
    this.recordAudit(actor, "server.registered", { serverId: server.id, host: server.host, region: server.region }, server.orgId);
    return server;
  }

  getServer(serverId) {
    const row = this.db.prepare("SELECT id, org_id AS orgId, name, host, region, connection, status, created_at AS createdAt FROM servers WHERE id=?")
      .get(requireText(serverId, "server id"));
    if (!row) throw new PolicyError(`Server not found: ${serverId}`, "RESOURCE_NOT_FOUND");
    return Object.freeze({ ...row, connection: Object.freeze(JSON.parse(row.connection)) });
  }

  listServers(orgId = null) {
    const rows = orgId === null
      ? this.db.prepare("SELECT id FROM servers ORDER BY created_at, id").all()
      : this.db.prepare("SELECT id FROM servers WHERE org_id=? ORDER BY created_at, id").all(orgId);
    return rows.map((row) => this.getServer(row.id));
  }

  // ---- deployments (O-5/O-6 write-back) ----
  static deploymentKey({ orgId, projectId = null, imageRef, commit = null }) {
    return crypto.createHash("sha256").update([orgId, projectId ?? "", imageRef, commit ?? ""].join("|")).digest("hex");
  }

  createDeployment(record, { actor = "api-operator" } = {}) {
    const deployment = Object.freeze({
      id: newId("dep"),
      deploymentKey: requireText(record.deploymentKey, "deployment key"),
      orgId: this.#requireOrg(record.orgId),
      projectId: record.projectId ?? null,
      serverId: requireText(record.serverId, "server id"),
      domain: record.domain ?? null,
      imageRef: requireText(record.imageRef, "image ref"),
      buildIdentity: record.buildIdentity ?? null,
      status: record.status ?? "pending",
      steps: Object.freeze([...(record.steps ?? [])]),
      createdAt: this.now().toISOString(),
      updatedAt: this.now().toISOString(),
    });
    this.getServer(deployment.serverId);
    this.db.prepare(`INSERT INTO deployments (id, deployment_key, org_id, project_id, server_id, domain, image_ref, build_identity, status, steps, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(deployment.id, deployment.deploymentKey, deployment.orgId, deployment.projectId, deployment.serverId, deployment.domain,
        deployment.imageRef, deployment.buildIdentity ? JSON.stringify(deployment.buildIdentity) : null,
        deployment.status, JSON.stringify(deployment.steps), deployment.createdAt, deployment.updatedAt);
    this.recordAudit(actor, "deployment.requested", { deploymentId: deployment.id, serverId: deployment.serverId, imageRef: deployment.imageRef, domain: deployment.domain }, deployment.orgId);
    return deployment;
  }

  #deploymentRow(id) {
    return this.db.prepare(`SELECT id, deployment_key AS deploymentKey, org_id AS orgId, project_id AS projectId, server_id AS serverId,
      domain, image_ref AS imageRef, build_identity AS buildIdentity, status, steps, created_at AS createdAt, updated_at AS updatedAt
      FROM deployments WHERE id=?`).get(id);
  }

  #freezeDeployment(row) {
    if (!row) return null;
    return Object.freeze({
      ...row,
      buildIdentity: row.buildIdentity ? Object.freeze(JSON.parse(row.buildIdentity)) : null,
      steps: Object.freeze(JSON.parse(row.steps).map((s) => Object.freeze(s))),
    });
  }

  getDeployment(deploymentId) {
    const deployment = this.#freezeDeployment(this.#deploymentRow(requireText(deploymentId, "deployment id")));
    if (!deployment) throw new PolicyError(`Deployment not found: ${deploymentId}`, "RESOURCE_NOT_FOUND");
    return deployment;
  }

  findDeploymentByKey(deploymentKey) {
    const row = this.db.prepare(`SELECT id, deployment_key AS deploymentKey, org_id AS orgId, project_id AS projectId, server_id AS serverId,
      domain, image_ref AS imageRef, build_identity AS buildIdentity, status, steps, created_at AS createdAt, updated_at AS updatedAt
      FROM deployments WHERE deployment_key=?`).get(deploymentKey);
    return this.#freezeDeployment(row);
  }

  updateDeployment(deploymentId, { status, steps, buildIdentity } = {}, { actor = "api-operator", auditType = null } = {}) {
    const current = this.getDeployment(deploymentId);
    const next = Object.freeze({
      ...current,
      status: status ?? current.status,
      steps: steps === undefined ? current.steps : Object.freeze(steps.map((s) => Object.freeze({ ...s }))),
      buildIdentity: buildIdentity === undefined ? current.buildIdentity : buildIdentity,
      updatedAt: this.now().toISOString(),
    });
    this.db.prepare("UPDATE deployments SET status=?, steps=?, build_identity=?, updated_at=? WHERE id=?")
      .run(next.status, JSON.stringify(next.steps), next.buildIdentity ? JSON.stringify(next.buildIdentity) : null, next.updatedAt, next.id);
    if (auditType) this.recordAudit(actor, auditType, { deploymentId: next.id, status: next.status }, next.orgId);
    return next;
  }

  listDeployments(orgId = null) {
    const rows = orgId === null
      ? this.db.prepare("SELECT id FROM deployments ORDER BY created_at, id").all()
      : this.db.prepare("SELECT id FROM deployments WHERE org_id=? ORDER BY created_at, id").all(orgId);
    return rows.map((row) => this.getDeployment(row.id));
  }

  // ---- backups (O-8) ----
  recordBackup({ siteRef, serverId, targetPath, sizeBytes, createdAt = null }) {
    const backup = Object.freeze({
      id: newId("bak"),
      siteRef: requireText(siteRef, "site ref"), serverId: requireText(serverId, "server id"),
      targetPath: requireText(targetPath, "backup target path"), sizeBytes,
      createdAt: createdAt ?? this.now().toISOString(),
    });
    this.db.prepare("INSERT INTO backups (id, site_ref, server_id, target_path, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(backup.id, backup.siteRef, backup.serverId, backup.targetPath, backup.sizeBytes, backup.createdAt);
    return backup;
  }

  listBackups(siteRef) {
    return this.db.prepare("SELECT id, site_ref AS siteRef, server_id AS serverId, target_path AS targetPath, size_bytes AS sizeBytes, created_at AS createdAt FROM backups WHERE site_ref=? ORDER BY created_at DESC, id DESC")
      .all(requireText(siteRef, "site ref")).map((row) => Object.freeze(row));
  }

  deleteBackup(backupId) {
    const backup = this.db.prepare("SELECT id, site_ref AS siteRef, server_id AS serverId, target_path AS targetPath, size_bytes AS sizeBytes, created_at AS createdAt FROM backups WHERE id=?")
      .get(requireText(backupId, "backup id"));
    if (!backup) throw new PolicyError(`Backup not found: ${backupId}`, "RESOURCE_NOT_FOUND");
    this.db.prepare("DELETE FROM backups WHERE id=?").run(backup.id);
    return Object.freeze(backup);
  }

  // ---- health records & alerts (O-7) ----
  recordHealth(record) {
    const health = Object.freeze({
      id: newId("health"),
      siteRef: requireText(record.siteRef, "site ref"), domain: requireText(record.domain, "domain"),
      ok: record.ok === true, statusCode: record.statusCode ?? null, latencyMs: record.latencyMs ?? null,
      certDaysRemaining: record.certDaysRemaining ?? null, detail: record.detail ?? null,
      at: record.at ?? this.now().toISOString(),
    });
    this.db.prepare("INSERT INTO health_records (id, site_ref, domain, ok, status_code, latency_ms, cert_days_remaining, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(health.id, health.siteRef, health.domain, health.ok ? 1 : 0, health.statusCode, health.latencyMs, health.certDaysRemaining, health.detail, health.at);
    return health;
  }

  listHealth(siteRef) {
    return this.db.prepare("SELECT id, site_ref AS siteRef, domain, ok, status_code AS statusCode, latency_ms AS latencyMs, cert_days_remaining AS certDaysRemaining, detail, at FROM health_records WHERE site_ref=? ORDER BY at, id")
      .all(requireText(siteRef, "site ref")).map((row) => Object.freeze({ ...row, ok: row.ok === 1 }));
  }

  recordAlert({ siteRef, kind, detail = null, at = null }) {
    const alert = Object.freeze({
      id: newId("alert"), siteRef: requireText(siteRef, "site ref"), kind: requireText(kind, "alert kind"),
      detail, at: at ?? this.now().toISOString(),
    });
    this.db.prepare("INSERT INTO alert_events (id, site_ref, kind, detail, at) VALUES (?, ?, ?, ?, ?)")
      .run(alert.id, alert.siteRef, alert.kind, alert.detail, alert.at);
    return alert;
  }

  listAlerts(siteRef) {
    return this.db.prepare("SELECT id, site_ref AS siteRef, kind, detail, at FROM alert_events WHERE site_ref=? ORDER BY at, id")
      .all(requireText(siteRef, "site ref")).map((row) => Object.freeze(row));
  }

  // ---- domains & certificates (O-9) ----
  registerDomain({ orgId, domain, registrar = null, expiresAt = null, autoRenew = false }) {
    const record = Object.freeze({
      domain: requireText(domain, "domain").toLowerCase(), orgId: this.#requireOrg(orgId),
      registrar, expiresAt, autoRenew: autoRenew === true,
    });
    this.db.prepare("INSERT INTO domains (domain, org_id, registrar, expires_at, auto_renew) VALUES (?, ?, ?, ?, ?) ON CONFLICT(domain) DO UPDATE SET org_id=excluded.org_id, registrar=excluded.registrar, expires_at=excluded.expires_at, auto_renew=excluded.auto_renew")
      .run(record.domain, record.orgId, record.registrar, record.expiresAt, record.autoRenew ? 1 : 0);
    return record;
  }

  recordCertificate({ domain, issuer = null, notAfter }) {
    const record = Object.freeze({
      domain: requireText(domain, "domain").toLowerCase(), issuer,
      notAfter: requireText(notAfter, "certificate notAfter"), updatedAt: this.now().toISOString(),
    });
    this.db.prepare("INSERT INTO certificates (domain, issuer, not_after, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(domain) DO UPDATE SET issuer=excluded.issuer, not_after=excluded.not_after, updated_at=excluded.updated_at")
      .run(record.domain, record.issuer, record.notAfter, record.updatedAt);
    return record;
  }

  listDomains() {
    return this.db.prepare("SELECT domain, org_id AS orgId, registrar, expires_at AS expiresAt, auto_renew AS autoRenew FROM domains ORDER BY domain")
      .all().map((row) => Object.freeze({ ...row, autoRenew: row.autoRenew === 1 }));
  }

  listCertificates() {
    return this.db.prepare("SELECT domain, issuer, not_after AS notAfter, updated_at AS updatedAt FROM certificates ORDER BY domain")
      .all().map((row) => Object.freeze(row));
  }

  // ---- orders (O-1/O-2 -> P-5 contract ledger) ----
  createOrder(order, { actor = "api-operator" } = {}) {
    const record = Object.freeze({
      id: requireText(order.id, "order id"), orgId: this.#requireOrg(order.orgId),
      skuId: requireText(order.skuId, "sku id"), projectId: order.projectId ?? null, region: order.region ?? null,
      status: order.status ?? "draft", ledger: order.ledger ?? "contract",
      pricing: Object.freeze({ ...order.pricing }), createdAt: order.createdAt ?? this.now().toISOString(),
    });
    if (record.ledger !== "contract") throw new PolicyError(`Orders land in the contract ledger (P-5), not "${record.ledger}"`, "POLICY_DENIED");
    this.db.prepare("INSERT INTO orders (id, org_id, sku_id, project_id, region, status, ledger, pricing, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(record.id, record.orgId, record.skuId, record.projectId, record.region, record.status, record.ledger, JSON.stringify(record.pricing), record.createdAt);
    this.recordAudit(actor, "order.created", { orderId: record.id, skuId: record.skuId, status: record.status, pricingStatus: record.pricing.status }, record.orgId);
    return record;
  }

  getOrder(orderId) {
    const row = this.db.prepare("SELECT id, org_id AS orgId, sku_id AS skuId, project_id AS projectId, region, status, ledger, pricing, created_at AS createdAt FROM orders WHERE id=?")
      .get(requireText(orderId, "order id"));
    if (!row) throw new PolicyError(`Order not found: ${orderId}`, "RESOURCE_NOT_FOUND");
    return Object.freeze({ ...row, pricing: Object.freeze(JSON.parse(row.pricing)) });
  }

  listOrders(orgId = null) {
    const rows = orgId === null
      ? this.db.prepare("SELECT id FROM orders ORDER BY created_at, id").all()
      : this.db.prepare("SELECT id FROM orders WHERE org_id=? ORDER BY created_at, id").all(orgId);
    return rows.map((row) => this.getOrder(row.id));
  }

  close() { this.db.close(); }
}
