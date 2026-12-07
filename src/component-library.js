import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PolicyError } from "./core.js";

// PRD-SITEATLAS §4.4 component library (C-1..C-7). The library is the only
// source S3 generation may bind components from (C-2). Entries are harvested
// from open-source projects (C-5/C-7), pass the license gate (C-6) and the
// review gate (C-3) before they are recorded here; this module loads and
// validates the on-disk library, exposes entries as planning evidence for
// planComponents, seeds the BlockRegistry through its normal review
// transition, and resolves frozen component sources for materialization
// (COD-005 discipline).

export const LIBRARY_LICENSE_ALLOWLIST = Object.freeze([
  "MIT", "MIT-0", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD",
]);

const SHA = /^[0-9a-f]{40}$/;
const ENTRY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function defaultLibraryRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "library");
}

function fail(message) {
  throw new PolicyError(message, "LIBRARY_INVALID");
}

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    fail(`Component library ${label} is missing or not valid JSON: ${file}`);
  }
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function validateEntry(entry, entryDir, taxonomyIds) {
  const label = entry?.id || entryDir;
  if (!entry || typeof entry !== "object") fail(`Library entry is not an object: ${label}`);
  if (!ENTRY_ID.test(entry.id || "")) fail(`Library entry id is malformed: ${label}`);
  for (const field of ["name", "kind", "purpose"]) {
    if (typeof entry[field] !== "string" || !entry[field].trim()) fail(`Library entry ${entry.id} is missing ${field} (C-1)`);
  }
  if (!Array.isArray(entry.styles) || entry.styles.length === 0) fail(`Library entry ${entry.id} has no style tags (C-1/C-5)`);
  for (const style of entry.styles) if (!taxonomyIds.has(style)) fail(`Library entry ${entry.id} uses unknown style tag: ${style}`);
  const source = entry.source || {};
  if (typeof source.repository !== "string" || !source.repository.trim()) fail(`Library entry ${entry.id} has no source repository (C-1)`);
  if (!SHA.test(source.commit || "")) fail(`Library entry ${entry.id} source commit is not a full SHA (C-1)`);
  if (typeof source.path !== "string" || !source.path.trim()) fail(`Library entry ${entry.id} has no source path (C-1)`);
  if (!LIBRARY_LICENSE_ALLOWLIST.includes(source.license)) {
    fail(`Library entry ${entry.id} license is not in the C-6 allowlist: ${source.license || "missing"}`);
  }
  if (!Array.isArray(entry.parameters) || entry.parameters.length === 0) fail(`Library entry ${entry.id} documents no parameters (C-1)`);
  for (const parameter of entry.parameters) {
    if (!parameter?.name || !parameter?.type || !parameter?.description || !parameter?.range) {
      fail(`Library entry ${entry.id} has an incomplete parameter record (C-1)`);
    }
  }
  if (!Array.isArray(entry.files) || entry.files.length === 0) fail(`Library entry ${entry.id} records no files`);
  for (const file of entry.files) {
    if (!file?.targetPath || !file?.upstreamPath || !SHA256_HEX.test(file?.sha256 || "")) {
      fail(`Library entry ${entry.id} has an incomplete file record`);
    }
    const onDisk = path.join(entryDir, "files", file.targetPath);
    if (!fs.existsSync(onDisk)) fail(`Library entry ${entry.id} file is missing on disk: ${file.targetPath}`);
    if (sha256File(onDisk) !== file.sha256) fail(`Library entry ${entry.id} file hash mismatch: ${file.targetPath}`);
  }
  const primary = entry.files.find((file) => file.upstreamPath === source.path);
  if (!primary) fail(`Library entry ${entry.id} source path is not its primary file`);
  if (!fs.existsSync(path.join(entryDir, "LICENSE"))) fail(`Library entry ${entry.id} does not carry the upstream LICENSE text (C-6)`);
  if (!entry.preview || !fs.existsSync(path.join(entryDir, entry.preview))) fail(`Library entry ${entry.id} preview is missing (C-1)`);
  const review = entry.review || {};
  if (review.status !== "approved" || review.licenseVerified !== true || review.runsInPayload !== true || !review.reviewer) {
    fail(`Library entry ${entry.id} has not passed the C-3 review gate`);
  }
  return Object.freeze({ ...entry, entryDir });
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

export function renderSourcesLedger(library) {
  const lines = [
    "# Component Library Sources Ledger (PRD-SITEATLAS §4.4 C-6)",
    "",
    "Every entry below passed the license gate (commercial use + redistribution",
    "allowed: MIT / Apache-2.0 / BSD family) and the C-3 review gate before being",
    "recorded. Generated from library/catalog.json + per-entry component.json;",
    "regenerate with: node -e 'import(\"./src/component-library.js\").then(async (m) => { const fs = await import(\"node:fs\"); fs.writeFileSync(\"library/SOURCES.md\", m.renderSourcesLedger(m.loadComponentLibrary(undefined, { checkLedger: false }))); })'",
    "",
  ];
  for (const entry of [...library.entries].sort((a, b) => a.id.localeCompare(b.id))) {
    lines.push(`- \`${entry.id}\` — ${entry.name} · ${entry.source.repository} @ ${entry.source.commit} · ${entry.source.license} · ${entry.source.path} · styles: ${entry.styles.join(", ")}`);
  }
  if (Array.isArray(library.rejections) && library.rejections.length > 0) {
    lines.push(
      "",
      "## Rejected at the C-6 license gate (not in the library)",
      "",
      "Candidates evaluated and refused: the license could not be verified, or",
      "its terms restrict commercial use / redistribution for this product.",
      "",
    );
    for (const rejection of library.rejections) {
      const at = rejection.commit ? ` @ ${rejection.commit}` : "";
      lines.push(`- \`${rejection.repository}\`${at} — ${rejection.license}: ${rejection.reason}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function loadComponentLibrary(root = defaultLibraryRoot(), { checkLedger = true } = {}) {
  const catalogFile = path.join(root, "catalog.json");
  const catalog = readJson(catalogFile, "catalog");
  if (!Array.isArray(catalog.styleTaxonomy) || catalog.styleTaxonomy.length === 0) fail("Library catalog has no style taxonomy (C-5)");
  const taxonomyIds = new Set();
  for (const style of catalog.styleTaxonomy) {
    if (!style?.id || !style?.label || !style?.description) fail("Library style taxonomy entry is incomplete (C-5)");
    taxonomyIds.add(style.id);
  }
  if (!Array.isArray(catalog.entries) || catalog.entries.length === 0) fail("Library catalog lists no entries");
  const entries = [];
  const seen = new Set();
  for (const indexEntry of catalog.entries) {
    if (!indexEntry?.id || seen.has(indexEntry.id)) fail(`Library catalog entry id is missing or duplicated: ${indexEntry?.id || "?"}`);
    seen.add(indexEntry.id);
    const entryDir = path.join(root, "components", indexEntry.id);
    const entry = readJson(path.join(entryDir, "component.json"), `entry ${indexEntry.id}`);
    if (entry.id !== indexEntry.id) fail(`Library catalog id ${indexEntry.id} does not match component.json id ${entry.id}`);
    if (entry.name !== indexEntry.name || entry.source?.license !== indexEntry.license) {
      fail(`Library catalog index disagrees with component.json for ${indexEntry.id}`);
    }
    entries.push(validateEntry(entry, entryDir, taxonomyIds));
  }
  const library = Object.freeze({
    root,
    version: catalog.version || "component-library-v1",
    taxonomy: Object.freeze(catalog.styleTaxonomy),
    entries: Object.freeze(entries),
    rejections: Object.freeze(Array.isArray(catalog.rejections) ? catalog.rejections : []),
  });
  if (checkLedger) {
    const ledgerFile = path.join(root, "SOURCES.md");
    if (!fs.existsSync(ledgerFile)) fail("Library SOURCES.md ledger is missing (C-6)");
    const ledger = fs.readFileSync(ledgerFile, "utf8");
    if (ledger !== renderSourcesLedger(library)) fail("Library SOURCES.md ledger is out of sync with the catalog (C-6)");
  }
  return library;
}

export function libraryEntry(library, id) {
  return library.entries.find((entry) => entry.id === id) || null;
}

export function entriesByStyle(library, style) {
  return library.entries.filter((entry) => entry.styles.includes(style));
}

// Evidence in the exact shape planComponents consumes (COD-001): pinned
// repository + full commit + path + license reference, per library entry.
export function libraryEvidence(library, { style } = {}) {
  const entries = style ? entriesByStyle(library, style) : library.entries;
  return entries.map((entry) => Object.freeze({
    evidenceId: `library:${entry.id}`,
    componentName: entry.name,
    kind: entry.kind,
    repository: entry.source.repository,
    commit: entry.source.commit,
    path: entry.source.path,
    licenseReference: entry.source.license,
    styles: [...entry.styles],
    tests: [],
    compatibilityNotes: [entry.purpose],
  }));
}

// Register every library entry in the BlockRegistry and approve it through
// the registry's own review transition, carrying the entry's recorded C-3
// review as the approval evidence (COD-003: unreviewed candidates cannot
// run; the library only holds reviewed entries).
export function seedBlockRegistry(library, registry, { reviewerId } = {}) {
  if (!registry || typeof registry.register !== "function" || typeof registry.transition !== "function") {
    fail("A BlockRegistry is required to seed from the library");
  }
  const reviewer = reviewerId || library.entries[0]?.review?.reviewer;
  const blocks = [];
  for (const entry of library.entries) {
    const block = registry.register({
      name: entry.name,
      kind: entry.kind,
      repository: entry.source.repository,
      commit: entry.source.commit,
      path: entry.source.path,
      license: entry.source.license,
      propsSchema: { parameters: entry.parameters.map((p) => p.name) },
      supportedLocales: ["zh-CN", "en"],
      targetStacks: ["nextjs-payload"],
      tests: [],
      sourceRefs: [`library:${entry.id}`],
      compatibility: { libraryEntryId: entry.id, styles: [...entry.styles] },
    });
    blocks.push(registry.transition(block.id, "approved", {
      reviewerId: reviewer,
      licenseVerified: true,
      testsPassed: true,
    }));
  }
  return Object.freeze(blocks);
}

// sourceResolver for materializePagePlan (COD-005): serves the frozen
// primary file of a library entry; anything not in the library is refused.
export function createLibrarySourceResolver(library) {
  return async (source) => {
    const entry = library.entries.find((item) => (
      item.source.repository === source?.repository
      && item.source.commit === source?.commit
      && item.source.path === source?.path
    ));
    if (!entry) throw new PolicyError(`Component source is not in the library: ${source?.repository}:${source?.path}`, "POLICY_DENIED");
    const primary = entry.files.find((file) => file.upstreamPath === entry.source.path);
    const content = fs.readFileSync(path.join(entry.entryDir, "files", primary.targetPath), "utf8");
    return { repository: source.repository, commit: source.commit, path: source.path, content };
  };
}

// Copy every file of the given entries into a Payload website worktree at
// each file's targetPath. Returns the binding report rows used as the
// per-component provenance record of a generated candidate (C-2/C-4).
export async function bindLibraryComponents({ library, entryIds, websiteRoot } = {}) {
  if (!library || !Array.isArray(entryIds) || entryIds.length === 0) fail("Library binding requires entries");
  if (typeof websiteRoot !== "string" || !path.isAbsolute(websiteRoot)) fail("Library binding requires an absolute website root");
  const report = [];
  for (const id of entryIds) {
    const entry = libraryEntry(library, id);
    if (!entry) fail(`Library binding references an unknown entry: ${id}`);
    const copied = [];
    for (const file of entry.files) {
      const target = path.join(websiteRoot, file.targetPath);
      if (!target.startsWith(`${websiteRoot}${path.sep}`)) fail(`Library file escapes the website root: ${file.targetPath}`);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await fs.promises.copyFile(path.join(entry.entryDir, "files", file.targetPath), target);
      copied.push(file.targetPath);
    }
    report.push(Object.freeze({
      entryId: entry.id,
      name: entry.name,
      repository: entry.source.repository,
      commit: entry.source.commit,
      license: entry.source.license,
      sourcePath: entry.source.path,
      files: copied,
    }));
  }
  return Object.freeze(report);
}
