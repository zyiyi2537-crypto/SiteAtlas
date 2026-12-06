import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import test from "node:test";

import { createFontProxy, FONT_EGRESS_HOSTS } from "../ci/font-proxy.mjs";
import { BuildExecutor, DockerSandboxRunner } from "../src/build-executor.js";
import { applyWebsiteBuildRecipe } from "../src/payload-build.js";

// Unit tests for the COD-006 fix #11 font-egress policy (user decision
// 2026-12-06, option A): the build sandbox may reach only
// fonts.googleapis.com and fonts.gstatic.com, only during the
// website-build step, only through the allowlist proxy. The in-CI proof
// from inside a real sandbox lives in ci/verify-font-egress.mjs; these
// tests pin the proxy's allowlist behavior and the executor's reported
// network posture without Docker.

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function connectRaw(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => resolve(socket));
    socket.once("error", reject);
  });
}

function readHead(socket) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf("\r\n\r\n");
      if (end === -1) return;
      socket.off("data", onData);
      resolve({ head: buffer.toString("utf8", 0, end), rest: buffer.subarray(end + 4) });
    };
    socket.on("data", onData);
    socket.once("error", reject);
  });
}

async function startProxy(t) {
  const echo = net.createServer((socket) => socket.pipe(socket));
  const echoPort = await listen(echo);
  const proxy = createFontProxy({
    dial: () => new Promise((resolve, reject) => {
      const socket = net.connect(echoPort, "127.0.0.1", () => resolve(socket));
      socket.once("error", reject);
    }),
  });
  const proxyPort = await listen(proxy);
  t.after(() => { proxy.close(); echo.close(); });
  return proxyPort;
}

test("font proxy allowlist is exactly the two Google Fonts hosts", () => {
  assert.deepEqual([...FONT_EGRESS_HOSTS], ["fonts.googleapis.com", "fonts.gstatic.com"]);
});

test("font proxy tunnels CONNECT to allowlisted hosts and passes bytes", async (t) => {
  const proxyPort = await startProxy(t);
  for (const host of FONT_EGRESS_HOSTS) {
    const socket = await connectRaw(proxyPort);
    socket.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`);
    const { head } = await readHead(socket);
    assert.match(head, /^HTTP\/1\.1 200/);
    const echoed = new Promise((resolve) => socket.once("data", (chunk) => resolve(chunk.toString())));
    socket.write("ping-through-tunnel");
    assert.equal(await echoed, "ping-through-tunnel");
    socket.destroy();
  }
});

test("font proxy refuses non-allowlisted hosts, non-443 ports and plain HTTP", async (t) => {
  const proxyPort = await startProxy(t);
  for (const authority of ["example.com:443", "registry.npmjs.org:443", "fonts.googleapis.com:80", "fonts.gstatic.com:8443"]) {
    const socket = await connectRaw(proxyPort);
    socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    const { head } = await readHead(socket);
    assert.match(head, /^HTTP\/1\.1 403/, authority);
    socket.destroy();
  }
  const socket = await connectRaw(proxyPort);
  socket.write("GET http://fonts.googleapis.com/css2 HTTP/1.1\r\nHost: fonts.googleapis.com\r\n\r\n");
  const { head } = await readHead(socket);
  assert.match(head, /^HTTP\/1\.1 403/);
  socket.destroy();
});

async function executorFixture(t, approvedScripts) {
  const root = await fs.mkdtemp("/tmp/sitepilot-font-egress-executor-");
  await fs.mkdir(`${root}/worktree`, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sandbox = new DockerSandboxRunner({
    image: `node@sha256:${"a".repeat(64)}`,
    runner: async () => ({ stdout: "ok" }),
  });
  // Record the network mode BuildExecutor asks the sandbox for, without
  // invoking Docker at all.
  const seen = [];
  sandbox.run = async (command, args, options) => { seen.push(options?.network ?? "none"); return { stdout: "ok" }; };
  const executor = new BuildExecutor({ worktreeRoot: root, approvedScripts, sandbox });
  return { executor, seen, root };
}

test("build executor reports disabled network when no script uses font egress", async (t) => {
  const { executor, seen } = await executorFixture(t, { check: { command: "node", args: ["--check", "app.js"] } });
  const report = await executor.run({ candidateId: "candidate_1", worktreePath: "worktree", commit: "a".repeat(40), approvedScriptIds: ["check"], grant: { level: "L2" } });
  assert.equal(report.network, "disabled");
  assert.deepEqual(seen, ["none"]);
  assert.equal(report.scripts[0].network, "none");
});

test("build executor reports font-allowlist-only when a script uses font egress", async (t) => {
  const { executor, seen } = await executorFixture(t, {
    deps: { command: "pnpm", args: ["install"] },
    build: { command: "pnpm", args: ["--filter", "website", "build"], network: "font-egress" },
  });
  const report = await executor.run({ candidateId: "candidate_1", worktreePath: "worktree", commit: "a".repeat(40), approvedScriptIds: ["deps", "build"], grant: { level: "L2" } });
  assert.equal(report.network, "font-allowlist-only");
  assert.deepEqual(seen, ["none", "font-egress"]);
  assert.deepEqual(report.scripts.map((script) => script.network), ["none", "font-egress"]);
});

test("website build recipe applies the pinned template's tsconfig and webpack alias surgery", async (t) => {
  const root = await fs.mkdtemp("/tmp/sitepilot-build-recipe-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const website = `${root}/templates/website`;
  await fs.mkdir(`${website}/node_modules`, { recursive: true });
  await fs.mkdir(`${root}/node_modules/typescript`, { recursive: true });
  // The pinned template at the lock commit ships neither baseUrl nor the
  // webpack "@" alias (CI run #13 root cause).
  await fs.writeFile(`${website}/tsconfig.json`, JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }));
  await fs.writeFile(`${website}/next.config.ts`, [
    "import path from 'path'",
    "const nextConfig = { webpack: (webpackConfig) => {",
    "    webpackConfig.resolve.extensionAlias = { '.js': ['.ts', '.js'] }",
    "    return webpackConfig } }",
    "export default nextConfig",
    "",
  ].join("\n"));
  const first = await applyWebsiteBuildRecipe(root);
  assert.deepEqual(first, { tsconfigBaseUrl: "set", nextConfigAlias: "set", typescriptLink: "created" });
  const tsconfig = JSON.parse(await fs.readFile(`${website}/tsconfig.json`, "utf8"));
  assert.equal(tsconfig.compilerOptions.baseUrl, ".");
  const nextConfig = await fs.readFile(`${website}/next.config.ts`, "utf8");
  assert.ok(nextConfig.includes('"@": path.resolve(dirname, "src")'));
  assert.ok(nextConfig.indexOf('"@": path.resolve(dirname, "src")') < nextConfig.indexOf("extensionAlias"));
  assert.equal((await fs.lstat(`${website}/node_modules/typescript`)).isSymbolicLink(), true);
  // Idempotent: a second pass reports everything already present.
  const second = await applyWebsiteBuildRecipe(root);
  assert.deepEqual(second, { tsconfigBaseUrl: "present", nextConfigAlias: "present", typescriptLink: "present" });
});

test("build executor rejects scripts declaring an unapproved network mode", async (t) => {
  const { executor } = await executorFixture(t, { build: { command: "pnpm", args: ["build"], network: "host" } });
  await assert.rejects(
    () => executor.run({ candidateId: "candidate_1", worktreePath: "worktree", commit: "a".repeat(40), approvedScriptIds: ["build"], grant: { level: "L2" } }),
    /network mode is not approved/,
  );
});
