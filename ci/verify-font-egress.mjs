// Negative/positive verification for the COD-006 fix #11 font egress
// (user decision 2026-12-06, option A). Runs the real DockerSandboxRunner
// machinery against the pinned sandbox image and proves, from inside the
// build sandbox:
//   1. font-egress mode: https://fonts.googleapis.com is reachable
//      (CONNECT through the allowlist proxy + TLS + an HTTP response);
//   2. font-egress mode: https://example.com is NOT reachable;
//   3. font-egress mode: https://registry.npmjs.org is NOT reachable;
//   4. default mode (--network none): fonts.googleapis.com is NOT
//      reachable either — the default isolation is unchanged.
// Usage: node ci/verify-font-egress.mjs <image@sha256:digest>
// (or set SITEPILOT_SANDBOX_IMAGE). Requires a non-root user with Docker,
// i.e. the COD-006 CI workflow; it cannot run inside this dev VM.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { DockerSandboxRunner } from "../src/build-executor.js";

const PROBE = `
import net from "node:net";
import tls from "node:tls";

const [mode, host] = process.argv.slice(2);
const fail = (message) => { console.error("PROBE_FAIL " + message); process.exit(1); };
const deadline = setTimeout(() => fail("timeout"), 20000);

function getOverTls(socket) {
  const secure = tls.connect({ socket, servername: host });
  secure.once("error", (error) => fail("tls: " + error.message));
  secure.once("secureConnect", () => {
    secure.write("GET / HTTP/1.1\\r\\nHost: " + host + "\\r\\nConnection: close\\r\\n\\r\\n");
    secure.once("data", (chunk) => {
      const line = chunk.toString("utf8").split("\\r\\n")[0];
      if (!/^HTTP\\/1\\.1 \\d{3}/.test(line)) fail("no HTTP status line, got: " + line);
      console.log("PROBE_OK " + line);
      clearTimeout(deadline);
      process.exit(0);
    });
  });
}

if (mode === "direct") {
  const socket = tls.connect({ host, port: 443, servername: host });
  socket.once("error", (error) => fail("direct tls: " + error.message));
  socket.once("secureConnect", () => {
    socket.write("GET / HTTP/1.1\\r\\nHost: " + host + "\\r\\nConnection: close\\r\\n\\r\\n");
    socket.once("data", (chunk) => {
      const line = chunk.toString("utf8").split("\\r\\n")[0];
      if (!/^HTTP\\/1\\.1 \\d{3}/.test(line)) fail("no HTTP status line, got: " + line);
      console.log("PROBE_OK " + line);
      clearTimeout(deadline);
      process.exit(0);
    });
  });
} else if (mode === "proxy") {
  const proxy = new URL(process.env.HTTPS_PROXY || "");
  const socket = net.connect(Number(proxy.port), proxy.hostname);
  socket.once("error", (error) => fail("proxy connect: " + error.message));
  socket.once("connect", () => {
    socket.write("CONNECT " + host + ":443 HTTP/1.1\\r\\nHost: " + host + ":443\\r\\n\\r\\n");
    let buffer = Buffer.alloc(0);
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf("\\r\\n\\r\\n");
      if (end === -1) return;
      socket.off("data", onData);
      const status = Number(buffer.toString("utf8", 0, end).split(" ")[1]);
      if (status !== 200) fail("proxy refused CONNECT with " + status);
      getOverTls(socket);
    };
    socket.on("data", onData);
  });
} else {
  fail("unknown mode " + mode);
}
`;

const image = process.argv[2] || process.env.SITEPILOT_SANDBOX_IMAGE;
if (!image) {
  console.error("usage: node ci/verify-font-egress.mjs <image@sha256:digest>");
  process.exit(2);
}

const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-font-egress-"));
await fs.writeFile(path.join(workdir, "probe.mjs"), PROBE);
const sandbox = new DockerSandboxRunner({ image });

async function probe(mode, host, network) {
  try {
    const result = await sandbox.run("node", ["probe.mjs", mode, host], {
      cwd: workdir,
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
      ...(network ? { network } : {}),
    });
    return { ok: true, detail: String(result.stdout || "").trim() };
  } catch (error) {
    return { ok: false, detail: String(error.stdoutTail || error.stderrTail || error.message || "").split("\n").slice(-2).join(" ") };
  }
}

const checks = [
  { label: "font-egress allows fonts.googleapis.com", run: () => probe("proxy", "fonts.googleapis.com", "font-egress"), expectOk: true },
  { label: "font-egress blocks example.com", run: () => probe("proxy", "example.com", "font-egress"), expectOk: false },
  { label: "font-egress blocks registry.npmjs.org", run: () => probe("proxy", "registry.npmjs.org", "font-egress"), expectOk: false },
  { label: "default mode (network none) blocks fonts.googleapis.com", run: () => probe("direct", "fonts.googleapis.com"), expectOk: false },
];

let failures = 0;
for (const check of checks) {
  const result = await check.run();
  const passed = result.ok === check.expectOk;
  if (!passed) failures += 1;
  console.log(`[${passed ? "PASS" : "FAIL"}] ${check.label} — probe ${result.ok ? "succeeded" : "failed"}: ${result.detail}`);
}
await fs.rm(workdir, { recursive: true, force: true });
if (failures) {
  console.error(`font-egress verification failed: ${failures} of ${checks.length} checks did not match the policy`);
  process.exit(1);
}
console.log("font-egress verification passed: allowlist-only egress proven from inside the sandbox");
