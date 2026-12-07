import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  RETRIEVAL_BACKEND_DIR,
  RetrievalStdioTransport,
  createRetrievalAdapterFromEnvironment,
} from "../src/codeatlas.js";

// Phase 2 (R-0/D-I1): the delivery core reaches the in-repo retrieval
// module by spawning its MCP stdio entry point as a child process. These
// tests exercise that transport against a fake MCP stdio server speaking
// the same newline-delimited JSON-RPC the real module speaks.
const FAKE_SERVER = `
const fs = require("node:fs");
const log = process.env.FAKE_MCP_LOG;
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (log) fs.appendFileSync(log, message.method + "\\n");
    if (process.env.FAKE_MCP_EXIT) process.exit(3);
    if (message.method === "initialize") {
      respond(message.id, { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "fake", version: "0" } });
    } else if (message.method === "tools/call") {
      const name = message.params.name;
      if (name === "list_repositories") {
        respond(message.id, { content: [{ type: "text", text: JSON.stringify([{ id: "repo-1" }]) }] });
      } else if (name === "search_code") {
        respond(message.id, { structuredContent: { results: [{ id: "hit-1" }] } });
      } else if (name === "fail_tool") {
        respond(message.id, { isError: true, content: [{ type: "text", text: "tool exploded" }] });
      } else if (name === "rpc_error") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "method not found" } }) + "\\n");
      }
    }
  }
});
function respond(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
}
`;

async function makeTransport(t, extraEnv = {}) {
  const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "retrieval-transport-"));
  const script = path.join(dir, "fake-mcp-server.cjs");
  const log = path.join(dir, "methods.log");
  await fsPromises.writeFile(script, FAKE_SERVER);
  const transport = new RetrievalStdioTransport({
    command: process.execPath,
    args: [script],
    env: { ...process.env, FAKE_MCP_LOG: log, ...extraEnv },
  });
  t.after(() => transport.close());
  return { transport, log };
}

test("internal stdio transport performs the MCP handshake once and unwraps tool results", async (t) => {
  const { transport, log } = await makeTransport(t);
  assert.deepEqual(await transport.callTool("list_repositories", {}), [{ id: "repo-1" }]);
  assert.deepEqual(await transport.callTool("search_code", { query: "hero" }), { results: [{ id: "hit-1" }] });
  const methods = fs.readFileSync(log, "utf8").trim().split("\n");
  assert.deepEqual(methods, ["initialize", "notifications/initialized", "tools/call", "tools/call"]);
});

test("internal stdio transport surfaces tool errors and JSON-RPC errors", async (t) => {
  const { transport } = await makeTransport(t);
  await assert.rejects(() => transport.callTool("fail_tool", {}), /tool exploded/);
  await assert.rejects(() => transport.callTool("rpc_error", {}), /method not found/);
});

test("internal stdio transport fails closed when the module process dies", async (t) => {
  const { transport } = await makeTransport(t, { FAKE_MCP_EXIT: "1" });
  await assert.rejects(() => transport.callTool("list_repositories", {}), /exited|timed out/);
  // The failure is latched: later calls fail immediately instead of
  // silently respawning or falling back to anything else.
  await assert.rejects(() => transport.callTool("list_repositories", {}), /exited|failed to start/);
});

test("retrieval backend dir resolves to the in-repo module", () => {
  assert.equal(fs.existsSync(path.join(RETRIEVAL_BACKEND_DIR, "codeatlas", "mcp_server.py")), true);
  assert.equal(fs.existsSync(path.join(RETRIEVAL_BACKEND_DIR, "pyproject.toml")), true);
});

test("environment factory wires the internal transport and rejects a missing entry point", () => {
  const saved = {
    token: process.env.CODEATLAS_MCP_TOKEN,
    command: process.env.SITEATLAS_RETRIEVAL_COMMAND,
    dir: process.env.SITEATLAS_RETRIEVAL_DIR,
  };
  try {
    process.env.CODEATLAS_MCP_TOKEN = "internal-test-credential";
    process.env.SITEATLAS_RETRIEVAL_COMMAND = "/nonexistent/codeatlas-mcp";
    assert.throws(() => createRetrievalAdapterFromEnvironment({ repositories: ["repo"] }), /entry point not found/);
    process.env.SITEATLAS_RETRIEVAL_COMMAND = process.execPath;
    const adapter = createRetrievalAdapterFromEnvironment({ repositories: ["repo"] });
    assert.equal(adapter.transport instanceof RetrievalStdioTransport, true);
    assert.equal(adapter.transport.command, process.execPath);
    delete process.env.CODEATLAS_MCP_TOKEN;
    assert.throws(() => createRetrievalAdapterFromEnvironment({ repositories: ["repo"] }), /CODEATLAS_MCP_TOKEN/);
  } finally {
    for (const [key, value] of [["CODEATLAS_MCP_TOKEN", saved.token], ["SITEATLAS_RETRIEVAL_COMMAND", saved.command], ["SITEATLAS_RETRIEVAL_DIR", saved.dir]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
