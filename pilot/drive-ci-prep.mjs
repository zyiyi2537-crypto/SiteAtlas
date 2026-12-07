// Pilot CI prep (in-process, runs BEFORE the CI server starts):
// inspects the transferred run DB, determines the CI round, and — for
// round 2 — binds the patched child candidate into the payload worktree.
//
// Why in-process: the HTTP API exposes no rebind endpoint for a patched
// child candidate (code-patch execution strips codeArtifact.payloadWorktree;
// binding is only wired into the generate endpoint). The product's own
// bind function (src/payload-binding.js, the same one the generate
// endpoint and the cod006 CI driver call) is therefore invoked here
// directly against the store, and the workaround is recorded in the
// pilot run log. Env: PILOT_DB_FILE, SITEPILOT_WORKTREE_ROOT, PILOT_OUT_DIR.
import fs from "node:fs/promises";
import path from "node:path";
import { SqliteSitePilotStore } from "../src/persistence.js";
import { bindGeneratedCandidateToPayloadWorktree } from "../src/payload-binding.js";

const DB = process.env.PILOT_DB_FILE;
const OUT = process.env.PILOT_OUT_DIR;
const store = new SqliteSitePilotStore(DB);
const runs = [...store.runs.values()].filter((run) => run.status !== "superseded");
if (runs.length !== 1) throw new Error(`expected exactly 1 active run, found ${runs.length}`);
const run = runs[0];
const candidates = [...store.candidates.values()].filter((c) => c.runId === run.id);
const latest = candidates[candidates.length - 1];
const info = {
  runId: run.id,
  projectId: run.projectId,
  checkpoint: run.checkpoint,
  designDraftId: run.designDraftId,
  hasPayloadWorktree: Boolean(run.payloadWorktree),
  codePatchExecution: run.codePatchExecution ? { childCandidateId: run.codePatchExecution.childCandidateId } : null,
  latestCandidateId: latest?.id || null,
  routes: (run.pagePlan?.routes || []).map((route) => route.route),
  latestCandidateHasPayloadWorktree: Boolean(latest?.codeArtifact?.payloadWorktree),
  round: null,
  bound: false,
};
if (run.codePatchExecution && latest && !latest.codeArtifact?.payloadWorktree) {
  info.round = 2;
  const bound = await bindGeneratedCandidateToPayloadWorktree({
    sourceRoot: latest.codeArtifact.workspace,
    files: latest.codeArtifact.files,
    payloadRoot: process.env.SITEPILOT_WORKTREE_ROOT,
    payloadWorktree: run.payloadWorktree,
  });
  latest.codeArtifact = { ...latest.codeArtifact, payloadWorktree: bound };
  store.persist?.();
  info.bound = true;
  info.boundFiles = bound.files?.length ?? null;
} else if (latest?.codeArtifact?.payloadWorktree) {
  info.round = 2; // already bound (idempotent re-run)
} else {
  info.round = 1;
}
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, "ci-state.json"), JSON.stringify(info, null, 2));
console.log(JSON.stringify(info, null, 2));
