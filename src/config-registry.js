import fs from "node:fs";
import path from "node:path";

import { PolicyError } from "./core.js";

// Product config registry — PRD-SITEATLAS decision P-4, Phase 1 minimal
// implementation (PRD §9). P-4 gives the unified product ONE config
// surface: every module's environment variables are registered here with
// their module, whether they are secret, and how they may be delivered.
//
// Rules this registry enforces (P-4 decisions 1-2):
//   - Secrets are delivered ONLY as environment values injected at runtime
//     or as credential-store references — never as plaintext key files in
//     the repo or data dirs. The GEO module's historical settings files
//     (unicorn-settings.json, ai-settings.json, written 0600 by its
//     settings page) are the known violation pattern: they are to be
//     migrated into credential storage at integration time, and
//     findPlaintextSecretFiles() exists so tests/CI can prove none remain.
//   - The GEO module's two model configs stay in separate partitions:
//     the judge model (GEO_AI_*, operator asset shared by all brands) and
//     the platform/upstream config (UNICORN_GEO_*) must not be mixed.
//
// This module is new in Phase 1. It documents and validates the config
// surface; it does not change how any existing module reads its env.
// Entry purposes were taken from the modules' actual code on 2026-12-07
// (delivery: src/*.js, retrieval: backend/codeatlas/settings.py,
// geo: services + lib).

export const CONFIG_MODULES = Object.freeze(["delivery", "retrieval", "geo"]);

// Filenames that historically carried plaintext secrets in the GEO module.
// Presence of any of these inside the product tree is a P-4 violation.
export const PLAINTEXT_SECRET_FILES = Object.freeze(["unicorn-settings.json", "ai-settings.json"]);

const entry = (module, name, { secret = false, delivery = "env", group = null, purpose }) =>
  Object.freeze({ module, name, secret, delivery, group, purpose });

export const CONFIG_REGISTRY = Object.freeze([
  // --- Delivery core (Node, repo root src/) ---
  entry("delivery", "SITEPILOT_API_TOKEN", { secret: true, purpose: "API operator token (service credential after P-1)" }),
  entry("delivery", "SITEPILOT_REVIEW_TOKEN", { secret: true, purpose: "Reviewer token (transitional; review moves to account roles under P-1)" }),
  entry("delivery", "SITEPILOT_REVIEWER_ID", { purpose: "Reviewer identity recorded in audit events" }),
  entry("delivery", "SITEPILOT_MODEL_API_KEY", { secret: true, delivery: "vault-ref", purpose: "Delivery pipeline model API key" }),
  entry("delivery", "SITEPILOT_DB_FILE", { purpose: "Delivery business database path (SQLite)" }),
  entry("delivery", "SITEPILOT_STATE_FILE", { purpose: "Delivery state file path (SQLite)" }),
  entry("delivery", "SITEPILOT_GRANTS_DB", { purpose: "L2 grant store path (SQLite)" }),
  entry("delivery", "SITEPILOT_HOST", { purpose: "HTTP bind host" }),
  entry("delivery", "PORT", { purpose: "HTTP bind port" }),
  entry("delivery", "SITEPILOT_SANDBOX_IMAGE", { purpose: "Candidate build sandbox image" }),
  entry("delivery", "PAYLOAD_SECRET", { secret: true, purpose: "Payload CMS secret for candidate sites" }),
  entry("delivery", "PREVIEW_SECRET", { secret: true, purpose: "Preview link signing secret" }),
  entry("delivery", "CODEATLAS_MCP_TOKEN", { secret: true, purpose: "Internal service credential for the co-deployed retrieval module (stdio tool boundary, Phase 2 R-0)" }),
  entry("delivery", "CODEATLAS_REPOSITORIES", { purpose: "Repository allowlist for retrieval evidence (internal wiring, Phase 2 R-0)" }),
  entry("delivery", "SITEATLAS_RETRIEVAL_DIR", { purpose: "Retrieval module backend directory (internal wiring; defaults to in-repo modules/retrieval/backend)" }),
  entry("delivery", "SITEATLAS_RETRIEVAL_COMMAND", { purpose: "Retrieval module stdio entry point executable (internal wiring; defaults to the module venv's codeatlas-mcp)" }),
  entry("delivery", "SITEATLAS_OPS_DB_FILE", { purpose: "Operations store path (SQLite): servers, deployments, backups, health, orders (Phase 4, module 4)" }),
  entry("delivery", "SITEATLAS_OPS_BACKUP_DIR", { purpose: "Backup target root on managed hosts (Phase 4, O-8)" }),
  // Embedding provider reservation (burn3 retrieval eval): env-only
  // interface, no implementation wired. resolveEmbeddingProvider()
  // reports mode "lexical" in every state; semantic retrieval is P2
  // until measured lexical failure (docs/retrieval-eval-report.md).
  entry("delivery", "SITEATLAS_EMBEDDING_PROVIDER", { purpose: "Reserved embedding provider name for delivery evidence retrieval (not implemented; retrieval stays lexical)" }),
  entry("delivery", "SITEATLAS_EMBEDDING_BASE_URL", { purpose: "Reserved embedding provider base URL (not implemented; retrieval stays lexical)" }),
  entry("delivery", "SITEATLAS_EMBEDDING_MODEL", { purpose: "Reserved embedding model name (not implemented; retrieval stays lexical)" }),
  entry("delivery", "SITEATLAS_EMBEDDING_API_KEY", { secret: true, delivery: "vault-ref", purpose: "Reserved embedding provider API key (not implemented; never read by current lexical retrieval)" }),

  // --- Retrieval module (CodeAtlas backend, modules/retrieval) ---
  entry("retrieval", "CODEATLAS_ENV", { purpose: "Runtime environment name" }),
  entry("retrieval", "CODEATLAS_DATA_DIR", { purpose: "Retrieval data dir (repositories, Chroma store)" }),
  entry("retrieval", "CODEATLAS_PUBLIC_ORIGIN", { purpose: "Public origin for cookies/links" }),
  entry("retrieval", "CODEATLAS_COOKIE_SECURE", { purpose: "Secure cookie flag" }),
  entry("retrieval", "CODEATLAS_EMBEDDING_MODE", { purpose: "Embedding mode (remote API or local hash fallback)" }),
  entry("retrieval", "CODEATLAS_EMBEDDING_BASE_URL", { purpose: "Embedding provider base URL (OpenAI-compatible)" }),
  entry("retrieval", "CODEATLAS_EMBEDDING_MODEL", { purpose: "Embedding model name" }),
  entry("retrieval", "CODEATLAS_EMBEDDING_DIMENSION", { purpose: "Embedding vector dimension" }),
  entry("retrieval", "CODEATLAS_EMBEDDING_API_KEY", { secret: true, delivery: "vault-ref", purpose: "Embedding provider API key" }),
  entry("retrieval", "CODEATLAS_LLM_BASE_URL", { purpose: "Chat/LLM provider base URL" }),
  entry("retrieval", "CODEATLAS_LLM_MODEL", { purpose: "Chat/LLM model name" }),
  entry("retrieval", "CODEATLAS_LLM_API_KEY", { secret: true, delivery: "vault-ref", purpose: "Chat/LLM provider API key" }),
  entry("retrieval", "CODEATLAS_MCP_TOKEN", { secret: true, purpose: "Service credential the retrieval module's stdio entry resolves to a token identity (internal tool boundary, R-11/R-13)" }),
  entry("retrieval", "CODEATLAS_EMBEDDING_MAX_INPUT_CHARS", { purpose: "Per-input character limit enforced before embedding; longer chunks are isolated (R-6)" }),

  // --- GEO module (geo-monitor, modules/geo) ---
  entry("geo", "UNICORN_GEO_API_KEY", { secret: true, delivery: "vault-ref", group: "platform-upstream", purpose: "独角兽GEO OpenAPI key (X-API-Key)" }),
  entry("geo", "UNICORN_GEO_WORKSPACE", { group: "platform-upstream", purpose: "独角兽GEO workspace id (X-Active-Workspace)" }),
  entry("geo", "UNICORN_GEO_ENV_ONLY", { group: "platform-upstream", purpose: "P-4 integrated mode (Phase 3): when 1, the GEO service reads upstream credentials only from env and never reads or writes the plaintext unicorn-settings.json file" }),
  entry("geo", "SITEATLAS_ENTITY_MAP_FILE", { group: "platform-upstream", purpose: "Path to the platform entity-map SQLite store (P-2); the GEO service reads it read-only to map JWT tenant_id (organization id) to linked GEO brands (Phase 3)" }),
  entry("geo", "UNICORN_OWNER_TENANT", { group: "platform-upstream", purpose: "Operator tenant that owns the upstream account; other tenants enter only through the P-2 entity map (Phase 3)" }),
  entry("geo", "GEO_AI_API_KEY", { secret: true, delivery: "vault-ref", group: "judge-model", purpose: "Judge model API key — operator asset, shared by all brands (P-4 decision 2)" }),
  entry("geo", "GEO_AI_BASE_URL", { group: "judge-model", purpose: "Judge model base URL" }),
  entry("geo", "GEO_AI_MODEL", { group: "judge-model", purpose: "Judge model name" }),
  entry("geo", "MONITOR_ADMIN_TOKEN", { secret: true, purpose: "Monitor service admin token" }),
  entry("geo", "MONITOR_JWT_SECRET", { secret: true, purpose: "Subscription-site embed JWT bridge secret (P-1 decision 3)" }),
  entry("geo", "MONITOR_DATA_DIR", { purpose: "Monitor service data dir (mirror SQLite, replay archive)" }),
  entry("geo", "SUPABASE_SERVICE_ROLE_KEY", { secret: true, delivery: "vault-ref", purpose: "Supabase service role key (Next.js side)" }),
  entry("geo", "GEO_MONITOR_ACCESS_TOKEN", { secret: true, purpose: "GEO web access token (single-operator mode)" }),
]);

// Registry self-check: shape and uniqueness are invariants, verified at
// module load so a bad edit fails fast everywhere the registry is used.
(function validateRegistry() {
  const seen = new Set();
  for (const e of CONFIG_REGISTRY) {
    if (!CONFIG_MODULES.includes(e.module)) throw new PolicyError(`Config registry: unknown module ${e.module}`, "INVALID_INPUT");
    if (typeof e.name !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(e.name)) throw new PolicyError(`Config registry: bad variable name ${e.name}`, "INVALID_INPUT");
    if (typeof e.secret !== "boolean" || !["env", "vault-ref"].includes(e.delivery)) throw new PolicyError(`Config registry: bad entry for ${e.name}`, "INVALID_INPUT");
    if (typeof e.purpose !== "string" || !e.purpose.trim()) throw new PolicyError(`Config registry: missing purpose for ${e.name}`, "INVALID_INPUT");
    const key = `${e.module}:${e.name}`;
    if (seen.has(key)) throw new PolicyError(`Config registry: duplicate entry ${key}`, "INVALID_INPUT");
    seen.add(key);
  }
})();

export function listConfigEntries(module = null) {
  if (module !== null && !CONFIG_MODULES.includes(module)) throw new PolicyError(`Unknown config module: ${module}`, "INVALID_INPUT");
  return CONFIG_REGISTRY.filter((e) => module === null || e.module === module);
}

const SECRET_LIKE = /(SECRET|TOKEN|API_KEY|PASSWORD|PRIVATE_KEY)/;

// Validate a candidate environment (plain object, e.g. process.env)
// against the registry. Returns a list of problems; empty means clean.
// Two problem classes: secret-looking variables the registry does not
// know (an unregistered secret is an unmanaged secret), and registered
// secrets whose value points at a plaintext settings file (the GEO
// module's historical violation pattern — a key must BE the injected
// value or a vault reference, never a path to a plaintext file).
export function validateConfigEnv(env, { module = null } = {}) {
  const entries = listConfigEntries(module);
  const known = new Set(entries.map((e) => e.name));
  const problems = [];
  for (const [name, value] of Object.entries(env ?? {})) {
    if (SECRET_LIKE.test(name) && !known.has(name) && module === null) {
      problems.push(`${name}: secret-looking variable is not in the config registry`);
    }
    if (typeof value === "string" && PLAINTEXT_SECRET_FILES.some((f) => value.endsWith(f))) {
      problems.push(`${name}: value points at plaintext secret file ${value}; secrets must be injected values or vault references (P-4)`);
    }
  }
  for (const e of entries) {
    if (e.secret && typeof env?.[e.name] === "string" && env[e.name].includes("unicorn-settings.json")) {
      problems.push(`${e.name}: secret delivered via plaintext settings file (P-4 violation)`);
    }
  }
  return problems;
}

// Scan a directory tree for plaintext secret files (P-4 violation
// pattern). Bounded: skips .git and node_modules, caps depth and results.
// Returns repo-relative-style paths (as given root + relative suffix).
export function findPlaintextSecretFiles(rootDir, { maxDepth = 6, maxResults = 50 } = {}) {
  const found = [];
  const walk = (dir, depth) => {
    if (found.length >= maxResults) return;
    let names;
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (found.length >= maxResults) return;
      const full = path.join(dir, name);
      if (name === ".git" || name === "node_modules") continue;
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.isDirectory()) { if (depth < maxDepth) walk(full, depth + 1); }
      else if (PLAINTEXT_SECRET_FILES.includes(name)) found.push(full);
    }
  };
  walk(rootDir, 0);
  return found;
}
