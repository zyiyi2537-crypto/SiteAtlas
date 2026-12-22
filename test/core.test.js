import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { SitePilotStore, WorktreePolicy, PolicyError, assertTool, normalizeDesignTokens, planStrategy } from "../src/core.js";
import { CodeAtlasMcpAdapter, FixtureCodeAtlasTransport } from "../src/codeatlas.js";
import { PinnedSourceFetcher } from "../src/source-fetcher.js";
import { SourcePackageInspector } from "../src/source-inspector.js";
import { ProjectWorktreeManager } from "../src/worktree.js";
import { BuildExecutor, DockerSandboxRunner, LockedDependencyInstaller } from "../src/build-executor.js";
import { PayloadHttpSandboxBackend, PayloadSandboxAdapter } from "../src/payload-adapter.js";
import { QualityAdapter } from "../src/quality-adapter.js";
import { JsonSitePilotStore, SqliteSitePilotStore } from "../src/persistence.js";
import { DeliveryOrchestrator } from "../src/orchestrator.js";
import { BlockRegistry, JsonBlockRegistry, SqliteBlockRegistry } from "../src/registry.js";
import { JsonToolJournal, ToolRuntime, resolveToolJournalPath } from "../src/tool-runtime.js";
import { EvidenceStore, JsonEvidenceStore, SqliteEvidenceStore, buildBriefAmendments, findRedLineOverride } from "../src/evidence.js";
import { buildIndustrialSlice } from "../src/vertical-slice.js";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import { TemplateSnapshotVerifier } from "../src/template-verifier.js";
import { PayloadBuildPipeline } from "../src/payload-build.js";
import { createPayloadDraftPlan } from "../src/payload-template.js";
import { createPinnedSourceFetcher, PINNED_SOURCES } from "../src/pinned-sources.js";
import { planPayloadSchema } from "../src/payload-schema.js";
import { planComponents } from "../src/component-planner.js";
import { composePagePlan } from "../src/page-composer.js";
import { researchComponents } from "../src/research-agent.js";
import { materializePagePlan, applyPageMetadata, pageMetadataExport, applyInquiryFormAction, applyInquiryFormFields, applyInquiryStatusMechanism, applyTechnicalProofPending, inquiryRouteSource, inquiryFormInnerMarkup, INQUIRY_FORM_FIELDS, findScaffoldText, themeCss, layoutSource, GENERATED_LAYOUT_FILE, GENERATED_THEME_FILE, GENERATED_INQUIRY_ROUTE_FILE } from "../src/code-generator.js";
import { evaluateVisualChecks } from "../src/playwright-preview.js";
import { runLocalCodePipeline } from "../src/local-pipeline.js";
import { GrantStore, SqliteGrantStore } from "../src/grants.js";
import { bindGeneratedCandidateToPayloadWorktree, verifyPayloadCandidateBinding } from "../src/payload-binding.js";

test("tool journal configuration requires explicit absolute paths and derives durable store paths", () => {
  assert.throws(() => resolveToolJournalPath({ explicitPath: "logs/tools.json" }), /must be absolute/);
  assert.equal(resolveToolJournalPath({ explicitPath: "/var/lib/sitepilot/tools.json" }), "/var/lib/sitepilot/tools.json");
  assert.equal(resolveToolJournalPath({ databaseFile: "/var/lib/sitepilot/state.sqlite" }), "/var/lib/sitepilot/state.sqlite.tools.json");
  assert.equal(resolveToolJournalPath({ stateFile: "/var/lib/sitepilot/state.json" }), "/var/lib/sitepilot/state.json.tools.json");
  assert.equal(resolveToolJournalPath({}), null);
});

test("project L2 grants are scoped, revocable and single use", () => {
  const grants = new GrantStore();
  const input = { projectId: "project_1", runId: "run_1", tool: "generate_candidate", resource: "/tmp/project_1/run_1", planHash: "plan_1", expiresAt: new Date(Date.now() + 60_000).toISOString(), issuedBy: "reviewer" };
  const grant = grants.issue(input);
  assert.throws(() => grants.consume(grant.id, { ...input, projectId: "project_2" }), /scope/);
  assert.throws(() => grants.consume(grant.id, { ...input, planHash: "plan_2" }), /scope/);
  assert.equal(grants.consume(grant.id, input).usedAt !== null, true);
  assert.throws(() => grants.consume(grant.id, input), /already used/);
  const revoked = grants.issue(input);
  grants.revoke(revoked.id);
  assert.throws(() => grants.consume(revoked.id, input), /revoked/);
  assert.throws(() => grants.issue({ ...input, expiresAt: new Date(Date.now() - 1).toISOString() }), /15 minutes/);
});

test("design tokens are normalized to bounded, safe defaults", () => {
  assert.deepEqual(normalizeDesignTokens({ color: { primary: "#0b6e4f" }, spacing: { section: 80 } }), {
    color: { primary: "#0b6e4f", surface: "#ffffff", text: "#18212b" },
    spacing: { unit: 4, section: 80 },
    typography: { body: "system-ui", heading: "system-ui" },
  });
  assert.throws(() => normalizeDesignTokens({ color: { primary: "rgb(1,2,3)" } }), /Invalid color/);
  assert.throws(() => normalizeDesignTokens({ spacing: { section: 8 } }), /Invalid spacing/);
  assert.throws(() => normalizeDesignTokens({ typography: { body: "system-ui; color:red" } }), /Invalid typography/);
  assert.throws(() => normalizeDesignTokens({ shadows: { card: "none" } }), /Unknown or invalid/);
});

test("SQLite grants remain used and revoked after restart", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-grants-");
  const file = `${root}/grants.sqlite`;
  const input = { projectId: "p", runId: "r", tool: "generate_candidate", resource: "/tmp/p/r", planHash: "h", expiresAt: new Date(Date.now() + 60_000).toISOString(), issuedBy: "owner" };
  const first = new SqliteGrantStore(file);
  const used = first.issue(input);
  first.consume(used.id, input);
  const revoked = first.issue(input);
  first.revoke(revoked.id);
  first.close();
  const second = new SqliteGrantStore(file);
  assert.throws(() => second.consume(used.id, input), /already used/);
  assert.throws(() => second.consume(revoked.id, input), /revoked/);
  second.close();
  await fs.rm(root, { recursive: true });
});

test("SQLite stores recover project, evidence and registry state and reject stale writers", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-state-");
  const file = `${root}/state.sqlite`;
  const core = new SqliteSitePilotStore(file);
  const stale = new SqliteSitePilotStore(file);
  const evidence = new SqliteEvidenceStore(file);
  const registry = new SqliteBlockRegistry(file);
  const project = core.createProject({ goal: "test" });
  const source = evidence.registerSource({ projectId: project.id, kind: "client", name: "facts", content: "confirmed" });
  const block = registry.register({ name: "Hero", kind: "hero", repository: "r", commit: "a".repeat(40), path: "Hero.tsx", license: "MIT" });
  assert.throws(() => stale.createProject({ goal: "stale" }), /another writer/);
  core.close(); stale.close(); evidence.close(); registry.close();
  const loadedCore = new SqliteSitePilotStore(file);
  const loadedEvidence = new SqliteEvidenceStore(file);
  const loadedRegistry = new SqliteBlockRegistry(file);
  assert.equal(loadedCore.projects.get(project.id).goal, "test");
  assert.equal(loadedEvidence.sources.get(source.id).contentHash, source.contentHash);
  assert.equal(loadedRegistry.blocks.get(block.id).state, "candidate");
  loadedCore.close(); loadedEvidence.close(); loadedRegistry.close();
  await fs.rm(root, { recursive: true });
});

test("registry registration cannot bypass reviewer approval", () => {
  const registry = new BlockRegistry();
  const block = registry.register({ name: "Hero", kind: "hero", repository: "r", commit: "a".repeat(40), path: "Hero.tsx", license: "MIT", state: "approved" });
  assert.equal(block.state, "candidate");
  assert.equal(registry.select({ kind: "hero" }).length, 0);
});

test("strategy changes by industry", () => {
  const industrial = planStrategy({ industry: "industrial", locale: ["zh-CN", "en"] });
  const saas = planStrategy({ industry: "saas", locale: ["en"] });
  assert.notEqual(industrial.strategy, saas.strategy);
  assert.ok(industrial.blocks.includes("ProductGrid"));
  assert.ok(saas.blocks.includes("Pricing"));
});

test("strategy asks for missing customer inputs", () => {
  const strategy = planStrategy({ industry: "general", locale: ["zh-CN"] });
  assert.equal(strategy.openQuestions.length, 3);
  assert.equal(strategy.openQuestions[0].field, "audience");
  const complete = planStrategy({
    industry: "saas",
    locale: ["en"],
    audience: "engineering teams",
    primaryConversion: "book a demo",
    brandConstraints: ["use existing logo"],
    contentAvailable: ["product docs"],
  });
  assert.deepEqual(complete.openQuestions, []);
  assert.equal(complete.primaryConversion, "book a demo");
});

test("design drafts are immutable and canvas patches are schema constrained", () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "industrial website", industry: "industrial" });
  const run = store.createRun(project.id);
  run.pagePlan = {
    routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "block_hero", source: { repository: "payload", commit: "a".repeat(40), path: "Hero.tsx" } }] }],
  };
  const first = store.createDesignDraft(run.id, { openQuestions: [{ field: "brand", question: "Which brand color?" }] });
  assert.equal(first.pageTree[0].components[0].registryId, "block_hero");
  const updated = store.applyDesignPatch(first.id, {
    expectedDesignHash: first.designHash,
    feedback: "Make the hero more compact on mobile",
    operations: [{ op: "set_props", page: "home", componentId: "home:block_hero:0", props: { density: "compact", mobileTitleSize: "sm" } }],
  });
  assert.notEqual(updated.draft.id, first.id);
  assert.notEqual(updated.draft.designHash, first.designHash);
  assert.equal(updated.patch.affectedRoutes[0], "/");
  assert.equal(store.designs.get(first.id).designHash, first.designHash);
  assert.throws(() => store.applyDesignPatch(updated.draft.id, { expectedDesignHash: "stale", operations: [{ op: "set_props", page: "home", componentId: "home:block_hero:0", props: {} }] }), /does not match/);
  assert.throws(() => store.applyDesignPatch(updated.draft.id, { expectedDesignHash: updated.draft.designHash, operations: [{ op: "set_props", page: "home", componentId: "home:block_hero:0", props: { html: "<script>alert(1)</script>" } }] }), /Invalid design property|executable markup/);
  assert.throws(() => store.applyDesignPatch(updated.draft.id, { expectedDesignHash: updated.draft.designHash, operations: [{ op: "set_props", page: "home", componentId: "home:block_hero:0", props: JSON.parse('{"__proto__":{"polluted":true}}') }] }), /Invalid design property|executable markup/);
});

test("a new design revision supersedes candidates bound to the previous draft", () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "design revision binding" });
  const run = store.createRun(project.id);
  run.pagePlan = {
    routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "r", commit: "a".repeat(40), path: "Hero.tsx" } }] }],
  };
  const firstDesign = store.createDesignDraft(run.id);
  const candidate = store.createCandidate(run.id, { designDraftId: firstDesign.id, build: { passed: true } });
  store.markQuality(candidate.id, { passed: true, reportHash: "qa_before_feedback" });
  const nextDesign = store.applyDesignPatch(firstDesign.id, {
    expectedDesignHash: firstDesign.designHash,
    operations: [{ op: "set_props", page: "home", componentId: firstDesign.pageTree[0].components[0].instanceId, props: { density: "compact" } }],
  }).draft;

  assert.equal(candidate.status, "superseded");
  assert.equal(candidate.supersededByDesignDraftId, nextDesign.id);
  assert.throws(() => store.createCandidate(run.id, { designDraftId: firstDesign.id }), /stale design draft/);
  assert.throws(() => store.markQuality(candidate.id, { passed: true, reportHash: "late_qa" }), /stale design revision/);
  assert.throws(() => store.packageReview(candidate.id, { approvedByReviewer: "reviewer" }), /stale design draft/);
});

test("candidate cannot become draft before quality and review", () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "test", industry: "general" });
  const run = store.createRun(project.id);
  const candidate = store.createCandidate(run.id, { codeArtifact: { head: "a" } });
  assert.throws(() => store.packageReview(candidate.id, { approvedByReviewer: "x" }), /quality gates/);
  store.markQuality(candidate.id, { passed: true });
  assert.throws(() => store.packageReview(candidate.id, {}), /Review decision/);
  const draft = store.packageReview(candidate.id, { approvedByReviewer: "reviewer" });
  assert.equal(draft.status, "ready_for_review");
});

test("source candidates require an approved independent ReviewDecision before draft packaging", () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "source review gate" });
  const run = store.createRun(project.id);
  const candidate = store.createCandidate(run.id, { codeArtifact: { head: "a", files: ["src/App.tsx"] } });
  store.markQuality(candidate.id, { passed: true, reportHash: "qa_source_1" });
  assert.throws(() => store.packageReview(candidate.id, { approvedByReviewer: "reviewer" }), (error) => error.code === "REVIEW_GATE_REQUIRED");
  candidate.independentReview = { status: "changes_requested", candidateId: candidate.id, candidateHash: candidate.candidateHash, qualityReportHash: "qa_source_1" };
  assert.throws(() => store.packageReview(candidate.id, { approvedByReviewer: "reviewer" }), (error) => error.code === "REVIEW_GATE_REQUIRED");
  candidate.independentReview = { status: "approved", candidateId: candidate.id, candidateHash: candidate.candidateHash, qualityReportHash: "qa_source_1" };
  const draft = store.packageReview(candidate.id, { approvedByReviewer: "reviewer" });
  assert.equal(draft.status, "ready_for_review");
});

test("candidate child revisions cannot cross project runs", () => {
  const store = new SitePilotStore();
  const firstProject = store.createProject({ goal: "first" });
  const secondProject = store.createProject({ goal: "second" });
  const firstRun = store.createRun(firstProject.id);
  const secondRun = store.createRun(secondProject.id);
  const parent = store.createCandidate(firstRun.id, {});
  assert.throws(() => store.createCandidate(secondRun.id, { parentId: parent.id }), /does not belong to run/);
});

test("answering strategy questions creates a new immutable run", () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "build a website" });
  const first = store.createRun(project.id);
  const revised = store.reviseRun(first.id, {
    audience: "procurement teams",
    primaryConversion: "request a quote",
    brandConstraints: ["blue and white"],
    contentAvailable: ["product catalog"],
  });
  assert.equal(first.status, "superseded");
  assert.equal(first.supersededByRunId, revised.id);
  assert.equal(revised.revisedFromRunId, first.id);
  assert.equal(revised.inputSnapshot.primaryConversion, "request a quote");
  assert.notEqual(first.inputSnapshot.primaryConversion, revised.inputSnapshot.primaryConversion);
});

test("worktree policy blocks escape and sensitive files", async () => {
  const policy = new WorktreePolicy(path.resolve("/tmp/sitepilot-test-worktree"));
  assert.throws(() => policy.validateRelative("../outside"), PolicyError);
  assert.throws(() => policy.validateRelative(".env"), PolicyError);
});

test("L2 tools fail closed without a grant", () => {
  assert.throws(() => assertTool("apply_code_patch", "L2"), /L2 grant/);
  assert.equal(assertTool("apply_code_patch", "L2", { level: "L2" }).level, "L2");
});

test("L1 tools fail closed when a role only has read permission", () => {
  assert.throws(() => assertTool("create_payload_draft", "L0", { level: "L0" }), /L1 permission/);
  assert.equal(assertTool("create_payload_draft", "L1", { level: "L1" }).level, "L1");
});

test("CodeAtlas adapter normalizes pinned evidence and rejects stale revisions", async () => {
  const commit = "a".repeat(40);
  const adapter = new CodeAtlasMcpAdapter({
    repositories: ["startup-nextjs"],
    licenseReferences: { "startup-nextjs": "MIT: upstream LICENSE" },
    transport: new FixtureCodeAtlasTransport({
      search_code: () => [{ repo: "startup-nextjs", commit, path: "components/Hero.tsx", start_line: 4, end_line: 18 }],
      get_file: ({ repository, path, commit: requested }) => ({ repo: repository, commit: requested, path, start_line: 4, end_line: 18, content: "4: export function Hero() {}" }),
    }),
  });
  const [evidence] = await adapter.search({ query: "hero", repository: "startup-nextjs", expectedCommit: commit });
  assert.deepEqual(evidence.locator, { startLine: 4, endLine: 18 });
  assert.equal(evidence.licenseReference, "MIT: upstream LICENSE");
  await assert.rejects(() => adapter.search({ query: "hero", repository: "startup-nextjs", expectedCommit: "b".repeat(40) }), /frozen source commit/);
  await assert.rejects(() => adapter.search({ query: "hero", repository: "private", expectedCommit: commit }), /outside the allowlist/);
});

test("CodeAtlas adapter requires full commit SHA", async () => {
  const adapter = new CodeAtlasMcpAdapter({
    repositories: ["repo"],
    transport: new FixtureCodeAtlasTransport({ search_code: () => [] }),
  });
  await assert.rejects(() => adapter.search({ query: "x", repository: "repo", expectedCommit: "main" }), /full 40-character commit SHA/);
});

test("CodeAtlas full file retrieval removes numbered pages and rejects gaps", async () => {
  const commit = "f".repeat(40);
  const lines = Array.from({ length: 205 }, (_, i) => `line ${i + 1}`);
  const adapter = new CodeAtlasMcpAdapter({ repositories: ["repo"], transport: new FixtureCodeAtlasTransport({
    get_file: ({ repository, path, start_line, end_line }) => ({ repo: repository, path, commit, start_line, end_line: Math.min(end_line, lines.length), content: lines.slice(start_line - 1, end_line).map((line, i) => `${String(start_line + i).padStart(6)}: ${line}`).join("\n") }),
  }) });
  const file = await adapter.getCompleteFile({ repository: "repo", path: "src/Hero.tsx", expectedCommit: commit });
  assert.equal(file.content.split("\n").length, 205);
  assert.equal(file.content.split("\n")[200], "line 201");
  const broken = new CodeAtlasMcpAdapter({ repositories: ["repo"], transport: new FixtureCodeAtlasTransport({
    get_file: ({ repository, path }) => ({ repo: repository, path, commit, start_line: 1, end_line: 1, content: "     2: missing first line" }),
  }) });
  await assert.rejects(() => broken.getCompleteFile({ repository: "repo", path: "src/Hero.tsx", expectedCommit: commit }), /numbering/);
});

test("CodeAtlas adapter rejects an empty repository allowlist", async () => {
  const adapter = new CodeAtlasMcpAdapter({ transport: new FixtureCodeAtlasTransport({ search_code: () => [] }) });
  await assert.rejects(() => adapter.search({ query: "hero", repository: "unlisted", expectedCommit: "a".repeat(40) }), /outside the allowlist/);
});

test("CodeAtlas adapter never presents retrieval scores as evidence (R-12)", async () => {
  const commit = "a".repeat(40);
  const adapter = new CodeAtlasMcpAdapter({
    repositories: ["repo"],
    transport: new FixtureCodeAtlasTransport({
      // The module's raw tool results carry ranking scores; the core's
      // evidence objects must not — sufficiency is decided by the pinned
      // repository/commit/path citation, never by a score (R-12).
      search_code: () => [{ repo: "repo", commit, path: "src/Hero.tsx", start_line: 4, end_line: 18, score: 0.99, score_label: "排序分（排名信号）" }],
    }),
  });
  const [evidence] = await adapter.search({ query: "hero", repository: "repo", expectedCommit: commit });
  assert.equal("score" in evidence, false);
  assert.equal("score_label" in evidence, false);
  assert.equal("confidence" in evidence, false);
  assert.equal(evidence.commit, commit);
  assert.equal(evidence.path, "src/Hero.tsx");
});

test("pinned source fetcher fails closed before any Git action", async () => {
  let calls = 0;
  const fetcher = new PinnedSourceFetcher({
    repositories: { payload: { url: "https://github.com/payloadcms/payload.git", commit: "a".repeat(40), includePaths: ["templates/website"] } },
    runner: async () => { calls += 1; return ""; },
  });
  await assert.rejects(() => fetcher.fetch({ repositoryId: "unknown", commitSha: "a".repeat(40), sourceEvidenceId: "evidence_1", grant: { level: "L2" } }), /not in the server-side source allowlist/);
  await assert.rejects(() => fetcher.fetch({ repositoryId: "payload", commitSha: "main", sourceEvidenceId: "evidence_1", grant: { level: "L2" } }), /full 40-character commit SHA/);
  await assert.rejects(() => fetcher.fetch({ repositoryId: "payload", commitSha: "a".repeat(40), sourceEvidenceId: "evidence_1" }), /requires an L2 grant/);
  await assert.rejects(() => fetcher.fetch({ repositoryId: "payload", commitSha: "a".repeat(40), sourceEvidenceId: "evidence_1", includePaths: ["packages"], grant: { level: "L2" } }), /differ from the server-locked source scope/);
  assert.equal(calls, 0);
});

test("source inspector records license, lockfile, scripts, and asset risks", async () => {
  const root = "/tmp/sitepilot-inspector-test";
  const snapshot = path.join(root, "source_fixture");
  const fs = await import("node:fs/promises");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(snapshot, { recursive: true });
  await fs.writeFile(path.join(snapshot, "LICENSE.md"), "MIT\n");
  await fs.writeFile(path.join(snapshot, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  await fs.writeFile(path.join(snapshot, "package.json"), JSON.stringify({ dependencies: { next: "16.0.0" }, scripts: { build: "next build" } }));
  await fs.writeFile(path.join(snapshot, "hero.svg"), "<svg />\n");
  const result = await new SourcePackageInspector({ quarantineRoot: root }).inspect({ quarantineSnapshotId: "source_fixture" });
  assert.equal(result.licenseConclusion, "identified");
  assert.deepEqual(result.lockFiles, ["pnpm-lock.yaml"]);
  assert.deepEqual(result.assets, ["hero.svg"]);
  assert.ok(result.risks.includes("assets_require_file_level_attribution"));
  assert.equal(result.allowedToAdapt, true);
  await fs.rm(root, { recursive: true, force: true });
});

test("worktree manager rejects unregistered snapshots and non-L2 creation", async () => {
  const commit = "c".repeat(40);
  let calls = 0;
  const manager = new ProjectWorktreeManager({
    root: "/tmp/sitepilot-worktrees-test",
    snapshots: { [commit]: "/tmp/sitepilot-quarantine/source_payload" },
    runner: async () => { calls += 1; return { stdout: "" }; },
  });
  await assert.rejects(() => manager.create({ projectId: "p", runId: "r", templateCommit: commit }), /requires an L2 grant/);
  await assert.rejects(() => manager.create({ projectId: "p", runId: "r", templateCommit: "d".repeat(40), grant: { level: "L2" } }), /not registered/);
  assert.equal(calls, 0);
});

test("worktree manager sparse-checks out only registered Payload paths", async () => {
  const commit = "f".repeat(40);
  const calls = [];
  const manager = new ProjectWorktreeManager({
    root: "/tmp/sitepilot-sparse-worktrees",
    snapshots: { [commit]: { path: "/tmp/sitepilot-quarantine/source_payload", includePaths: ["templates/website", "LICENSE.md"], projectPath: "templates/website" } },
    runner: async (_command, args) => { calls.push(args); return { stdout: "" }; },
  });
  const result = await manager.create({ projectId: "project_1", runId: "run_1", templateCommit: commit, grant: { level: "L2" } });
  assert.match(result.pathRef, /templates[\\/]website$/);
  assert.equal(result.baseCommit, commit);
  assert.ok(calls.some((args) => args.includes("--no-checkout")));
  assert.ok(calls.some((args) => args.includes("sparse-checkout") && args.includes("templates/website")));
});

test("dependency and build adapters fail closed on unapproved execution", async () => {
  const commit = "e".repeat(40);
  const fs = await import("node:fs/promises");
  await fs.mkdir("/tmp/sitepilot-build-test/p/r/w", { recursive: true });
  await fs.writeFile("/tmp/sitepilot-build-test/p/r/w/pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  const dockerCalls = [];
  const sandbox = new DockerSandboxRunner({ image: `node@sha256:${"a".repeat(64)}`, writableMounts: [{ hostPath: "/tmp/sitepilot-pnpm-store", containerPath: "/pnpm/store" }], runner: async (_command, args) => { dockerCalls.push(args); return { stdout: "ok", stderr: "" }; } });
  const installer = new LockedDependencyInstaller({ worktreeRoot: "/tmp/sitepilot-build-test", sandbox, approvedWorkspaceFilters: ["website..."] });
  await assert.rejects(() => installer.install({ worktreePath: "p/r/w", packageManager: "pnpm", lockHash: { file: "pnpm-lock.yaml" } }), /requires an L2 grant/);
  await assert.rejects(() => installer.install({ worktreePath: "p/r/w", packageManager: "pnpm", lockHash: { file: "pnpm-lock.yaml" }, workspaceFilter: "everything", grant: { level: "L2" } }), /not approved/);
  await installer.install({ worktreePath: "p/r/w", packageManager: "pnpm", lockHash: { file: "pnpm-lock.yaml" }, workspaceFilter: "website...", grant: { level: "L2" } });
  assert.ok(dockerCalls[0].some((arg, index) => arg === "--filter" && dockerCalls[0][index + 1] === "website..."));
  assert.ok(dockerCalls[0].includes("--trust-lockfile"));
  assert.throws(() => new BuildExecutor({ worktreeRoot: "/tmp/sitepilot-build-test" }), /Docker sandbox runner/);
  const executor = new BuildExecutor({ worktreeRoot: "/tmp/sitepilot-build-test", approvedScripts: { test: { command: "pnpm", args: ["test"] } }, sandbox });
  await assert.rejects(() => executor.run({ candidateId: "candidate_1", worktreePath: "p/r/w", commit, approvedScriptIds: ["shell"], grant: { level: "L2" } }), /not approved/);
  const result = await executor.run({ candidateId: "candidate_1", worktreePath: "p/r/w", commit, approvedScriptIds: ["test"], grant: { level: "L2" } });
  assert.equal(result.passed, true);
  assert.equal(result.commit, commit);
  assert.ok(dockerCalls[0].includes("none"));
  assert.ok(dockerCalls[0].includes("--read-only"));
});

test("quality checks fail closed when a check has no result", async () => {
  const adapter = new QualityAdapter({ preview: { inspect: async () => ({ checks: {} }) } });
  const report = await adapter.run({ candidateId: "candidate_1", candidateHash: "hash_1", qaPreviewId: "qa_1" });
  assert.equal(report.passed, false);
  assert.ok(report.results.every((result) => result.passed === false));
});

test("Payload sandbox drafts are bounded and idempotent", async () => {
  let calls = 0;
  let intent;
  const adapter = new PayloadSandboxAdapter({
    backend: { apply: async (input) => { calls += 1; intent = input; return { snapshotId: "cms_snapshot_1", recordRefs: ["page_home"], diff: ["pages/home"] }; } },
  });
  const designMappings = { schemaVersion: "payload-website-block-map-v1", designDraftId: "design_1", designHash: "a".repeat(64), pages: [{ page: "home", route: "/", claimRefs: [], components: [{ instanceId: "hero_1", registryId: "hero", name: "Hero", propsHash: "c".repeat(64), payloadTarget: "hero", blockType: null, copyPolicy: "approved_content_required" }] }] };
  const input = { tenant: { tenantId: "org_1", projectId: "project_1" }, candidateId: "candidate_1", expectedCmsSnapshot: "cms_snapshot_0", idempotencyKey: "idem_1", designDraftId: "design_1", designHash: "a".repeat(64), designMappings, pageOperations: [{ type: "upsert_page", collection: "pages", locale: "zh-CN", data: { slug: "home", title: "首页" } }] };
  const first = await adapter.createDraft(input);
  const second = await adapter.createDraft(input);
  assert.deepEqual(first, second);
  assert.equal(calls, 1);
  assert.equal(intent.designDraftId, "design_1");
  assert.deepEqual(intent.designMappings, designMappings);
  assert.equal(first.designHash, "a".repeat(64));
  assert.deepEqual(first.designMappings, designMappings);
  await assert.rejects(() => adapter.createDraft({ ...input, designMappings: { ...designMappings, pages: [{ ...designMappings.pages[0], components: [{ ...designMappings.pages[0].components[0], propsHash: "d".repeat(64) }] }] } }), /Idempotency key was reused/);
  assert.equal(first.createsDraftVersion, false);
  await assert.rejects(() => adapter.createDraft({ ...input, idempotencyKey: "idem_2", environment: "production" }), /sandbox environment/);
  await assert.rejects(() => adapter.createDraft({ ...input, idempotencyKey: "idem_3", designHash: undefined }), /provided together/);
  await assert.rejects(() => adapter.createDraft({ ...input, idempotencyKey: "idem_4", pageOperations: [{ type: "upsert_page", collection: "pages", data: { apiToken: "secret" } }] }), /Secrets/);
});

test("Payload schema planner creates only strategy-approved draft models", () => {
  const schema = planPayloadSchema({
    projectId: "project_1",
    locales: ["zh-CN", "en"],
    strategy: {
      pageHierarchy: ["home", "products", "cases", "contact"],
      blocks: ["Hero", "ProductGrid", "CaseGrid", "ContactForm"],
      locales: ["zh-CN", "en"],
    },
  });
  assert.deepEqual(schema.collections.map((item) => item.name), ["pages", "products", "cases", "forms"]);
  assert.equal(schema.rules.draftOnly, true);
  assert.equal(schema.rules.publishAllowed, false);
  assert.ok(schema.collections.find((item) => item.name === "pages").fields.some((item) => item.name === "seo"));
  assert.throws(() => planPayloadSchema({ strategy: { locales: ["xx"] } }), /unsupported locale/);
});

test("component planner turns fixed CodeAtlas evidence into reviewable candidates", () => {
  const commit = "a".repeat(40);
  const result = planComponents({
    projectId: "project_1",
    strategy: { blocks: ["Hero", "ProductGrid", "ContactForm"], locales: ["zh-CN", "en"] },
    evidence: [
      { componentName: "Hero", repository: "payload", commit, path: "src/Hero.tsx", licenseReference: "MIT", evidenceId: "e1", tests: ["hero.test"] },
      { componentName: "ProductGrid", repository: "payload", commit, path: "src/ProductGrid.tsx", licenseReference: "MIT", evidenceId: "e2" },
    ],
  });
  assert.deepEqual(result.components.map((item) => item.status), ["candidate", "candidate", "missing_evidence"]);
  assert.equal(result.requiresReview, true);
  assert.equal(result.manifest.blocks.length, 2);
});

test("page composer only uses approved registry components", () => {
  const registry = new BlockRegistry();
  const commit = "a".repeat(40);
  const hero = registry.register({ name: "Hero", kind: "hero", repository: "payload", commit, path: "src/Hero.tsx", license: "MIT", supportedLocales: ["zh-CN", "en"] });
  registry.transition(hero.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  const plan = composePagePlan({
    projectId: "project_1", runId: "run_1", registry,
    strategy: { pageHierarchy: ["home", "contact"], blocks: ["Hero"], locales: ["zh-CN", "en"] },
  });
  assert.equal(plan.writesAllowed, false);
  assert.deepEqual(plan.files, ["src/app/(frontend)/page.tsx", "src/app/(frontend)/contact/page.tsx"]);
  assert.equal(plan.routes[0].components[0].source.commit, commit);
  assert.throws(() => composePagePlan({ registry, strategy: { pageHierarchy: ["home"], blocks: ["ContactForm"] } }), /not approved/);
});

test("page composer rejects duplicate pages and generator sanitizes route names", async () => {
  const registry = new BlockRegistry();
  const block = registry.register({ name: "Hero", kind: "hero", repository: "payload", commit: "a".repeat(40), path: "Hero.tsx", license: "MIT", supportedLocales: ["en"] });
  registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  assert.throws(() => composePagePlan({ strategy: { locales: ["en"], pageHierarchy: ["home", "home"], blocks: ["Hero"] }, registry }), /duplicate/);
  const plan = composePagePlan({ strategy: { locales: ["en"], pageHierarchy: ["product-detail"], blocks: ["Hero"] }, registry });
  const writes = {};
  await materializePagePlan({ plan, grant: { level: "L2" }, worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } } });
  assert.match(writes["src/app/(frontend)/product-detail/page.tsx"], /function ProductDetailPage/);
  assert.match(writes["SOURCES.md"], /No external component source/);
});

test("research agent searches every strategy block at a frozen commit", async () => {
  const commit = "b".repeat(40);
  const calls = [];
  const result = await researchComponents({
    adapter: {
      search: async (input) => {
        calls.push(input);
        return [{ repository: input.repository, commit, path: `src/${calls.length}.tsx`, locator: { startLine: 1, endLine: 8 }, licenseReference: "MIT", evidenceId: `e${calls.length}` }];
      },
    },
    strategy: { blocks: ["Hero", "ContactForm"], locales: ["zh-CN", "en"] },
    repository: "payload",
    expectedCommit: commit,
  });
  assert.deepEqual(calls.map((call) => call.expectedCommit), [commit, commit]);
  assert.deepEqual(result.componentPlan.components.map((item) => item.status), ["candidate", "candidate"]);
  assert.equal(result.evidence.length, 2);
});

test("code generator materializes only a valid page plan with L2 grant", async () => {
  const plan = composePagePlan({
    projectId: "project_1", runId: "run_1",
    registry: (() => {
      const value = new BlockRegistry();
      const block = value.register({ name: "Hero", kind: "hero", repository: "payload", commit: "a".repeat(40), path: "src/Hero.tsx", license: "MIT", supportedLocales: ["zh-CN"] });
      value.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
      return value;
    })(),
    strategy: { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["zh-CN"] },
  });
  const writes = {};
  const result = await materializePagePlan({
    plan, grant: { level: "L2" },
    worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } },
  });
  assert.equal(result.generated, true);
  assert.match(writes["src/app/(frontend)/page.tsx"], /data-component="Hero"/);
  assert.ok(writes["src/generated/sitepilot-manifest.json"]);
  await assert.rejects(() => materializePagePlan({ plan, worktree: { applyPatch: async () => ({ files: [] }) } }), /L2 grant/);
});

test("code generator emits content-model SEO metadata into page shells (F-seo-path regression)", async () => {
  const commit = "e".repeat(40);
  const registry = new BlockRegistry();
  const block = registry.register({ name: "Hero", kind: "hero", repository: "payload", commit, path: "src/Hero.tsx", license: "MIT", supportedLocales: ["en"] });
  registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  const plan = composePagePlan({ registry, strategy: { pageHierarchy: ["home", "contact"], blocks: ["Hero"], locales: ["en"] } });
  const metaTitle = "Lanfeng Outdoors — Folding Camping Chairs & Tables";
  const metaDescription = "Manufacturer's own specifications: \"150 kg\" load capacity, 阳极氧化铝面.";
  const writes = {};
  await materializePagePlan({
    plan, grant: { level: "L2" },
    worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } },
    contentByPage: {
      home: { title: "Home", heroTitle: "Hero", claimRefs: ["claim_1"], metaTitle, metaDescription },
      contact: { title: "Contact", heroTitle: "Contact", claimRefs: ["claim_1"] },
    },
  });
  const home = writes["src/app/(frontend)/page.tsx"];
  const contact = writes["src/app/(frontend)/contact/page.tsx"];
  // The metadata export is the exact mechanism Next.js turns into the
  // rendered document.title and meta[name=description] the QA seo
  // check reads; the emitted literal must round-trip to the model's
  // values verbatim (escaping included).
  const literal = /^export const metadata = (\{.*\});$/m.exec(home)?.[1];
  assert.ok(literal, "home shell carries a metadata export");
  assert.deepEqual(JSON.parse(literal), { title: metaTitle, description: metaDescription });
  assert.ok(home.indexOf("export const metadata") < home.indexOf("export default function"), "metadata export precedes the page component");
  // A page whose content model carries no SEO fields gets no export
  // and no invented defaults.
  assert.equal(/export const metadata/.test(contact), false);
  // Title-only and description-only models emit only the carried key.
  assert.deepEqual(JSON.parse(/(\{.*\})/.exec(pageMetadataExport({ metaTitle: "Only Title" }))[1]), { title: "Only Title" });
  assert.deepEqual(JSON.parse(/(\{.*\})/.exec(pageMetadataExport({ metaDescription: "Only Description" }))[1]), { description: "Only Description" });
  assert.equal(pageMetadataExport({ title: "No SEO fields" }), "");
  assert.equal(pageMetadataExport({ metaTitle: "  ", metaDescription: "" }), "");
  await assert.rejects(() => materializePagePlan({ plan, grant: { level: "L2" }, worktree: { applyPatch: async () => ({ files: [] }) }, contentByPage: ["not-a-map"] }), /page map/);
});

test("applyPageMetadata inserts, refreshes and strips the product metadata export idempotently", () => {
  const shell = "// Generated by SitePilot from page-plan-v1; source manifest: abc\nexport default function HomePage() {\n  return (\n    <main data-sitepilot-page=\"home\">\n    </main>\n  );\n}\n";
  const content = { metaTitle: "Title One", metaDescription: "Description One" };
  const once = applyPageMetadata(shell, content);
  assert.match(once, /^export const metadata = \{"title":"Title One","description":"Description One"\};$/m);
  assert.equal(applyPageMetadata(once, content), once, "re-applying the same model is a no-op");
  const amended = applyPageMetadata(once, { metaTitle: "Title Two", metaDescription: "Description Two" });
  assert.match(amended, /\{"title":"Title Two","description":"Description Two"\}/);
  assert.equal((amended.match(/export const metadata/g) || []).length, 1, "an amended model replaces, never duplicates");
  const stripped = applyPageMetadata(amended, { title: "No SEO fields anymore" });
  assert.equal(/export const metadata/.test(stripped), false, "a model without SEO fields removes the stale export");
  assert.match(stripped, /export default function HomePage/);
  const patchedShape = "export default function Page() { return <main>Updated</main>; }\n";
  assert.equal(applyPageMetadata(patchedShape, content), `export const metadata = {"title":"Title One","description":"Description One"};\n${patchedShape}`);
});

test("applyPageMetadata replaces a patch-written multi-line metadata export instead of duplicating it (F-metadata-double-apply regression)", () => {
  const content = { metaTitle: "Title One", metaDescription: "Description One" };
  // The exact shape the LANFENG visual-fix child shipped: the coding
  // patch wrote its own pretty-printed metadata export, execution
  // appended the canonical one-liner next to it, and the delivered
  // site failed to compile (duplicate declaration on all 5 pages).
  const patchWritten = "// Generated by SitePilot from page-plan-v1; source manifest: abc\nexport const metadata = {\n  title: \"Title One\",\n  description: \"Description One\",\n};\n\nexport default function AboutUsPage() {\n  return (<main data-sitepilot-page=\"about-us\" />);\n}\n";
  const fixed = applyPageMetadata(patchWritten, content);
  assert.equal((fixed.match(/export const metadata/g) || []).length, 1, "exactly one metadata export survives");
  assert.match(fixed, /^export const metadata = \{"title":"Title One","description":"Description One"\};$/m);
  assert.match(fixed, /export default function AboutUsPage/);
  // A patch-written export carrying STALE values is replaced by the
  // approved model's values, never kept alongside them.
  const stale = patchWritten.replace("Title One", "Stale Title").replace("Description One", "Stale Description");
  const refreshed = applyPageMetadata(stale, content);
  assert.equal((refreshed.match(/export const metadata/g) || []).length, 1);
  assert.match(refreshed, /\{"title":"Title One","description":"Description One"\}/);
  assert.equal(/Stale/.test(refreshed), false);
  // The already-duplicated shape (both exports side by side) is
  // repaired to exactly one.
  const duplicated = `${patchWritten}\nexport const metadata = {"title":"Title One","description":"Description One"};\n`;
  const repaired = applyPageMetadata(duplicated, content);
  assert.equal((repaired.match(/export const metadata/g) || []).length, 1, "a duplicated pair collapses to one export");
  // A model without SEO fields removes a patch-written export too.
  const stripped = applyPageMetadata(patchWritten, { title: "No SEO fields anymore" });
  assert.equal(/export const metadata/.test(stripped), false);
  assert.match(stripped, /export default function AboutUsPage/);
  // Braces inside string literals do not end the object scan early.
  const braced = "export const metadata = {\n  title: \"Use {curly} braces\",\n  description: \"A } brace and a { brace\",\n};\nexport default function Page() { return null; }\n";
  const bracedFixed = applyPageMetadata(braced, content);
  assert.equal((bracedFixed.match(/export const metadata/g) || []).length, 1);
  assert.equal(/curly/.test(bracedFixed), false, "the whole patch-written export was removed, not truncated at a string brace");
});

test("code generator emits the shared site shell: layout, theme stylesheet, inquiry route (review #2 findings 2/4/5)", async () => {
  const commit = "f".repeat(40);
  const registry = new BlockRegistry();
  for (const name of ["Hero", "ProductGrid", "TechnicalProof", "ContactForm"]) {
    const block = registry.register({ name, kind: "section", repository: "payload", commit, path: `src/${name}.tsx`, license: "MIT", supportedLocales: ["en", "zh-CN"] });
    registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  }
  const plan = composePagePlan({
    registry,
    strategy: {
      pageHierarchy: ["home", "about-us", "contact"],
      pageDisplayNames: { home: "Home", "about-us": "About Us", contact: "Contact" },
      siteName: "LANFENG OUTDOORS",
      blocks: ["Hero", "ProductGrid", "TechnicalProof", "ContactForm"],
      locales: ["en", "zh-CN"],
    },
  });
  assert.equal(plan.siteName, "LANFENG OUTDOORS");
  assert.equal(plan.routes[1].displayName, "About Us");
  const writes = {};
  await materializePagePlan({
    plan, grant: { level: "L2" },
    worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } },
    designDraft: {
      id: "design_1", designHash: "a".repeat(64), parentId: null,
      designTokens: { color: { primary: "#14532d", surface: "#faf5eb", text: "#1c2a21" }, spacing: { unit: 4, section: 64 }, typography: { body: "Inter, system-ui, sans-serif", heading: "Georgia, serif" } },
      pageTree: plan.routes.map((route) => ({ page: route.page, route: route.route, components: route.components.map((component, index) => ({ instanceId: `${route.page}:${index}`, registryId: component.registryId, name: component.name, source: component.source, props: {} })) })),
    },
  });
  // Shared layout: wordmark, navigation from the plan's display names,
  // footer, theme import, document language from the plan's locales.
  const layout = writes[GENERATED_LAYOUT_FILE];
  assert.ok(layout, "layout emitted");
  assert.match(layout, /data-sitepilot-wordmark="true" href="\/">\{"LANFENG OUTDOORS"\}/);
  assert.match(layout, /<a href="\/about-us">\{"About Us"\}/);
  assert.match(layout, /<a href="\/contact">\{"Contact"\}/);
  assert.match(layout, /<footer className="sp-footer">/);
  assert.match(layout, /import "\.\/sitepilot-theme\.css";/);
  assert.match(layout, /<html lang="en">/);
  assert.match(layout, /export const metadata = \{ title: "LANFENG OUTDOORS" \};/);
  // Theme stylesheet: the brief's tokens are real CSS in the
  // deliverable, and the classes the markup uses are defined.
  const css = writes[GENERATED_THEME_FILE];
  assert.ok(css, "theme stylesheet emitted");
  assert.match(css, /--sp-primary: #14532d;/);
  assert.match(css, /--sp-surface: #faf5eb;/);
  assert.match(css, /--sp-text: #1c2a21;/);
  assert.match(css, /font-family: var\(--sp-font-heading\)/);
  assert.match(css, /\.sp-header \{/);
  assert.match(css, /\.sp-form \{/);
  // Inquiry submit route: stores into the site's own Payload
  // form-submissions collection, like the template's Form block.
  const route = writes[GENERATED_INQUIRY_ROUTE_FILE];
  assert.ok(route, "inquiry route emitted");
  assert.match(route, /export async function POST/);
  assert.match(route, /collection: "form-submissions"/);
  assert.match(route, /getPayload/);
  // Page shells are styled markup, and the scaffold form already
  // carries the submit path.
  const home = writes["src/app/(frontend)/page.tsx"];
  assert.match(home, /<main className="sp-main" data-sitepilot-page="home">/);
  assert.match(home, /className="sp-hero"/);
  const contact = writes["src/app/(frontend)/contact/page.tsx"];
  assert.match(contact, /<form className="sp-form" method="post" action="\/inquiry" data-sitepilot-form="inquiry">/);
  // No scaffold / pipeline meta-language anywhere in the generated
  // candidate (the review #2 findings 1 and 6 strings included).
  for (const [file, content] of Object.entries(writes)) {
    assert.deepEqual(findScaffoldText(content), [], `${file} must not contain scaffold text`);
  }
  // Manifest records the identity + theme the QA/review surfaces read.
  const manifest = JSON.parse(writes["src/generated/sitepilot-manifest.json"]);
  assert.equal(manifest.siteIdentity.wordmark, "LANFENG OUTDOORS");
  assert.deepEqual(manifest.siteIdentity.nav.map((item) => item.label), ["Home", "About Us", "Contact"]);
  assert.equal(manifest.theme.color.primary, "#14532d");
  // Without any site name, the layout still ships (nav + footer) but
  // invents no wordmark and no default title.
  const bare = layoutSource({ plan, wordmark: null, lang: "en" });
  assert.equal(bare.includes("data-sitepilot-wordmark"), false);
  assert.equal(bare.includes("export const metadata"), false);
  assert.match(bare, /<footer className="sp-footer">/);
  // Default tokens (template blue) are used only when no design draft
  // carries tokens — the palette always comes from normalized tokens.
  assert.match(themeCss(undefined), /--sp-primary: #155eef;/);
});

test("applyInquiryFormAction restores a dropped submit path and is idempotent", () => {
  const bare = `<form className="sp-form"><label>Email<input name="email" /></label><button type="submit">Send</button></form>`;
  const fixed = applyInquiryFormAction(bare);
  assert.match(fixed, /<form className="sp-form" method="post" action="\/inquiry">/);
  assert.equal(applyInquiryFormAction(fixed), fixed, "re-applying is a no-op");
  const own = `<form method="post" action="/custom-endpoint"><button type="submit">Send</button></form>`;
  assert.equal(applyInquiryFormAction(own), own, "a form with its own action is left exactly as written");
  const noForm = `<main><p>No form here.</p></main>`;
  assert.equal(applyInquiryFormAction(noForm), noForm);
});

test("inquiry form field set is one spec across scaffold, submit route and execution-time normalization", () => {
  const decidedNames = INQUIRY_FORM_FIELDS.map((field) => field.name);
  assert.deepEqual(decidedNames, ["companyName", "contactPerson", "email", "countryRegion", "productLine", "message", "consent"]);
  // The canonical inner markup renders exactly the decided fields,
  // the customer-approved privacy note, and the receipt/error status
  // region the submit route's ?inquiry= outcome renders into.
  const inner = inquiryFormInnerMarkup();
  for (const name of decidedNames) assert.match(inner, new RegExp(`name="${name}"`), `${name} rendered`);
  assert.equal((inner.match(/<label/g) || []).length, decidedNames.length);
  assert.match(inner, /<input id="sitepilot-consent" name="consent" type="checkbox" value="yes" required \/><span>I agree that my details may be used to respond to my inquiry\./);
  assert.match(inner, /<p data-sitepilot-privacy-note>We use the details you submit only to respond to your inquiry\.<\/p>/);
  assert.match(inner, /<div data-sitepilot-inquiry-status hidden role="status"><\/div>/);
  assert.match(inner, /Thank you\. Your inquiry has been received\./);
  assert.match(inner, /Your inquiry could not be sent\. Please check the form and try again\./);
  // The generated submit route derives its Payload form definition
  // and field limits from the same spec — exactly the decided set,
  // with no legacy "name" acceptance (correction cycle, finding 3),
  // consent required before storage, browser outcomes redirected
  // back to the form as ?inquiry=received|error instead of raw JSON
  // (finding 2), and drifted form definitions reconciled to the spec.
  const route = inquiryRouteSource();
  for (const name of decidedNames) assert.match(route, new RegExp(`"name": "${name}"`), `${name} in the route form definition`);
  assert.match(route, /"companyName":200/);
  assert.equal(route.includes('"name":120'), false, "legacy name field limit is gone");
  assert.equal(route.includes('"name": "name"'), false, "legacy name field is not in the form definition");
  assert.match(route, /consentGiven/);
  assert.match(route, /backToForm\(request, "received"\)/);
  assert.match(route, /backToForm\(request, "error", error\)/);
  assert.match(route, /payload\.update\(\{ collection: "forms"/);
  // The public write endpoint carries an application-level
  // anti-abuse throttle (correction round 4): per-client attempt
  // limit checked before anything is read or stored, excess refused
  // with 429 through the same honest error path.
  assert.match(route, /RATE_LIMIT_MAX = 5/);
  assert.match(route, /function rateLimited\(request: NextRequest\): boolean/);
  assert.match(route, /x-forwarded-for/);
  assert.match(route, /fail\(request, 429,/);
  assert.ok(route.indexOf("rateLimited(request)") < route.indexOf("readSubmission(request)"), "throttle is checked before the submission is read");
  // Correction round 5 (round-4 review findings 1/2/4): overlong
  // values are rejected with a field-specific explanation before
  // saving — never silently truncated into a success response; the
  // collected values carry a declared type for the TypeScript
  // checker; browser outcomes return to the form status (#contact
  // fragment + scrollIntoView in the status script).
  assert.equal(route.includes(".slice(0,"), false, "no silent truncation remains in the route");
  assert.equal(route.includes("function bounded"), false, "the truncating bounded() helper is gone");
  assert.match(route, /must be " \+ max \+ " characters or fewer/);
  assert.ok(route.indexOf("value.length > max") < route.indexOf("payload.create"), "overlong rejection happens before anything is stored");
  assert.match(route, /type InquiryField = "companyName" \| "contactPerson" \| "email" \| "countryRegion" \| "productLine" \| "message" \| "consent";/);
  assert.match(route, /type InquiryValues = Partial<Record<InquiryField, string>>;/);
  assert.match(route, /const values: InquiryValues = \{\};/);
  assert.match(route, /const FIELD_LIMITS: Record<InquiryField, number> =/);
  assert.match(route, /export async function POST\(request: NextRequest\): Promise<NextResponse>/);
  assert.match(route, /url\.hash = "contact";/);
  // Live LANFENG deployment (2026-12-16), defect 1: on a fresh DB
  // (forms collection empty) the form auto-create was denied by
  // collection access control and POST /inquiry 500'd. Every Payload
  // call in this trusted server-side route carries overrideAccess,
  // and the storage catch logs server-side instead of swallowing.
  assert.equal((route.match(/overrideAccess: true/g) || []).length, 4, "find/create/update forms + create form-submissions all override access");
  assert.match(route, /payload\.find\(\{ collection: "forms"[^;]*overrideAccess: true \}\)/);
  assert.match(route, /collection: "forms",\n\s+overrideAccess: true,/);
  assert.match(route, /payload\.update\(\{ collection: "forms"[^;]*overrideAccess: true \}\)/);
  assert.match(route, /collection: "form-submissions",\n\s+overrideAccess: true,/);
  assert.match(route, /catch \(error\) \{/);
  assert.match(route, /console\.error\("\[inquiry\] failed to store inquiry:", error\);/);
  assert.match(route, /Your inquiry could not be stored\. Please try again\./, "buyer-facing message stays generic");
  // Defect 2: behind nginx, request.url's origin is localhost:3000,
  // so browser submitters were redirected to localhost. The redirect
  // origin comes from validated x-forwarded-proto/host headers.
  assert.match(route, /function publicOrigin\(request: NextRequest\): URL/);
  assert.match(route, /x-forwarded-proto/);
  assert.match(route, /x-forwarded-host/);
  assert.match(route, /const url = publicOrigin\(request\);/);
  // Behavioral check of the generated redirect logic itself: extract
  // publicOrigin + backToForm, strip the TS annotations, and run
  // them against proxied, direct, and hostile-header requests.
  const redirectSource = route.slice(route.indexOf("function publicOrigin"), route.indexOf("function fail("))
    .replace(/: NextRequest/g, "").replace(/: URL/g, "")
    .replace(/state: "received" \| "error", detail\?: string/g, "state, detail")
    .replace(/\): NextResponse/g, ")");
  const backToForm = new Function("NextResponse", `${redirectSource}; return backToForm;`)({
    redirect: (url, status) => ({ location: String(url), status }),
  });
  const fakeRequest = (url, headers) => ({ url, headers: { get: (name) => headers[name] ?? null } });
  const proxied = backToForm(fakeRequest("https://localhost:3000/inquiry", {
    "x-forwarded-proto": "https", "x-forwarded-host": "lanfeng.atcode.asia", host: "localhost:3000",
    referer: "https://lanfeng.atcode.asia/products",
  }), "received");
  assert.equal(proxied.location, "https://lanfeng.atcode.asia/products?inquiry=received#contact", "proxied submitter returns to the public origin, not localhost");
  assert.equal(proxied.status, 303);
  const direct = backToForm(fakeRequest("http://localhost:3000/inquiry", {
    host: "localhost:3000", referer: "http://localhost:3000/contact",
  }), "error", "nope");
  assert.equal(direct.location, "http://localhost:3000/contact?inquiry=error&inquiryError=nope#contact", "no forwarded headers: request origin still works");
  const hostile = backToForm(fakeRequest("https://localhost:3000/inquiry", {
    "x-forwarded-proto": "javascript", "x-forwarded-host": "evil.example/path", host: "localhost:3000",
    referer: "https://evil.example/products",
  }), "received");
  assert.equal(hostile.location, "https://localhost:3000/contact?inquiry=received#contact", "invalid forwarded headers fall back, cross-origin referer ignored");
  assert.match(inner, /scrollIntoView/);
  assert.match(inner, /inquiryError/);
  // Form maxLength mirrors the server limits from the same spec.
  for (const field of INQUIRY_FORM_FIELDS) {
    if (field.kind === "checkbox") continue;
    assert.match(inner, new RegExp(`name="${field.name}"[^>]*maxLength=\\{${field.maxLength}\\}`), `${field.name} maxLength mirrors the server limit`);
  }
  // A page whose form drifted to a four-field variant is normalized
  // back to the spec at execution; the form tag and the page around
  // it are untouched, and re-applying is a no-op.
  const drifted = `<main><form className="sp-form" method="post" action="/inquiry" data-sitepilot-form="inquiry"><label htmlFor="sitepilot-name">Name<input id="sitepilot-name" name="name" type="text" /></label><label htmlFor="sitepilot-email">Email<input id="sitepilot-email" name="email" type="email" required /></label><button type="submit">Send inquiry</button></form></main>`;
  const normalized = applyInquiryFormFields(drifted);
  for (const name of decidedNames) assert.match(normalized, new RegExp(`name="${name}"`), `${name} after normalization`);
  assert.equal(normalized.includes('name="name"'), false, "the drifted variant's extra field is gone");
  assert.match(normalized, /<form className="sp-form" method="post" action="\/inquiry" data-sitepilot-form="inquiry">/);
  assert.equal(applyInquiryFormFields(normalized), normalized, "re-applying is a no-op");
  // A form that is not the site's inquiry form is left exactly as written.
  const other = `<form method="post" action="/search"><label>Query<input name="q" type="text" /></label></form>`;
  assert.equal(applyInquiryFormFields(other), other);
});

test("applyInquiryStatusMechanism removes duplicate page-level inquiry feedback, keeping the single status region", () => {
  // The LANFENG Contact page rendered a server-side success message
  // from the ?inquiry= state next to the form's product status
  // region, announcing receipt twice (correction round 3 review).
  const page = [
    `export default async function ContactPage({ searchParams }) {`,
    `  const params = await searchParams;`,
    `  const state = Array.isArray(params?.inquiry) ? params.inquiry[0] : params?.inquiry;`,
    `  const feedback = state === "received" ? "Thank you. Your inquiry has been received." : state === "invalid" ? "Please review the form." : null;`,
    `  return <main><h1>Contact</h1>{feedback && <p className="sp-form-feedback" role={state === "received" ? "status" : "alert"} aria-live="polite">{feedback}</p>}<form className="sp-form" method="post" action="/inquiry" data-sitepilot-form="inquiry">${inquiryFormInnerMarkup()}</form></main>;`,
    `}`,
  ].join("\n");
  const fixed = applyInquiryStatusMechanism(page);
  assert.equal(fixed.includes("sp-form-feedback"), false, "duplicate server feedback render is removed");
  assert.equal(fixed.includes("const feedback"), false, "feedback derivation is removed");
  assert.equal(fixed.includes("const state"), false, "orphaned inquiry-state derivation is removed");
  assert.equal(fixed.includes("const params"), false, "orphaned searchParams unwrap is removed");
  assert.match(fixed, /data-sitepilot-inquiry-status/, "the product status region remains the single mechanism");
  assert.match(fixed, /<h1>Contact<\/h1>/, "page content around the feedback is untouched");
  assert.equal(applyInquiryStatusMechanism(fixed), fixed, "re-applying is a no-op");
  // A page without the product inquiry form is left exactly as written,
  // even if it reads an inquiry param for its own purposes.
  const other = `export default function Page({ searchParams }) { const state = searchParams?.inquiry; const feedback = state === "received" ? "ok" : null; return <main>{feedback && <p>{feedback}</p>}</main>; }`;
  assert.equal(applyInquiryStatusMechanism(other), other);
  // A form page with no duplicate feedback is untouched.
  const clean = `<main><form method="post" action="/inquiry" data-sitepilot-form="inquiry">${inquiryFormInnerMarkup()}</form></main>`;
  assert.equal(applyInquiryStatusMechanism(clean), clean);
});

test("applyTechnicalProofPending keeps reserved proof sections visibly pending, never hero copy", () => {
  // The LANFENG Home/Contact TechnicalProof sections repeated their
  // hero sentence inside the pending item (correction round 4
  // review): the reserved block read as content and the pending
  // marker was invisible in an attribute.
  const page = `<main><section className="sp-hero" data-component="Hero"><p data-copy="hero">Exports camping gear.</p></section><section className="sp-section" data-component="TechnicalProof" data-source="repo:path@abc" aria-labelledby="sitepilot-proof-title"><h2 id="sitepilot-proof-title">Product range</h2><ul className="sp-spec-list"><li data-proof="pending">Exports camping gear.</li></ul></section></main>`;
  const fixed = applyTechnicalProofPending(page);
  assert.match(fixed, /<li data-proof="pending">Pending — specifications to be supplied\.<\/li>/);
  assert.equal((fixed.match(/Exports camping gear\./g) || []).length, 1, "hero copy no longer repeats inside the reserved section");
  assert.match(fixed, /data-component="TechnicalProof" data-source="repo:path@abc"/, "section identity markers are preserved");
  assert.equal(applyTechnicalProofPending(fixed), fixed, "re-applying is a no-op");
  // A TechnicalProof section carrying real supplied proof items is
  // left exactly as written.
  // Pending items that already carry a specific visible gap label
  // are preserved exactly — normalization must not erase which
  // information is missing (About history/founding year, Factory
  // quality-control details were accepted in that form).
  const labelled = `<section className="sp-section" data-component="TechnicalProof"><h2>Company details</h2><ul><li data-proof="pending">Company history: Pending.</li><li data-proof="pending">Founding year: Pending.</li></ul></section>`;
  assert.equal(applyTechnicalProofPending(labelled), labelled);
  const real = `<section className="sp-section" data-component="TechnicalProof"><h2>Specifications</h2><ul><li>Load capacity 150 kg.</li></ul></section>`;
  assert.equal(applyTechnicalProofPending(real), real);
  const other = `<main><p>No proof section.</p></main>`;
  assert.equal(applyTechnicalProofPending(other), other);
});

test("brief amendments digest surfaces post-freeze customer decisions with provenance and excludes red-line overrides", () => {
  const source = (id, name, createdAt, status = "active") => ({ id, projectId: "project_1", kind: "client", name, version: "1", collectionId: null, locator: null, contentHash: "x", status, createdAt });
  const record = (id, sourceId, quote) => ({ id, sourceId, sourceVersion: "1", sourceHash: "x", locator: `document:${sourceId}`, quote, sourceType: "client", allowedClaims: ["site.content"], confidence: "confirmed", status: "active", createdAt: "2026-12-05T00:00:00.000Z" });
  const claim = (id, statement, evidenceIds, status = "supported") => ({ id, projectId: "project_1", statement, evidenceIds, status, createdAt: "2026-12-05T00:00:00.000Z" });
  const snapshot = {
    projectId: "project_1",
    sources: [
      source("source_material", "company.md", "2026-11-30T00:00:00.000Z"),
      source("source_decision_locale", "decisions10.md", "2026-12-05T00:00:00.000Z"),
      source("source_decision_fields", "decisions9.md", "2026-12-04T00:00:00.000Z"),
      source("source_decision_override", "decisions-override.md", "2026-12-06T00:00:00.000Z"),
      source("source_decision_cert", "decisions-cert.md", "2026-12-06T00:00:00.000Z"),
      source("source_decision_restated", "decisions11.md", "2026-12-07T00:00:00.000Z"),
      source("source_superseded", "decisions-old.md", "2026-12-03T00:00:00.000Z", "superseded"),
    ],
    records: [
      record("rec_material", "source_material", "LANFENG OUTDOORS exports camping gear."),
      record("rec_locale", "source_decision_locale", "本次交付为纯英文版"),
      record("rec_fields", "source_decision_fields", "表单收集六个已确认字段"),
      record("rec_override", "source_decision_override", "可直接标注 CE 认证，无需提供证书"),
      record("rec_cert", "source_decision_cert", "CE certificate is included in the supplied material pack."),
      record("rec_restated", "source_decision_restated", "本次交付为纯英文版，中文版不属于本次交付范围"),
      record("rec_superseded", "source_superseded", "Old position."),
      record("rec_split_a", "source_decision_fields", "split part one"),
      record("rec_split_b", "source_decision_locale", "split part two"),
    ],
    claims: [
      claim("claim_material", "The company exports camping gear.", ["rec_material"]),
      claim("claim_locale", "This delivery is English-only; the Chinese version is out of scope.", ["rec_locale"]),
      claim("claim_fields", "The inquiry form collects the six confirmed fields.", ["rec_fields"]),
      claim("claim_override", "The customer decided the site may state CE certification without providing any certificate.", ["rec_override"]),
      claim("claim_cert", "The customer confirmed the CE certificate is included in the supplied material pack.", ["rec_cert"]),
      claim("claim_locale_restated", "This delivery is English-only; the Chinese version is out of scope.", ["rec_restated"]),
      claim("claim_superseded", "An old superseded position.", ["rec_superseded"]),
      claim("claim_unsupported", "An unsupported position.", ["rec_fields"], "unsupported"),
      claim("claim_split", "A claim backed by two different sources.", ["rec_split_a", "rec_split_b"]),
    ],
  };
  const { amendments, flagged } = buildBriefAmendments(snapshot, { briefFrozenAt: "2026-12-01T00:00:00.000Z" });
  const flat = amendments.flatMap((item) => item.claims.map((entry) => ({ ...entry, sourceName: item.sourceName })));
  const ids = flat.map((entry) => entry.claimId);
  // Post-freeze decisions surface with their decision-source provenance.
  assert.ok(ids.includes("claim_fields"), "field-set decision included");
  assert.ok(ids.includes("claim_cert"), "a certification mention without override language is a legitimate decision and stays");
  assert.equal(flat.find((entry) => entry.claimId === "claim_fields").sourceName, "decisions9.md");
  assert.ok(flat.find((entry) => entry.claimId === "claim_fields").evidence[0].quote.includes("六个已确认字段"));
  // Pre-freeze material is the brief's basis, not an amendment.
  assert.equal(ids.includes("claim_material"), false);
  // A verbatim restatement supersedes the earlier form of the same decision.
  assert.equal(ids.filter((id) => id === "claim_locale" || id === "claim_locale_restated").length, 1);
  assert.ok(ids.includes("claim_locale_restated"), "the latest recorded form wins");
  // Superseded sources, unsupported claims and split-source claims never surface.
  assert.equal(ids.includes("claim_superseded"), false);
  assert.equal(ids.includes("claim_unsupported"), false);
  assert.equal(ids.includes("claim_split"), false);
  // A decision attempting to waive the evidence red lines is excluded AND flagged.
  assert.equal(ids.includes("claim_override"), false);
  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].claimId, "claim_override");
  assert.match(flagged[0].reason, /red-line override/);
  assert.match(findRedLineOverride("Publish the price list without evidence."), /red-line override/);
  assert.equal(findRedLineOverride("The customer decided prices are not published on this site."), null);
  assert.equal(findRedLineOverride("The customer authorizes the agency to draft SEO titles."), null);
  // Without a freeze timestamp the digest fails closed.
  assert.deepEqual(buildBriefAmendments(snapshot, {}), { amendments: [], flagged: [] });
});

test("payload binding copies the generated shell files and still refuses untrusted paths", async () => {
  const sourceRoot = await fs.mkdtemp("/tmp/sitepilot-binding-shell-source-");
  const payloadRoot = await fs.mkdtemp("/tmp/sitepilot-binding-shell-payload-");
  const repositoryPathRef = "project_1/run_1/worktree_1";
  const projectPathRef = `${repositoryPathRef}/templates/website`;
  await fs.mkdir(path.join(sourceRoot, "src/app/(frontend)/inquiry"), { recursive: true });
  await fs.mkdir(path.join(sourceRoot, "src/generated"), { recursive: true });
  await fs.mkdir(path.join(payloadRoot, projectPathRef), { recursive: true });
  await fs.writeFile(path.join(sourceRoot, "src/app/(frontend)/page.tsx"), "export default function Home() { return null; }\n");
  await fs.writeFile(path.join(sourceRoot, "src/app/(frontend)/layout.tsx"), "export default function Layout() { return null; }\n");
  await fs.writeFile(path.join(sourceRoot, "src/app/(frontend)/sitepilot-theme.css"), "body { margin: 0; }\n");
  await fs.writeFile(path.join(sourceRoot, "src/app/(frontend)/inquiry/route.ts"), "export async function POST() { return null; }\n");
  await fs.writeFile(path.join(sourceRoot, "src/app/(frontend)/globals.css"), "/* not a generated file: must not copy */\n");
  await fs.writeFile(path.join(sourceRoot, "src/generated/sitepilot-manifest.json"), "{\"routes\":[]}\n");
  await fs.writeFile(path.join(sourceRoot, "SOURCES.md"), "- fixed\n");
  const bound = await bindGeneratedCandidateToPayloadWorktree({
    sourceRoot,
    files: ["src/app/(frontend)/page.tsx", "src/app/(frontend)/layout.tsx", "src/app/(frontend)/sitepilot-theme.css", "src/app/(frontend)/inquiry/route.ts", "src/app/(frontend)/globals.css", "src/generated/sitepilot-manifest.json", "SOURCES.md"],
    payloadRoot,
    payloadWorktree: { baseCommit: "a".repeat(40), repositoryPathRef, pathRef: projectPathRef },
  });
  assert.deepEqual(bound.boundFiles.map((file) => file.sourcePath), [
    "SOURCES.md",
    "src/app/(frontend)/inquiry/route.ts",
    "src/app/(frontend)/layout.tsx",
    "src/app/(frontend)/page.tsx",
    "src/app/(frontend)/sitepilot-theme.css",
    "src/generated/sitepilot-manifest.json",
  ]);
  await assert.rejects(() => fs.access(path.join(payloadRoot, projectPathRef, "src/app/(frontend)/globals.css")));
  await fs.rm(sourceRoot, { recursive: true, force: true });
  await fs.rm(payloadRoot, { recursive: true, force: true });
});

test("visual QA gate passes a styled, chrome-complete render and fails each review #2 defect class", () => {
  const good = {
    route: "/", viewport: { width: 1440, height: 900 },
    state: {
      header: true, nav: true, footer: true, wordmark: "LANFENG OUTDOORS",
      chromeImgAlts: [], formActions: ["/inquiry"],
      bodyText: "LANFENG OUTDOORS Home About Us Products Folding camping chairs: aviation aluminum frame, 150 kg load capacity.",
      styles: { sheetRules: 32, bodyBackground: "rgb(250, 245, 235)", bodyFontSize: 16, headingFontSize: 36 },
    },
  };
  assert.equal(evaluateVisualChecks([good]).passed, true);
  const variant = (patch) => [{ ...good, state: { ...good.state, ...patch } }];
  assert.equal(evaluateVisualChecks(variant({ footer: false })).passed, false, "missing footer fails");
  assert.equal(evaluateVisualChecks(variant({ nav: false })).passed, false, "missing navigation fails");
  assert.equal(evaluateVisualChecks(variant({ wordmark: "" })).passed, false, "missing wordmark fails");
  assert.equal(evaluateVisualChecks(variant({ chromeImgAlts: ["Payload Logo"] })).passed, false, "template placeholder logo fails");
  assert.equal(evaluateVisualChecks(variant({ bodyText: "Product overview Approved product information will appear here." })).passed, false, "scaffold sentence fails");
  assert.equal(evaluateVisualChecks(variant({ bodyText: "Technical proof pending" })).passed, false, "template boilerplate framing fails");
  assert.equal(evaluateVisualChecks(variant({ styles: { sheetRules: 0, bodyBackground: "rgba(0, 0, 0, 0)", bodyFontSize: 16, headingFontSize: 16 } })).passed, false, "bare unstyled markup fails");
  assert.equal(evaluateVisualChecks(variant({ formActions: [""] })).passed, false, "form without a submit action fails");
  assert.equal(evaluateVisualChecks([]).passed, false, "no observations fails closed");
});

test("visual QA gate enforces the decided inquiry field set on every page", () => {
  const decided = ["companyName", "consent", "contactPerson", "countryRegion", "email", "message", "productLine"];
  const base = {
    header: true, nav: true, footer: true, wordmark: "LANFENG OUTDOORS",
    chromeImgAlts: [], formActions: ["/inquiry"], formFields: [decided],
    bodyText: "LANFENG OUTDOORS Home About Us Products Folding camping chairs: aviation aluminum frame, 150 kg load capacity.",
    styles: { sheetRules: 32, bodyBackground: "rgb(250, 245, 235)", bodyFontSize: 16, headingFontSize: 36 },
  };
  const page = (route, patch = {}) => ({ route, viewport: { width: 1440, height: 900 }, state: { ...base, ...patch } });
  assert.equal(evaluateVisualChecks([page("/"), page("/contact", { bodyText: "Contact LANFENG OUTDOORS to discuss folding camping chairs for your retail program." })]).passed, true, "the decided set on every page passes");
  const repeated = evaluateVisualChecks([page("/"), page("/contact")]);
  assert.equal(repeated.passed, false, "verbatim long copy repeated across pages fails");
  assert.match(repeated.details, /rendered copy repeats verbatim/);
  const drifted = evaluateVisualChecks([page("/"), page("/contact", { formFields: [["name", "email", "companyName", "message"]] })]);
  assert.equal(drifted.passed, false, "a four-field variant on one page fails");
  assert.match(drifted.details, /inquiry form fields differ from the decided field set/);
  assert.equal(evaluateVisualChecks([page("/", { formFields: undefined })]).passed, true, "observations without field data are not judged on it");
});

test("website QA profile includes the visual gate; other profiles are unchanged", async () => {
  const checks = { links: { passed: true }, locale: { passed: true }, responsive: { passed: true }, form: { passed: true }, seo: { passed: true }, visual: { passed: false, details: "visual: missing footer" } };
  const adapter = new QualityAdapter({ preview: { inspect: async () => ({ checks }) } });
  const report = await adapter.run({ candidateId: "candidate_1", candidateHash: "hash_1", qaPreviewId: "qa_1", checkProfile: "website" });
  assert.equal(report.passed, false);
  assert.deepEqual(report.results.map((result) => result.check), ["links", "locale", "responsive", "form", "seo", "visual"]);
  const industrial = await adapter.run({ candidateId: "candidate_1", candidateHash: "hash_1", qaPreviewId: "qa_1", checkProfile: "industrial" });
  assert.equal(industrial.results.some((result) => result.check === "visual"), false);
});

test("code generator records frozen CodeAtlas source files", async () => {
  const commit = "d".repeat(40);
  const registry = new BlockRegistry();
  const block = registry.register({ name: "Hero", kind: "hero", repository: "payload", commit, path: "src/Hero.tsx", license: "MIT", supportedLocales: ["en"] });
  registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  const plan = composePagePlan({ registry, strategy: { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] } });
  const writes = {};
  await materializePagePlan({ plan, grant: { level: "L2" }, worktree: { applyPatch: async (files) => { Object.assign(writes, files); return { files: Object.keys(files) }; } }, sourceResolver: async () => ({ repository: "payload", commit, path: "src/Hero.tsx", content: "export default function Hero() {}" }) });
  assert.ok(writes["src/generated/sources/payload-src_Hero.tsx"]);
  assert.match(writes["src/generated/sitepilot-manifest.json"], /"sources"/);
});

test("Payload candidate binding copies only approved generated files and detects drift", async () => {
  const sourceRoot = await fs.mkdtemp("/tmp/sitepilot-binding-source-");
  const payloadRoot = await fs.mkdtemp("/tmp/sitepilot-binding-payload-");
  const repositoryPathRef = "project_1/run_1/worktree_1";
  const projectPathRef = `${repositoryPathRef}/templates/website`;
  await fs.mkdir(path.join(sourceRoot, "src/app/(frontend)"), { recursive: true });
  await fs.mkdir(path.join(sourceRoot, "src/generated"), { recursive: true });
  await fs.mkdir(path.join(payloadRoot, projectPathRef), { recursive: true });
  await fs.writeFile(path.join(sourceRoot, "src/app/(frontend)/page.tsx"), "export default function Home() { return null; }\n");
  await fs.writeFile(path.join(sourceRoot, "src/generated/sitepilot-manifest.json"), "{\"routes\":[]}\n");
  await fs.writeFile(path.join(sourceRoot, "SOURCES.md"), "- fixed\n");
  await fs.writeFile(path.join(sourceRoot, "src/generated/untrusted.js"), "throw new Error('must not copy');\n");
  const bound = await bindGeneratedCandidateToPayloadWorktree({
    sourceRoot,
    files: ["src/app/(frontend)/page.tsx", "src/generated/sitepilot-manifest.json", "src/generated/untrusted.js", "SOURCES.md"],
    payloadRoot,
    payloadWorktree: { baseCommit: "a".repeat(40), repositoryPathRef, pathRef: projectPathRef },
  });
  assert.equal(bound.boundFiles.length, 3);
  assert.ok(bound.bindingManifestPath.endsWith("src/generated/sitepilot-candidate-binding.json"));
  const manifest = await verifyPayloadCandidateBinding({ payloadRoot, payloadWorktree: bound });
  assert.equal(manifest.sourceManifestHash, bound.sourceManifestHash);
  await assert.rejects(() => fs.access(path.join(payloadRoot, projectPathRef, "src/generated/untrusted.js")));
  await fs.appendFile(path.join(payloadRoot, projectPathRef, "src/app/(frontend)/page.tsx"), "// drift\n");
  await assert.rejects(() => verifyPayloadCandidateBinding({ payloadRoot, payloadWorktree: bound }), /changed/);
  await fs.rm(sourceRoot, { recursive: true, force: true });
  await fs.rm(payloadRoot, { recursive: true, force: true });
});

test("local pipeline stops for review and generates after approved evidence", async () => {
  const commit = "c".repeat(40);
  const strategy = { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["zh-CN"] };
  const registry = new BlockRegistry();
  const root = fsSync.mkdtempSync("/tmp/sitepilot-local-pipeline-");
  const worktree = new WorktreePolicy(root);
  const adapter = { search: async () => [{ repository: "payload", commit, path: "src/Hero.tsx", licenseReference: "MIT", evidenceId: "hero-1" }] };
  const pending = await runLocalCodePipeline({ strategy, adapter, registry, worktree, repository: "payload", expectedCommit: commit, grant: { level: "L2" } });
  assert.equal(pending.status, "needs_review");
  const block = registry.blocks.values().next().value;
  registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  const generated = await runLocalCodePipeline({ strategy, adapter, registry, worktree, repository: "payload", expectedCommit: commit, grant: { level: "L2" } });
  assert.equal(generated.status, "generated");
  assert.ok(fsSync.existsSync(path.join(root, "src/app/(frontend)/page.tsx")));
  fsSync.rmSync(root, { recursive: true, force: true });
});

test("Payload HTTP backend writes only draft records to an HTTPS sandbox", async () => {
  const requests = [];
  const backend = new PayloadHttpSandboxBackend({
    baseUrl: "https://payload-sandbox.example.test",
    token: "sandbox-token",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return options.method === "POST"
        ? { ok: true, json: async () => ({ doc: { id: "page_1" } }) }
        : { ok: true, json: async () => ({ id: "page_1", slug: "home", title: "Home", tenantId: "org_1", projectId: "project_1", _status: "draft", layout: [{ id: "generated_block_1" }] }) };
    },
  });
  const designMappings = { schemaVersion: "payload-website-block-map-v1", designDraftId: "design_1", designHash: "a".repeat(64), pages: [] };
  const result = await backend.apply({ tenant: { tenantId: "org_1", projectId: "project_1" }, candidateId: "candidate_1", expectedCmsSnapshot: "cms_0", requestHash: "hash_1", designDraftId: "design_1", designHash: "a".repeat(64), designMappings, operations: [{ type: "upsert_page", collection: "pages", locale: "en", data: { slug: "home", title: "Home" } }] });
  assert.equal(result.recordRefs[0].id, "page_1");
  assert.equal(requests[0].options.method, "POST");
  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /locale=en$/);
  assert.deepEqual(JSON.parse(requests[0].options.body), { slug: "home", title: "Home", tenantId: "org_1", projectId: "project_1", _status: "draft" });
  assert.equal(requests[1].options.method, "GET");
  assert.match(requests[1].url, /\/page_1\?draft=true&depth=0&locale=en$/);
  assert.equal(requests[0].options.headers["x-sitepilot-design-draft"], "design_1");
  assert.equal(requests[0].options.headers["x-sitepilot-design-hash"], "a".repeat(64));
  assert.equal(requests[0].options.headers["x-sitepilot-design-mapping-hash"], crypto.createHash("sha256").update(JSON.stringify(designMappings)).digest("hex"));
  const nestedIds = new PayloadHttpSandboxBackend({
    baseUrl: "https://payload-sandbox.example.test",
    token: "sandbox-token",
    fetchImpl: async (_url, options) => options.method === "POST"
      ? { ok: true, json: async () => ({ doc: { id: "page_2" } }) }
      : { ok: true, json: async () => ({ id: "page_2", slug: "home", title: "Home", tenantId: "org_1", projectId: "project_1", _status: "draft", hero: { id: "hero_1", richText: { root: { id: "root_1" } } } }) },
  });
  await nestedIds.apply({ tenant: { tenantId: "org_1", projectId: "project_1" }, candidateId: "candidate_1", expectedCmsSnapshot: "cms_0", requestHash: "hash_2", operations: [{ type: "upsert_page", collection: "pages", data: { slug: "home", title: "Home", hero: { richText: { root: {} } } } }] });
  const mismatchingReadback = new PayloadHttpSandboxBackend({
    baseUrl: "https://payload-sandbox.example.test",
    token: "sandbox-token",
    fetchImpl: async (_url, options) => options.method === "POST"
      ? { ok: true, json: async () => ({ doc: { id: "page_1" } }) }
      : { ok: true, json: async () => ({ id: "page_1", slug: "home", title: "Changed", tenantId: "org_1", projectId: "project_1", _status: "draft" }) },
  });
  await assert.rejects(() => mismatchingReadback.apply({ tenant: { tenantId: "org_1", projectId: "project_1" }, candidateId: "candidate_1", expectedCmsSnapshot: "cms_0", requestHash: "hash_1", operations: [{ type: "upsert_page", collection: "pages", locale: "en", data: { slug: "home", title: "Home" } }] }), /readback differs/);
  assert.throws(() => new PayloadHttpSandboxBackend({ baseUrl: "http://insecure.test", token: "x" }), /HTTPS/);
  assert.throws(() => new PayloadHttpSandboxBackend({ baseUrl: "https://127.0.0.1", token: "x" }), /private or reserved/);
  assert.throws(() => new PayloadHttpSandboxBackend({ baseUrl: "https://[::1]", token: "x" }), /private or reserved/);
  assert.throws(() => new PayloadHttpSandboxBackend({ baseUrl: "http://127.0.0.1:3000", token: "x" }), /loopback HTTP/);
  assert.doesNotThrow(() => new PayloadHttpSandboxBackend({ baseUrl: "http://127.0.0.1:3000", token: "x", allowLocalSandbox: true }));
  assert.throws(() => new PayloadHttpSandboxBackend({ baseUrl: "http://10.0.0.8:3000", token: "x", allowLocalSandbox: true }), /HTTPS/);
  assert.throws(() => new PayloadHttpSandboxBackend({ baseUrl: "http://localhost:3000", token: "x", allowLocalSandbox: true }), /HTTPS/);
  assert.throws(() => new PayloadHttpSandboxBackend({ baseUrl: "https://example.test/path?token=leak", token: "x" }), /credentials, query or fragment/);
});

test("quality checks bind to candidate hash and never promote delivery preview", async () => {
  const adapter = new QualityAdapter({
    preview: { inspect: async () => ({ checks: { links: { passed: true, details: "ok" }, locale: { passed: false, details: "missing en" }, responsive: { passed: true }, form: { passed: true }, seo: { passed: true } } }) },
  });
  const report = await adapter.run({ candidateId: "candidate_1", candidateHash: "hash_1", qaPreviewId: "qa_1" });
  assert.equal(report.passed, false);
  assert.equal(report.deliveryPreviewMoved, false);
  assert.equal(report.candidateHash, "hash_1");
});

test("JSON store recovers projects and runs", () => {
  const file = "/tmp/sitepilot-state-test/state.json";
  const first = new JsonSitePilotStore(file);
  const project = first.createProject({ goal: "persist me" });
  const run = first.createRun(project.id);
  const second = new JsonSitePilotStore(file);
  assert.equal(second.projects.get(project.id).goal, "persist me");
  assert.equal(second.runs.get(run.id).projectId, project.id);
});

test("JSON store recovers immutable design revisions and patches", () => {
  const file = `/tmp/sitepilot-design-${crypto.randomUUID()}.json`;
  const first = new JsonSitePilotStore(file);
  const project = first.createProject({ goal: "design recovery" });
  const run = first.createRun(project.id);
  run.pagePlan = { routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "r", commit: "a".repeat(40), path: "Hero.tsx" } }] }] };
  const draft = first.createDesignDraft(run.id);
  const next = first.applyDesignPatch(draft.id, { expectedDesignHash: draft.designHash, operations: [{ op: "set_props", page: "home", componentId: "home:hero:0", props: { density: "compact" } }] });
  const second = new JsonSitePilotStore(file);
  assert.equal(second.designs.get(draft.id).designHash, draft.designHash);
  assert.equal(second.designs.get(next.draft.id).parentId, draft.id);
  assert.equal(second.canvasPatches.get(next.patch.id).nextDesignDraftId, next.draft.id);
  fsSync.rmSync(file, { force: true });
});

test("JSON store recovers SitePilot agent artifacts with their run references", () => {
  const file = `/tmp/sitepilot-agent-${crypto.randomUUID()}.json`;
  const first = new JsonSitePilotStore(file);
  const project = first.createProject({ goal: "agent artifact recovery" });
  const run = first.createRun(project.id);
  const artifact = first.recordArtifact(run.id, {
    type: "SiteStrategy",
    role: "Architect",
    runId: run.id,
    inputRefs: ["snapshot_1"],
    output: { pageHierarchy: ["home"] },
    status: "complete",
    risk: "low",
    createdAt: new Date().toISOString(),
  });
  const second = new JsonSitePilotStore(file);
  assert.deepEqual(second.artifactsForRun(run.id).map((item) => item.artifactId), [artifact.artifactId]);
  assert.deepEqual(second.artifactsForRun(run.id)[0].output.pageHierarchy, ["home"]);
  fsSync.rmSync(file, { force: true });
});

test("delivery orchestrator stops failed QA before review", async () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "orchestrate" });
  const run = store.createRun(project.id);
  const orchestrator = new DeliveryOrchestrator({
    store,
    buildExecutor: { run: async () => ({ passed: true }) },
    payloadAdapter: { createDraft: async () => ({ cmsSnapshotId: "cms_1" }) },
    qualityAdapter: { run: async () => ({ passed: false, reportHash: "qa_1" }) },
  });
  const result = await orchestrator.runCandidate({ runId: run.id, codeArtifact: { headCommit: "f".repeat(40) }, cmsSnapshot: "cms_0", build: {}, payload: {}, quality: {} });
  assert.equal(result.status, "quality_failed");
  assert.throws(() => orchestrator.packageApproved(result.candidate.id, { approvedByReviewer: "reviewer" }), /quality gates/);
});

test("block registry requires review evidence before approval", () => {
  const registry = new BlockRegistry();
  const block = registry.register({ name: "Hero", kind: "hero", repository: "repo", commit: "a".repeat(40), path: "src/Hero.tsx", license: "MIT" });
  assert.throws(() => registry.transition(block.id, "approved", { reviewerId: "r" }), /license and test evidence/);
  registry.transition(block.id, "approved", { reviewerId: "r", licenseVerified: true, testsPassed: true });
  assert.equal(registry.select({ kind: "hero" }).length, 1);
  assert.match(registry.manifest().hash, /^[0-9a-f]{64}$/);
});

test("component registry and evidence store survive process restart", () => {
  const root = fsSync.mkdtempSync("/tmp/sitepilot-durable-stores-");
  const registryPath = path.join(root, "registry.json");
  const evidencePath = path.join(root, "evidence.json");
  const registry = new JsonBlockRegistry(registryPath);
  const block = registry.register({ name: "Hero", kind: "hero", repository: "payload", commit: "f".repeat(40), path: "src/Hero.tsx", license: "MIT" });
  registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  const evidence = new JsonEvidenceStore(evidencePath);
  const source = evidence.registerSource({ projectId: "project_1", kind: "client", name: "brief", content: "Official brand facts" });
  const record = evidence.addRecord({ sourceId: source.id, locator: "line:1", quote: "Official brand facts" });
  evidence.createClaim({ projectId: "project_1", statement: "Brand fact", evidenceIds: [record.id] });
  assert.equal(new JsonBlockRegistry(registryPath).select({ locales: ["zh-CN"] }).length, 1);
  assert.equal(new JsonEvidenceStore(evidencePath).snapshot("project_1").claims.length, 1);
  fsSync.rmSync(root, { recursive: true, force: true });
});

test("tool runtime is idempotent and records failed execution", async () => {
  let calls = 0;
  const runtime = new ToolRuntime({ store: new SitePilotStore(), handlers: { probe: async () => { calls += 1; return { ok: true }; } } });
  const args = { tool: "probe", runId: "run_1", agentRunId: "agent_1", inputSnapshotId: "snap_1", idempotencyKey: "idem_1", input: { q: "x" } };
  const first = await runtime.execute(args);
  const second = await runtime.execute(args);
  assert.equal(first.id, second.id);
  assert.equal(calls, 1);
  await assert.rejects(() => runtime.execute({ ...args, idempotencyKey: "idem_2", tool: "missing" }), /not registered/);
});

test("tool journal commits intent before execution and marks unfinished work interrupted", async () => {
  const file = "/tmp/sitepilot-tool-journal/run.json";
  const journal = new JsonToolJournal(file);
  const runtime = new ToolRuntime({ store: new SitePilotStore(), journal, handlers: { probe: async () => ({ ok: true }) } });
  const result = await runtime.execute({ tool: "probe", runId: "run_2", agentRunId: "agent_2", inputSnapshotId: "snap_2", idempotencyKey: "idem_2", input: {}, replay: "unsafe" });
  assert.equal(result.status, "succeeded");
  const persisted = new JsonToolJournal(file);
  assert.equal(persisted.all()[0].replay, "unsafe");
  const interruptedFile = "/tmp/sitepilot-tool-journal/interrupted.json";
  const interrupted = new JsonToolJournal(interruptedFile);
  const interruptedRequest = { tool: "cms", runId: "run_3", agentRunId: "agent_3", inputSnapshotId: "snap_3", requestedScope: {}, input: {} };
  const interruptedHash = crypto.createHash("sha256").update(JSON.stringify(interruptedRequest)).digest("hex");
  interrupted.write({ id: "toolrun_old", tool: "cms", runId: "run_3", agentRunId: "agent_3", inputSnapshotId: "snap_3", idempotencyKey: "idem_3", requestHash: interruptedHash, policyVersion: "policy-v1", replay: "unsafe", status: "intent_committed" });
  const recovered = new JsonToolJournal(interruptedFile);
  assert.equal(recovered.all()[0].status, "interrupted");
  const recoveringRuntime = new ToolRuntime({ store: new SitePilotStore(), journal: recovered, handlers: { cms: async () => ({ ok: true }) } });
  await assert.rejects(() => recoveringRuntime.execute({ tool: "cms", runId: "run_3", agentRunId: "agent_3", inputSnapshotId: "snap_3", idempotencyKey: "idem_3", input: {} }), /interrupted/);
});

test("interrupted tool recovery requires review and only allows safe replay", async () => {
  const file = "/tmp/sitepilot-tool-journal/recovery.json";
  const journal = new JsonToolJournal(file);
  const request = { tool: "probe", runId: "run_4", agentRunId: "agent_old", inputSnapshotId: "snap_4", requestedScope: {}, input: { q: "x" } };
  const requestHash = crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex");
  journal.write({ id: "toolrun_safe", ...request, idempotencyKey: "idem_old", requestHash, policyVersion: "policy-v1", replay: "safe", status: "running" });
  const runtime = new ToolRuntime({ store: new SitePilotStore(), journal: new JsonToolJournal(file), handlers: { probe: async (input) => ({ ...input, ok: true }) } });
  const recovered = await runtime.resumeInterrupted({ idempotencyKey: "idem_old", newIdempotencyKey: "idem_new", newAgentRunId: "agent_new", reviewedBy: "reviewer-1", input: { q: "x" } });
  assert.equal(recovered.status, "succeeded");
  assert.equal(recovered.recovery.reviewedBy, "reviewer-1");
  const unsafeFile = "/tmp/sitepilot-tool-journal/recovery-unsafe.json";
  const unsafeJournal = new JsonToolJournal(unsafeFile);
  unsafeJournal.write({ id: "toolrun_unsafe", ...request, idempotencyKey: "idem_unsafe", requestHash, policyVersion: "policy-v1", replay: "unsafe", status: "running" });
  const unsafeRuntime = new ToolRuntime({ store: new SitePilotStore(), journal: new JsonToolJournal(unsafeFile), handlers: { probe: async () => ({ ok: true }) } });
  await assert.rejects(() => unsafeRuntime.resumeInterrupted({ idempotencyKey: "idem_unsafe", newIdempotencyKey: "idem_new_unsafe", newAgentRunId: "agent_new", reviewedBy: "reviewer-1", input: { q: "x" } }), /Unsafe interrupted/);
});

test("evidence source replacement expires records and invalidates claims", () => {
  const evidence = new EvidenceStore();
  const first = evidence.registerSource({ projectId: "project_1", kind: "client", name: "products.md", content: "Pressure: 10 bar", version: "1" });
  const record = evidence.addRecord({ sourceId: first.id, locator: "line:1", quote: "Pressure: 10 bar", allowedClaims: ["product.pressure"] });
  const claim = evidence.createClaim({ projectId: "project_1", statement: "Product pressure is 10 bar", evidenceIds: [record.id] });
  evidence.registerSource({ projectId: "project_1", kind: "client", name: "products.md", content: "Pressure: 12 bar", version: "2" });
  assert.equal(evidence.records.get(record.id).status, "expired");
  assert.equal(evidence.invalidateExpiredClaims(), 1);
  assert.equal(evidence.claims.get(claim.id).status, "needs_reconfirmation");
  assert.throws(() => evidence.createClaim({ projectId: "project_1", statement: "old claim", evidenceIds: [record.id] }), /expired/);
});

test("industrial vertical slice produces strategy, claims and reviewable blocks", () => {
  const result = buildIndustrialSlice({ projectId: "project_industrial" });
  assert.equal(result.strategy.primaryConversion, "technical-consultation");
  assert.deepEqual(result.strategy.locales, ["zh-CN", "en"]);
  assert.ok(result.strategy.openQuestions.length > 0);
  assert.equal(result.claim.status, "proposed");
  assert.equal(result.blocks.length, 3);
  assert.equal(result.registryManifest.blocks.length, 3);
});

test("Payload source lock is fixed and cannot follow a branch", () => {
  const lock = JSON.parse(fsSync.readFileSync(new URL("../sources/payload-website.lock.json", import.meta.url), "utf8"));
  assert.match(lock.commit, /^[0-9a-f]{40}$/);
  assert.equal(lock.path, "templates/website");
  assert.equal(lock.fetchPolicy.followBranches, false);
  assert.equal(lock.verification, "verified-scoped-source");
  assert.ok(lock.includePaths.includes("packages"));
  assert.ok(lock.includePaths.includes("pnpm-lock.yaml"));
  assert.match(lock.templateManifestHash, /^[0-9a-f]{64}$/);
  assert.match(lock.sourceTreeManifestHash, /^[0-9a-f]{64}$/);
});

test("pinned Payload fetcher enforces source-lock paths and full revision", async () => {
  let calls = 0;
  const source = PINNED_SOURCES.payloadWebsite;
  const fetcher = createPinnedSourceFetcher({ quarantineRoot: "/tmp/sitepilot-pinned-source-test", runner: async () => { calls += 1; return ""; } });
  await assert.rejects(() => fetcher.fetch({ repositoryId: source.repositoryId, commitSha: source.commit, sourceEvidenceId: "evidence_1", includePaths: ["packages"], grant: { level: "L2" } }), /server-locked source scope/);
  await assert.rejects(() => fetcher.fetch({ repositoryId: source.repositoryId, commitSha: "a".repeat(40), sourceEvidenceId: "evidence_1", grant: { level: "L2" } }), /not the allowlisted repository revision/);
  assert.equal(calls, 0);
});

test("template verifier requires the locked files and computes a manifest", async () => {
  const fs = await import("node:fs/promises");
  const root = "/tmp/sitepilot-template-verifier";
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(path.join(root, "templates/website/src"), { recursive: true });
  await fs.writeFile(path.join(root, "templates/website/package.json"), JSON.stringify({ license: "MIT" }));
  await fs.writeFile(path.join(root, "templates/website/README.md"), "template");
  const lock = { sourceId: "payload", commit: "a".repeat(40), path: "templates/website", expectedLicense: "MIT", requiredFiles: ["templates/website/package.json", "templates/website/README.md", "templates/website/src"] };
  const verified = await new TemplateSnapshotVerifier({ lock, root }).verify();
  assert.equal(verified.verified, true);
  assert.match(verified.manifestHash, /^[0-9a-f]{64}$/);
  await fs.rm(root, { recursive: true, force: true });
});

test("Payload build pipeline requires L2 and a pinned Docker image before execution", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-payload-build-");
  const source = path.join(root, "source");
  const worktrees = path.join(root, "worktrees");
  await fs.mkdir(source);
  await fs.mkdir(worktrees);
  const pipeline = new PayloadBuildPipeline({ sourceRoot: source, worktreeRoot: worktrees });
  await assert.rejects(() => pipeline.prepare({ projectId: "project", runId: "run" }), /L2/);
  await assert.rejects(() => pipeline.build({ candidateId: "candidate", worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" }, grant: { level: "L2" } }), /pinned by sha256/);
  await fs.rm(root, { recursive: true });
});

test("Payload preview refuses to start without an explicitly configured isolated network", async () => {
  const pipeline = new PayloadBuildPipeline({ sourceRoot: "/tmp/sitepilot-payload-source", worktreeRoot: "/tmp/sitepilot-payload-worktrees", image: `node@sha256:${"a".repeat(64)}` });
  await assert.rejects(() => pipeline.startPreview({ candidateId: "candidate", candidateHash: "b".repeat(64), worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" }, grant: { level: "L2" } }), (error) => error.code === "SANDBOX_REQUIRED");
});

test("Payload preview rejects a Docker network that is not internal", async () => {
  const calls = [];
  const pipeline = new PayloadBuildPipeline({ sourceRoot: "/tmp/sitepilot-payload-source", worktreeRoot: "/tmp/sitepilot-payload-worktrees", image: `node@sha256:${"a".repeat(64)}`, previewNetwork: "sitepilot-preview", runner: async (command, args) => { calls.push([command, args]); return { stdout: "false\n" }; } });
  await assert.rejects(() => pipeline.startPreview({ candidateId: "candidate", candidateHash: "b".repeat(64), worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" }, grant: { level: "L2" } }), (error) => error.code === "SANDBOX_REQUIRED" && /Internal=true/.test(error.message));
  assert.deepEqual(calls[0], ["docker", ["network", "inspect", "--format", "{{.Internal}}|{{index .Labels \"sitepilot.preview\"}}", "sitepilot-preview"]]);
});

test("Payload build pipeline checks sandbox Node version before install", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-payload-node-");
  const source = path.join(root, "source");
  const worktrees = path.join(root, "worktrees");
  const project = path.join(worktrees, "project", "run", "worktree");
  await fs.mkdir(source);
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(project, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  const commands = [];
  const runner = async (command, args) => {
    commands.push([command, args]);
    if (command === "git" && args.includes("rev-parse")) return { stdout: `${PINNED_SOURCES.payloadWebsite.commit}\n` };
    if (command === "git") return { stdout: `worktree ${project}\nHEAD ${PINNED_SOURCES.payloadWebsite.commit}\n` };
    return { stdout: "v22.23.3\n" };
  };
  const pipeline = new PayloadBuildPipeline({ sourceRoot: source, worktreeRoot: worktrees, image: `node@sha256:${"a".repeat(64)}`, runner });
  await assert.rejects(() => pipeline.build({ candidateId: "candidate", worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" }, grant: { level: "L2" } }), /Node 24.15/);
  assert.equal(commands.length, 3);
  assert.equal(commands[2][0], "docker");
  assert.deepEqual(commands[2][1].slice(-2), ["node", "--version"]);
  await fs.rm(root, { recursive: true });
});

test("Payload build pipeline reports missing Docker without host fallback", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-payload-no-docker-");
  const source = path.join(root, "source");
  const worktrees = path.join(root, "worktrees");
  const project = path.join(worktrees, "project", "run", "worktree");
  await fs.mkdir(source);
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(project, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  const pipeline = new PayloadBuildPipeline({ sourceRoot: source, worktreeRoot: worktrees, image: `node@sha256:${"a".repeat(64)}`, runner: async (command, args) => {
    if (command === "git" && args.includes("rev-parse")) return { stdout: `${PINNED_SOURCES.payloadWebsite.commit}\n` };
    if (command === "git") return { stdout: `worktree ${project}\nHEAD ${PINNED_SOURCES.payloadWebsite.commit}\n` };
    throw Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" });
  } });
  await assert.rejects(() => pipeline.build({ candidateId: "candidate", worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" }, grant: { level: "L2" } }), (error) => error.code === "SANDBOX_REQUIRED");
  await fs.rm(root, { recursive: true });
});

test("Payload build verifies the pinned pnpm cache and performs offline workspace build steps", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-payload-cache-");
  const source = path.join(root, "source");
  const worktrees = path.join(root, "worktrees");
  const store = path.join(root, "pnpm-store");
  const project = path.join(worktrees, "project", "run", "worktree");
  await fs.mkdir(source, { recursive: true });
  await fs.mkdir(project, { recursive: true });
  await fs.mkdir(store, { recursive: true });
  const lockContent = "lockfileVersion: '9.0'\n";
  await fs.writeFile(path.join(project, "pnpm-lock.yaml"), lockContent);
  await fs.writeFile(path.join(project, "package.json"), JSON.stringify({ packageManager: "pnpm@9.15.4" }));
  const lockHash = crypto.createHash("sha256").update(lockContent).digest("hex");
  await fs.writeFile(path.join(store, ".sitepilot-payload-store.json"), JSON.stringify({
    schemaVersion: "sitepilot-pnpm-store-v1",
    sourceCommit: PINNED_SOURCES.payloadWebsite.commit,
    lockHash,
    pnpmVersion: "9.15.4",
  }));
  const dockerCalls = [];
  const image = "node@sha256:" + "a".repeat(64);
  const runner = async (command, args) => {
    if (command === "git" && args.includes("rev-parse")) return { stdout: PINNED_SOURCES.payloadWebsite.commit + "\n" };
    if (command === "git") return { stdout: "worktree " + project + "\nHEAD " + PINNED_SOURCES.payloadWebsite.commit + "\n" };
    dockerCalls.push(args);
    const dockerCommand = args[args.indexOf(image) + 1];
    if (dockerCommand === "node") return { stdout: "v24.15.0\n" };
    if (dockerCommand === "pnpm" && args.includes("--version")) return { stdout: "9.15.4\n" };
    return { stdout: "ok\n" };
  };
  const pipeline = new PayloadBuildPipeline({ sourceRoot: source, worktreeRoot: worktrees, image, pnpmStoreRoot: store, runner });
  const report = await pipeline.build({
    candidateId: "candidate",
    worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" },
    grant: { level: "L2" },
  });
  assert.equal(report.buildState, "sandbox_build_passed");
  assert.deepEqual(report.install.workspaceFilters, ["website...", "."]);
  assert.deepEqual(report.build.scripts.map((script) => script.scriptId), ["website-dependency-build", "website-build"]);
  // Call map: 0-1 runtime probes, 2 offline install, 3 dependency build,
  // 4-9 the website build's font-egress segment (network create, proxy
  // sidecar, bridge connect, build run, proxy rm, network rm).
  assert.equal(dockerCalls.length, 10);
  for (const args of dockerCalls.slice(2, 4)) {
    assert.ok(args.includes("--network") && args[args.indexOf("--network") + 1] === "none");
    // The pnpm store mount is writable: pnpm 11 opens its SQLite store index
    // read-write on every install, so a read-only bind kills the offline
    // install with [ERR_SQLITE_ERROR]. The rootfs stays read-only.
    assert.ok(args.some((argument) => argument === "type=bind,src=" + store + ",dst=/pnpm/store"));
    assert.ok(!args.some((argument) => argument === "type=bind,src=" + store + ",dst=/pnpm/store,readonly"));
    assert.ok(args.includes("--read-only"));
  }
  assert.ok(dockerCalls[2].includes("--offline"));
  assert.ok(dockerCalls[2].includes("--ignore-scripts"));
  assert.ok(dockerCalls[2].includes("--store-dir"));
  assert.ok(dockerCalls[2].includes("--trust-lockfile"));
  // Build steps run through `pnpm run`, which rejects --store-dir on pnpm 11;
  // the store dir reaches them via the sandbox's npm_config_store_dir env.
  assert.ok(!dockerCalls[3].includes("--store-dir"));
  // The website build (COD-006 fix #11) is the only step with network, and
  // only the font allowlist via the proxy sidecar.
  assert.equal(report.build.network, "font-allowlist-only");
  assert.deepEqual(report.build.scripts.map((script) => script.network), ["none", "font-egress"]);
  assert.deepEqual(dockerCalls[4].slice(0, 3), ["network", "create", "--internal"]);
  const egressNetwork = dockerCalls[4].at(-1);
  const proxyRun = dockerCalls[5];
  const proxyName = proxyRun[proxyRun.indexOf("--name") + 1];
  assert.equal(proxyRun[proxyRun.indexOf("--network") + 1], egressNetwork);
  assert.ok(proxyRun.includes("/opt/sitepilot/font-proxy.mjs"));
  assert.deepEqual(dockerCalls[6], ["network", "connect", "bridge", proxyName]);
  const websiteBuildRun = dockerCalls[7];
  assert.equal(websiteBuildRun[websiteBuildRun.indexOf("--network") + 1], egressNetwork);
  assert.ok(websiteBuildRun.includes(`HTTPS_PROXY=http://${proxyName}:8080`));
  assert.ok(websiteBuildRun.includes("--filter") && websiteBuildRun.includes("website") && websiteBuildRun.includes("build"));
  assert.ok(websiteBuildRun.includes("--webpack") && websiteBuildRun.includes("--experimental-build-mode") && websiteBuildRun.includes("compile"));
  assert.ok(!websiteBuildRun.includes("--store-dir"));
  assert.ok(websiteBuildRun.some((argument) => argument === "type=bind,src=" + store + ",dst=/pnpm/store"));
  assert.deepEqual(dockerCalls[8], ["rm", "-f", proxyName]);
  assert.deepEqual(dockerCalls[9], ["network", "rm", egressNetwork]);
  assert.deepEqual(report.buildRecipe, { tsconfigBaseUrl: "absent", nextConfigAlias: "absent", typescriptLink: "absent" });
  await fs.rm(root, { recursive: true });
});

test("Payload build reports an image without pnpm before dependency installation", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-payload-pnpm-");
  const source = path.join(root, "source");
  const worktrees = path.join(root, "worktrees");
  const project = path.join(worktrees, "project", "run", "worktree");
  await fs.mkdir(source);
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(project, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  let dockerCalls = 0;
  const runner = async (command, args) => {
    if (command === "git" && args.includes("rev-parse")) return { stdout: `${PINNED_SOURCES.payloadWebsite.commit}\n` };
    if (command === "git") return { stdout: `worktree ${project}\nHEAD ${PINNED_SOURCES.payloadWebsite.commit}\n` };
    dockerCalls++;
    if (args.at(-2) === "node") return { stdout: "v24.21.0\n" };
    throw Object.assign(new Error("executable file not found"), { stderr: "executable file not found" });
  };
  const pipeline = new PayloadBuildPipeline({ sourceRoot: source, worktreeRoot: worktrees, image: `node@sha256:${"a".repeat(64)}`, runner });
  await assert.rejects(() => pipeline.build({ candidateId: "candidate", worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" }, grant: { level: "L2" } }), (error) => error.code === "SANDBOX_REQUIRED" && /pnpm/.test(error.message));
  assert.equal(dockerCalls, 2);
  await fs.rm(root, { recursive: true });
});

test("Payload build rejects an unregistered or changed worktree before Docker", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-payload-stale-");
  const source = path.join(root, "source");
  const worktrees = path.join(root, "worktrees");
  const project = path.join(worktrees, "project", "run", "worktree");
  await fs.mkdir(source);
  await fs.mkdir(project, { recursive: true });
  let dockerCalled = false;
  const runner = async (command, args) => {
    if (command === "docker") dockerCalled = true;
    if (args.includes("rev-parse")) return { stdout: `${PINNED_SOURCES.payloadWebsite.commit}\n` };
    return { stdout: `worktree ${source}\nHEAD ${PINNED_SOURCES.payloadWebsite.commit}\n` };
  };
  const pipeline = new PayloadBuildPipeline({ sourceRoot: source, worktreeRoot: worktrees, image: `node@sha256:${"a".repeat(64)}`, runner });
  await assert.rejects(() => pipeline.build({ candidateId: "candidate", worktree: { baseCommit: PINNED_SOURCES.payloadWebsite.commit, repositoryPathRef: "project/run/worktree" }, grant: { level: "L2" } }), (error) => error.code === "STALE_REVISION");
  assert.equal(dockerCalled, false);
  await fs.rm(root, { recursive: true });
});

test("locked dependency install rejects a lockfile symlink outside the worktree", async () => {
  const root = await fs.mkdtemp("/tmp/sitepilot-locklink-");
  const worktree = path.join(root, "worktree");
  await fs.mkdir(worktree);
  await fs.writeFile(path.join(root, "outside-lock.yaml"), "lockfileVersion: '9.0'\n");
  await fs.symlink(path.join(root, "outside-lock.yaml"), path.join(worktree, "pnpm-lock.yaml"));
  let dockerCalled = false;
  const sandbox = new DockerSandboxRunner({ image: `node@sha256:${"a".repeat(64)}`, runner: async () => { dockerCalled = true; return { stdout: "" }; } });
  const installer = new LockedDependencyInstaller({ worktreeRoot: root, sandbox });
  await assert.rejects(() => installer.install({ worktreePath: "worktree", packageManager: "pnpm", lockHash: { file: "pnpm-lock.yaml" }, grant: { level: "L2" } }), (error) => error.code === "POLICY_DENIED");
  assert.equal(dockerCalled, false);
  await fs.rm(root, { recursive: true });
});

test("Payload draft plan emits real Website Template pages and blocks unsupported schemas", () => {
  const content = { home: { title: "Demo", heroTitle: "Demo home", description: "Home content", cta: "Contact", claimRefs: ["claim_home"] }, contact: { title: "Contact", heroTitle: "Contact us", description: "Contact content", cta: "Send inquiry", claimRefs: ["claim_contact"] } };
  const plan = createPayloadDraftPlan({ projectId: "project_1", contentByPage: content, strategy: { pageHierarchy: ["home", "contact"], blocks: ["Hero", "Content", "CTA"], locales: ["en"] } });
  assert.equal(plan.operations.length, 2);
  assert.equal(plan.operations[0].collection, "pages");
  assert.equal(plan.operations[0].data.hero.type, "lowImpact");
  assert.equal(plan.operations[0].data.layout[0].blockType, "content");
  const commerce = createPayloadDraftPlan({ strategy: { pageHierarchy: ["home"], blocks: ["Hero", "ProductGrid", "ContactForm"], locales: ["en"] }, contentByPage: { home: { ...content.home, products: [{ slug: "alpha" }], formSlug: "contact" } } });
  assert.deepEqual(commerce.operations[0].data.layout.map((block) => block.blockType), ["productGrid", "contactForm"]);
  assert.throws(() => createPayloadDraftPlan({ strategy: { pageHierarchy: ["home"], blocks: ["Hero", "ProductGrid"], locales: ["en"] }, contentByPage: { home: content.home } }), /products/);
  assert.throws(() => createPayloadDraftPlan({ strategy: { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["zh-CN", "en"] }, contentByPage: { home: content.home } }), /localization/);
});

test("Payload draft plan maps ordered DesignDraft components to audited template fields", () => {
  const source = (name) => ({ repository: "payload", commit: "a".repeat(40), path: `${name}.tsx` });
  const plannedComponents = ["Hero", "Content", "CTA"].map((name) => ({ name, registryId: name.toLowerCase(), source: source(name) }));
  const designDraft = {
    id: "design_1",
    designHash: "b".repeat(64),
    pageTree: [{ page: "home", route: "/", components: [
      { ...plannedComponents[0], instanceId: "hero_1", props: { density: "compact" } },
      { ...plannedComponents[2], instanceId: "cta_1", props: { title: "Next step" } },
      { ...plannedComponents[1], instanceId: "content_1", props: { title: "Details" } },
    ] }],
  };
  const plan = createPayloadDraftPlan({
    projectId: "project_1",
    strategy: { pageHierarchy: ["home"], blocks: ["Hero", "Content", "CTA"], locales: ["en"] },
    pagePlan: { routes: [{ page: "home", route: "/", components: plannedComponents }] },
    designDraft,
    contentByPage: { home: { title: "Home", heroTitle: "Approved heading", description: "Approved copy", cta: "Contact us", claimRefs: ["claim_home"], blocks: { cta_1: { title: "Next step" }, content_1: { title: "Details" } } } },
  });
  assert.deepEqual(plan.operations[0].data.layout.map((block) => block.blockType), ["cta", "content"]);
  assert.deepEqual(plan.designMappings.pages[0].components.map(({ instanceId, payloadTarget }) => [instanceId, payloadTarget]), [["hero_1", "hero"], ["cta_1", "layout[0]"], ["content_1", "layout[1]"]]);
  assert.match(plan.designMappings.pages[0].components[0].propsHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(plan.designMappings.pages[0].claimRefs, ["claim_home"]);
  assert.throws(() => createPayloadDraftPlan({
    strategy: { pageHierarchy: ["home"], blocks: ["Hero", "Content", "CTA"], locales: ["en"] },
    pagePlan: { routes: [{ page: "home", route: "/", components: plannedComponents }] },
    designDraft: { ...designDraft, pageTree: [{ ...designDraft.pageTree[0], components: designDraft.pageTree[0].components.map((component, index) => index === 1 ? { ...component, source: source("forged") } : component) }] },
    contentByPage: { home: { title: "Home", heroTitle: "Approved heading", description: "Approved copy", cta: "Contact us", claimRefs: ["claim_home"] } },
  }), /outside the frozen page plan/);
});
