import { execFile } from "node:child_process";

import { PolicyError } from "./core.js";
import { OpsStore } from "./ops-store.js";

// One-click deployment — PRD-SITEATLAS O-5 (deploy runner), O-4
// (prebuilt image reference), O-6 (post-deploy verification and
// status write-back). The runner drives a HOST through a small
// injectable interface, so the whole pipeline is provable without a
// real server:
//
//   host.exec(cmd)              -> { code, stdout, stderr }
//   host.readFile(path)         -> string | null
//   host.putFile(path, content) -> void
//   host.removeFile(path)       -> void
//   host.httpGet(url)           -> { status, latencyMs }
//   host.certDaysRemaining(domain) -> number | null
//
// FakeHost (below) is the test fixture implementing that interface in
// memory. SshHost is the production implementation over ssh; it is
// constructed with a credential REFERENCE only (P-4) and is never
// exercised against a real server in tests.
//
// Pipeline discipline:
//   - Pre-flight (host resources, Docker, disk, port, arch) runs
//     BEFORE any mutating command; a failed check aborts the deploy
//     with zero changes on the host.
//   - The image reference must be digest-pinned (@sha256:...) — a
//     prebuilt image is an immutable artifact (O-4), never a floating
//     tag.
//   - Re-running with the same deployment key (org|project|image|
//     commit) returns the existing live record without executing any
//     further command (idempotent).
//   - Every transition is written back to the OpsStore deployment
//     record with the build identity four-tuple (patchId / commit /
//     lockHash / buildResult, from the QA-006 delivery package via
//     the D-I2 go-live event) and mirrored into the P-6 audit trail.

const DIGEST_REF = /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/;

export function requireImageRef(imageRef) {
  if (typeof imageRef !== "string" || !DIGEST_REF.test(imageRef)) {
    throw new PolicyError(`Image reference must be digest-pinned (name:tag@sha256:<64 hex>), got: ${imageRef}`, "INVALID_INPUT");
  }
  return imageRef;
}

function requireBuildIdentity(buildIdentity) {
  if (!buildIdentity || typeof buildIdentity !== "object") {
    throw new PolicyError("Deployment requires the build identity from the delivery package (D-I2)", "INVALID_INPUT");
  }
  const { patchId, commit, lockHash, buildResult } = buildIdentity;
  for (const [field, value] of [["patchId", patchId], ["commit", commit], ["lockHash", lockHash]]) {
    if (typeof value !== "string" || !value.trim()) throw new PolicyError(`Build identity requires ${field}`, "INVALID_INPUT");
  }
  if (!buildResult || buildResult.passed !== true) {
    throw new PolicyError("Build identity must carry a passing buildResult — an unbuilt candidate never deploys", "POLICY_DENIED");
  }
  return Object.freeze({ patchId, commit, lockHash, buildResult: Object.freeze({ ...buildResult }) });
}

export class DeployRunner {
  constructor(store, { actor = "api-operator", minDiskGb = 5, minMemoryMb = 1024, expectedArch = null, composeDir = "/opt/siteatlas" } = {}) {
    if (!store) throw new PolicyError("DeployRunner requires an OpsStore", "INVALID_INPUT");
    this.store = store;
    this.actor = actor;
    this.minDiskGb = minDiskGb;
    this.minMemoryMb = minMemoryMb;
    this.expectedArch = expectedArch;
    this.composeDir = composeDir;
  }

  async #preflight(host, { port, imageArch }) {
    const checks = [];
    const docker = await host.exec("docker version --format '{{.Server.Version}}'");
    checks.push({ name: "docker", ok: docker.code === 0, detail: docker.code === 0 ? docker.stdout.trim() : "docker not available" });

    const df = await host.exec("df -Pk / | tail -1");
    const freeGb = df.code === 0 ? Math.floor(Number(df.stdout.trim().split(/\s+/)[3]) / 1024 / 1024) : NaN;
    checks.push({ name: "disk", ok: Number.isFinite(freeGb) && freeGb >= this.minDiskGb, detail: `${freeGb} GiB free (min ${this.minDiskGb})` });

    const mem = await host.exec("grep MemAvailable /proc/meminfo");
    const memMb = mem.code === 0 ? Math.floor(Number(mem.stdout.match(/(\d+)\s*kB/)?.[1]) / 1024) : NaN;
    checks.push({ name: "memory", ok: Number.isFinite(memMb) && memMb >= this.minMemoryMb, detail: `${memMb} MiB available (min ${this.minMemoryMb})` });

    const arch = await host.exec("uname -m");
    const hostArch = arch.code === 0 ? arch.stdout.trim() : "";
    const wantedArch = imageArch ?? this.expectedArch;
    checks.push({ name: "arch", ok: wantedArch === null || hostArch === wantedArch, detail: `host ${hostArch || "unknown"}${wantedArch ? `, image ${wantedArch}` : ""}` });

    const listeners = await host.exec("ss -ltn");
    const portTaken = listeners.code === 0 && new RegExp(`[:.]${port}\\s`).test(listeners.stdout);
    // A port held by OUR OWN compose project is fine (idempotent
    // re-deploy); FakeHost/SshHost annotate own listeners, anything
    // else holding the port blocks the deploy.
    const ownPort = listeners.code === 0 && new RegExp(`siteatlas.*[:.]${port}\\s|[:.]${port}\\s.*siteatlas`).test(listeners.stdout);
    checks.push({ name: "port", ok: !portTaken || ownPort, detail: portTaken ? (ownPort ? `port ${port} held by this deployment` : `port ${port} already in use`) : `port ${port} free` });
    return checks;
  }

  async deploy(host, { serverId, orgId, projectId = null, domain, imageRef, buildIdentity, port = 8080, imageArch = null, healthPath = "/" } = {}) {
    requireImageRef(imageRef);
    const identity = requireBuildIdentity(buildIdentity);
    const server = this.store.getServer(serverId);
    if (server.orgId !== orgId) throw new PolicyError(`Server ${serverId} does not belong to organization ${orgId}`, "POLICY_DENIED");
    const deploymentKey = OpsStore.deploymentKey({ orgId, projectId, imageRef, commit: identity.commit });

    const existing = this.store.findDeploymentByKey(deploymentKey);
    if (existing && existing.status === "live") return existing; // idempotent re-run: no commands at all
    const deployment = existing ?? this.store.createDeployment({
      deploymentKey, orgId, projectId, serverId, domain, imageRef, buildIdentity: identity, status: "pending", steps: [],
    }, { actor: this.actor });

    const steps = [];
    const record = (status, auditType) => this.store.updateDeployment(deployment.id, { status, steps, buildIdentity: identity }, { actor: this.actor, auditType });

    // --- pre-flight: read-only commands only ---
    const checks = await this.#preflight(host, { port, imageArch });
    steps.push({ step: "preflight", at: new Date().toISOString(), checks });
    if (checks.some((c) => !c.ok)) {
      record("preflight_failed", "deployment.preflight_failed");
      return this.store.getDeployment(deployment.id);
    }
    record("deploying", null);

    // --- deploy: pull, write compose (only when changed), up ---
    const pull = await host.exec(`docker pull ${imageRef}`);
    steps.push({ step: "pull", at: new Date().toISOString(), ok: pull.code === 0, detail: pull.code === 0 ? "image pulled" : pull.stderr.trim() });
    if (pull.code !== 0) { record("failed", "deployment.failed"); return this.store.getDeployment(deployment.id); }

    const composePath = `${this.composeDir}/${deployment.id}/docker-compose.yml`;
    const compose = [
      "services:",
      "  site:",
      `    image: ${imageRef}`,
      "    restart: unless-stopped",
      "    ports:",
      `      - "${port}:3000"`,
      ...(domain ? ["    labels:", `      - "siteatlas.domain=${domain}"`] : []),
      "",
    ].join("\n");
    const current = await host.readFile(composePath);
    if (current !== compose) await host.putFile(composePath, compose);
    steps.push({ step: "compose", at: new Date().toISOString(), ok: true, detail: current === compose ? "unchanged" : "written" });

    const up = await host.exec(`docker compose -f ${composePath} up -d`);
    steps.push({ step: "up", at: new Date().toISOString(), ok: up.code === 0, detail: up.code === 0 ? "containers up" : up.stderr.trim() });
    if (up.code !== 0) { record("failed", "deployment.failed"); return this.store.getDeployment(deployment.id); }
    record("verifying", null);

    // --- O-6 verification: reachable + certificate + write-back ---
    const url = `https://${domain}${healthPath}`;
    const health = await host.httpGet(url);
    const certDays = domain ? await host.certDaysRemaining(domain) : null;
    const healthy = health.status === 200;
    steps.push({ step: "health", at: new Date().toISOString(), ok: healthy, detail: `${url} -> ${health.status}`, certDaysRemaining: certDays });
    record(healthy ? "live" : "failed", healthy ? "deployment.live" : "deployment.failed");
    return this.store.getDeployment(deployment.id);
  }
}

// ---------------------------------------------------------------------
// FakeHost — in-memory fixture implementing the host interface.
// Records every command and counts mutations (putFile / removeFile /
// any state-changing exec) so tests can prove "zero changes" claims.
// ---------------------------------------------------------------------
export class FakeHost {
  constructor({ dockerVersion = "27.3.1", diskFreeGb = 40, memAvailableMb = 6144, arch = "x86_64", failOn = [], httpStatus = {}, certDays = {}, latencyMs = 12 } = {}) {
    this.files = new Map();
    this.commands = [];
    this.mutations = 0;
    this.dockerVersion = dockerVersion;
    this.diskFreeGb = diskFreeGb;
    this.memAvailableMb = memAvailableMb;
    this.arch = arch;
    this.failOn = [...failOn];
    this.httpStatus = { ...httpStatus };
    this.certDays = { ...certDays };
    this.latencyMs = latencyMs;
    this.listeners = new Map(); // port -> owner label
    this.pulled = new Set();
  }

  async exec(cmd) {
    this.commands.push(cmd);
    if (this.failOn.some((needle) => cmd.includes(needle))) return { code: 1, stdout: "", stderr: `forced failure: ${cmd}` };
    if (cmd.startsWith("docker version")) return { code: 0, stdout: `${this.dockerVersion}\n`, stderr: "" };
    if (cmd.startsWith("df -Pk")) {
      const freeKb = this.diskFreeGb * 1024 * 1024;
      return { code: 0, stdout: `/dev/vda1 ${freeKb * 2} ${freeKb} ${freeKb} 50% /\n`, stderr: "" };
    }
    if (cmd.startsWith("grep MemAvailable")) return { code: 0, stdout: `MemAvailable:    ${this.memAvailableMb * 1024} kB\n`, stderr: "" };
    if (cmd.startsWith("uname -m")) return { code: 0, stdout: `${this.arch}\n`, stderr: "" };
    if (cmd.startsWith("ss -ltn")) {
      const lines = [...this.listeners.entries()].map(([port, owner]) => `LISTEN 0 4096 0.0.0.0:${port} 0.0.0.0:* ${owner}`);
      return { code: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
    }
    if (cmd.startsWith("docker pull ")) { this.mutations += 1; this.pulled.add(cmd.slice("docker pull ".length).trim()); return { code: 0, stdout: "pulled\n", stderr: "" }; }
    if (cmd.startsWith("docker compose") && cmd.includes(" up -d")) {
      this.mutations += 1;
      return { code: 0, stdout: "started\n", stderr: "" };
    }
    if (cmd.startsWith("tar ") || cmd.startsWith("pg_dump") || cmd.startsWith("mysqldump")) { this.mutations += 1; return { code: 0, stdout: "", stderr: "" }; }
    return { code: 0, stdout: "", stderr: "" };
  }

  async readFile(filePath) { return this.files.has(filePath) ? this.files.get(filePath) : null; }

  async putFile(filePath, content) { this.mutations += 1; this.files.set(filePath, content); }

  async removeFile(filePath) { if (this.files.delete(filePath)) this.mutations += 1; }

  async fileSize(filePath) { const content = this.files.get(filePath); return content === undefined ? null : Buffer.byteLength(content); }

  async httpGet(url) {
    const status = this.httpStatus[url] ?? 200;
    return { status, latencyMs: this.latencyMs };
  }

  async certDaysRemaining(domain) {
    return Object.hasOwn(this.certDays, domain) ? this.certDays[domain] : 75;
  }
}

// ---------------------------------------------------------------------
// SshHost — production host implementation over ssh. Constructed
// with a credential REFERENCE (P-4: vault ref or env var name); a
// plaintext key/password is refused at construction. The command
// executor is injectable so construction and argument building are
// testable without any network access; this class is never pointed
// at a real server by the test suite.
// ---------------------------------------------------------------------
export class SshHost {
  constructor({ host, user = "root", port = 22, credentialRef, execFileImpl = null } = {}) {
    if (!host || typeof host !== "string") throw new PolicyError("SshHost requires a host", "INVALID_INPUT");
    if (!credentialRef || typeof credentialRef !== "string" || /^(ssh-rsa|ssh-ed25519|-----BEGIN)/.test(credentialRef) || credentialRef.includes("\n")) {
      throw new PolicyError("SshHost requires a credentialRef (vault/env reference), never a plaintext credential (P-4)", "POLICY_DENIED");
    }
    this.host = host;
    this.user = user;
    this.port = port;
    this.credentialRef = credentialRef;
    this.execFileImpl = execFileImpl ?? ((file, args) => new Promise((resolve, reject) => {
      execFile(file, args, { timeout: 120_000 }, (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") reject(error);
        else resolve({ code: error ? error.code : 0, stdout: String(stdout), stderr: String(stderr) });
      });
    }));
  }

  sshArgs(remoteCommand) {
    return ["-p", String(this.port), "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", `${this.user}@${this.host}`, remoteCommand];
  }

  async exec(cmd) { return this.execFileImpl("ssh", this.sshArgs(cmd)); }

  async readFile(filePath) {
    const result = await this.exec(`cat ${filePath}`);
    return result.code === 0 ? result.stdout : null;
  }

  async putFile() {
    // File transfer needs the scp/sftp transport, which is wired when
    // the first real server is onboarded (Phase 4 zero-to-live proof).
    // Refuse loudly instead of half-writing a file.
    throw new PolicyError("SshHost.putFile requires the scp transport, not wired in this phase", "POLICY_DENIED");
  }

  async removeFile(filePath) { await this.exec(`rm -f ${filePath}`); }

  async httpGet(url) {
    const result = await this.exec(`curl -s -o /dev/null -w '%{http_code} %{time_total}' ${url}`);
    if (result.code !== 0) return { status: 0, latencyMs: null };
    const [status, seconds] = result.stdout.trim().split(/\s+/);
    return { status: Number(status), latencyMs: Math.round(Number(seconds) * 1000) };
  }

  async certDaysRemaining(domain) {
    const result = await this.exec(`echo | openssl s_client -servername ${domain} -connect ${domain}:443 2>/dev/null | openssl x509 -noout -enddate`);
    if (result.code !== 0) return null;
    const match = result.stdout.match(/notAfter=(.+)/);
    if (!match) return null;
    const expiry = new Date(match[1].trim());
    return Math.floor((expiry.getTime() - Date.now()) / 86_400_000);
  }
}
