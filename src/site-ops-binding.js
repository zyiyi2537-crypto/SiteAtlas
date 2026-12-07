import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PolicyError } from "./core.js";

// Delivery binding for the O-12 site operations layer (PRD-SITEATLAS
// §7.4). The layer ships WITH every delivered site, independent of
// the managed-operations subscription, so it is bound into the
// candidate website worktree the same way library components are
// (src/component-library.js / src/payload-binding.js):
//
//   - the site-side package (site-ops/files/**) is copied into the
//     website tree at src/siteops/**;
//   - the shared engine (src/site-ops-policy.js, src/site-ops-agent.js)
//     is copied verbatim into src/siteops/engine/*.mjs — one engine
//     source of truth, hash-recorded here (COD-005 provenance
//     discipline; the only edit is the sibling import specifier
//     .js -> .mjs);
//   - the Payload plugin is registered in src/plugins/index.ts;
//   - the website's package.json gains the two Pi runtime
//     dependencies, pinned to the exact versions the delivery core
//     itself uses (root package.json is the single source);
//   - a binding report (src/generated/siteops-binding.json) records
//     every copied file with its sha256.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export const SITE_OPS_PACKAGE_FILES = Object.freeze([
  "src/siteops/plugin.ts",
  "src/siteops/collections.ts",
  "src/siteops/globals.ts",
  "src/siteops/audit.ts",
  "src/siteops/payload-cms.ts",
  "src/siteops/model-runtime.ts",
  "src/siteops/service.ts",
  "src/siteops/endpoints.ts",
  "src/siteops/engine/site-ops-agent.d.mts",
  "src/siteops/engine/site-ops-policy.d.mts",
]);

export const SITE_OPS_ENGINE_FILES = Object.freeze([
  Object.freeze({ source: "src/site-ops-policy.js", target: "src/siteops/engine/site-ops-policy.mjs", rewriteImport: null }),
  Object.freeze({ source: "src/site-ops-agent.js", target: "src/siteops/engine/site-ops-agent.mjs", rewriteImport: Object.freeze({ from: 'from "./site-ops-policy.js"', to: 'from "./site-ops-policy.mjs"' }) }),
]);

export const SITE_OPS_DEPENDENCIES = Object.freeze(["@earendil-works/pi-agent-core", "@earendil-works/pi-ai"]);

const PLUGINS_FILE = "src/plugins/index.ts";
const PLUGINS_ANCHOR = "export const plugins: Plugin[] = [";
const PLUGIN_IMPORT = "import { siteOpsPlugin } from '@/siteops/plugin'";
const REPORT_FILE = "src/generated/siteops-binding.json";

function relativeFile(value, label) {
  if (typeof value !== "string" || !value.trim() || path.isAbsolute(value) || value.split(/[\\/]/).includes("..")) {
    throw new PolicyError(`${label} must be an internal relative path`, "POLICY_DENIED");
  }
  const normalized = value.replaceAll("\\", "/");
  if (/(^|\/)\.(?:env|git)(?:\/|$)|(^|\/)(?:node_modules|secrets?)(?:\/|$)/i.test(normalized)) {
    throw new PolicyError(`${label} is not writable`, "POLICY_DENIED");
  }
  return normalized;
}

function inside(root, target, label) {
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new PolicyError(`${label} escapes configured root`, "POLICY_DENIED");
  return target;
}

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

async function readBounded(root, file, label) {
  const target = inside(root, path.resolve(root, file), label);
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new PolicyError(`${label} is not a bounded file: ${file}`, "SOURCE_INVALID");
  const content = await fs.readFile(target);
  if (content.includes(0)) throw new PolicyError(`${label} contains binary data: ${file}`, "SOURCE_INVALID");
  return content;
}

async function writeBounded(root, file, content, label) {
  const target = inside(root, path.resolve(root, file), label);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
  return target;
}

export async function piDependencyVersions({ root = repoRoot } = {}) {
  const manifest = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
  const versions = {};
  for (const name of SITE_OPS_DEPENDENCIES) {
    const version = manifest.dependencies?.[name];
    if (typeof version !== "string" || !version) throw new PolicyError(`Delivery core does not pin ${name}`, "CONFIG_REQUIRED");
    versions[name] = version;
  }
  return Object.freeze(versions);
}

export async function bindSiteOpsLayer({ websiteRoot, packageRoot = path.join(repoRoot, "site-ops", "files"), coreRoot = repoRoot } = {}) {
  if (typeof websiteRoot !== "string" || !path.isAbsolute(websiteRoot)) throw new PolicyError("Website root must be an absolute path", "CONFIG_REQUIRED");
  const website = await fs.realpath(websiteRoot);
  const copied = [];

  // 1. Site-side package files, verbatim.
  for (const file of SITE_OPS_PACKAGE_FILES) {
    const content = await readBounded(packageRoot, relativeFile(file, "Site ops package path"), "Site ops package file");
    await writeBounded(website, file, content, "Site ops target");
    copied.push({ sourcePath: `site-ops/files/${file}`, targetPath: file, sha256: sha256(content) });
  }

  // 2. Shared engine files, verbatim except the sibling import
  //    specifier (.js -> .mjs) in the agent module.
  for (const engineFile of SITE_OPS_ENGINE_FILES) {
    let content = await readBounded(coreRoot, relativeFile(engineFile.source, "Site ops engine path"), "Site ops engine file");
    if (engineFile.rewriteImport) {
      const text = content.toString("utf8");
      if (!text.includes(engineFile.rewriteImport.from)) throw new PolicyError(`Engine import anchor not found in ${engineFile.source}`, "SOURCE_INVALID");
      content = Buffer.from(text.replace(engineFile.rewriteImport.from, engineFile.rewriteImport.to), "utf8");
    }
    await writeBounded(website, engineFile.target, content, "Site ops engine target");
    copied.push({ sourcePath: engineFile.source, targetPath: engineFile.target, sha256: sha256(content) });
  }

  // 3. Register the plugin in the website's plugin list.
  const pluginsPath = inside(website, path.resolve(website, PLUGINS_FILE), "Plugins file");
  const pluginsSource = (await readBounded(website, PLUGINS_FILE, "Plugins file")).toString("utf8");
  if (pluginsSource.includes(PLUGIN_IMPORT) || pluginsSource.includes("siteOpsPlugin()")) {
    throw new PolicyError("Site operations layer is already bound into this website tree", "SITEOPS_ALREADY_BOUND");
  }
  if (!pluginsSource.includes(PLUGINS_ANCHOR)) throw new PolicyError("Plugins anchor not found in src/plugins/index.ts", "SOURCE_INVALID");
  const patchedPlugins = pluginsSource.replace(
    PLUGINS_ANCHOR,
    `${PLUGIN_IMPORT}\n\n${PLUGINS_ANCHOR}\n  siteOpsPlugin(),`,
  );
  await fs.writeFile(pluginsPath, patchedPlugins, "utf8");

  // 4. Pin the Pi runtime dependencies into the website manifest.
  const versions = await piDependencyVersions({ root: coreRoot });
  const packagePath = inside(website, path.resolve(website, "package.json"), "Website package.json");
  const websitePackage = JSON.parse((await readBounded(website, "package.json", "Website package.json")).toString("utf8"));
  websitePackage.dependencies = websitePackage.dependencies || {};
  for (const [name, version] of Object.entries(versions)) {
    const existing = websitePackage.dependencies[name];
    if (existing !== undefined && existing !== version) {
      throw new PolicyError(`Website already depends on ${name}@${existing}; binding pins ${version}`, "DEPENDENCY_CONFLICT");
    }
    websitePackage.dependencies[name] = version;
  }
  await fs.writeFile(packagePath, `${JSON.stringify(websitePackage, null, 2)}\n`, "utf8");

  // 5. Binding report (provenance for every shipped file).
  const report = Object.freeze({
    schemaVersion: "siteops-binding-v1",
    layer: "site-ops",
    requirement: "O-12",
    files: Object.freeze(copied.map((row) => Object.freeze(row))),
    plugin: Object.freeze({ file: PLUGINS_FILE, registration: "siteOpsPlugin()" }),
    dependencies: versions,
  });
  await writeBounded(website, REPORT_FILE, Buffer.from(`${JSON.stringify(report, null, 2)}\n`, "utf8"), "Site ops binding report");
  return Object.freeze({ ...report, reportPath: REPORT_FILE });
}

export async function verifySiteOpsBinding({ websiteRoot } = {}) {
  if (typeof websiteRoot !== "string" || !path.isAbsolute(websiteRoot)) throw new PolicyError("Website root must be an absolute path", "CONFIG_REQUIRED");
  const website = await fs.realpath(websiteRoot);
  const report = JSON.parse((await readBounded(website, REPORT_FILE, "Site ops binding report")).toString("utf8"));
  if (report.schemaVersion !== "siteops-binding-v1" || !Array.isArray(report.files)) throw new PolicyError("Site ops binding report is stale", "STALE_REVISION");
  for (const file of report.files) {
    const content = await readBounded(website, relativeFile(file.targetPath, "Site ops bound file"), "Site ops bound file");
    if (sha256(content) !== file.sha256) throw new PolicyError(`Site ops bound file changed: ${file.targetPath}`, "STALE_REVISION");
  }
  const pluginsSource = (await readBounded(website, PLUGINS_FILE, "Plugins file")).toString("utf8");
  if (!pluginsSource.includes(PLUGIN_IMPORT) || !pluginsSource.includes("siteOpsPlugin()")) throw new PolicyError("Site ops plugin registration is missing", "STALE_REVISION");
  return report;
}
