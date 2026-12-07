import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { createRetrievalAdapterFromEnvironment } from "../src/codeatlas.js";

// Phase 2 acceptance (PRD-SITEATLAS §9): evidence retrieval from the
// delivery core flows through the in-repo retrieval module over its
// internal stdio tool boundary — no external CodeAtlas service, no
// retrieval URL. Provisioned by test-e2e/seed_retrieval.py in the
// retrieval-e2e Actions job (MySQL service, hash embeddings); not part
// of the delivery-core suite, which has no Python/MySQL environment.
const seed = JSON.parse(fs.readFileSync(process.env.E2E_SEED_JSON, "utf8"));

test("delivery core retrieves cited evidence through the in-repo retrieval module", async (t) => {
  const adapter = createRetrievalAdapterFromEnvironment({ repositories: [seed.repository_id] });
  t.after(() => adapter.transport.close());

  const status = await adapter.indexStatus();
  assert.ok(
    status.repositories.some((repository) => repository.id === seed.repository_id),
    "index status must list the fixture repository",
  );

  const evidence = await adapter.search({
    query: "hero headline banner",
    repository: seed.repository_id,
    expectedCommit: seed.commit,
  });
  assert.ok(evidence.length >= 1, "search must return evidence");
  assert.equal(evidence[0].repository, seed.repository_id);
  assert.equal(evidence[0].commit, seed.commit);
  assert.equal(evidence[0].path, "src/Hero.tsx");
  assert.ok(evidence[0].locator.startLine >= 1);
  assert.equal("score" in evidence[0], false);

  const file = await adapter.getCompleteFile({
    repository: seed.repository_id,
    path: "src/Hero.tsx",
    expectedCommit: seed.commit,
  });
  assert.equal(file.commit, seed.commit);
  assert.match(file.content, /hero headline banner for the phase two fixture/);

  // Fail-closed across the whole path: a stale expected commit is
  // rejected by the core's citation binding, not served.
  await assert.rejects(
    () => adapter.search({ query: "hero", repository: seed.repository_id, expectedCommit: "b".repeat(40) }),
    /frozen source commit/,
  );
});
