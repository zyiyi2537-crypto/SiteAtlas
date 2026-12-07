import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createRetrievalAdapterFromEnvironment } from "../src/codeatlas.js";
import { planComponents } from "../src/component-planner.js";
import {
  libraryEvidence,
  loadComponentLibrary,
} from "../src/component-library.js";
import { BlockRegistry } from "../src/registry.js";
import { seedBlockRegistry } from "../src/component-library.js";

// Component-library acceptance (PRD-SITEATLAS §4.4 C-4): the library is
// indexed by the in-repo retrieval module and the delivery core finds
// library components through the same internal stdio tool boundary used
// for all evidence (Phase 2), then binds the resolved entries through
// the normal planning path. Provisioned by
// test-e2e/seed_component_library.py in the component-library-e2e
// Actions job.
const seed = JSON.parse(fs.readFileSync(process.env.E2E_SEED_JSON, "utf8"));
const library = loadComponentLibrary();

test("library components are retrievable through the in-repo retrieval module and plan as approved", async (t) => {
  const adapter = createRetrievalAdapterFromEnvironment({ repositories: [seed.repository_id] });
  t.after(() => adapter.transport.close());

  const status = await adapter.indexStatus();
  assert.ok(status.repositories.some((repository) => repository.id === seed.repository_id));

  for (const seeded of seed.entries) {
    const entry = library.entries.find((item) => item.id === seeded.entry_id);
    assert.ok(entry, `seeded entry ${seeded.entry_id} must be a library entry`);

    const evidence = await adapter.search({
      query: seeded.name,
      repository: seed.repository_id,
      expectedCommit: seed.commit,
    });
    assert.ok(
      evidence.some((item) => item.path === seeded.path),
      `search for ${seeded.name} must surface the library file ${seeded.path}`,
    );

    const file = await adapter.getCompleteFile({
      repository: seed.repository_id,
      path: seeded.path,
      expectedCommit: seed.commit,
    });
    const primary = entry.files.find((item) => item.upstreamPath === entry.source.path);
    const onDisk = fs.readFileSync(path.join(entry.entryDir, "files", primary.targetPath), "utf8");
    // The module serves files line-joined (no trailing newline) after
    // secret redaction; compare modulo the trailing newline — the
    // indexed bytes must otherwise be exactly the library's own copy.
    const served = file.content.replace(/\s+$/, "");
    const expected = onDisk.replace(/\s+$/, "");
    if (served !== expected) {
      let at = 0;
      while (at < Math.min(served.length, expected.length) && served[at] === expected[at]) at += 1;
      assert.fail(
        `indexed content must be the library's own copy: first divergence at char ${at}: `
        + `actual ${JSON.stringify(served.slice(Math.max(0, at - 40), at + 40))} `
        + `expected ${JSON.stringify(expected.slice(Math.max(0, at - 40), at + 40))}`,
      );
    }
  }

  // The retrieved entries bind through the normal planning path: library
  // evidence + registry approval, nothing planned from outside the library.
  const registry = new BlockRegistry();
  seedBlockRegistry(library, registry, { reviewerId: "component-library-e2e" });
  const names = seed.entries.map((seeded) => seeded.name);
  const planned = planComponents({
    strategy: { blocks: names, locales: ["zh-CN", "en"] },
    evidence: libraryEvidence(library),
    registry,
    projectId: "component-library-e2e",
  });
  assert.deepEqual(planned.components.map((item) => item.status), names.map(() => "approved"));
});
