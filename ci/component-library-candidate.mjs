// Component-library binding proof (PRD-SITEATLAS §4.4 C-2, §9 milestone exit).
//
// Generates a candidate page whose components come ONLY from the component
// library (library/), binds it into a sparse-fetched pinned Payload website
// worktree using the delivery core's own binding function, copies the bound
// library components' real files into the website tree, registers any block
// that is new to the template (Pages layout field + RenderBlocks) inside the
// worktree only, and writes a per-component provenance report (entry id +
// license). The workflow then builds the website with the template's own
// toolchain; this script fails loudly if any planned component is not a
// reviewed library entry.
//
// Usage:
//   node ci/component-library-candidate.mjs --payload-root <dir> --report <file> [--blocks Name1,Name2,...]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { planComponents } from "../src/component-planner.js";
import { materializePagePlan } from "../src/code-generator.js";
import {
  bindLibraryComponents,
  createLibrarySourceResolver,
  libraryEvidence,
  loadComponentLibrary,
  seedBlockRegistry,
} from "../src/component-library.js";
import { bindGeneratedCandidateToPayloadWorktree } from "../src/payload-binding.js";
import { composePagePlan } from "../src/page-composer.js";
import { BlockRegistry } from "../src/registry.js";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const payloadRoot = arg("payload-root");
const reportFile = arg("report");
const blocksArg = arg("blocks", "CallToAction,Content,MediaBlock");
if (!payloadRoot || !reportFile) {
  console.error("usage: node ci/component-library-candidate.mjs --payload-root <dir> --report <file> [--blocks A,B,C]");
  process.exit(2);
}
const websiteRoot = path.join(path.resolve(payloadRoot), "templates", "website");
if (!fs.existsSync(path.join(websiteRoot, "package.json"))) {
  console.error(`Payload website tree not found at ${websiteRoot}`);
  process.exit(2);
}
const blockNames = blocksArg.split(",").map((name) => name.trim()).filter(Boolean);

const library = loadComponentLibrary();
const registry = new BlockRegistry();
seedBlockRegistry(library, registry, { reviewerId: "component-library-ci" });

const strategy = { blocks: blockNames, locales: ["zh-CN", "en"], pageHierarchy: ["home"] };
const planned = planComponents({ strategy, evidence: libraryEvidence(library), registry, projectId: "component-library-proof" });
const notApproved = planned.components.filter((component) => component.status !== "approved");
if (notApproved.length > 0) {
  console.error(`Components not approved from the library: ${JSON.stringify(notApproved)}`);
  process.exit(1);
}

const plan = composePagePlan({ strategy, registry, projectId: "component-library-proof", runId: "component-library-proof-1" });

// Materialize the candidate into a scratch candidate repo (fake worktree
// capturing the generated files), resolving component sources from the
// library only.
const candidateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-library-candidate-"));
const writes = {};
await materializePagePlan({
  plan,
  grant: { level: "L2" },
  worktree: {
    applyPatch: async (files) => {
      Object.assign(writes, files);
      return { files: Object.keys(files) };
    },
  },
  sourceResolver: createLibrarySourceResolver(library),
});
for (const [file, content] of Object.entries(writes)) {
  const target = path.join(candidateRoot, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

// Bind the candidate into the website worktree through the core's own
// binding function (route files + manifest + SOURCES.md only).
const bound = await bindGeneratedCandidateToPayloadWorktree({
  sourceRoot: candidateRoot,
  files: Object.keys(writes),
  payloadRoot: path.resolve(payloadRoot),
  payloadWorktree: { repositoryPathRef: "templates", pathRef: "templates/website", baseCommit: null },
});

// Resolve the library entries behind every planned component and copy their
// real files into the website tree.
const entryBySource = new Map(library.entries.map((entry) => [`${entry.source.repository}:${entry.source.commit}:${entry.source.path}`, entry]));
const boundEntries = [];
for (const component of plan.routes[0].components) {
  const entry = entryBySource.get(`${component.source.repository}:${component.source.commit}:${component.source.path}`);
  if (!entry) {
    console.error(`Planned component ${component.name} does not resolve to a library entry`);
    process.exit(1);
  }
  boundEntries.push(entry);
}
const bindingReport = await bindLibraryComponents({
  library,
  entryIds: boundEntries.map((entry) => entry.id),
  websiteRoot,
});

// Register blocks that are new to the template inside the worktree copy:
// Pages layout field (config import + blocks array) and RenderBlocks
// (renderer import + slug map). Seed blocks are already registered upstream
// and are skipped. Every patch is recorded in the report.
const registrations = [];
const pagesConfigFile = path.join(websiteRoot, "src/collections/Pages/index.ts");
const renderBlocksFile = path.join(websiteRoot, "src/blocks/RenderBlocks.tsx");
let pagesConfig = fs.readFileSync(pagesConfigFile, "utf8");
let renderBlocks = fs.readFileSync(renderBlocksFile, "utf8");
for (const entry of boundEntries) {
  const registration = entry.integration?.registration;
  if (!registration) continue;
  const { slug, configExport, componentExport, blockDir } = registration;
  if (pagesConfig.includes(`from '../../blocks/${blockDir}/config'`)) continue;
  const importAnchor = "import { MediaBlock } from '../../blocks/MediaBlock/config'";
  if (!pagesConfig.includes(importAnchor)) throw new Error("Pages config import anchor not found");
  pagesConfig = pagesConfig.replace(importAnchor, `${importAnchor}\nimport { ${configExport} } from '../../blocks/${blockDir}/config'`);
  const arrayPattern = /blocks: \[CallToAction, Content, MediaBlock, Archive, FormBlock([^\]]*)\]/;
  if (!arrayPattern.test(pagesConfig)) throw new Error("Pages config blocks array anchor not found");
  pagesConfig = pagesConfig.replace(arrayPattern, (match, rest) => `blocks: [CallToAction, Content, MediaBlock, Archive, FormBlock${rest}, ${configExport}]`);
  const renderImportAnchor = "import { MediaBlock } from '@/blocks/MediaBlock/Component'";
  if (!renderBlocks.includes(renderImportAnchor)) throw new Error("RenderBlocks import anchor not found");
  renderBlocks = renderBlocks.replace(renderImportAnchor, `${renderImportAnchor}\nimport { ${componentExport} } from '@/blocks/${blockDir}/Component'`);
  const mapAnchor = "  mediaBlock: MediaBlock,";
  if (!renderBlocks.includes(mapAnchor)) throw new Error("RenderBlocks map anchor not found");
  renderBlocks = renderBlocks.replace(mapAnchor, `${mapAnchor}\n  ${slug}: ${componentExport},`);
  registrations.push({ entryId: entry.id, slug, configExport, componentExport, blockDir });
}
if (registrations.length > 0) {
  fs.writeFileSync(pagesConfigFile, pagesConfig, "utf8");
  fs.writeFileSync(renderBlocksFile, renderBlocks, "utf8");
}

const report = {
  schemaVersion: "component-library-binding-v1",
  projectId: plan.projectId,
  runId: plan.runId,
  sourceManifestHash: plan.sourceManifestHash,
  candidateFiles: bound.boundFiles,
  registrations,
  components: bindingReport.map((row) => ({
    entryId: row.entryId,
    name: row.name,
    repository: row.repository,
    commit: row.commit,
    license: row.license,
    sourcePath: row.sourcePath,
    files: row.files,
  })),
};
fs.mkdirSync(path.dirname(path.resolve(reportFile)), { recursive: true });
fs.writeFileSync(path.resolve(reportFile), `${JSON.stringify(report, null, 2)}\n`, "utf8");
const generatedDir = path.join(websiteRoot, "src/generated");
fs.mkdirSync(generatedDir, { recursive: true });
fs.writeFileSync(path.join(generatedDir, "library-binding-report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(`Bound ${report.components.length} library components (${registrations.length} new registrations): ${report.components.map((c) => `${c.entryId} [${c.license}]`).join(", ")}`);
