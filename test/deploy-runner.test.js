import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { DeployRunner, FakeHost, SshHost, requireImageRef } from "../src/deploy-runner.js";
import { EntityMapStore } from "../src/entity-map.js";
import { OpsStore } from "../src/ops-store.js";

// Phase 4 (PRD §7.2): one-click deployment O-5, digest-pinned
// prebuilt image reference O-4, post-deploy verification and status
// write-back O-6. Everything runs against FakeHost — no real server.

const DIGEST = `sha256:${"a".repeat(64)}`;
const IMAGE = `registry.example.com/siteatlas/site:v3@${DIGEST}`;
const IDENTITY = Object.freeze({
  patchId: "patch-42", commit: "b".repeat(40), lockHash: "c".repeat(64),
  buildResult: Object.freeze({ passed: true }),
});

function tmpSetup(t, hostOptions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-runner-"));
  const entityMap = new EntityMapStore(path.join(dir, "entity-map.db"));
  const org = entityMap.createOrganization({ name: "Acme 工业" });
  const ops = new OpsStore(path.join(dir, "ops.db"), { orgExists: (id) => { try { entityMap.getOrganization(id); return true; } catch { return false; } } });
  const server = ops.registerServer({
    orgId: org.id, name: "acme-prod-1", host: "203.0.113.10", region: "cn-hangzhou",
    connection: { credentialRef: "vault:ssh/acme-prod-1" },
  });
  t.after(() => { try { ops.close(); entityMap.close(); } catch { /* already closed */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return { ops, org, server, host: new FakeHost(hostOptions), runner: new DeployRunner(ops) };
}

const deployArgs = ({ org, server }) => ({
  serverId: server.id, orgId: org.id, projectId: "proj-1", domain: "www.acme.example.com",
  imageRef: IMAGE, buildIdentity: IDENTITY, port: 8080,
});

test("happy path: preflight, pull, compose, up, health — status written back live with build identity", async (t) => {
  const { ops, org, server, host, runner } = tmpSetup(t);
  const deployment = await runner.deploy(host, deployArgs({ org, server }));
  assert.equal(deployment.status, "live");
  assert.deepEqual({ ...deployment.buildIdentity }, { ...IDENTITY });
  assert.deepEqual(deployment.steps.map((s) => s.step), ["preflight", "pull", "compose", "up", "health"]);
  assert.ok(deployment.steps.every((s) => s.ok !== false));
  assert.ok(host.pulled.has(IMAGE));
  const types = ops.listAudit({ orgId: org.id }).map((e) => e.type);
  assert.ok(types.includes("deployment.requested"));
  assert.ok(types.includes("deployment.live"));
});

test("preflight failure aborts before ANY mutating command reaches the host", async (t) => {
  const { ops, org, server, host, runner } = tmpSetup(t, { diskFreeGb: 1 });
  const deployment = await runner.deploy(host, deployArgs({ org, server }));
  assert.equal(deployment.status, "preflight_failed");
  assert.equal(host.mutations, 0, "no pull, no file write, no compose up may happen after a failed preflight");
  assert.equal(host.pulled.size, 0);
  const failed = deployment.steps[0].checks.filter((c) => !c.ok).map((c) => c.name);
  assert.deepEqual(failed, ["disk"]);
  const types = ops.listAudit({ orgId: org.id }).map((e) => e.type);
  assert.ok(types.includes("deployment.preflight_failed"));
});

test("a port held by someone else blocks the deploy at preflight", async (t) => {
  const { org, server, host, runner } = tmpSetup(t);
  host.listeners.set(8080, "nginx");
  const deployment = await runner.deploy(host, deployArgs({ org, server }));
  assert.equal(deployment.status, "preflight_failed");
  assert.equal(host.mutations, 0);
});

test("re-running the same deployment is idempotent — no further commands, same record", async (t) => {
  const { org, server, host, runner } = tmpSetup(t);
  const first = await runner.deploy(host, deployArgs({ org, server }));
  assert.equal(first.status, "live");
  const commandCount = host.commands.length;
  const mutationCount = host.mutations;
  const second = await runner.deploy(host, deployArgs({ org, server }));
  assert.equal(second.id, first.id);
  assert.equal(second.status, "live");
  assert.equal(host.commands.length, commandCount);
  assert.equal(host.mutations, mutationCount);
});

test("health check failure marks the deployment failed, never live", async (t) => {
  const { org, server, host, runner } = tmpSetup(t, { httpStatus: { "https://www.acme.example.com/": 502 } });
  const deployment = await runner.deploy(host, deployArgs({ org, server }));
  assert.equal(deployment.status, "failed");
  assert.equal(deployment.steps.at(-1).step, "health");
  assert.equal(deployment.steps.at(-1).ok, false);
});

test("image references must be digest-pinned; unbuilt candidates never deploy", async (t) => {
  assert.equal(requireImageRef(IMAGE), IMAGE);
  assert.throws(() => requireImageRef("registry.example.com/siteatlas/site:latest"), /digest-pinned/);
  const { org, server, host, runner } = tmpSetup(t);
  await assert.rejects(
    () => runner.deploy(host, { ...deployArgs({ org, server }), imageRef: "registry.example.com/siteatlas/site:latest" }),
    /digest-pinned/,
  );
  await assert.rejects(
    () => runner.deploy(host, { ...deployArgs({ org, server }), buildIdentity: { ...IDENTITY, buildResult: { passed: false } } }),
    /passing buildResult/,
  );
  assert.equal(host.commands.length, 0);
});

test("a server belonging to another organization cannot be deployed to", async (t) => {
  const { org, server, host, runner } = tmpSetup(t);
  void org;
  await assert.rejects(
    () => runner.deploy(host, { ...deployArgs({ org, server }), orgId: "org_someone_else" }),
    /does not belong/,
  );
});

test("SshHost: credential references only, ssh argument building via injected executor (no real connection)", async () => {
  assert.throws(() => new SshHost({ host: "203.0.113.10", credentialRef: "-----BEGIN OPENSSH PRIVATE KEY----- x" }), /credentialRef/);
  assert.throws(() => new SshHost({ host: "203.0.113.10", credentialRef: "line1\nline2" }), /credentialRef/);
  const calls = [];
  const host = new SshHost({
    host: "203.0.113.10", user: "deploy", port: 2222, credentialRef: "vault:ssh/acme-prod-1",
    execFileImpl: async (file, args) => { calls.push([file, args]); return { code: 0, stdout: "ok\n", stderr: "" }; },
  });
  const result = await host.exec("uname -m");
  assert.equal(result.code, 0);
  assert.equal(calls[0][0], "ssh");
  assert.ok(calls[0][1].includes("deploy@203.0.113.10"));
  assert.ok(calls[0][1].includes("2222"));
  assert.equal(calls[0][1].at(-1), "uname -m");
});
