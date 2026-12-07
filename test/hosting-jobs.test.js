import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { FakeHost } from "../src/deploy-runner.js";
import { EntityMapStore } from "../src/entity-map.js";
import { BackupJob, MonitoringJob, RenewalTracker } from "../src/hosting-jobs.js";
import { OpsStore } from "../src/ops-store.js";

// Phase 4 (PRD §7.2): managed-hosting jobs — backups O-8, monitoring
// and alerts O-7, domain/SSL renewal tracking O-9. Fixture host and
// fixed clocks only; no real external calls.

function tmpSetup(t, { now = new Date("2026-12-07T00:00:00.000Z") } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hosting-jobs-"));
  const entityMap = new EntityMapStore(path.join(dir, "entity-map.db"));
  const org = entityMap.createOrganization({ name: "Acme 工业" });
  let clock = now;
  const ops = new OpsStore(path.join(dir, "ops.db"), {
    orgExists: (id) => { try { entityMap.getOrganization(id); return true; } catch { return false; } },
    now: () => clock,
  });
  const server = ops.registerServer({
    orgId: org.id, name: "acme-prod-1", host: "203.0.113.10",
    connection: { credentialRef: "vault:ssh/acme-prod-1" },
  });
  t.after(() => { try { ops.close(); entityMap.close(); } catch { /* already closed */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return { ops, org, server, setClock: (d) => { clock = d; }, getClock: () => clock };
}

test("backup job archives files + database snapshot, records it, and lists it for restore", async (t) => {
  const { ops, server, getClock } = tmpSetup(t);
  const host = new FakeHost();
  const job = new BackupJob(ops, { now: getClock, retention: 7 });
  const { backup, retained } = await job.run(host, { serverId: server.id, siteRef: "site-acme" });
  assert.ok(backup.targetPath.includes("site-acme"));
  assert.ok(backup.sizeBytes > 0);
  assert.equal(retained.length, 1);
  assert.deepEqual(job.listRestorable("site-acme").map((b) => b.id), [backup.id]);
  assert.ok(host.files.has(backup.targetPath));
  const commands = host.commands.join("\n");
  assert.match(commands, /tar -czf/);
  assert.match(commands, /pg_dump/);
});

test("backup retention prunes beyond the configured count, newest kept", async (t) => {
  const { ops, server, setClock, getClock } = tmpSetup(t);
  const host = new FakeHost();
  const job = new BackupJob(ops, { now: getClock, retention: 3 });
  const paths = [];
  for (let i = 0; i < 5; i += 1) {
    setClock(new Date(`2026-12-0${i + 1}T00:00:00.000Z`));
    const { backup } = await job.run(host, { serverId: server.id, siteRef: "site-acme" });
    paths.push(backup.targetPath);
  }
  const restorable = job.listRestorable("site-acme");
  assert.equal(restorable.length, 3);
  assert.deepEqual(restorable.map((b) => b.targetPath), [paths[4], paths[3], paths[2]]);
  assert.equal(host.files.has(paths[0]), false, "pruned backup file is removed from the host");
  assert.equal(host.files.has(paths[4]), true);
});

test("monitoring records health and raises alerts on downtime and expiring certificates", async (t) => {
  const { ops, org, getClock } = tmpSetup(t);
  const job = new MonitoringJob(ops, { now: getClock, certWarnDays: 30 });

  const healthyHost = new FakeHost({ certDays: { "www.acme.example.com": 75 } });
  const healthy = await job.check(healthyHost, { siteRef: "site-acme", domain: "www.acme.example.com", orgId: org.id });
  assert.equal(healthy.health.ok, true);
  assert.equal(healthy.health.statusCode, 200);
  assert.equal(healthy.alerts.length, 0);

  const sickHost = new FakeHost({
    httpStatus: { "https://down.acme.example.com/": 502 },
    certDays: { "down.acme.example.com": 9 },
  });
  const sick = await job.check(sickHost, { siteRef: "site-down", domain: "down.acme.example.com", orgId: org.id });
  assert.equal(sick.health.ok, false);
  assert.deepEqual(sick.alerts.map((a) => a.kind).sort(), ["cert_expiring", "site_down"]);
  assert.equal(ops.listAlerts("site-down").length, 2);
  assert.equal(ops.listHealth("site-down").length, 1);
});

test("renewal tracker computes due domains and certificates from stored facts only", (t) => {
  const { ops, org, getClock } = tmpSetup(t);
  ops.registerDomain({ orgId: org.id, domain: "acme.example.com", registrar: "aliyun", expiresAt: "2026-12-20T00:00:00.000Z", autoRenew: true });
  ops.registerDomain({ orgId: org.id, domain: "acme-later.example.com", registrar: "aliyun", expiresAt: "2027-06-01T00:00:00.000Z" });
  ops.recordCertificate({ domain: "acme.example.com", issuer: "Let's Encrypt", notAfter: "2026-12-10T00:00:00.000Z" });
  const tracker = new RenewalTracker(ops, { now: getClock });
  const due = tracker.renewalDue({ withinDays: 30 });
  assert.equal(due.length, 2);
  assert.deepEqual(due.map((d) => [d.kind, d.name, d.daysRemaining]), [
    ["certificate", "acme.example.com", 3],
    ["domain", "acme.example.com", 13],
  ]);
  assert.equal(due[1].autoRenew, true);
  assert.equal(tracker.renewalDue({ withinDays: 2 }).length, 0);
});
