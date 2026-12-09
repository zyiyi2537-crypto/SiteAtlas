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
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SqliteSitePilotStore } from "../src/persistence.js";
import { bindGeneratedCandidateToPayloadWorktree } from "../src/payload-binding.js";

const execFileP = promisify(execFile);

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
  latestCandidateHash: latest?.candidateHash || null,
  worktreeRef: run.payloadWorktree?.repositoryPathRef || null,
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
} else if (latest && !latest.codeArtifact?.payloadWorktree && run.payloadWorktree && !run.codePatchExecution && latest.designDraftId && latest.designDraftId === run.designDraftId) {
  // Fresh-generate bind (correction-cycle case): the run already
  // carries a payload worktree from a previous lineage, so the CI
  // driver's round-1 payload-prepare refuses (WORKTREE_ALREADY_EXISTS)
  // and the freshly generated candidate on the CURRENT design has no
  // binding. The product has no re-prepare/rebind path for this case
  // (recorded as a pilot finding), so — same workaround class as the
  // round-2 bind above — reset the existing worktree to its pinned
  // base commit (removing the previous candidate's bound files,
  // including routes the revised plan dropped) and bind the fresh
  // candidate into it with the product's own bind function.
  info.round = 2;
  info.freshGenerateBind = true;
  const repoPath = path.join(process.env.SITEPILOT_WORKTREE_ROOT, run.payloadWorktree.repositoryPathRef);
  // The bundle's worktree gitdirs carry no index (HEAD/commondir/gitdir
  // only), so a pathspec checkout matches nothing. Repopulate the
  // index from HEAD and force worktree files to match it FIRST —
  // only then is `clean -fd` safe (with an empty index every tracked
  // file would look untracked).
  await execFileP("git", ["-C", repoPath, "read-tree", "--reset", "-u", "HEAD"], { timeout: 120000 });
  await execFileP("git", ["-C", repoPath, "clean", "-fd"], { timeout: 120000 });
  info.worktreeReset = true;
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
if (info.round === 2 && latest?.codeArtifact?.payloadWorktree && latest?.payloadBuild?.passed === true && process.env.SITEPILOT_PAYLOAD_SOURCE_ROOT && process.env.SITEPILOT_SANDBOX_IMAGE && process.env.SITEPILOT_PNPM_STORE_ROOT) {
  // The state tar excludes build output (.next), so a restored
  // worktree for an already-built candidate has no site for
  // `next start` to serve, and the server's build endpoint is
  // idempotent (it will not rebuild). Regenerate the build output
  // in-process through the product's own pipeline (the COD-006
  // in-process precedent). The stored build receipt stays as-is:
  // same candidate, same pinned source, deterministic rebuild.
  const wt = latest.codeArtifact.payloadWorktree;
  const buildIdPath = path.join(process.env.SITEPILOT_WORKTREE_ROOT, wt.repositoryPathRef, "templates", "website", ".next", "BUILD_ID");
  let buildIdExists = true;
  try { await fs.access(buildIdPath); } catch { buildIdExists = false; }
  info.buildIdPresent = buildIdExists;
  if (!buildIdExists) {
    try {
      const { PayloadBuildPipeline } = await import("../src/payload-build.js");
      const pipeline = new PayloadBuildPipeline({
        sourceRoot: process.env.SITEPILOT_PAYLOAD_SOURCE_ROOT,
        worktreeRoot: process.env.SITEPILOT_WORKTREE_ROOT,
        image: process.env.SITEPILOT_SANDBOX_IMAGE,
        pnpmStoreRoot: process.env.SITEPILOT_PNPM_STORE_ROOT,
        previewNetwork: process.env.SITEPILOT_PAYLOAD_PREVIEW_NETWORK || null,
      });
      const report = await pipeline.build({ candidateId: latest.id, candidateHash: latest.candidateHash, worktree: wt, grant: { level: "L2" } });
      info.rebuilt = { passed: report?.passed === true || report?.build?.passed === true, buildState: report?.buildState || null, sourceCommit: report?.sourceCommit || null };
    } catch (error) {
      // Record and continue: prep must always emit ci-state.json so
      // the CI driver can report the failure in its own results.
      info.rebuildError = String(error?.message || error).slice(0, 4000);
    }
  }
}
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, "ci-state.json"), JSON.stringify(info, null, 2));
console.log(JSON.stringify(info, null, 2));
