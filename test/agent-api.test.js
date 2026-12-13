import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { SitePilotStore, normalizeDesignTokens } from "../src/core.js";
import { createServer } from "../src/server.js";
import { createPiTool, CUSTOMER_QUESTION_FIELDS, STRATEGY_QUESTION_FIELDS } from "../src/agent-tools.js";
import { validateContentModel, describeContentModelRequirements, partitionAnsweredQuestions, CONTENT_PAGE_REQUIRED_FIELDS, CONTENT_PAGE_OPTIONAL_FIELDS, validateCodePatchPlan, validateCodePatchFileEntry, describeCodePatchRequirements, slugifyPageName, slugifyPageHierarchy, validateArchitectStrategy, validateArchitectBlocks, PAGE_SLUG_GRAMMAR, promptForReview, findEditorialFraming } from "../src/agent-supervisor.js";
import { BlockRegistry } from "../src/registry.js";
import { computePayloadRequestHash } from "../src/payload-adapter.js";
import { inquiryRouteSource, GENERATED_INQUIRY_ROUTE_FILE } from "../src/code-generator.js";

const apiToken = "a".repeat(32);
const reviewerToken = "b".repeat(32);
const hash = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

function request(server, method, url, token, body) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
    req.method = method;
    req.url = url;
    req.headers = token ? { authorization: `Bearer ${token}` } : {};
    const res = {
      writeHead(status) { this.status = status; },
      end(value) { resolve({ status: this.status, body: JSON.parse(value) }); },
    };
    server.emit("request", req, res);
    req.on("error", reject);
  });
}

test("Studio can run the Pi Supervisor workflow and read its persisted state", async () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "创建中英文工业产品官网并收集询盘", industry: "industrial", locale: ["zh-CN", "en"] });
  const run = store.createRun(project.id);
  const strategy = {
    audience: "工业采购人员",
    businessGoal: "展示产品并获得询盘",
    primaryConversion: "提交询盘",
    pageHierarchy: ["home", "products", "contact"],
    blocks: ["Hero", "ProductGrid", "ContactForm"],
    locales: ["zh-CN", "en"],
    designDirection: "清晰、专业、突出技术参数",
    designTokens: {
      color: { primary: "#0b6e4f", surface: "#f4f8f5", text: "#14231d" },
      spacing: { unit: 4, section: 72 },
      typography: { body: "system-ui", heading: "system-ui" },
    },
    openQuestions: [],
    evidenceRefs: [],
    qaChecks: ["forms", "locale-links"],
    tradeoffs: [],
  };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_architect", { whyNow: "需要先形成官网策略", expectedObservation: "得到页面和区块计划", stopIf: ["需求目标冲突"], risk: "low" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_site_strategy", strategy), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("request_customer_input", { questions: [{ field: "codeAtlasSource", question: "请选择仓库和固定 commit。", reason: "组件检索需要固定来源。" }], whyNow: "代码知识库来源未配置", expectedObservation: "得到允许访问的仓库和完整 commit", stopIf: ["仓库超出白名单"], risk: "low" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", `/runs/${run.id}/agent`, reviewerToken, {})).status, 401);
  const configured = await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" });
  assert.equal(configured.status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, {});
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "needs_input");
  assert.equal(result.body.artifacts[0].type, "SiteStrategy");
  assert.equal(run.strategy.strategy, "industrial-agentic");
  assert.equal(run.strategy.designTokens.color.primary, "#0b6e4f");
  run.pagePlan = {
    routes: [{
      page: "home",
      route: "/",
      components: [{ name: "Hero", registryId: "block_hero", source: { repository: "payload", commit: "a".repeat(40), path: "src/Hero.tsx" } }],
    }],
  };
  const design = await request(server, "POST", `/runs/${run.id}/design-drafts`, apiToken, {});
  assert.equal(design.status, 201);
  assert.equal(design.body.designTokens.color.primary, "#0b6e4f");
  const status = await request(server, "GET", `/runs/${run.id}/agent`, apiToken);
  assert.equal(status.body.agentState.status, "needs_input");
  assert.equal(status.body.artifacts.length, 1);
  store.event(run.id, "agent.decision", {
    agentRunId: `${run.id}:research:1`,
    role: "Research",
    action: "retrieve_codeatlas",
    whyNow: "确认组件能否复用",
    expectedObservation: "得到固定提交的来源证据",
    stopIf: ["提交版本不一致"],
    risk: "low",
    at: new Date().toISOString(),
  });
  const decisionStatus = await request(server, "GET", `/runs/${run.id}/agent`, apiToken);
  assert.equal(decisionStatus.body.decisions.length, 3);
  assert.equal(decisionStatus.body.decisions.at(-1).role, "Research");
  assert.ok(decisionStatus.body.decisions.every((decision) => decision.whyNow && decision.expectedObservation && Array.isArray(decision.stopIf)));
  const modelStatus = await request(server, "GET", "/model/status", apiToken);
  assert.equal(JSON.stringify(modelStatus.body).includes("test-secret"), false);
});

test("Pi Supervisor dispatches a bounded ContentCMS model after the frozen design", async () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build a concise product website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"], strategy: "content-conversion" };
  run.research = { repository: "payload", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = { sourceManifestHash: "pageplan_hash", routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", props: { title: "Customer revised heading" }, source: { repository: "payload", commit: "a".repeat(40), path: "Hero.tsx" } }] }] };
  const design = store.createDesignDraft(run.id);
  const candidate = store.createCandidate(run.id, { designDraftId: design.id, build: { passed: true }, codeArtifact: { designHash: design.designHash } });
  const evidence = new (await import("../src/evidence.js")).EvidenceStore();
  const sourceRecord = evidence.registerSource({ projectId: project.id, kind: "client", name: "facts.md", content: "Approved product facts" });
  const record = evidence.addRecord({ sourceId: sourceRecord.id, locator: "line:1", quote: "Approved product facts" });
  const claim = evidence.createClaim({ projectId: project.id, statement: "Approved product fact", evidenceIds: [record.id], status: "supported" });
  assert.equal(store.projects.get(project.id).goal, "Build a concise product website");
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_content_cms", { whyNow: "设计和页面计划已冻结", expectedObservation: "得到绑定设计版本的内容模型", stopIf: ["Claim 不足"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "pages" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_content_model", { status: "proposed", contentByPage: { home: { title: "Home", heroTitle: "Approved product", description: "Approved description", claimRefs: [claim.id] } }, whyNow: "当前页面已有客户事实", expectedObservation: "内容模型绑定当前设计并可供 Payload 规划", stopIf: ["事实或 Claim 不完整"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { summary: "ContentModel is proposed for review", whyNow: "内容模型已经结构化", expectedObservation: "客户审核后进入 Payload 规划", stopIf: ["客户未确认"], risk: "medium" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    evidence,
    undefined,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  const configured = await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" });
  assert.equal(configured.status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "content", candidateId: candidate.id });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "content_review_required");
  assert.equal(result.body.contentModel.status, "proposed");
  assert.equal(result.body.contentModel.designDraftId, design.id);
  assert.deepEqual(result.body.contentModel.contentByPage.home.claimRefs, [claim.id]);
  assert.equal(result.body.artifacts.filter((artifact) => artifact.type === "ContentModel").length, 1);
  assert.equal(candidate.cmsSnapshot, null);
  assert.deepEqual(result.body.contentModel.contentByPage.home.blocks, { "home:hero:0": { title: "Customer revised heading" } });
  assert.equal(candidate.contentModel.contentHash, result.body.contentModel.contentHash);

  let payloadWrites = 0;
  const payloadServer = createServer(store, { apiToken, reviewerToken, reviewerId: "reviewer" }, evidence, undefined, null, {
    createDraft: async (input) => {
      payloadWrites += 1;
      return {
        candidateId: input.candidateId,
        candidateHash: input.candidateHash,
        designDraftId: input.designDraftId,
        designHash: input.designHash,
        designMappings: input.designMappings,
        cmsSnapshotId: "cms_agent_1",
        idempotencyKey: input.idempotencyKey,
        requestHash: computePayloadRequestHash(input),
        status: "sandbox_draft",
      };
    },
  });
  const unapprovedWrite = await request(payloadServer, "POST", `/candidates/${candidate.id}/payload-draft`, apiToken, {
    expectedCmsSnapshot: "cms_0", idempotencyKey: "agent-content-1", contentByPage: result.body.contentModel.contentByPage, useAgentContent: false,
  });
  assert.equal(unapprovedWrite.status, 422);
  assert.equal(unapprovedWrite.body.code, "CONTENT_APPROVAL_REQUIRED");
  assert.equal(payloadWrites, 0);
  const wrongCredential = await request(payloadServer, "POST", `/candidates/${candidate.id}/content-approval`, apiToken, { approved: true, expectedContentHash: result.body.contentModel.contentHash });
  assert.equal(wrongCredential.status, 401);
  const approval = await request(payloadServer, "POST", `/candidates/${candidate.id}/content-approval`, reviewerToken, { approved: true, expectedContentHash: result.body.contentModel.contentHash });
  assert.equal(approval.status, 201);
  assert.equal(approval.body.status, "approved");
  const tamperedWrite = await request(payloadServer, "POST", `/candidates/${candidate.id}/payload-draft`, apiToken, {
    expectedCmsSnapshot: "cms_0", idempotencyKey: "agent-content-2", contentByPage: { home: { ...result.body.contentModel.contentByPage.home, heroTitle: "changed" } }, useAgentContent: false,
  });
  assert.equal(tamperedWrite.status, 409);
  assert.equal(tamperedWrite.body.code, "CONTENT_MODEL_CHANGED");
  const approvedWrite = await request(payloadServer, "POST", `/candidates/${candidate.id}/payload-draft`, apiToken, {
    expectedCmsSnapshot: "cms_0", idempotencyKey: "agent-content-3", contentByPage: result.body.contentModel.contentByPage, useAgentContent: true,
  });
  assert.equal(approvedWrite.status, 201);
  assert.equal(payloadWrites, 1);

  const untrustedCandidate = store.createCandidate(run.id, { designDraftId: design.id, build: { passed: true }, codeArtifact: { designHash: design.designHash } });
  const payloadDraftEventsBeforeBlockedRun = store.audit.filter((event) => event.runId === run.id && event.type === "payload.draft.created").length;
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_content_cms", { whyNow: "需要校验候选内容", expectedObservation: "输出设计版本绑定的内容模型", stopIf: ["证据不足"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "pages" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_content_model", { status: "proposed", contentByPage: { home: { title: "Home", heroTitle: "Unsupported claim", claimRefs: ["claim_forged"] } }, whyNow: "尝试提交模型输出", expectedObservation: "服务器校验 Claim 归属", stopIf: ["引用无效"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_content_model", { status: "needs_input", questions: [{ field: "productFacts", question: "请提供可验证的产品资料。", reason: "内容模型引用了不存在的 Claim。" }], whyNow: "页面事实没有有效 Claim", expectedObservation: "客户补充证据后再生成内容", stopIf: ["仍无客户证据"], risk: "medium" }), { stopReason: "toolUse" }),
  ]);
  const blocked = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "content", candidateId: untrustedCandidate.id, allowedClaimRefs: ["claim_forged"] });
  assert.equal(blocked.status, 200);
  assert.equal(blocked.body.status, "needs_input");
  assert.equal(untrustedCandidate.contentModel.status, "needs_input");
  assert.equal(untrustedCandidate.cmsSnapshot, null);
  assert.equal(store.audit.filter((event) => event.runId === run.id && event.type === "payload.draft.created").length, payloadDraftEventsBeforeBlockedRun);
  assert.equal(blocked.body.artifacts.filter((artifact) => artifact.type === "ContentModel").length, 2);
});

test("QA phase dispatches a candidate-bound read-only QualityReport", async () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Run QA for a generated website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.research = { repository: "payload", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = { routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "payload", commit: "a".repeat(40), path: "Hero.tsx" } }] }] };
  const design = store.createDesignDraft(run.id);
  const candidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { designHash: design.designHash },
  });
  const qualityCalls = [];
  const quality = {
    run: async (input) => {
      qualityCalls.push(input);
      return {
        candidateId: input.candidateId,
        candidateHash: input.candidateHash,
        passed: true,
        reportHash: "qa_agent_report_1",
        results: [{ check: "links", passed: true }],
      };
    },
  };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_qa", { whyNow: "候选构建已完成，需要验证页面质量", expectedObservation: "得到绑定候选 hash 的质量报告", stopIf: ["候选版本变化"], risk: "low" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("run_quality_checks", { candidateId: candidate.id, candidateHash: candidate.candidateHash }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "质量报告已经写入候选", expectedObservation: "通过后可进入独立 Review", stopIf: ["质量报告 hash 不匹配"], risk: "low", summary: "QA 完成" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    quality,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "qa", candidateId: candidate.id, routes: ["/"], locales: ["en"] });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "qa_passed");
  assert.equal(result.body.qa_passed, true);
  assert.equal(result.body.qualityReport.candidateHash, candidate.candidateHash);
  assert.equal(candidate.quality.reportHash, "qa_agent_report_1");
  assert.deepEqual(qualityCalls, [{ candidateId: candidate.id, candidateHash: candidate.candidateHash, routes: ["/"], locales: ["en"] }]);
  assert.equal(store.artifactsForRun(run.id).filter((artifact) => artifact.type === "QualityReport").length, 1);
  assert.equal(run.checkpoint, "qa_passed");

  const payloadCandidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true, requiresPayloadBuild: true },
    codeArtifact: { designHash: design.designHash },
  });
  const blocked = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "qa", candidateId: payloadCandidate.id });
  assert.equal(blocked.status, 422);
  assert.equal(blocked.body.code, "BUILD_GATE_REQUIRED");
});

test("Review phase requires QA and persists a candidate-bound independent decision", async () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Review a generated website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.pagePlan = { routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "payload", commit: "a".repeat(40), path: "Hero.tsx" } }] }] };
  const design = store.createDesignDraft(run.id);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-review-api-"));
  const workspace = path.join(root, run.id, design.id);
  await fs.mkdir(path.join(workspace, "src"), { recursive: true });
  await fs.writeFile(path.join(workspace, "src", "App.tsx"), "export default function App() {}\n");
  const candidate = store.createCandidate(run.id, { designDraftId: design.id, build: { passed: true }, codeArtifact: { workspace, files: ["src/App.tsx"], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash } });
  store.markQuality(candidate.id, { passed: true, reportHash: "qa_report_review_1", results: [{ check: "links", passed: true }] });
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_review", { whyNow: "QA 已通过，需要独立审查", expectedObservation: "得到绑定候选版本的 ReviewDecision", stopIf: ["源码发生变化"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: ["src/App.tsx"] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("run_quality_checks", { candidateId: candidate.id, candidateHash: candidate.candidateHash }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_review_decision", { whyNow: "源码和 QA 报告均已检查", expectedObservation: "没有阻断性问题，交给人工 Reviewer", stopIf: ["QA 报告 hash 不匹配"], risk: "low", status: "approved", candidateId: candidate.id, candidateHash: candidate.candidateHash, qualityReportHash: candidate.quality.reportHash, summary: "独立只读检查通过", findings: [] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "ReviewDecision 已写入候选", expectedObservation: "流程停在人工最终审核", stopIf: ["候选版本变化"], risk: "low", summary: "Review 完成" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    { worktreeRoot: root },
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "review", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "review_approved");
  assert.equal(result.body.reviewDecision.candidateHash, candidate.candidateHash);
  assert.equal(result.body.reviewDecision.qualityReportHash, candidate.quality.reportHash);
  assert.equal(result.body.review_approved, true);
  assert.equal(candidate.independentReview.status, "approved");
  assert.equal(store.artifactsForRun(run.id).filter((artifact) => artifact.type === "ReviewDecision").length, 1);
  const repeated = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "review", candidateId: candidate.id });
  assert.equal(repeated.status, 409);
  assert.equal(repeated.body.code, "REVIEW_ALREADY_COMPLETED");
  const failedCandidate = store.createCandidate(run.id, { designDraftId: design.id, build: { passed: true }, codeArtifact: candidate.codeArtifact });
  store.markQuality(failedCandidate.id, { passed: false, reportHash: "qa_report_failed" });
  const blocked = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "review", candidateId: failedCandidate.id });
  assert.equal(blocked.status, 422);
  assert.equal(blocked.body.code, "QUALITY_GATE_REQUIRED");
  await fs.rm(root, { recursive: true, force: true });
});

test("Review changes_requested creates bounded repair candidates and stops after three rounds", async (t) => {
  const worktreeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-repair-api-"));
  t.after(() => fs.rm(worktreeRoot, { recursive: true, force: true }));
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Repair a reviewed website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.pagePlan = { routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "payload", commit: "a".repeat(40), path: "Hero.tsx" } }] }] };
  const design = store.createDesignDraft(run.id);
  const workspace = path.join(worktreeRoot, run.id, design.id);
  const sourcePath = "src/app/home.tsx";
  const manifestPath = "src/generated/sitepilot-manifest.json";
  const source = "export default function Page() { return <main data-sitepilot-page=\"home\">Needs repair</main>; }\n";
  // A stale generated inquiry route (pre-fix shape): execution must
  // regenerate it from the current product spec, never inherit it.
  const staleRoute = "export async function POST() { return Response.json({ ok: false }, { status: 400 }); }\n";
  const routes = [{ page: "home", route: "/", file: sourcePath }];
  const manifest = { routes, sourceManifestHash: hash(routes), design: { designHash: design.designHash } };
  await fs.mkdir(path.dirname(path.join(workspace, sourcePath)), { recursive: true });
  await fs.mkdir(path.dirname(path.join(workspace, manifestPath)), { recursive: true });
  await fs.mkdir(path.dirname(path.join(workspace, GENERATED_INQUIRY_ROUTE_FILE)), { recursive: true });
  await fs.writeFile(path.join(workspace, sourcePath), source);
  await fs.writeFile(path.join(workspace, manifestPath), `${JSON.stringify(manifest)}\n`);
  await fs.writeFile(path.join(workspace, GENERATED_INQUIRY_ROUTE_FILE), staleRoute);
  const candidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { workspace, files: [sourcePath, manifestPath, GENERATED_INQUIRY_ROUTE_FILE], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash },
  });
  store.markQuality(candidate.id, { passed: true, reportHash: "qa_repair_1", results: [{ check: "links", passed: true }] });
  const decision = {
    status: "changes_requested",
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    qualityReportHash: candidate.quality.reportHash,
    whyNow: "发现首页实现问题",
    expectedObservation: "修复后只生成新的候选版本",
    stopIf: ["候选源码发生变化"],
    risk: "medium",
    summary: "请修复首页文案标记",
    findings: [
      { severity: "high", path: sourcePath, message: "页面需要修复", evidence: "Review source" },
      { severity: "medium", path: GENERATED_INQUIRY_ROUTE_FILE, message: "询盘路由字段需对齐", evidence: "FIELD_LIMITS" },
    ],
    questions: [],
  };
  candidate.independentReview = { ...decision, decisionHash: hash(decision) };
  run.reviewDecision = decision;
  run.reviewCycle = { repairRound: 0, round: 0, maxRounds: 3, parentCandidateId: candidate.id, parentCandidateHash: candidate.candidateHash, reviewDecisionHash: hash(decision), status: "awaiting_repair" };
  const l2Token = "c".repeat(32);
  const server = createServer(store, { apiToken, reviewerToken, l2Token, reviewerId: "reviewer" }, undefined, undefined, null, null, null, { worktreeRoot });
  const blockedDraft = await request(server, "POST", `/candidates/${candidate.id}/review`, reviewerToken, { approved: true });
  assert.equal(blockedDraft.status, 422);
  assert.equal(blockedDraft.body.code, "REVIEW_GATE_REQUIRED");
  const diff = `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -1,1 +1,1 @@\n-${source.slice(0, -1)}\n+export default function Page() { return <main data-sitepilot-page=\"home\">Repaired</main>; }\n`;
  const patch = {
    whyNow: "Review 指出了首页实现问题",
    expectedObservation: "隔离子候选包含修复后的页面",
    stopIf: ["候选 hash 变化"],
    risk: "medium",
    status: "proposed",
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    expectedHead: hash([
      { path: manifestPath, size: Buffer.byteLength(`${JSON.stringify(manifest)}\n`), sha256: crypto.createHash("sha256").update(`${JSON.stringify(manifest)}\n`).digest("hex") },
      { path: sourcePath, size: Buffer.byteLength(source), sha256: crypto.createHash("sha256").update(source).digest("hex") },
      { path: GENERATED_INQUIRY_ROUTE_FILE, size: Buffer.byteLength(staleRoute), sha256: crypto.createHash("sha256").update(staleRoute).digest("hex") },
    ].sort((left, right) => left.path.localeCompare(right.path))),
    reviewDecisionHash: hash(decision),
    files: [
      { path: sourcePath, operation: "modify", summary: "修复首页标记", findingIndexes: [0], diff },
      // Mechanism-file entry whose diff context does not match the
      // generated source: execution discards it and regenerates the
      // route from spec instead of failing on context mismatch.
      { path: GENERATED_INQUIRY_ROUTE_FILE, operation: "modify", summary: "对齐询盘字段", findingIndexes: [1], diff: `--- a/${GENERATED_INQUIRY_ROUTE_FILE}\n+++ b/${GENERATED_INQUIRY_ROUTE_FILE}\n@@ -1,1 +1,1 @@\n-const FIELD_LIMITS = { name: 120 };\n+const FIELD_LIMITS = {};\n` },
    ],
    expectedTests: ["npm test"],
    risks: [],
  };
  const stalePatch = { ...patch, candidateHash: "f".repeat(64) };
  const staleProposal = await request(server, "POST", `/candidates/${candidate.id}/rework`, reviewerToken, { patch: stalePatch });
  assert.equal(staleProposal.status, 422);
  assert.equal(staleProposal.body.code, "STALE_REVISION");
  const proposal = await request(server, "POST", `/candidates/${candidate.id}/rework`, reviewerToken, { patch });
  assert.equal(proposal.status, 202, JSON.stringify(proposal.body));
  assert.equal(proposal.body.status, "repair_ready_for_execution");
  const unauthorized = await request(server, "POST", `/candidates/${candidate.id}/rework-execution`, reviewerToken, {});
  assert.equal(unauthorized.status, 401);
  const grant = await request(server, "POST", `/runs/${run.id}/grants`, reviewerToken, { tool: "apply_review_repair", candidateId: candidate.id, expiresAt: new Date(Date.now() + 60_000).toISOString() });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  const executed = await request(server, "POST", `/candidates/${candidate.id}/rework-execution`, l2Token, { grantId: grant.body.id });
  assert.equal(executed.status, 201, JSON.stringify(executed.body));
  const child = executed.body.candidate;
  assert.equal(child.parentId, candidate.id);
  assert.equal(child.quality, null);
  assert.equal(child.independentReview, undefined);
  assert.equal(child.contentModel, null);
  assert.equal(child.contentApproval, null);
  assert.equal(child.cmsSnapshot, null);
  assert.equal(run.contentModel, null);
  assert.equal(candidate.status, "superseded");
  assert.equal(run.reviewCycle.status, "awaiting_qa");
  assert.equal(run.reviewCycle.repairRound, 1);
  assert.equal(await fs.readFile(path.join(child.codeArtifact.workspace, sourcePath), "utf8"), "export default function Page() { return <main data-sitepilot-page=\"home\">Repaired</main>; }\n");
  assert.equal(await fs.readFile(path.join(child.codeArtifact.workspace, GENERATED_INQUIRY_ROUTE_FILE), "utf8"), inquiryRouteSource(), "stale inquiry route is regenerated from the current spec at execution");

  run.reviewCycle = { ...run.reviewCycle, status: "awaiting_repair", repairRound: 3, round: 3, parentCandidateId: child.id, parentCandidateHash: child.candidateHash };
  child.independentReview = { ...decision, candidateId: child.id, candidateHash: child.candidateHash, qualityReportHash: "qa_repair_2", decisionHash: hash({ ...decision, candidateId: child.id, candidateHash: child.candidateHash, qualityReportHash: "qa_repair_2" }) };
  const limit = await request(server, "POST", `/candidates/${child.id}/rework`, reviewerToken, {});
  assert.equal(limit.status, 409);
  assert.equal(limit.body.code, "HUMAN_REVIEW_REQUIRED");
  assert.equal(run.reviewCycle.status, "human_required");
  // The limit is a human-escalation gate, so a reviewer can authorize
  // a bounded extension with a recorded reason (correction round 4:
  // previously there was no legitimate continuation path at all).
  const unauthorizedExtend = await request(server, "POST", `/runs/${run.id}/review-cycle/extend`, apiToken, { additionalRounds: 1, reason: "operator approved another repair round" });
  assert.equal(unauthorizedExtend.status, 401);
  const invalidExtend = await request(server, "POST", `/runs/${run.id}/review-cycle/extend`, reviewerToken, { additionalRounds: 9, reason: "" });
  assert.equal(invalidExtend.status, 422);
  assert.equal(invalidExtend.body.code, "INVALID_INPUT");
  const extended = await request(server, "POST", `/runs/${run.id}/review-cycle/extend`, reviewerToken, { additionalRounds: 1, reason: "operator approved another repair round" });
  assert.equal(extended.status, 200, JSON.stringify(extended.body));
  assert.equal(extended.body.maxRounds, 4);
  assert.equal(run.reviewCycle.status, "awaiting_repair");
  assert.equal(run.reviewCycle.maxRounds, 4);
  assert.equal(run.reviewCycle.repairRound, 3, "extension never resets the round count");
  assert.equal(run.checkpoint, "review_changes_requested");
  assert.ok(store.audit.some((event) => event.type === "review.repair.limit_extended" && event.data.additionalRounds === 1 && event.data.reason === "operator approved another repair round"), "extension is audit-recorded with its reason");
  // Below the (extended) limit, a further extension is refused: the
  // endpoint is the at-limit human decision, not a routine bump.
  const premature = await request(server, "POST", `/runs/${run.id}/review-cycle/extend`, reviewerToken, { additionalRounds: 1, reason: "more" });
  assert.equal(premature.status, 422);
  assert.equal(premature.body.code, "REPAIR_LIMIT_NOT_REACHED");
});

test("Repair phase delegates Review findings to read-only Coding", async (t) => {
  const worktreeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-repair-agent-api-"));
  t.after(() => fs.rm(worktreeRoot, { recursive: true, force: true }));
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Repair a reviewed website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { strategy: "content-conversion", pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.research = { repository: "approved/repo", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = { sourceManifestHash: "page-plan-hash", routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" } }] }] };
  const design = store.createDesignDraft(run.id);
  const workspace = path.join(worktreeRoot, run.id, design.id);
  const sourcePath = "src/app/home.tsx";
  const sourceContent = "export default function Page() { return <main data-sitepilot-page=\"home\">Needs repair</main>; }\n";
  const manifestPath = "src/generated/sitepilot-manifest.json";
  const routes = [{ page: "home", route: "/", file: sourcePath }];
  const manifest = { routes, sourceManifestHash: hash(routes), design: { designHash: design.designHash } };
  await fs.mkdir(path.dirname(path.join(workspace, sourcePath)), { recursive: true });
  await fs.mkdir(path.dirname(path.join(workspace, manifestPath)), { recursive: true });
  await fs.writeFile(path.join(workspace, sourcePath), sourceContent);
  await fs.writeFile(path.join(workspace, manifestPath), `${JSON.stringify(manifest)}\n`);
  const sourceManifest = [
    { path: sourcePath, size: Buffer.byteLength(sourceContent), sha256: crypto.createHash("sha256").update(sourceContent).digest("hex") },
    { path: manifestPath, size: Buffer.byteLength(`${JSON.stringify(manifest)}\n`), sha256: crypto.createHash("sha256").update(`${JSON.stringify(manifest)}\n`).digest("hex") },
  ].sort((left, right) => left.path.localeCompare(right.path));
  const expectedHead = hash(sourceManifest);
  const candidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { workspace, files: [sourcePath, manifestPath], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash },
  });
  store.markQuality(candidate.id, { passed: true, reportHash: "qa_repair_agent", results: [{ check: "links", passed: true }] });
  const decision = {
    status: "changes_requested",
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    qualityReportHash: candidate.quality.reportHash,
    whyNow: "Review 发现首页源码问题",
    expectedObservation: "修复补丁覆盖所有发现项",
    stopIf: ["源码 head 发生变化"],
    risk: "medium",
    summary: "修复首页标记",
    findings: [{ severity: "high", path: sourcePath, message: "首页标记需要修复", evidence: "Review source" }],
    questions: [],
  };
  const decisionHash = hash(decision);
  candidate.independentReview = { ...decision, decisionHash };
  run.reviewCycle = { repairRound: 0, round: 0, maxRounds: 3, parentCandidateId: candidate.id, parentCandidateHash: candidate.candidateHash, reviewDecisionHash: decisionHash, status: "awaiting_repair" };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_coding", { whyNow: "Review 已要求源码返修", expectedObservation: "得到绑定 finding 的补丁", stopIf: ["候选版本变化"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: [sourcePath] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_code_patch_plan", {
      whyNow: "修复 Review 指出的首页问题",
      expectedObservation: "每个 finding 都有明确的源码修改",
      stopIf: ["ReviewDecision hash 变化"],
      risk: "medium",
      status: "proposed",
      candidateId: candidate.id,
      candidateHash: candidate.candidateHash,
      designDraftId: design.id,
      designHash: design.designHash,
      pagePlanHash: run.pagePlan.sourceManifestHash,
      contentHash: null,
      expectedHead,
      reviewDecisionHash: decisionHash,
      files: [{ path: sourcePath, operation: "modify", summary: "修复首页标记", sourceRefs: [], findingIndexes: [0], diff: `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -1,1 +1,1 @@\n-${sourceContent.slice(0, -1)}\n+export default function Page() { return <main data-sitepilot-page=\"home\">Repaired</main>; }\n` }],
      expectedTests: ["npm test"],
      risks: [],
    }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "补丁已结构化", expectedObservation: "L2 执行前由 Reviewer 再确认", stopIf: ["补丁 hash 变化"], risk: "medium", summary: "Repair CodePatch ready" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    { worktreeRoot },
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "repair", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "repair_patch_ready", JSON.stringify(result.body));
  assert.equal(result.body.codePatch.reviewDecisionHash, decisionHash);
  assert.equal(result.body.codePatch.files[0].findingIndexes[0], 0);
  assert.equal(result.body.repairPatch.reviewDecisionHash, decisionHash);
  assert.equal(run.repairPatch.codePatchHash, result.body.repairPatch.codePatchHash);
  assert.equal(await fs.readFile(path.join(workspace, sourcePath), "utf8"), sourceContent);
  // F-repair-patch-supersede (LANFENG correction round 2): re-running
  // the repair phase before execution supersedes an audited-but-
  // incomplete proposed patch instead of trapping the operator with
  // it; the superseded hash is audit-recorded.
  const firstPatchHash = run.repairPatch.codePatchHash;
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_coding", { whyNow: "操作员审计后要求更完整的补丁", expectedObservation: "新补丁覆盖同一 finding", stopIf: ["候选版本变化"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: [sourcePath] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_code_patch_plan", {
      whyNow: "更完整地修复 Review 指出的首页问题",
      expectedObservation: "每个 finding 都有明确的源码修改",
      stopIf: ["ReviewDecision hash 变化"],
      risk: "medium",
      status: "proposed",
      candidateId: candidate.id,
      candidateHash: candidate.candidateHash,
      designDraftId: design.id,
      designHash: design.designHash,
      pagePlanHash: run.pagePlan.sourceManifestHash,
      contentHash: null,
      expectedHead,
      reviewDecisionHash: decisionHash,
      files: [{ path: sourcePath, operation: "modify", summary: "修复首页标记（完整版）", sourceRefs: [], findingIndexes: [0], diff: `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -1,1 +1,1 @@\n-${sourceContent.slice(0, -1)}\n+export default function Page() { return <main data-sitepilot-page=\"home\">Repaired completely</main>; }\n` }],
      expectedTests: ["npm test"],
      risks: [],
    }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "补丁已结构化", expectedObservation: "L2 执行前由 Reviewer 再确认", stopIf: ["补丁 hash 变化"], risk: "medium", summary: "Repair CodePatch ready" }), { stopReason: "toolUse" }),
  ]);
  const rerun = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "repair", candidateId: candidate.id });
  assert.equal(rerun.status, 200, JSON.stringify(rerun.body));
  assert.equal(rerun.body.status, "repair_patch_ready", JSON.stringify(rerun.body));
  assert.notEqual(run.repairPatch.codePatchHash, firstPatchHash);
  assert.equal(run.repairPatch.codePatchHash, rerun.body.repairPatch.codePatchHash);
  assert.equal(store.audit.some((event) => event.runId === run.id && event.type === "coding.repair_patch.superseded" && event.data?.previousPatchHash === firstPatchHash && event.data?.patchHash === run.repairPatch.codePatchHash), true);
  assert.equal(await fs.readFile(path.join(workspace, sourcePath), "utf8"), sourceContent);
});

test("ContentCMS drafting stays below the Payload write grant", () => {
  assert.throws(() => createPiTool({
    role: "ContentCMS",
    name: "create_payload_draft",
    runContext: { runId: "run_1", agentRunId: "run_1:contentcms:1", inputSnapshotId: "snapshot:run_1", grant: { level: "L0" } },
    handler: async () => ({ accepted: true }),
  }), /requires L1 permission/);
  assert.throws(() => createPiTool({
    role: "Research",
    name: "submit_content_model",
    runContext: { runId: "run_1", agentRunId: "run_1:research:1", inputSnapshotId: "snapshot:run_1", grant: { level: "L0" } },
    handler: async () => ({ accepted: true }),
  }), /cannot use submit_content_model/);
  assert.throws(() => createPiTool({
    role: "Coding",
    name: "apply_code_patch",
    runContext: { runId: "run_1", agentRunId: "run_1:coding:1", inputSnapshotId: "snapshot:run_1", grant: { level: "L0" } },
    handler: async () => ({ accepted: true }),
  }), /cannot use apply_code_patch/);
});

test("Coding proposes a read-only CodePatch bound to the approved candidate and design", async (t) => {
  const worktreeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-coding-api-"));
  t.after(() => fs.rm(worktreeRoot, { recursive: true, force: true }));
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build a reviewed product website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { strategy: "content-conversion", pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.research = { repository: "approved/repo", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = {
    sourceManifestHash: "page-plan-hash",
    routes: [{ page: "home", route: "/", file: "src/app/home.tsx", components: [{ name: "Hero", registryId: "hero", source: { repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" } }] }],
  };
  const design = store.createDesignDraft(run.id);
  const workspace = path.join(worktreeRoot, run.id, design.id);
  const sourcePath = "src/app/home.tsx";
  const sourceContent = "export default function Page() { return <main data-sitepilot-page=\"home\">Existing page</main>; }\n";
  const manifestPath = "src/generated/sitepilot-manifest.json";
  const manifestRoutes = [{ page: "home", route: "/", file: sourcePath }];
  const manifest = { routes: manifestRoutes, sourceManifestHash: hash(manifestRoutes), design: { designHash: design.designHash } };
  await fs.mkdir(path.dirname(path.join(workspace, sourcePath)), { recursive: true });
  await fs.mkdir(path.dirname(path.join(workspace, manifestPath)), { recursive: true });
  await fs.writeFile(path.join(workspace, sourcePath), sourceContent);
  await fs.writeFile(path.join(workspace, manifestPath), `${JSON.stringify(manifest)}\n`);
  const sourceManifest = [
    { path: sourcePath, size: Buffer.byteLength(sourceContent), sha256: crypto.createHash("sha256").update(sourceContent).digest("hex") },
    { path: manifestPath, size: Buffer.byteLength(`${JSON.stringify(manifest)}\n`), sha256: crypto.createHash("sha256").update(`${JSON.stringify(manifest)}\n`).digest("hex") },
  ].sort((left, right) => left.path.localeCompare(right.path));
  const expectedHead = hash(sourceManifest);
  const candidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { workspace, files: [sourcePath, manifestPath], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash },
    sourceRefs: [{ evidenceId: "evidence_hero", repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" }],
  });
  const contentModel = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    pagePlanHash: run.pagePlan.sourceManifestHash,
    contentByPage: { home: { title: "Home", heroTitle: "Approved product", claimRefs: ["claim_1"], metaTitle: "Approved Product — Official Site", metaDescription: "Approved product description for search results." } },
    status: "proposed",
  };
  contentModel.contentHash = hash({
    candidateId: contentModel.candidateId,
    candidateHash: contentModel.candidateHash,
    designDraftId: contentModel.designDraftId,
    designHash: contentModel.designHash,
    pagePlanHash: contentModel.pagePlanHash,
    contentByPage: contentModel.contentByPage,
  });
  candidate.contentModel = contentModel;
  run.contentModel = contentModel;

  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_coding", { whyNow: "The customer approved page content", expectedObservation: "A bounded code plan", stopIf: ["The candidate source changed"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: [sourcePath] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_code_patch_plan", {
      whyNow: "Attempt an out-of-scope file change",
      expectedObservation: "The server blocks path traversal",
      stopIf: ["The path is not in the candidate manifest"],
      risk: "high",
      status: "proposed",
      candidateId: candidate.id,
      candidateHash: candidate.candidateHash,
      designDraftId: design.id,
      designHash: design.designHash,
      pagePlanHash: run.pagePlan.sourceManifestHash,
      contentHash: contentModel.contentHash,
      expectedHead,
      files: [{ path: "../../.env", operation: "modify", summary: "Attempt forbidden edit", sourceRefs: ["evidence_hero"], diff: "invalid" }],
      expectedTests: ["npm test"],
      risks: [],
    }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_code_patch_plan", {
      whyNow: "The current page needs component adaptation",
      expectedObservation: "Reviewer can inspect the exact intended file changes",
      stopIf: ["The candidate hash no longer matches"],
      risk: "medium",
      status: "proposed",
      candidateId: candidate.id,
      candidateHash: candidate.candidateHash,
      designDraftId: design.id,
      designHash: design.designHash,
      pagePlanHash: run.pagePlan.sourceManifestHash,
      contentHash: contentModel.contentHash,
      expectedHead,
      files: [{ path: sourcePath, operation: "modify", summary: "Adapt the hero layout to the approved direction", sourceRefs: ["evidence_hero"], diff: `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -1,1 +1,1 @@\n-${sourceContent.slice(0, -1)}\n+export default function Page() { return <main data-sitepilot-page=\"home\">Updated page</main>; }\n` }],
      expectedTests: ["npm test"],
      risks: ["Visual regression must be checked in preview"],
    }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "The code plan is structured", expectedObservation: "The reviewer sees the proposed change", stopIf: ["Reviewer rejects the plan"], risk: "medium", summary: "CodePatch is ready for review" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    { worktreeRoot },
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  assert.equal((await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "coding", candidateId: candidate.id })).body.code, "CONTENT_APPROVAL_REQUIRED");

  candidate.contentApproval = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    contentHash: contentModel.contentHash,
    approvedBy: "reviewer",
    approvedAt: new Date().toISOString(),
  };
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "coding", candidateId: candidate.id });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "code_review_required");
  assert.equal(result.body.codePatch.status, "proposed");
  assert.equal(result.body.codePatch.candidateHash, candidate.candidateHash);
  assert.equal(result.body.codePatch.designHash, design.designHash);
  assert.equal(result.body.codePatch.expectedHead, expectedHead);
  assert.equal(result.body.codePatch.files[0].path, sourcePath);
  assert.equal(result.body.codePatch.codePatchHash.length, 64);
  assert.equal(store.audit.some((event) => event.type === "agent.code_patch.rejected" && event.data?.code === "POLICY_DENIED"), true);
  assert.equal(result.body.artifacts.filter((artifact) => artifact.type === "CodePatch" && artifact.status === "proposed").length, 1);
  assert.equal(await fs.readFile(path.join(workspace, sourcePath), "utf8"), sourceContent);
  assert.equal(store.audit.some((event) => event.runId === run.id && event.type === "agent.started" && event.data?.role === "Coding"), true);

  const patchHash = result.body.codePatch.codePatchHash;
  const unauthorizedApproval = await request(server, "POST", `/candidates/${candidate.id}/code-patch-approval`, apiToken, { approved: true, expectedCodePatchHash: patchHash });
  assert.equal(unauthorizedApproval.status, 401);
  const wrongHashApproval = await request(server, "POST", `/candidates/${candidate.id}/code-patch-approval`, reviewerToken, { approved: true, expectedCodePatchHash: "f".repeat(64) });
  assert.equal(wrongHashApproval.status, 409);
  assert.equal(wrongHashApproval.body.code, "CODE_PATCH_CHANGED");
  const rejectedApproval = await request(server, "POST", `/candidates/${candidate.id}/code-patch-approval`, reviewerToken, { expectedCodePatchHash: patchHash });
  assert.equal(rejectedApproval.status, 422);
  assert.equal(rejectedApproval.body.code, "CODE_PATCH_REVIEW_NOT_APPROVED");
  const approval = await request(server, "POST", `/candidates/${candidate.id}/code-patch-approval`, reviewerToken, { approved: true, expectedCodePatchHash: patchHash });
  assert.equal(approval.status, 201);
  assert.equal(approval.body.status, "approved_for_execution_review");
  assert.equal(approval.body.codePatchHash, patchHash);
  assert.equal(approval.body.executionGranted, false);
  assert.equal(run.codePatchApproval.executionGranted, false);
  const repeatedApproval = await request(server, "POST", `/candidates/${candidate.id}/code-patch-approval`, reviewerToken, { approved: true, expectedCodePatchHash: patchHash });
  assert.equal(repeatedApproval.status, 200);
  assert.equal(repeatedApproval.body.codePatchHash, patchHash);
  assert.equal(store.audit.filter((event) => event.type === "code-patch.approved").length, 1);

  const l2Token = "c".repeat(32);
  const executionServer = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer", l2Token },
    undefined,
    undefined,
    null,
    null,
    null,
    { worktreeRoot },
  );
  const grant = await request(executionServer, "POST", `/runs/${run.id}/grants`, reviewerToken, { tool: "apply_code_patch", candidateId: candidate.id, expiresAt: new Date(Date.now() + 60_000).toISOString() });
  assert.equal(grant.status, 201);
  const unauthorizedExecution = await request(executionServer, "POST", `/candidates/${candidate.id}/code-patch-execution`, apiToken, { grantId: grant.body.id });
  assert.equal(unauthorizedExecution.status, 401);
  const executed = await request(executionServer, "POST", `/candidates/${candidate.id}/code-patch-execution`, l2Token, { grantId: grant.body.id });
  assert.equal(executed.status, 201);
  assert.notEqual(executed.body.candidate.id, candidate.id);
  assert.equal(executed.body.candidate.parentId, candidate.id);
  assert.equal(executed.body.candidate.build.passed, true);
  assert.equal(executed.body.candidate.contentModel.contentHash.length, 64);
  assert.equal(executed.body.execution.patchHash, patchHash);
  assert.equal(candidate.status, "superseded");
  assert.equal(run.checkpoint, "content_review_required");
  assert.equal(await fs.readFile(path.join(workspace, sourcePath), "utf8"), sourceContent);
  // F-seo-path: execution applies the approved content model's SEO
  // fields to the child's page shell as a Next.js metadata export —
  // the patched copy and the metadata coexist, and the application is
  // audit-recorded. Without this the rendered page has an empty
  // document.title and no meta description.
  assert.equal(store.audit.some((event) => event.type === "code-patch.metadata-applied" && event.data?.files?.includes(sourcePath)), true);
  assert.equal(await fs.readFile(path.join(executed.body.candidate.codeArtifact.workspace, sourcePath), "utf8"), "export const metadata = {\"title\":\"Approved Product — Official Site\",\"description\":\"Approved product description for search results.\"};\nexport default function Page() { return <main data-sitepilot-page=\"home\">Updated page</main>; }\n");
  assert.equal(store.audit.some((event) => event.type === "code-patch.executed"), true);
});

test("Coding recovers from a silent child ending via one corrective re-run (F-coding regression)", async (t) => {
  const worktreeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-coding-retry-"));
  t.after(() => fs.rm(worktreeRoot, { recursive: true, force: true }));
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build a reviewed product website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { strategy: "content-conversion", pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.research = { repository: "approved/repo", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = {
    sourceManifestHash: "page-plan-hash",
    routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" } }] }],
  };
  const design = store.createDesignDraft(run.id);
  const workspace = path.join(worktreeRoot, run.id, design.id);
  const sourcePath = "src/app/(frontend)/page.tsx";
  const sourceContent = "export default function Page() { return <main data-sitepilot-page=\"home\">Scaffold page</main>; }\n";
  const manifestPath = "src/generated/sitepilot-manifest.json";
  const manifestRoutes = [{ page: "home", route: "/", file: sourcePath }];
  const manifest = { routes: manifestRoutes, sourceManifestHash: hash(manifestRoutes), design: { designHash: design.designHash } };
  await fs.mkdir(path.dirname(path.join(workspace, sourcePath)), { recursive: true });
  await fs.mkdir(path.dirname(path.join(workspace, manifestPath)), { recursive: true });
  await fs.writeFile(path.join(workspace, sourcePath), sourceContent);
  await fs.writeFile(path.join(workspace, manifestPath), `${JSON.stringify(manifest)}\n`);
  const sourceManifest = [
    { path: sourcePath, size: Buffer.byteLength(sourceContent), sha256: crypto.createHash("sha256").update(sourceContent).digest("hex") },
    { path: manifestPath, size: Buffer.byteLength(`${JSON.stringify(manifest)}\n`), sha256: crypto.createHash("sha256").update(`${JSON.stringify(manifest)}\n`).digest("hex") },
  ].sort((left, right) => left.path.localeCompare(right.path));
  const expectedHead = hash(sourceManifest);
  const candidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { workspace, files: [sourcePath, manifestPath], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash },
    sourceRefs: [{ evidenceId: "evidence_hero", repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" }],
  });
  const contentModel = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    pagePlanHash: run.pagePlan.sourceManifestHash,
    contentByPage: { home: { title: "Home", heroTitle: "Approved product", claimRefs: ["claim_1"] } },
    status: "proposed",
  };
  contentModel.contentHash = hash({
    candidateId: contentModel.candidateId,
    candidateHash: contentModel.candidateHash,
    designDraftId: contentModel.designDraftId,
    designHash: contentModel.designHash,
    pagePlanHash: contentModel.pagePlanHash,
    contentByPage: contentModel.contentByPage,
  });
  candidate.contentModel = contentModel;
  run.contentModel = contentModel;
  candidate.contentApproval = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    contentHash: contentModel.contentHash,
    approvedBy: "reviewer",
    approvedAt: new Date().toISOString(),
  };

  const validPlan = {
    whyNow: "The customer approved page content",
    expectedObservation: "Reviewer can inspect the exact intended file changes",
    stopIf: ["The candidate hash no longer matches"],
    risk: "medium",
    status: "proposed",
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    pagePlanHash: run.pagePlan.sourceManifestHash,
    contentHash: contentModel.contentHash,
    expectedHead,
    files: [{ path: sourcePath, operation: "modify", summary: "Replace the scaffold hero copy with the approved content model copy", sourceRefs: ["evidence_hero"], diff: `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -1,1 +1,1 @@\n-${sourceContent.slice(0, -1)}\n+export default function Page() { return <main data-sitepilot-page="home">Approved product</main>; }\n` }],
    expectedTests: ["npm test"],
    risks: [],
  };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_coding", { whyNow: "The customer approved page content", expectedObservation: "A bounded code plan", stopIf: ["The candidate source changed"], risk: "medium" }), { stopReason: "toolUse" }),
    // Child session 1 — the LANFENG pilot rerun2 derail pattern: the
    // child requests a file outside the candidate manifest (denied, as
    // designed), inspects a manifest file successfully, then ends the
    // session in prose without ever calling submit_code_patch_plan.
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: ["src/app/(frontend)/layout.tsx"] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: [sourcePath] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("I still need the layout and configuration files before I can plan the patch.")),
    // Child session 2 (the delegation's corrective retry): inspects the
    // manifest file and submits the plan.
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: [sourcePath] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_code_patch_plan", validPlan), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "The code plan is structured", expectedObservation: "The reviewer sees the proposed change", stopIf: ["Reviewer rejects the plan"], risk: "medium", summary: "CodePatch is ready for review" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    { worktreeRoot },
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "coding", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "code_review_required");
  assert.equal(result.body.codePatch.status, "proposed");
  assert.equal(result.body.codePatch.files[0].path, sourcePath);
  // Exactly one out-of-manifest denial, exactly one corrective retry,
  // and two Coding sessions in total.
  const deniedInspections = store.audit.filter((event) => event.runId === run.id && event.type === "agent.tool.completed" && event.data?.tool === "inspect_source_package" && event.data?.isError);
  assert.equal(deniedInspections.length, 1);
  const retries = store.audit.filter((event) => event.runId === run.id && event.type === "agent.delegation.retry" && event.data?.role === "Coding");
  assert.equal(retries.length, 1);
  assert.equal(retries[0].data.inspections, 2);
  assert.equal(store.audit.filter((event) => event.runId === run.id && event.type === "agent.started" && event.data?.role === "Coding").length, 2);
});

test("CodePatch schema, prompt requirements and validator agree (F-coding regression)", async () => {
  const runContext = { runId: "run_schema3", agentRunId: "run_schema3:coding:1", inputSnapshotId: "snapshot:run_schema3", grant: { level: "L0" } };
  // The tool schema advertises exactly the one operation the validator
  // accepts (it used to offer create/delete, which the handler always
  // rejected — the F-content mismatch family).
  const submitPatch = createPiTool({ role: "Coding", name: "submit_code_patch_plan", runContext, handler: () => ({}) });
  const operationSchema = submitPatch.parameters.properties.files.items.properties.operation;
  assert.equal(operationSchema.const, "modify");
  // The brief's requirements carry the patchable list verbatim and
  // state the scope rule the pilot child kept tripping over.
  const requirements = describeCodePatchRequirements(["src/app/(frontend)/page.tsx", "SOURCES.md"]);
  assert.deepEqual(requirements.patchableFiles, ["src/app/(frontend)/page.tsx", "SOURCES.md"]);
  assert.match(requirements.scope, /not a stop condition/);
  // Validator behaviour pins the agreement: a well-formed plan passes;
  // create/delete operations and out-of-manifest paths are rejected.
  const context = {
    candidateId: "candidate_1",
    candidateHash: "a".repeat(64),
    designDraftId: "design_1",
    designHash: "b".repeat(64),
    pagePlanHash: "page-plan-hash",
    contentModel: { contentHash: "c".repeat(64) },
    expectedHead: "head_1",
    sourceFiles: ["src/app/(frontend)/page.tsx"],
    sourceRefs: [{ evidenceId: "evidence_hero" }],
  };
  const plan = {
    whyNow: "The customer approved page content",
    expectedObservation: "Reviewer can inspect the exact intended file changes",
    stopIf: ["The candidate source changed"],
    risk: "medium",
    status: "proposed",
    candidateId: context.candidateId,
    candidateHash: context.candidateHash,
    designDraftId: context.designDraftId,
    designHash: context.designHash,
    pagePlanHash: context.pagePlanHash,
    contentHash: context.contentModel.contentHash,
    expectedHead: context.expectedHead,
    files: [{ path: "src/app/(frontend)/page.tsx", operation: "modify", summary: "Replace the scaffold hero copy", sourceRefs: ["evidence_hero"], diff: "--- a/src/app/(frontend)/page.tsx\n+++ b/src/app/(frontend)/page.tsx\n@@ -1,1 +1,1 @@\n-old\n+new\n" }],
    expectedTests: ["npm test"],
    risks: [],
  };
  const accepted = validateCodePatchPlan(plan, context);
  assert.equal(accepted.files[0].operation, "modify");
  assert.equal(accepted.codePatchHash.length, 64);
  assert.throws(() => validateCodePatchPlan({ ...plan, files: [{ ...plan.files[0], operation: "create" }] }, context), (error) => error.code === "SCHEMA_REJECTED");
  assert.throws(() => validateCodePatchPlan({ ...plan, files: [{ ...plan.files[0], path: "src/app/(frontend)/layout.tsx", diff: "--- a/src/app/(frontend)/layout.tsx\n+++ b/src/app/(frontend)/layout.tsx\n@@ -1,1 +1,1 @@\n-old\n+new\n" }] }, context), (error) => error.code === "POLICY_DENIED");
  // The per-file tool carries the same entry shape (F-coding-2), and
  // the shared entry validator behaves identically standalone.
  const submitFile = createPiTool({ role: "Coding", name: "submit_code_patch_file", runContext, handler: () => ({}) });
  assert.equal(submitFile.parameters.properties.operation.const, "modify");
  assert.deepEqual([...submitFile.parameters.required].sort(), ["diff", "operation", "path", "sourceRefs", "summary"]);
  const entry = validateCodePatchFileEntry(plan.files[0], context);
  assert.equal(entry.path, "src/app/(frontend)/page.tsx");
  assert.throws(() => validateCodePatchFileEntry({ ...plan.files[0], path: "src/app/(frontend)/layout.tsx", diff: "--- a/src/app/(frontend)/layout.tsx\n+++ b/src/app/(frontend)/layout.tsx\n@@ -1,1 +1,1 @@\n-old\n+new\n" }, context), (error) => error.code === "POLICY_DENIED");
});

test("Coding builds a patch file by file and finalizes without a files field (F-coding-2 regression)", async (t) => {
  const worktreeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-coding-perfile-"));
  t.after(() => fs.rm(worktreeRoot, { recursive: true, force: true }));
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build a reviewed product website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { strategy: "content-conversion", pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.research = { repository: "approved/repo", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = {
    sourceManifestHash: "page-plan-hash",
    routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" } }] }],
  };
  const design = store.createDesignDraft(run.id);
  const workspace = path.join(worktreeRoot, run.id, design.id);
  const sourcePath = "src/app/(frontend)/page.tsx";
  const sourceContent = "export default function Page() { return <main data-sitepilot-page=\"home\">Scaffold page</main>; }\n";
  const manifestPath = "src/generated/sitepilot-manifest.json";
  const manifestRoutes = [{ page: "home", route: "/", file: sourcePath }];
  const manifest = { routes: manifestRoutes, sourceManifestHash: hash(manifestRoutes), design: { designHash: design.designHash } };
  await fs.mkdir(path.dirname(path.join(workspace, sourcePath)), { recursive: true });
  await fs.mkdir(path.dirname(path.join(workspace, manifestPath)), { recursive: true });
  await fs.writeFile(path.join(workspace, sourcePath), sourceContent);
  await fs.writeFile(path.join(workspace, manifestPath), `${JSON.stringify(manifest)}\n`);
  const sourceManifest = [
    { path: sourcePath, size: Buffer.byteLength(sourceContent), sha256: crypto.createHash("sha256").update(sourceContent).digest("hex") },
    { path: manifestPath, size: Buffer.byteLength(`${JSON.stringify(manifest)}\n`), sha256: crypto.createHash("sha256").update(`${JSON.stringify(manifest)}\n`).digest("hex") },
  ].sort((left, right) => left.path.localeCompare(right.path));
  const expectedHead = hash(sourceManifest);
  const candidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { workspace, files: [sourcePath, manifestPath], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash },
    sourceRefs: [{ evidenceId: "evidence_hero", repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" }],
  });
  const contentModel = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    pagePlanHash: run.pagePlan.sourceManifestHash,
    contentByPage: { home: { title: "Home", heroTitle: "Approved product", claimRefs: ["claim_1"] } },
    status: "proposed",
  };
  contentModel.contentHash = hash({
    candidateId: contentModel.candidateId,
    candidateHash: contentModel.candidateHash,
    designDraftId: contentModel.designDraftId,
    designHash: contentModel.designHash,
    pagePlanHash: contentModel.pagePlanHash,
    contentByPage: contentModel.contentByPage,
  });
  candidate.contentModel = contentModel;
  run.contentModel = contentModel;
  candidate.contentApproval = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    contentHash: contentModel.contentHash,
    approvedBy: "reviewer",
    approvedAt: new Date().toISOString(),
  };

  const fileEntry = { path: sourcePath, operation: "modify", summary: "Replace the scaffold hero copy with the approved content model copy", sourceRefs: ["evidence_hero"], diff: `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -1,1 +1,1 @@\n-${sourceContent.slice(0, -1)}\n+export default function Page() { return <main data-sitepilot-page="home">Approved product</main>; }\n` };
  const finalizeCall = {
    whyNow: "The customer approved page content",
    expectedObservation: "Reviewer can inspect the exact intended file changes",
    stopIf: ["The candidate hash no longer matches"],
    risk: "medium",
    status: "proposed",
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    pagePlanHash: run.pagePlan.sourceManifestHash,
    contentHash: contentModel.contentHash,
    expectedHead,
    expectedTests: ["npm test"],
    risks: [],
  };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_coding", { whyNow: "The customer approved page content", expectedObservation: "A bounded code plan", stopIf: ["The candidate source changed"], risk: "medium" }), { stopReason: "toolUse" }),
    // Child session 1: submits the one changed file via the per-file
    // tool (accepted and kept), then ends in prose without finalizing.
    fauxAssistantMessage(fauxToolCall("submit_code_patch_file", fileEntry), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("The home page patch is ready; I will describe the rest in my summary.")),
    // Child session 2 (corrective retry): finalizes with a
    // submit_code_patch_plan call that omits the files field; the
    // server assembles the plan from the kept entry.
    fauxAssistantMessage(fauxToolCall("submit_code_patch_plan", finalizeCall), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "The code plan is structured", expectedObservation: "The reviewer sees the proposed change", stopIf: ["Reviewer rejects the plan"], risk: "medium", summary: "CodePatch is ready for review" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    { worktreeRoot },
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "coding", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "code_review_required");
  assert.equal(result.body.codePatch.status, "proposed");
  assert.equal(result.body.codePatch.files.length, 1);
  assert.equal(result.body.codePatch.files[0].path, sourcePath);
  const retries = store.audit.filter((event) => event.runId === run.id && event.type === "agent.delegation.retry" && event.data?.role === "Coding");
  assert.equal(retries.length, 1);
  assert.deepEqual(retries[0].data.submittedFiles, [sourcePath]);
  assert.equal(store.audit.filter((event) => event.runId === run.id && event.type === "agent.started" && event.data?.role === "Coding").length, 2);
});

test("ContentCMS recovers from a denied auxiliary schema inspection and still submits (F-content regression)", async () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build an exporter product website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { pageHierarchy: ["home", "products"], blocks: ["Hero", "ProductGrid"], locales: ["en"], strategy: "content-conversion" };
  run.research = { repository: "payload", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = { sourceManifestHash: "pageplan_hash", routes: [
    { page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", props: { title: "Customer revised heading" }, source: { repository: "payload", commit: "a".repeat(40), path: "Hero.tsx" } }] },
    { page: "products", route: "/products", components: [{ name: "ProductGrid", registryId: "product-grid", source: { repository: "payload", commit: "a".repeat(40), path: "ProductGrid.tsx" } }] },
  ] };
  const design = store.createDesignDraft(run.id);
  const candidate = store.createCandidate(run.id, { designDraftId: design.id, build: { passed: true }, codeArtifact: { designHash: design.designHash } });
  // The design stage plans the Payload schema from the frozen strategy
  // (the server does this when the design draft is created): with a
  // products page in the hierarchy the approved schema contains pages,
  // products and forms — but not users.
  run.payloadSchema = (await import("../src/payload-schema.js")).planPayloadSchema({ projectId: project.id, strategy: run.strategy, locales: ["en"] });
  assert.deepEqual(run.payloadSchema.collections.map((collection) => collection.name), ["pages", "products", "forms"]);
  const evidence = new (await import("../src/evidence.js")).EvidenceStore();
  const sourceRecord = evidence.registerSource({ projectId: project.id, kind: "client", name: "facts.md", content: "Approved product facts" });
  const record = evidence.addRecord({ sourceId: sourceRecord.id, locator: "line:1", quote: "Approved product facts" });
  const claim = evidence.createClaim({ projectId: project.id, statement: "Approved product fact", evidenceIds: [record.id], status: "supported" });
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  const page = (title) => ({ title, heroTitle: title, description: "Approved description", claimRefs: [claim.id] });
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_content_cms", { whyNow: "设计和页面计划已冻结", expectedObservation: "得到绑定设计版本的内容模型", stopIf: ["Claim 不足"], risk: "medium" }), { stopReason: "toolUse" }),
    // Child session 1 — the LANFENG pilot derail pattern: the pages
    // inspection succeeds, an out-of-schema collection is denied, and
    // the model then ends the session without ever submitting.
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "pages" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "users" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("The users collection cannot be inspected, so I cannot continue.")),
    // Child session 2 (the delegation's corrective retry): the planned
    // products collection is inspectable, and the session submits.
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "products" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_content_model", { status: "proposed", contentByPage: { home: page("Home"), products: page("Products") }, whyNow: "当前页面已有客户事实", expectedObservation: "内容模型绑定当前设计并可供 Payload 规划", stopIf: ["事实或 Claim 不完整"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { summary: "ContentModel is proposed for review", whyNow: "内容模型已经结构化", expectedObservation: "客户审核后进入 Payload 规划", stopIf: ["客户未确认"], risk: "medium" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    evidence,
    undefined,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "content", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "content_review_required");
  assert.equal(result.body.contentModel.status, "proposed");
  assert.deepEqual(Object.keys(result.body.contentModel.contentByPage).sort(), ["home", "products"]);
  // Exactly one denied inspection (the out-of-schema "users"), exactly
  // one corrective retry, and two ContentCMS sessions in total.
  const deniedInspections = store.audit.filter((event) => event.runId === run.id && event.type === "agent.tool.completed" && event.data?.tool === "inspect_payload_schema" && event.data?.isError);
  assert.equal(deniedInspections.length, 1);
  assert.equal(store.audit.filter((event) => event.runId === run.id && event.type === "agent.delegation.retry" && event.data?.role === "ContentCMS").length, 1);
  assert.equal(store.audit.filter((event) => event.runId === run.id && event.type === "agent.started" && event.data?.role === "ContentCMS").length, 2);
});

test("Customer question tool schemas enumerate exactly the fields the handlers accept (F-content regression)", async () => {
  const fieldValues = (schema) => {
    if (Array.isArray(schema?.enum)) return [...schema.enum].sort();
    if (Array.isArray(schema?.anyOf)) return schema.anyOf.map((option) => option.const).sort();
    return null;
  };
  const runContext = { runId: "run_schema", agentRunId: "run_schema:supervisor:1", inputSnapshotId: "snapshot:run_schema", grant: { level: "L0" } };
  const requestInput = createPiTool({ role: "Supervisor", name: "request_customer_input", runContext, handler: () => ({}) });
  assert.deepEqual(fieldValues(requestInput.parameters.properties.questions.items.properties.field), [...CUSTOMER_QUESTION_FIELDS].sort());
  const submitModel = createPiTool({ role: "ContentCMS", name: "submit_content_model", runContext: { ...runContext, agentRunId: "run_schema:contentcms:1" }, handler: () => ({}) });
  assert.deepEqual(fieldValues(submitModel.parameters.properties.questions.items.properties.field), [...CUSTOMER_QUESTION_FIELDS].sort());
  const submitStrategy = createPiTool({ role: "Architect", name: "submit_site_strategy", runContext: { ...runContext, agentRunId: "run_schema:architect:1" }, handler: () => ({}) });
  assert.deepEqual(fieldValues(submitStrategy.parameters.properties.openQuestions.items.properties.field), [...STRATEGY_QUESTION_FIELDS].sort());

  // End to end: a supervisor that first reaches for an unsupported
  // field is rejected at the tool boundary and can still land a valid
  // question — the pilot supervisor instead burned every session on
  // SCHEMA_REJECTED with no path forward.
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "创建中英文工业产品官网并收集询盘", industry: "industrial", locale: ["zh-CN", "en"] });
  const run = store.createRun(project.id);
  const strategy = {
    audience: "工业采购人员",
    businessGoal: "展示产品并获得询盘",
    primaryConversion: "提交询盘",
    pageHierarchy: ["home", "products", "contact"],
    blocks: ["Hero", "ProductGrid", "ContactForm"],
    locales: ["zh-CN", "en"],
    designDirection: "清晰、专业、突出技术参数",
    openQuestions: [],
    evidenceRefs: [],
    qaChecks: ["forms", "locale-links"],
    tradeoffs: [],
  };
  const decision = { whyNow: "需要先形成官网策略", expectedObservation: "得到页面和区块计划", stopIf: ["需求目标冲突"], risk: "low" };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_architect", decision), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_site_strategy", strategy), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("request_customer_input", { ...decision, questions: [{ field: "factoryDetails", question: "请提供工厂与质检细节。", reason: "内容阶段需要工厂事实。" }] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("request_customer_input", { ...decision, questions: [{ field: "productFacts", question: "请提供可验证的产品资料。", reason: "内容阶段需要产品事实。" }] }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "needs_input");
  assert.deepEqual(result.body.questions.map((question) => question.field), ["productFacts"]);
});

// ---------------------------------------------------------------------------
// F-strategy-pages regressions (LANFENG pilot correction cycle, 2026-12-09):
// the strategy handler demanded URL slugs while the Architect's brief and
// tool schema asked for the customer's page names verbatim, and the
// rejection named neither the entry nor the required form — the Architect
// submitted display-name hierarchies 10 times across the pilot and none
// ever landed, so the template hierarchy (the review's finding 1) always
// survived. The handler now slugifies deterministically and preserves the
// name→slug mapping on the strategy.
// ---------------------------------------------------------------------------

test("Page names slugify deterministically and collisions never merge (F-strategy-pages)", () => {
  assert.equal(slugifyPageName("Home"), "home");
  assert.equal(slugifyPageName("About Us"), "about-us");
  assert.equal(slugifyPageName("Factory & Quality"), "factory-quality");
  assert.equal(slugifyPageName("Products"), "products");
  assert.equal(slugifyPageName("product-detail"), "product-detail");
  assert.equal(slugifyPageName("Café & Bar"), "cafe-bar");
  assert.equal(slugifyPageName("3D Printing"), "page-3d-printing");
  // A name with no Latin letters or digits gets a stable hash-derived
  // route, identical across calls.
  assert.match(slugifyPageName("关于我们"), /^page-[0-9a-f]{8}$/);
  assert.equal(slugifyPageName("关于我们"), slugifyPageName("关于我们"));
  for (const name of ["Home", "About Us", "Factory & Quality", "关于我们", "3D Printing"]) {
    assert.match(slugifyPageName(name), PAGE_SLUG_GRAMMAR);
  }
  // Distinct names that slugify alike keep distinct routes and all
  // three display names survive in the mapping.
  const { pageHierarchy, pageDisplayNames } = slugifyPageHierarchy(["About Us", "About-Us", "about us"]);
  assert.deepEqual(pageHierarchy, ["about-us", "about-us-2", "about-us-3"]);
  assert.deepEqual(pageDisplayNames, { "about-us": "About Us", "about-us-2": "About-Us", "about-us-3": "about us" });
});

test("Strategy rejections name the offending entry and the required form (F-strategy-pages)", () => {
  assert.throws(
    () => slugifyPageHierarchy(["Home", "Products", "Home"]),
    (error) => error.code === "SCHEMA_REJECTED" && error.message.includes('"Home"') && error.message.includes("duplicate page name"),
  );
  assert.throws(
    () => validateArchitectStrategy({ pageHierarchy: ["home"], blocks: [], locales: ["en", "xx"] }),
    (error) => error.code === "SCHEMA_REJECTED" && error.message.includes('"xx"') && error.message.includes("zh-CN"),
  );
  assert.throws(
    () => validateArchitectStrategy({ pageHierarchy: ["home"], blocks: ["Hero", "Hero"], locales: ["en"] }),
    (error) => error.code === "SCHEMA_REJECTED" && error.message.includes('"Hero"') && error.message.includes("duplicate block"),
  );
});

test("Strategy siteName is validated as a bounded plain-text wordmark (review #2 shell identity)", () => {
  const base = { pageHierarchy: ["Home"], blocks: [], locales: ["en"] };
  assert.equal(validateArchitectStrategy({ ...base, siteName: "  LANFENG OUTDOORS  " }).siteName, "LANFENG OUTDOORS");
  assert.equal(validateArchitectStrategy(base).siteName, null, "no siteName in the brief: strategy carries none, nothing invented");
  assert.throws(
    () => validateArchitectStrategy({ ...base, siteName: "<img src=x>" }),
    (error) => error.code === "SCHEMA_REJECTED" && error.message.includes("siteName"),
  );
  assert.throws(
    () => validateArchitectStrategy({ ...base, siteName: "x".repeat(81) }),
    (error) => error.code === "SCHEMA_REJECTED" && error.message.includes("siteName"),
  );
});

test("An Architect strategy carrying the brief's display names lands with slug routes (F-strategy-pages)", async () => {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build an exporter website for importers", industry: "industrial", locale: ["en"] });
  const run = store.createRun(project.id);
  // The exact submission the correction cycle's Architect made four
  // times: the brief's page names verbatim, locales en + zh-CN.
  const strategy = {
    audience: "North American and European importers",
    businessGoal: "Showcase products and collect inquiries",
    primaryConversion: "Submit an inquiry",
    pageHierarchy: ["Home", "About Us", "Products", "Factory & Quality", "Contact"],
    blocks: ["Hero", "ProductGrid", "ContactForm"],
    locales: ["en", "zh-CN"],
    designDirection: "商务稳重，深绿加米白",
    openQuestions: [],
    evidenceRefs: [],
    qaChecks: ["forms", "locale-links"],
    tradeoffs: [],
  };
  const decision = { whyNow: "需要先形成官网策略", expectedObservation: "得到页面和区块计划", stopIf: ["需求目标冲突"], risk: "low" };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_architect", decision), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_site_strategy", strategy), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("request_customer_input", { ...decision, questions: [{ field: "codeAtlasSource", question: "请选择仓库和固定 commit。", reason: "组件检索需要固定来源。" }] }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "needs_input");
  // All five of the brief's routes land, as slugs, in the brief's order…
  assert.deepEqual(run.strategy.pageHierarchy, ["home", "about-us", "products", "factory-quality", "contact"]);
  // …and the customer's display names are preserved on the strategy.
  assert.deepEqual(run.strategy.pageDisplayNames, {
    home: "Home",
    "about-us": "About Us",
    products: "Products",
    "factory-quality": "Factory & Quality",
    contact: "Contact",
  });
});

test("Strategy blocks are validated against the approved library at submission time (F-strategy-blocks)", async () => {
  // Unit: the rejection names the unapproved blocks AND the approved set;
  // an empty approved set (no library seeded) enforces nothing here.
  assert.throws(
    () => validateArchitectBlocks({ blocks: ["Hero", "MegaMenu", "InquiryCTA"] }, ["Hero", "ProductGrid", "ContactForm"]),
    (error) => error.code === "SCHEMA_REJECTED" && error.message.includes('"MegaMenu"') && error.message.includes('"InquiryCTA"') && error.message.includes("Hero, ProductGrid, ContactForm"),
  );
  validateArchitectBlocks({ blocks: ["Hero", "ProductGrid"] }, ["Hero", "ProductGrid", "ContactForm"]);
  validateArchitectBlocks({ blocks: ["Anything"] }, []);

  // End to end: with a seeded library, an Architect that invents block
  // names is rejected at the delegation boundary and the supervisor's
  // corrective re-delegation — now briefed with the approved list —
  // lands a strategy built only from approved blocks.
  const registry = new BlockRegistry();
  for (const name of ["Hero", "ProductGrid", "ContactForm"]) {
    const block = registry.register({ name, kind: "section", repository: "payloadcms-payload", commit: "a".repeat(40), path: `src/${name}.tsx`, license: "MIT" });
    registry.transition(block.id, "approved", { reviewerId: "reviewer", licenseVerified: true, testsPassed: true });
  }
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build an exporter website", industry: "industrial", locale: ["en"] });
  const run = store.createRun(project.id);
  const baseStrategy = {
    audience: "Importers",
    businessGoal: "Showcase products and collect inquiries",
    primaryConversion: "Submit an inquiry",
    pageHierarchy: ["Home", "About Us", "Contact"],
    locales: ["en"],
    designDirection: "商务稳重",
    openQuestions: [],
    evidenceRefs: [],
    qaChecks: ["forms"],
    tradeoffs: [],
  };
  const decision = { whyNow: "需要先形成官网策略", expectedObservation: "得到页面和区块计划", stopIf: ["需求目标冲突"], risk: "low" };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_architect", decision), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_site_strategy", { ...baseStrategy, blocks: ["Hero", "MegaMenu", "InquiryCTA"] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("delegate_architect", decision), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_site_strategy", { ...baseStrategy, blocks: ["Hero", "ProductGrid", "ContactForm"] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("request_customer_input", { ...decision, questions: [{ field: "codeAtlasSource", question: "请选择仓库和固定 commit。", reason: "组件检索需要固定来源。" }] }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    registry,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "needs_input");
  assert.deepEqual(run.strategy.pageHierarchy, ["home", "about-us", "contact"]);
  assert.deepEqual(run.strategy.blocks, ["Hero", "ProductGrid", "ContactForm"]);
});

test("Prose typography tokens are rejected with the font-stack form named, then corrected (F-strategy-tokens)", async () => {
  // Unit: the rejection states the required form, not just the field.
  assert.throws(
    () => normalizeDesignTokens({ typography: { heading: "Stable serif or business sans-serif (medium weight)" } }),
    (error) => error.code === "SCHEMA_REJECTED" && error.message.includes("Invalid typography token: heading") && error.message.includes("CSS font-family list") && error.message.includes("Georgia"),
  );
  assert.equal(normalizeDesignTokens({ typography: { heading: "Georgia, 'Noto Serif SC', serif" } }).typography.heading, "Georgia, 'Noto Serif SC', serif");

  // End to end: the exact attempt-2 pattern from the resumed correction
  // cycle — the Architect describes the typeface in prose three times
  // over; with the contract stated, the corrected resubmission (real
  // font stacks) lands and its tokens reach the strategy.
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build an exporter website", industry: "industrial", locale: ["en"] });
  const run = store.createRun(project.id);
  const baseStrategy = {
    audience: "Importers",
    businessGoal: "Showcase products and collect inquiries",
    primaryConversion: "Submit an inquiry",
    pageHierarchy: ["Home", "About Us", "Contact"],
    blocks: ["Hero", "ProductGrid", "ContactForm"],
    locales: ["en"],
    designDirection: "商务稳重",
    openQuestions: [],
    evidenceRefs: [],
    qaChecks: ["forms"],
    tradeoffs: [],
  };
  const decision = { whyNow: "需要先形成官网策略", expectedObservation: "得到页面和区块计划", stopIf: ["需求目标冲突"], risk: "low" };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_architect", decision), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_site_strategy", { ...baseStrategy, designTokens: { color: { primary: "#1f4d3a", surface: "#f7f3e8", text: "#222222" }, typography: { heading: "Stable sans-serif (e.g. Inter / system sans), semibold", body: "Clean readable sans-serif for body copy" } } }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("delegate_architect", decision), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_site_strategy", { ...baseStrategy, designTokens: { color: { primary: "#1f4d3a", surface: "#f7f3e8", text: "#222222" }, typography: { heading: "Georgia, 'Noto Serif SC', serif", body: "Inter, 'Noto Sans SC', system-ui, sans-serif" } } }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("request_customer_input", { ...decision, questions: [{ field: "codeAtlasSource", question: "请选择仓库和固定 commit。", reason: "组件检索需要固定来源。" }] }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "needs_input");
  assert.deepEqual(run.strategy.pageHierarchy, ["home", "about-us", "contact"]);
  assert.equal(run.strategy.designTokens.typography.heading, "Georgia, 'Noto Serif SC', serif");
  assert.equal(run.strategy.designTokens.color.primary, "#1f4d3a");
});

// ---------------------------------------------------------------------------
// F-content-2 regressions (LANFENG pilot back-half re-run, 2026-12-08):
// the F-content fix removed the derails, but ContentCMS still never
// submitted a proposed model — contentByPage arrived as a non-page-map
// against a Type.Unknown schema with no worked example, sessions ended
// in prose after schema inspection, and supervisors re-asked questions
// the approved claim set already answered.
// ---------------------------------------------------------------------------

async function contentPhaseFixture({ claimStatements = ["Approved product fact"] } = {}) {
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build an exporter product website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { pageHierarchy: ["home", "products"], blocks: ["Hero", "ProductGrid"], locales: ["en"], strategy: "content-conversion" };
  run.research = { repository: "payload", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = { sourceManifestHash: "pageplan_hash", routes: [
    { page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", props: { title: "Customer revised heading" }, source: { repository: "payload", commit: "a".repeat(40), path: "Hero.tsx" } }] },
    { page: "products", route: "/products", components: [{ name: "ProductGrid", registryId: "product-grid", source: { repository: "payload", commit: "a".repeat(40), path: "ProductGrid.tsx" } }] },
  ] };
  const design = store.createDesignDraft(run.id);
  const candidate = store.createCandidate(run.id, { designDraftId: design.id, build: { passed: true }, codeArtifact: { designHash: design.designHash } });
  run.payloadSchema = (await import("../src/payload-schema.js")).planPayloadSchema({ projectId: project.id, strategy: run.strategy, locales: ["en"] });
  const evidence = new (await import("../src/evidence.js")).EvidenceStore();
  const claims = [];
  for (const [index, statement] of claimStatements.entries()) {
    const sourceRecord = evidence.registerSource({ projectId: project.id, kind: "client", name: `facts-${index}.md`, content: statement });
    const record = evidence.addRecord({ sourceId: sourceRecord.id, locator: "line:1", quote: statement });
    claims.push(evidence.createClaim({ projectId: project.id, statement, evidenceIds: [record.id], status: "supported" }));
  }
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    evidence,
    undefined,
    null,
    null,
    null,
    null,
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  return { store, project, run, design, candidate, evidence, claims, faux, server };
}

const delegateDecision = { whyNow: "设计和页面计划已冻结", expectedObservation: "得到绑定设计版本的内容模型", stopIf: ["Claim 不足"], risk: "medium" };
const submitDecision = { whyNow: "当前页面已有客户事实", expectedObservation: "内容模型绑定当前设计并可供 Payload 规划", stopIf: ["事实或 Claim 不完整"], risk: "medium" };

test("ContentCMS recovers from a non-page-map submission via per-page submission (F-content-2 regression)", async () => {
  const { store, run, candidate, claims, faux, server } = await contentPhaseFixture();
  const claim = claims[0];
  const pageEntry = (title) => ({ title, heroTitle: title, description: "Approved description", claimRefs: [claim.id] });
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_content_cms", delegateDecision), { stopReason: "toolUse" }),
    // Child session 1 — the re-run pattern: schemas inspected, then a
    // proposed submission whose contentByPage is not a usable page map
    // (an empty object — a non-map value is now rejected even earlier,
    // by the typed tool schema), then the session ends in prose.
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "pages" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_content_model", { status: "proposed", contentByPage: {}, ...submitDecision }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("I described the pages above, that should be enough.")),
    // Corrective re-run: one page per call; the final page completes
    // and validates the assembled model.
    fauxAssistantMessage(fauxToolCall("submit_content_page", { page: "home", ...pageEntry("Home") }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_content_page", { page: "products", ...pageEntry("Products") }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { summary: "ContentModel is proposed for review", whyNow: "内容模型已经结构化", expectedObservation: "客户审核后进入 Payload 规划", stopIf: ["客户未确认"], risk: "medium" }), { stopReason: "toolUse" }),
  ]);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "content", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "content_review_required");
  assert.equal(result.body.contentModel.status, "proposed");
  assert.deepEqual(Object.keys(result.body.contentModel.contentByPage).sort(), ["home", "products"]);
  // The bad full-map submission surfaced as an error tool result, and
  // the completeness retry recorded that nothing had been submitted.
  const badSubmit = store.audit.filter((event) => event.runId === run.id && event.type === "agent.tool.completed" && event.data?.tool === "submit_content_model" && event.data?.isError);
  assert.equal(badSubmit.length, 1);
  const retries = store.audit.filter((event) => event.runId === run.id && event.type === "agent.delegation.retry" && event.data?.role === "ContentCMS");
  assert.equal(retries.length, 1);
  assert.deepEqual(retries[0].data.submittedPages, []);
  assert.deepEqual(retries[0].data.remainingPages, ["home", "products"]);
  assert.equal(store.audit.filter((event) => event.runId === run.id && event.type === "agent.started" && event.data?.role === "ContentCMS").length, 2);
});

test("ContentCMS prose ending after partial per-page progress is recovered with progress kept (F-content-2 regression)", async () => {
  const { store, run, candidate, claims, faux, server } = await contentPhaseFixture();
  const claim = claims[0];
  const pageEntry = (title) => ({ title, heroTitle: title, description: "Approved description", claimRefs: [claim.id] });
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_content_cms", delegateDecision), { stopReason: "toolUse" }),
    // Child session 1 — the dominant re-run pattern: inspect, submit
    // one page, then one long prose turn ends the session.
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "pages" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_content_page", { page: "home", ...pageEntry("Home") }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("The home page is drafted. The products page would cover the product lines in similar fashion.")),
    // Corrective re-run: only the remaining page is needed; the home
    // page submitted by the dead session is still on record.
    fauxAssistantMessage(fauxToolCall("submit_content_page", { page: "products", ...pageEntry("Products") }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { summary: "ContentModel is proposed for review", whyNow: "内容模型已经结构化", expectedObservation: "客户审核后进入 Payload 规划", stopIf: ["客户未确认"], risk: "medium" }), { stopReason: "toolUse" }),
  ]);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "content", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "content_review_required");
  assert.equal(result.body.contentModel.status, "proposed");
  assert.deepEqual(Object.keys(result.body.contentModel.contentByPage).sort(), ["home", "products"]);
  const retries = store.audit.filter((event) => event.runId === run.id && event.type === "agent.delegation.retry" && event.data?.role === "ContentCMS");
  assert.equal(retries.length, 1);
  assert.equal(retries[0].data.inspections, 1);
  assert.deepEqual(retries[0].data.submittedPages, ["home"]);
  assert.deepEqual(retries[0].data.remainingPages, ["products"]);
  assert.equal(store.audit.filter((event) => event.runId === run.id && event.type === "agent.started" && event.data?.role === "ContentCMS").length, 2);
});

test("Supervisor questions already answered by supported Claims are suppressed with citations (F-content-2 regression)", async () => {
  const photosStatement = "Customer confirms: no product or factory photos exist; product images and factory photos are not available and image blocks stay empty";
  const { store, run, candidate, claims, faux, server } = await contentPhaseFixture({ claimStatements: ["Approved product fact", photosStatement] });
  const photosClaim = claims[1];
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_content_cms", delegateDecision), { stopReason: "toolUse" }),
    // Both child sessions end silently after schema inspection, so the
    // delegation fails and the supervisor composes fallback questions
    // from the requirement text — the re-run pattern.
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "pages" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("The schema is clear; I will write the content next.")),
    fauxAssistantMessage(fauxToolCall("inspect_payload_schema", { collection: "products" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("Still drafting.")),
    // Supervisor fallback: one question the claim set already answers
    // (photos), one genuinely new question (warranty).
    fauxAssistantMessage(fauxToolCall("request_customer_input", { ...delegateDecision, questions: [
      { field: "contentAvailable", question: "网站是否有产品图片、工厂照片可供使用？若暂无请注明，网站将把相应位置标注为待补充。", reason: "内容模型需要图片素材信息。" },
      { field: "productFacts", question: "请提供产品的保修政策与售后说明。", reason: "产品页需要售后事实。" },
    ] }), { stopReason: "toolUse" }),
  ]);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "content", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "needs_input");
  // Only the genuinely new question reaches the customer channel.
  assert.equal(result.body.questions.length, 1);
  assert.equal(result.body.questions[0].field, "productFacts");
  // The suppressed question is audited with its answering Claim.
  const suppressed = store.audit.filter((event) => event.runId === run.id && event.type === "agent.question.answered_by_claim");
  assert.equal(suppressed.length, 1);
  assert.equal(suppressed[0].data.claimId, photosClaim.id);
  assert.equal(suppressed[0].data.via, "request_customer_input");
});

test("ContentModel schema, prompt requirements and validator agree (F-content-2 regression)", async () => {
  const runContext = { runId: "run_schema2", agentRunId: "run_schema2:contentcms:1", inputSnapshotId: "snapshot:run_schema2", grant: { level: "L0" } };
  // The page map is typed now: every value is a page entry whose
  // required properties are exactly the validator's required fields
  // plus claimRefs.
  const submitModel = createPiTool({ role: "ContentCMS", name: "submit_content_model", runContext, handler: () => ({}) });
  const pageEntrySchema = submitModel.parameters.properties.contentByPage.additionalProperties;
  assert.ok(pageEntrySchema, "contentByPage must carry a typed page-entry schema");
  assert.deepEqual([...pageEntrySchema.required].sort(), ["claimRefs", ...CONTENT_PAGE_REQUIRED_FIELDS].sort());
  for (const field of CONTENT_PAGE_OPTIONAL_FIELDS) assert.ok(field in pageEntrySchema.properties, `${field} must be a typed optional property`);
  // The per-page tool carries the same entry shape plus the page key.
  const submitPage = createPiTool({ role: "ContentCMS", name: "submit_content_page", runContext, handler: () => ({}) });
  assert.deepEqual([...submitPage.parameters.required].sort(), ["claimRefs", "page", ...CONTENT_PAGE_REQUIRED_FIELDS].sort());
  // The brief's requirements are generated from the same constants the
  // validator enforces.
  const requirements = describeContentModelRequirements(["home"]);
  assert.deepEqual(requirements.pageFields.required, [...CONTENT_PAGE_REQUIRED_FIELDS]);
  assert.deepEqual(requirements.pageFields.optional, [...CONTENT_PAGE_OPTIONAL_FIELDS]);
  assert.match(requirements.notRequired, /never block submission/);
  // Validator behaviour pins the agreement: required-only pages pass,
  // a missing required field is NEEDS_INPUT, CMS-schema fields are not
  // content-model fields, and a non-map error names the expected shape.
  const context = {
    strategy: { pageHierarchy: ["home"] },
    designDraft: { id: "design_1", designHash: "a".repeat(64), pageTree: [{ page: "home", components: [] }] },
    pagePlan: { routes: [{ page: "home" }] },
    allowedClaimRefs: ["claim_1"],
  };
  const minimal = validateContentModel({ home: { title: "Home", heroTitle: "Hero", claimRefs: ["claim_1"] } }, context);
  assert.equal(minimal.home.title, "Home");
  assert.throws(() => validateContentModel({ home: { title: "Home", claimRefs: ["claim_1"] } }, context), (error) => error.code === "NEEDS_INPUT");
  assert.throws(() => validateContentModel("not a map", context), (error) => error.code === "SCHEMA_REJECTED" && /page map/.test(error.message) && /submit_content_page/.test(error.message));
  assert.throws(() => validateContentModel({ home: { title: "Home", heroTitle: "Hero", claimRefs: ["claim_1"], seo: { metaTitle: "x" } } }, context), (error) => error.code === "SCHEMA_REJECTED");
  // The claim partition is deterministic: answered questions cite the
  // claim, new questions stay open.
  const { open, answered } = partitionAnsweredQuestions([
    { field: "contentAvailable", question: "是否有产品照片可供使用？" },
    { field: "productFacts", question: "请提供产品的保修政策。" },
  ], [{ claimId: "claim_photos", statement: "Customer confirms: no product or factory photos exist" }]);
  assert.equal(open.length, 1);
  assert.equal(open[0].field, "productFacts");
  assert.equal(answered.length, 1);
  assert.equal(answered[0].claimId, "claim_photos");
  // Close-out dedup regression: the productProof question asked in
  // Chinese whether the specifications may be published as public
  // parameters restates the English provenance claim in substance;
  // the bilingual topic match must catch it across the language
  // boundary (it survived in the pilot and cost a decisions round).
  const crossLingual = partitionAnsweredQuestions([
    { field: "productProof", question: "产品规格参数是否可以作为公开参数对外发布？" },
  ], [{ claimId: "claim_spec_provenance", statement: "Product parameters are the manufacturer's own specifications and may be published as public parameters." }]);
  assert.equal(crossLingual.open.length, 0);
  assert.equal(crossLingual.answered.length, 1);
  assert.equal(crossLingual.answered[0].claimId, "claim_spec_provenance");
  assert.ok(crossLingual.answered[0].topics.includes("spec-provenance"));
});

test("ContentModel rejects editorial/provenance framing in buyer-facing fields only (visual-fix review finding 5)", () => {
  const context = {
    strategy: { pageHierarchy: ["home"] },
    designDraft: { id: "design_1", designHash: "a".repeat(64), pageTree: [{ page: "home", components: [{ name: "Content", instanceId: "home:content:0" }] }] },
    pagePlan: { routes: [{ page: "home" }] },
    allowedClaimRefs: ["claim_1"],
  };
  const base = { title: "Home", heroTitle: "Outdoor gear for importers", claimRefs: ["claim_1"] };
  // The exact shipped sentence class: provenance framing in the hero description.
  assert.throws(
    () => validateContentModel({ home: { ...base, description: "These parameters are the manufacturer's own specifications, shown for each product line." } }, context),
    (error) => error.code === "SCHEMA_REJECTED" && /editorial framing/.test(error.message) && /spec-provenance/.test(error.message),
  );
  // The SEO-field variant of the same framing.
  assert.throws(
    () => validateContentModel({ home: { ...base, metaDescription: "Manufacturer-stated specifications for folding chairs and tables." } }, context),
    (error) => error.code === "SCHEMA_REJECTED" && /spec-provenance-stated/.test(error.message),
  );
  // Production notes are internal too: no placeholders / to-be-supplied in the hero.
  assert.throws(
    () => validateContentModel({ home: { ...base, heroTitle: "Product photos to be supplied soon" } }, context),
    (error) => error.code === "SCHEMA_REJECTED" && /production-note/.test(error.message),
  );
  // The same provenance sentence inside a specifications BLOCK is its
  // legitimate context and is not screened.
  const withBlock = validateContentModel({ home: { ...base, blocks: { "home:content:0": { description: "All parameters are the manufacturer's own specifications, as supplied with the products." } } } }, context);
  assert.equal(withBlock.home.blocks["home:content:0"].description.includes("manufacturer's own specifications"), true);
  // Plain factual buyer copy passes, and the brief states the same rules.
  assert.equal(validateContentModel({ home: { ...base, description: "Folding camping chairs with an aviation aluminum frame and a 150 kg load capacity." } }, context).home.description.includes("150 kg"), true);
  assert.equal(findEditorialFraming("Send an inquiry"), null);
  assert.match(describeContentModelRequirements(["home"]).copyRules, /buyer-facing fields/i);
});

test("Review brief carries recorded customer decisions as brief amendments (visual-fix leg blocker)", () => {
  const run = { inputSnapshot: { goal: "Build the site", locale: ["en", "zh-CN"] } };
  const amendments = [{ amendmentId: "source_decisions", sourceName: "decisions11.md", recordedAt: "2026-12-09T00:00:00.000Z", claims: [{ claimId: "claim_locale", statement: "This delivery is English-only.", evidence: [{ quote: "本次交付为纯英文版", locator: "document:decisions11.md" }] }] }];
  const brief = JSON.parse(promptForReview(run, { candidateId: "candidate_1", candidateHash: "h", qualityReportHash: "q", sourceId: "candidate:candidate_1", briefAmendments: amendments }));
  assert.deepEqual(brief.briefAmendments, amendments);
  assert.match(brief.amendmentsRule, /ONE current brief/);
  assert.match(brief.amendmentsRule, /never waive the evidence red lines/);
  const bare = JSON.parse(promptForReview(run, { candidateId: "candidate_1" }));
  assert.deepEqual(bare.briefAmendments, [], "no recorded decisions means an empty digest, not an invented one");
});

test("Coding accepts the run-root workspace the generate endpoint records for a first candidate (LANFENG rerun2 regression)", async (t) => {
  const worktreeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sitepilot-coding-runroot-"));
  t.after(() => fs.rm(worktreeRoot, { recursive: true, force: true }));
  const store = new SitePilotStore();
  const project = store.createProject({ goal: "Build a reviewed product website", locale: ["en"] });
  const run = store.createRun(project.id);
  run.strategy = { strategy: "content-conversion", pageHierarchy: ["home"], blocks: ["Hero"], locales: ["en"] };
  run.research = { repository: "approved/repo", commit: "a".repeat(40), componentPlan: { decisions: [] }, evidence: [] };
  run.pagePlan = {
    sourceManifestHash: "page-plan-hash",
    routes: [{ page: "home", route: "/", components: [{ name: "Hero", registryId: "hero", source: { repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" } }] }],
  };
  const design = store.createDesignDraft(run.id);
  // The real generate endpoint resolves the workspace through
  // generationWorkspace() BEFORE the first candidate exists, which is
  // the run root itself (no design subdir). The candidate records that
  // path; source inspection must accept it.
  const workspace = path.join(worktreeRoot, run.id);
  const sourcePath = "src/app/home.tsx";
  const sourceContent = "export default function Page() { return <main data-sitepilot-page=\"home\">Existing page</main>; }\n";
  const manifestPath = "src/generated/sitepilot-manifest.json";
  const manifestRoutes = [{ page: "home", route: "/", file: sourcePath }];
  const manifest = { routes: manifestRoutes, sourceManifestHash: hash(manifestRoutes), design: { designHash: design.designHash } };
  await fs.mkdir(path.dirname(path.join(workspace, sourcePath)), { recursive: true });
  await fs.mkdir(path.dirname(path.join(workspace, manifestPath)), { recursive: true });
  await fs.writeFile(path.join(workspace, sourcePath), sourceContent);
  await fs.writeFile(path.join(workspace, manifestPath), `${JSON.stringify(manifest)}\n`);
  const sourceManifest = [
    { path: sourcePath, size: Buffer.byteLength(sourceContent), sha256: crypto.createHash("sha256").update(sourceContent).digest("hex") },
    { path: manifestPath, size: Buffer.byteLength(`${JSON.stringify(manifest)}\n`), sha256: crypto.createHash("sha256").update(`${JSON.stringify(manifest)}\n`).digest("hex") },
  ].sort((left, right) => left.path.localeCompare(right.path));
  const expectedHead = hash(sourceManifest);
  const candidate = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { workspace, files: [sourcePath, manifestPath], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash },
    sourceRefs: [{ evidenceId: "evidence_hero", repository: "approved/repo", commit: "a".repeat(40), path: "src/Hero.tsx" }],
  });
  const contentModel = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    pagePlanHash: run.pagePlan.sourceManifestHash,
    contentByPage: { home: { title: "Home", heroTitle: "Approved product", claimRefs: ["claim_1"] } },
    status: "proposed",
  };
  contentModel.contentHash = hash({
    candidateId: contentModel.candidateId,
    candidateHash: contentModel.candidateHash,
    designDraftId: contentModel.designDraftId,
    designHash: contentModel.designHash,
    pagePlanHash: contentModel.pagePlanHash,
    contentByPage: contentModel.contentByPage,
  });
  candidate.contentModel = contentModel;
  run.contentModel = contentModel;
  candidate.contentApproval = {
    candidateId: candidate.id,
    candidateHash: candidate.candidateHash,
    designDraftId: design.id,
    designHash: design.designHash,
    contentHash: contentModel.contentHash,
    approvedBy: "reviewer",
    approvedAt: new Date().toISOString(),
  };
  const faux = fauxProvider({ models: [{ id: "test-model" }] });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("delegate_coding", { whyNow: "The customer approved page content", expectedObservation: "A bounded code plan", stopIf: ["The candidate source changed"], risk: "medium" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("inspect_source_package", { sourceId: `candidate:${candidate.id}`, paths: [sourcePath] }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("submit_code_patch_plan", {
      whyNow: "The current page needs component adaptation",
      expectedObservation: "Reviewer can inspect the exact intended file changes",
      stopIf: ["The candidate hash no longer matches"],
      risk: "medium",
      status: "proposed",
      candidateId: candidate.id,
      candidateHash: candidate.candidateHash,
      designDraftId: design.id,
      designHash: design.designHash,
      pagePlanHash: run.pagePlan.sourceManifestHash,
      contentHash: contentModel.contentHash,
      expectedHead,
      files: [{ path: sourcePath, operation: "modify", summary: "Adapt the hero layout to the approved direction", sourceRefs: ["evidence_hero"], diff: `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -1,1 +1,1 @@\n-${sourceContent.slice(0, -1)}\n+export default function Page() { return <main data-sitepilot-page="home">Updated page</main>; }\n` }],
      expectedTests: ["npm test"],
      risks: ["Visual regression must be checked in preview"],
    }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxToolCall("complete_plan", { whyNow: "The code plan is structured", expectedObservation: "The reviewer sees the proposed change", stopIf: ["Reviewer rejects the plan"], risk: "medium", summary: "CodePatch is ready for review" }), { stopReason: "toolUse" }),
  ]);
  const server = createServer(
    store,
    { apiToken, reviewerToken, reviewerId: "reviewer" },
    undefined,
    undefined,
    null,
    null,
    null,
    { worktreeRoot },
    undefined,
    null,
    null,
    (config) => ({ endpoint: config.baseUrl, modelVersion: config.model, apiMode: config.apiMode, testConnection: async () => ({}) }),
    () => ({ model: faux.getModel(), streamFn: (model, context, options) => models.streamSimple(model, context, options) }),
  );
  assert.equal((await request(server, "POST", "/model/config", apiToken, { baseUrl: "https://model.example/v1", model: "test-model", apiMode: "chat_completions", apiKey: "test-secret" })).status, 200);
  const result = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "coding", candidateId: candidate.id });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, "code_review_required");
  assert.equal(result.body.codePatch.status, "proposed");
  assert.equal(result.body.codePatch.files[0].path, sourcePath);
  // A workspace outside the run's own tree is still denied.
  const outsider = store.createCandidate(run.id, {
    designDraftId: design.id,
    build: { passed: true },
    codeArtifact: { workspace: path.join(worktreeRoot, "someone-else"), files: [sourcePath], head: "local-uncommitted", designDraftId: design.id, designHash: design.designHash },
    sourceRefs: [],
  });
  const outsiderModel = { ...contentModel, candidateId: outsider.id, candidateHash: outsider.candidateHash };
  outsiderModel.contentHash = hash({
    candidateId: outsiderModel.candidateId,
    candidateHash: outsiderModel.candidateHash,
    designDraftId: outsiderModel.designDraftId,
    designHash: outsiderModel.designHash,
    pagePlanHash: outsiderModel.pagePlanHash,
    contentByPage: outsiderModel.contentByPage,
  });
  outsider.contentModel = outsiderModel;
  outsider.contentApproval = { ...candidate.contentApproval, candidateId: outsider.id, candidateHash: outsider.candidateHash, contentHash: outsiderModel.contentHash };
  const denied = await request(server, "POST", `/runs/${run.id}/agent`, apiToken, { phase: "coding", candidateId: outsider.id });
  assert.equal(denied.status, 422);
  assert.equal(denied.body.code, "POLICY_DENIED");
});

test("Repair finding references: brief carries the index-by-path map and denials name the valid indexes (F-repair-finding-refs)", () => {
  const repairDecision = {
    status: "changes_requested",
    findings: [
      { severity: "high", path: "src/app/(frontend)/products/page.tsx", message: "Publish specs", evidence: "products.md" },
      { severity: "high", path: "src/app/(frontend)/contact/page.tsx", message: "Show receipt", evidence: "route redirects" },
      { severity: "medium", path: "src/app/(frontend)/inquiry/route.ts", message: "Remove name field", evidence: "FIELD_LIMITS" },
      { severity: "medium", path: "src/app/(frontend)/products/page.tsx", message: "Gap labels", evidence: "filler" },
    ],
  };
  const requirements = describeCodePatchRequirements(["src/app/(frontend)/products/page.tsx"], repairDecision);
  assert.deepEqual(requirements.findingReferences.indexByPath, {
    "src/app/(frontend)/products/page.tsx": [0, 3],
    "src/app/(frontend)/contact/page.tsx": [1],
    "src/app/(frontend)/inquiry/route.ts": [2],
  });
  assert.match(requirements.findingReferences.rule, /OWN path/);
  // F-repair-defect-sweep (LANFENG correction round 2): the brief must
  // require sweeping a named defect class across each edited file, so
  // an identical defect elsewhere in the file is not left visible.
  assert.match(requirements.job, /correct every instance of that same defect class in each file you edit/);
  const context = { sourceFiles: ["src/app/(frontend)/products/page.tsx"], sourceRefs: [], repairDecision };
  const diff = "--- a/src/app/(frontend)/products/page.tsx\n+++ b/src/app/(frontend)/products/page.tsx\n@@ -1,1 +1,1 @@\n-old\n+new\n";
  assert.throws(
    () => validateCodePatchFileEntry({ path: "src/app/(frontend)/products/page.tsx", operation: "modify", summary: "fix", sourceRefs: [], findingIndexes: [0, 1], diff }, context),
    /valid here: 0, 3; finding 1 belongs to src\/app\/\(frontend\)\/contact\/page\.tsx/,
  );
  const accepted = validateCodePatchFileEntry({ path: "src/app/(frontend)/products/page.tsx", operation: "modify", summary: "fix", sourceRefs: [], findingIndexes: [0, 3], diff }, context);
  assert.deepEqual(accepted.findingIndexes, [0, 3]);
});

test("Repair entries for paths without findings fail fast at submission (F-repair-finding-refs)", () => {
  const repairDecision = {
    status: "changes_requested",
    findings: [{ severity: "high", path: "src/app/(frontend)/products/page.tsx", message: "Publish specs", evidence: "products.md" }],
  };
  const context = { sourceFiles: ["src/app/(frontend)/page.tsx", "src/app/(frontend)/products/page.tsx"], sourceRefs: [], repairDecision };
  const diff = "--- a/src/app/(frontend)/page.tsx\n+++ b/src/app/(frontend)/page.tsx\n@@ -1,1 +1,1 @@\n-old\n+new\n";
  assert.throws(
    () => validateCodePatchFileEntry({ path: "src/app/(frontend)/page.tsx", operation: "modify", summary: "consistency", sourceRefs: [], findingIndexes: [], diff }, context),
    /not bound to a Review finding: src\/app\/\(frontend\)\/page\.tsx carries no finding/,
  );
});
