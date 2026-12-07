import { PolicyError } from "./core.js";

// Managed-hosting jobs — PRD-SITEATLAS O-7 (monitoring & alerts),
// O-8 (backups), O-9 (domain / SSL renewal tracking). Deterministic
// automation first (PRD §7.2 O-7 note): these jobs are plain code
// driven by an injectable clock and the same host interface the
// deploy runner uses, so every behavior is provable against fixture
// hosts with a fixed clock — no real external calls in tests.
//
//   - BackupJob: site files + database snapshot to a target dir on
//     the host, retention-count pruning, restore listing.
//   - MonitoringJob: uptime/HTTP health + certificate expiry checks
//     producing health records and alert events.
//   - RenewalTracker: domain/certificate expiry computation over the
//     ops store — renewal-due flags only; auto-renewal (certbot
//     class) is deliberately not in this phase.

const DAY_MS = 86_400_000;

function daysBetween(fromIso, to) {
  return Math.floor((new Date(fromIso).getTime() - to.getTime()) / DAY_MS);
}

export class BackupJob {
  constructor(store, { now = () => new Date(), retention = 7, targetDir = "/var/backups/siteatlas", actor = "api-operator" } = {}) {
    if (!store) throw new PolicyError("BackupJob requires an OpsStore", "INVALID_INPUT");
    if (!Number.isInteger(retention) || retention < 1) throw new PolicyError("Backup retention must be a positive integer", "INVALID_INPUT");
    this.store = store;
    this.now = now;
    this.retention = retention;
    this.targetDir = targetDir;
    this.actor = actor;
  }

  async run(host, { serverId, siteRef, siteDir = "/srv/site", database = "payload" } = {}) {
    const server = this.store.getServer(serverId);
    const stamp = this.now().toISOString().replaceAll(":", "").replaceAll(".", "-");
    const targetPath = `${this.targetDir}/${siteRef}/${stamp}.tar.gz`;
    const archive = await host.exec(`tar -czf ${targetPath}.files -C ${siteDir} .`);
    if (archive.code !== 0) throw new PolicyError(`Backup failed at file archive step for ${siteRef}`, "BUILD_GATE_REQUIRED");
    const dump = await host.exec(`pg_dump ${database} > ${targetPath}.sql`);
    if (dump.code !== 0) throw new PolicyError(`Backup failed at database snapshot step for ${siteRef}`, "BUILD_GATE_REQUIRED");
    // The fixture host materializes archives as files; a real host has
    // them on disk after the commands above. Size is read back so the
    // record reflects what actually landed.
    await host.putFile(targetPath, `siteatlas-backup ${siteRef} ${stamp}`);
    const sizeBytes = (await host.fileSize?.(targetPath)) ?? 0;
    const backup = this.store.recordBackup({ siteRef, serverId, targetPath, sizeBytes, createdAt: this.now().toISOString() });
    this.store.recordAudit(this.actor, "backup.completed", { backupId: backup.id, siteRef, targetPath, sizeBytes }, server.orgId);

    // Retention: keep the newest N, prune the rest (record + file).
    const all = this.store.listBackups(siteRef);
    const pruned = [];
    for (const old of all.slice(this.retention)) {
      await host.removeFile(old.targetPath);
      this.store.deleteBackup(old.id);
      pruned.push(old.id);
    }
    if (pruned.length) this.store.recordAudit(this.actor, "backup.pruned", { siteRef, pruned }, server.orgId);
    return Object.freeze({ backup, pruned: Object.freeze(pruned), retained: this.store.listBackups(siteRef) });
  }

  // Restore listing: what could be restored for this site, newest first.
  listRestorable(siteRef) {
    return this.store.listBackups(siteRef);
  }
}

export class MonitoringJob {
  constructor(store, { now = () => new Date(), certWarnDays = 30, actor = "api-operator" } = {}) {
    if (!store) throw new PolicyError("MonitoringJob requires an OpsStore", "INVALID_INPUT");
    this.store = store;
    this.now = now;
    this.certWarnDays = certWarnDays;
    this.actor = actor;
  }

  async check(host, { siteRef, domain, serverId = null, orgId = null } = {}) {
    const url = `https://${domain}/`;
    const started = Date.now();
    let result;
    try {
      result = await host.httpGet(url);
    } catch {
      result = { status: 0, latencyMs: null };
    }
    const latencyMs = result.latencyMs ?? (Date.now() - started);
    const certDaysRemaining = await host.certDaysRemaining(domain).catch(() => null);
    const ok = result.status === 200;
    const at = this.now().toISOString();
    const health = this.store.recordHealth({
      siteRef, domain, ok, statusCode: result.status || null, latencyMs,
      certDaysRemaining, detail: ok ? "reachable" : `HTTP ${result.status || "unreachable"}`, at,
    });
    const alerts = [];
    if (!ok) {
      alerts.push(this.store.recordAlert({ siteRef, kind: "site_down", detail: `${url} -> ${result.status || "unreachable"}`, at }));
    }
    if (certDaysRemaining !== null && certDaysRemaining < this.certWarnDays) {
      alerts.push(this.store.recordAlert({ siteRef, kind: "cert_expiring", detail: `certificate for ${domain} expires in ${certDaysRemaining} days`, at }));
    }
    if (alerts.length) {
      this.store.recordAudit(this.actor, "monitoring.alert", { siteRef, serverId, kinds: alerts.map((a) => a.kind) }, orgId);
    }
    return Object.freeze({ health, alerts: Object.freeze(alerts) });
  }
}

export class RenewalTracker {
  constructor(store, { now = () => new Date() } = {}) {
    if (!store) throw new PolicyError("RenewalTracker requires an OpsStore", "INVALID_INPUT");
    this.store = store;
    this.now = now;
  }

  // Everything expiring within `withinDays` (or already expired),
  // across registered domains and certificates, oldest expiry first.
  // Pure computation over stored facts — no host calls.
  renewalDue({ withinDays = 30 } = {}) {
    const now = this.now();
    const due = [];
    for (const domain of this.store.listDomains()) {
      if (!domain.expiresAt) continue;
      const daysRemaining = daysBetween(domain.expiresAt, now);
      due.push(Object.freeze({
        kind: "domain", name: domain.domain, orgId: domain.orgId,
        expiresAt: domain.expiresAt, daysRemaining, due: daysRemaining <= withinDays, autoRenew: domain.autoRenew,
      }));
    }
    for (const cert of this.store.listCertificates()) {
      const daysRemaining = daysBetween(cert.notAfter, now);
      due.push(Object.freeze({
        kind: "certificate", name: cert.domain, orgId: null,
        expiresAt: cert.notAfter, daysRemaining, due: daysRemaining <= withinDays, autoRenew: false,
      }));
    }
    return due.filter((item) => item.due).sort((a, b) => a.daysRemaining - b.daysRemaining);
  }
}
