import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  bindLibraryComponents,
  createLibrarySourceResolver,
  entriesByStyle,
  libraryEvidence,
  loadComponentLibrary,
  renderSourcesLedger,
  seedBlockRegistry,
} from "../src/component-library.js";
import { planComponents } from "../src/component-planner.js";
import { materializePagePlan } from "../src/code-generator.js";
import { composePagePlan } from "../src/page-composer.js";
import { BlockRegistry } from "../src/registry.js";

const library = loadComponentLibrary();

test("component library loads with full C-1 metadata and a C-6 clean ledger", () => {
  assert.ok(library.entries.length >= 15, `expected the seed + ecommerce batch, got ${library.entries.length}`);
  for (const entry of library.entries) {
    assert.ok(entry.purpose.length > 0, entry.id);
    assert.ok(entry.parameters.length > 0, entry.id);
    assert.ok(entry.files.length > 0, entry.id);
    assert.equal(entry.review.status, "approved", entry.id);
  }
  const ledger = fs.readFileSync(path.join(library.root, "SOURCES.md"), "utf8");
  assert.equal(ledger, renderSourcesLedger(library));
  for (const entry of library.entries) assert.ok(ledger.includes(`\`${entry.id}\``), entry.id);
});

test("every style group in the taxonomy is addressable and seeds cover the steady core", () => {
  const ids = library.taxonomy.map((style) => style.id);
  assert.deepEqual(ids, ["business-steady", "tech", "minimal", "retail-lively", "traditional", "gallery"]);
  for (const style of ids) assert.ok(Array.isArray(entriesByStyle(library, style)), style);
  assert.ok(entriesByStyle(library, "business-steady").length >= 8);
  assert.ok(entriesByStyle(library, "retail-lively").length >= 2);
});

test("library evidence feeds planComponents and every library block plans as approved", () => {
  const registry = new BlockRegistry();
  seedBlockRegistry(library, registry, { reviewerId: "component-library-test" });
  const names = ["CallToAction", "Content", "MediaBlock", "FormBlock"];
  const result = planComponents({
    strategy: { blocks: names, locales: ["zh-CN", "en"] },
    evidence: libraryEvidence(library),
    registry,
    projectId: "project_library",
  });
  assert.deepEqual(result.components.map((item) => item.status), names.map(() => "approved"));
  assert.equal(result.requiresReview, false);
});

test("a component outside the library cannot be planned or composed (C-2 zero tolerance)", () => {
  const registry = new BlockRegistry();
  seedBlockRegistry(library, registry, { reviewerId: "component-library-test" });
  const result = planComponents({
    strategy: { blocks: ["InventedMegaMenu"], locales: ["zh-CN", "en"] },
    evidence: libraryEvidence(library),
    registry,
  });
  assert.equal(result.components[0].status, "missing_evidence");
  assert.throws(
    () => composePagePlan({ strategy: { pageHierarchy: ["home"], blocks: ["InventedMegaMenu"], locales: ["zh-CN", "en"] }, registry, projectId: "p", runId: "r" }),
    /not approved/,
  );
});

test("candidate generation binds only library components with per-component provenance", async () => {
  const registry = new BlockRegistry();
  seedBlockRegistry(library, registry, { reviewerId: "component-library-test" });
  const plan = composePagePlan({
    strategy: { pageHierarchy: ["home"], blocks: ["CallToAction", "Content"], locales: ["zh-CN", "en"] },
    registry,
    projectId: "project_library",
    runId: "run_library",
  });
  const writes = {};
  const generated = await materializePagePlan({
    plan,
    grant: { level: "L2" },
    worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } },
    sourceResolver: createLibrarySourceResolver(library),
  });
  assert.equal(generated.generated, true);
  const manifest = JSON.parse(writes["src/generated/sitepilot-manifest.json"]);
  assert.equal(manifest.sources.length, 2);
  for (const source of manifest.sources) {
    const entry = library.entries.find((item) => item.source.repository === source.repository
      && item.source.commit === source.commit && item.source.path === source.path);
    assert.ok(entry, `materialized source is not a library entry: ${source.path}`);
    assert.ok(writes["SOURCES.md"].includes(`${source.repository} ${source.commit} ${source.path}`));
    assert.ok(typeof writes[source.file] === "string" && writes[source.file].length > 0);
  }
  const page = writes["src/app/(frontend)/page.tsx"];
  for (const component of manifest.routes[0].components) {
    assert.ok(page.includes(`data-source="${component.source.repository}:${component.source.path}@${component.source.commit}"`));
  }
});

test("library source resolver refuses sources that are not in the library", async () => {
  const resolver = createLibrarySourceResolver(library);
  await assert.rejects(
    () => resolver({ repository: "payloadcms/payload", commit: "0".repeat(40), path: "templates/website/src/blocks/CallToAction/Component.tsx" }),
    /not in the library/,
  );
  const entry = library.entries.find((item) => item.id === "payload-website--call-to-action");
  const resolved = await resolver({ repository: entry.source.repository, commit: entry.source.commit, path: entry.source.path });
  assert.match(resolved.content, /CallToAction/);
});

test("bindLibraryComponents copies real files and reports entry + license per component", async () => {
  const websiteRoot = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-library-bind-"));
  try {
    const report = await bindLibraryComponents({
      library,
      entryIds: ["payload-website--call-to-action", "payload-website--content"],
      websiteRoot,
    });
    assert.equal(report.length, 2);
    for (const row of report) {
      assert.equal(row.license, "MIT");
      assert.ok(row.files.length >= 2);
      for (const file of row.files) assert.ok(fs.existsSync(path.join(websiteRoot, file)), file);
    }
    const copied = fs.readFileSync(path.join(websiteRoot, "src/blocks/CallToAction/config.ts"), "utf8");
    assert.match(copied, /slug: 'cta'/);
  } finally {
    fs.rmSync(websiteRoot, { recursive: true, force: true });
  }
});

test("a tampered library copy is rejected: license outside the allowlist fails the load", async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-library-bad-"));
  try {
    fs.cpSync(library.root, scratch, { recursive: true });
    const entryFile = path.join(scratch, "components", "payload-website--banner", "component.json");
    const entry = JSON.parse(fs.readFileSync(entryFile, "utf8"));
    entry.source.license = "GPL-3.0";
    fs.writeFileSync(entryFile, `${JSON.stringify(entry, null, 2)}\n`);
    const catalogFile = path.join(scratch, "catalog.json");
    const catalog = JSON.parse(fs.readFileSync(catalogFile, "utf8"));
    catalog.entries.find((item) => item.id === entry.id).license = "GPL-3.0";
    fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`);
    assert.throws(() => loadComponentLibrary(scratch), /not in the C-6 allowlist/);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("a tampered component file fails the hash check at load", async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-library-hash-"));
  try {
    fs.cpSync(library.root, scratch, { recursive: true });
    const file = path.join(scratch, "components", "payload-website--banner", "files", "src/blocks/Banner/Component.tsx");
    fs.appendFileSync(file, "\n// tampered\n");
    assert.throws(() => loadComponentLibrary(scratch), /hash mismatch/);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
