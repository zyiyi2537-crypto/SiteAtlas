import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PolicyError } from "./core.js";

// Phase 2 (PRD-SITEATLAS R-0/D-I1): the retrieval module is an in-repo,
// co-deployed component — modules/retrieval — not an external service.
// The core reaches it by spawning the module's own MCP stdio entry point
// (the `codeatlas-mcp` console script) as a child process and speaking
// the MCP tool contract (R-11) over stdio. There is no retrieval URL
// anywhere in the product configuration anymore.
export const RETRIEVAL_BACKEND_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "modules",
  "retrieval",
  "backend",
);

const FULL_SHA = /^[0-9a-f]{40}$/i;

function requireCommit(commit) {
  if (typeof commit !== "string" || !FULL_SHA.test(commit)) {
    throw new PolicyError("CodeAtlas evidence requires a full 40-character commit SHA", "REVISION_REQUIRED");
  }
  return commit.toLowerCase();
}

function normalizeRepository(value) {
  return typeof value === "string" ? value : value?.id || value?.repo || value?.repository;
}

function normalizeCommit(value) {
  return value?.commit || value?.metadata?.commit || value?.revision || "";
}

function normalizePath(value) {
  return value?.path || value?.metadata?.path || "";
}

function normalizeLocator(value) {
  const start = Number(value?.start_line || value?.metadata?.start_line || value?.line || 1);
  const end = Number(value?.end_line || value?.metadata?.end_line || value?.line || start);
  return { startLine: start, endLine: Math.max(start, end) };
}

function unwrapToolResult(result) {
  if (result?.isError) throw new Error(result.content?.map((part) => part.text || "").join(" ") || "CodeAtlas MCP tool failed");
  if (result?.structuredContent !== undefined) {
    const structured = result.structuredContent;
    return structured && typeof structured === "object" && Object.keys(structured).length === 1 && "result" in structured ? structured.result : structured;
  }
  const text = result?.content?.find((part) => part.type === "text")?.text;
  if (text === undefined) return result;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && Object.keys(parsed).length === 1 && "result" in parsed ? parsed.result : parsed;
  } catch { return text; }
}

export class RetrievalStdioTransport {
  // Internal transport to the in-repo retrieval module: spawns the
  // module's MCP stdio entry point as a co-deployed child process and
  // exchanges newline-delimited JSON-RPC with it. The child resolves the
  // service credential in its environment (CODEATLAS_MCP_TOKEN) to a
  // token identity on its side; no credential crosses the wire here.
  // Fail-closed throughout: a child that cannot start, exits, speaks
  // garbage, or times out fails the call — there is no fallback path.
  constructor({ command, args = [], cwd, env = {}, spawnImpl = spawn, requestTimeoutMs = 120000 } = {}) {
    if (!command || typeof command !== "string") throw new PolicyError("Retrieval module command is required", "CONFIG_REQUIRED");
    if (typeof spawnImpl !== "function") throw new PolicyError("Retrieval transport requires a spawn implementation", "CONFIG_REQUIRED");
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.env = env;
    this.spawnImpl = spawnImpl;
    this.requestTimeoutMs = requestTimeoutMs;
    this.requestId = 0;
    this.initialized = false;
    this.child = null;
    this.startError = null;
    this.pending = new Map();
    this.stdoutBuffer = "";
    this.stderrTail = "";
  }

  async callTool(name, arguments_) {
    await this.initialize();
    return this.request("tools/call", { name, arguments: arguments_ });
  }

  async initialize() {
    if (this.initialized) return;
    const response = await this.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "siteatlas", version: "0.1.0" },
    });
    if (!response?.protocolVersion) throw new Error("Retrieval module initialize returned no protocol version");
    this.notify("notifications/initialized", {});
    this.initialized = true;
  }

  notify(method, params) {
    this.write({ jsonrpc: "2.0", method, params });
  }

  async request(method, params) {
    const child = this.ensureChild();
    const id = ++this.requestId;
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.fail(new Error(`Retrieval module request timed out: ${method}`));
        reject(new Error(`Retrieval module request timed out: ${method}`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    try {
      this.write({ jsonrpc: "2.0", id, method, params });
    } catch (error) {
      const entry = this.pending.get(id);
      if (entry) { clearTimeout(entry.timer); this.pending.delete(id); }
      throw error;
    }
    const message = await result;
    if (message?.error) throw new Error(message.error.message || `Retrieval module error: ${method}`);
    return unwrapToolResult(message?.result ?? message);
  }

  ensureChild() {
    if (this.startError) throw this.startError;
    if (this.child) return this.child;
    let child;
    try {
      child = this.spawnImpl(this.command, this.args, {
        cwd: this.cwd,
        env: this.env,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      this.startError = new Error(`Retrieval module failed to start (${this.command}): ${error.message}`);
      throw this.startError;
    }
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.onStdout(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { this.stderrTail = (this.stderrTail + chunk).slice(-8192); });
    child.on("error", (error) => this.fail(new Error(`Retrieval module process error: ${error.message}`)));
    child.on("exit", (code, signal) => {
      if (this.child) this.fail(new Error(`Retrieval module exited (code ${code}, signal ${signal})${this.stderrTail ? `: ${this.stderrTail.trim().split("\n").at(-1)}` : ""}`));
    });
    return child;
  }

  write(payload) {
    const child = this.ensureChild();
    if (!child.stdin.writable) throw new Error("Retrieval module stdin is not writable");
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  onStdout(chunk) {
    this.stdoutBuffer += chunk;
    let newline;
    while ((newline = this.stdoutBuffer.indexOf("\n")) >= 0) {
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (line) this.onMessage(line);
    }
  }

  onMessage(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.fail(new Error("Retrieval module sent a non-JSON line on stdout"));
      return;
    }
    if (message.id !== undefined && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      entry.resolve(message);
      return;
    }
    if (message.method && message.id !== undefined) {
      // Server-initiated request (e.g. ping): answer with an empty result.
      try { this.write({ jsonrpc: "2.0", id: message.id, result: {} }); } catch { /* child already failing */ }
    }
    // Notifications and unmatched messages carry no caller: ignore.
  }

  fail(error) {
    if (this.startError) error = this.startError;
    else this.startError = error;
    const child = this.child;
    this.child = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
    if (child) { try { child.kill("SIGTERM"); } catch { /* already gone */ } }
  }

  close() {
    const child = this.child;
    this.child = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("Retrieval transport closed"));
    }
    this.pending.clear();
    if (child) { try { child.kill("SIGTERM"); } catch { /* already gone */ } }
  }
}

export class CodeAtlasMcpAdapter {
  constructor({ transport, repositories = [], licenseReferences = {} } = {}) {
    if (!transport || typeof transport.callTool !== "function") throw new PolicyError("CodeAtlas MCP transport is required", "CONFIG_REQUIRED");
    this.transport = transport;
    this.repositories = new Set(repositories);
    this.licenseReferences = { ...licenseReferences };
  }

  assertRepository(repository) {
    if (!repository || !this.repositories.has(repository)) {
      throw new PolicyError(`CodeAtlas repository is outside the allowlist: ${repository || "missing"}`, "REPOSITORY_DENIED");
    }
  }

  assertEvidence(evidence, expectedCommit) {
    const repository = normalizeRepository(evidence);
    const commit = requireCommit(normalizeCommit(evidence));
    this.assertRepository(repository);
    if (commit !== requireCommit(expectedCommit)) {
      throw new PolicyError("CodeAtlas result does not match the frozen source commit", "STALE_REVISION");
    }
    return { repository, commit };
  }

  async conventions({ language = "", framework = "", task = "" } = {}) {
    return this.transport.callTool("get_company_conventions", { language, framework, task });
  }

  async indexStatus() {
    return this.transport.callTool("index_status", {});
  }

  async search({ query, repository, expectedCommit, language, topK = 5 } = {}) {
    this.assertRepository(repository);
    const frozenCommit = requireCommit(expectedCommit);
    const raw = await this.transport.callTool("search_code", { query, repository, language, top_k: topK });
    const rows = Array.isArray(raw) ? raw : raw?.results || [];
    return rows.map((value) => {
      const { repository: repo, commit } = this.assertEvidence(value, frozenCommit);
      const path = normalizePath(value);
      if (!path) throw new PolicyError("CodeAtlas result has no file path", "INVALID_EVIDENCE");
      return {
        repository: repo,
        commit,
        path,
        locator: normalizeLocator(value),
        licenseReference: this.licenseReferences[repo] || value.license_reference || null,
        indexStatus: value.index_status || "active",
        compatibilityNotes: value.compatibility_notes || [],
        evidenceId: crypto.createHash("sha256").update(`${repo}:${commit}:${path}:${JSON.stringify(normalizeLocator(value))}`).digest("hex"),
      };
    });
  }

  async getFile({ repository, path, expectedCommit, startLine = 1, endLine = 200 } = {}) {
    this.assertRepository(repository);
    const raw = await this.transport.callTool("get_file", { repository, path, start_line: startLine, end_line: endLine, commit: requireCommit(expectedCommit) });
    const { repository: repo, commit } = this.assertEvidence(raw, expectedCommit);
    return {
      repository: repo,
      commit,
      path: normalizePath(raw) || path,
      locator: normalizeLocator(raw),
      content: raw.content || "",
      licenseReference: this.licenseReferences[repo] || raw.license_reference || null,
    };
  }

  async getCompleteFile({ repository, path, expectedCommit, maxLines = 2000, maxBytes = 256 * 1024 } = {}) {
    if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > 2000 || !Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 256 * 1024) throw new PolicyError("Invalid source size limit", "INVALID_INPUT");
    let startLine = 1;
    let bytes = 0;
    const lines = [];
    while (startLine <= maxLines) {
      const page = await this.getFile({ repository, path, expectedCommit, startLine, endLine: Math.min(startLine + 199, maxLines) });
      if (page.path !== path || page.locator.startLine !== startLine) throw new PolicyError("CodeAtlas file page changed path or line", "STALE_REVISION");
      const numbered = page.content ? page.content.split("\n") : [];
      if (numbered.length > 200) throw new PolicyError("CodeAtlas file page exceeded 200 lines", "INVALID_EVIDENCE");
      if (numbered.length && page.locator.endLine !== startLine + numbered.length - 1) throw new PolicyError("CodeAtlas file page locator is inconsistent", "INVALID_EVIDENCE");
      for (const [index, line] of numbered.entries()) {
        const match = /^\s*(\d+): (.*)$/.exec(line);
        if (!match || Number(match[1]) !== startLine + index) throw new PolicyError("CodeAtlas file line numbering is invalid", "INVALID_EVIDENCE");
        lines.push(match[2]);
        bytes += Buffer.byteLength(match[2], "utf8") + 1;
        if (bytes > maxBytes) throw new PolicyError("CodeAtlas file exceeded source size limit", "INVALID_EVIDENCE");
      }
      if (numbered.length < 200) return { repository, commit: requireCommit(expectedCommit), path, content: lines.join("\n"), licenseReference: page.licenseReference };
      startLine += numbered.length;
    }
    throw new PolicyError("CodeAtlas file exceeded line limit or did not reach EOF", "INVALID_EVIDENCE");
  }
}

export class FixtureCodeAtlasTransport {
  constructor(fixtures = {}) { this.fixtures = fixtures; }
  async callTool(name, args) {
    const handler = this.fixtures[name];
    if (typeof handler !== "function") throw new Error(`No fixture for CodeAtlas tool: ${name}`);
    return handler(args);
  }
}

export function createRetrievalAdapterFromEnvironment({ repositories = [], licenseReferences = {} } = {}) {
  // Explicit internal wiring (R-0): the retrieval module ships in this
  // repository at modules/retrieval/backend; its stdio entry point is the
  // module venv's `codeatlas-mcp` script. Both the directory and the
  // command can be overridden by deployment configuration, but there is
  // deliberately no default beyond the in-repo layout and no remote
  // endpoint option. CODEATLAS_MCP_TOKEN is the internal service
  // credential the module resolves to a token identity (R-11/R-13).
  const token = process.env.CODEATLAS_MCP_TOKEN;
  if (!token) throw new PolicyError("CODEATLAS_MCP_TOKEN (internal retrieval service credential) is required", "CONFIG_REQUIRED");
  const backendDir = process.env.SITEATLAS_RETRIEVAL_DIR || RETRIEVAL_BACKEND_DIR;
  const command = process.env.SITEATLAS_RETRIEVAL_COMMAND || path.join(backendDir, ".venv", "bin", "codeatlas-mcp");
  if (!fs.existsSync(command)) {
    throw new PolicyError(`Retrieval module entry point not found at ${command}; build the module environment (uv sync in modules/retrieval/backend) or set SITEATLAS_RETRIEVAL_COMMAND`, "CONFIG_REQUIRED");
  }
  return new CodeAtlasMcpAdapter({
    repositories: repositories.length ? repositories : (process.env.CODEATLAS_REPOSITORIES || "").split(",").map((value) => value.trim()).filter(Boolean),
    licenseReferences,
    transport: new RetrievalStdioTransport({
      command,
      cwd: backendDir,
      env: { ...process.env, CODEATLAS_MCP_TOKEN: token },
    }),
  });
}
