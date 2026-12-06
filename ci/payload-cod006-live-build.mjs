#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";

import lock from "../sources/payload-website.lock.json" with { type: "json" };
import { BlockRegistry } from "../src/registry.js";
import { SitePilotStore, WorktreePolicy } from "../src/core.js";
import { EvidenceStore } from "../src/evidence.js";
import { GrantStore } from "../src/grants.js";
import { materializePagePlan } from "../src/code-generator.js";
import { validateGeneratedCandidate } from "../src/local-build.js";
import { bindGeneratedCandidateToPayloadWorktree } from "../src/payload-binding.js";
import { PayloadBuildPipeline } from "../src/payload-build.js";
import { createServer } from "../src/server.js";

const resultPath = path.resolve(process.cwd(), "ci-results/cod006-live-build.json");
const assertions = [];
const cleanup = [];
const context = {
  stage: "configuration",
  apiBaseUrl: null,
  projectId: null,
  runId: null,
  candidateAId: null,
  candidateBId: null,
  previewSessionId: null,
  previewBaseUrl: null,
  buildFailure: null,
};
let server;
let serverStarted = false;
let errorDetails = null;
let activeAuth = null;
let activeStore = null;

class StageFailure extends Error {
  constructor(message) {
    super(message);
    this.name = "StageFailure";
    this.assertionRecorded = true;
  }
}

function printable(value) {
  try { return JSON.stringify(value); }
  catch { return String(value); }
}

function record(name, passed, observed) {
  const result = { name, passed: Boolean(passed), observed };
  assertions.push(result);
  console.log(`[${result.passed ? "PASS" : "FAIL"}] ${name}: ${printable(observed)}`);
  return result;
}

function expect(name, passed, observed) {
  if (!record(name, passed, observed).passed) throw new StageFailure(`${name} failed`);
}

function stage(name) {
  context.stage = name;
  console.log(`\n[COD006] Stage: ${name}`);
}

function tokenFromEnvironment(name, label) {
  const value = process.env[name] ?? `sitepilot-cod006-${label}-${crypto.randomBytes(32).toString("hex")}`;
  if (typeof value !== "string" || value.length < 32) throw new Error(`${name} must contain at least 32 characters`);
  return value;
}

function readConfiguration() {
  const paths = {
    sourceRoot: process.env.SITEPILOT_PAYLOAD_SOURCE_ROOT,
    worktreeRoot: process.env.SITEPILOT_WORKTREE_ROOT,
    image: process.env.SITEPILOT_SANDBOX_IMAGE,
    pnpmStoreRoot: process.env.SITEPILOT_PNPM_STORE_ROOT,
  };
  for (const name of ["sourceRoot", "worktreeRoot", "pnpmStoreRoot"]) {
    const value = paths[name];
    if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error(`${name} must be configured with an absolute path`);
  }
  if (typeof paths.image !== "string" || paths.image.trim().length === 0) throw new Error("image must be configured with a non-empty image reference");
  if (!/@sha256:[a-f0-9]{64}$/i.test(paths.image)) throw new Error("SITEPILOT_SANDBOX_IMAGE must end in @sha256:<64 hex chars>");
  const auth = {
    apiToken: tokenFromEnvironment("SITEPILOT_API_TOKEN", "api"),
    reviewerToken: tokenFromEnvironment("SITEPILOT_REVIEW_TOKEN", "review"),
    l2Token: tokenFromEnvironment("SITEPILOT_L2_TOKEN", "l2"),
    reviewerId: tokenFromEnvironment("SITEPILOT_REVIEWER_ID", "reviewer"),
  };
  if (new Set(Object.values(auth)).size !== Object.values(auth).length) throw new Error("API, reviewer, L2 and reviewer ID values must be distinct");
  const portText = process.env.COD006_PORT ?? "0";
  if (!/^\d+$/.test(portText) || Number(portText) > 65535) throw new Error("COD006_PORT must be an integer from 0 through 65535");
  return { paths, auth, port: Number(portText) };
}

async function requestJson(url, { token, method = "GET", body, longRunning = false } = {}) {
  // A real candidate build runs a sandbox pnpm install plus a full Next.js
  // website build and legitimately takes several minutes before the server
  // sends response headers. Node's fetch (undici) aborts after 5 minutes
  // waiting for headers by default (headersTimeout), and AbortSignal.timeout
  // does NOT override that internal timer: fix #7's 30-minute signal still
  // died in CI run #9 with the same `TypeError: fetch failed`, at the same
  // stage and with the same 15m14s step duration as run #8. Long-running
  // build calls therefore go through node:http, which has no built-in
  // headers timeout; a 30-minute socket guard keeps a hung server from
  // stalling CI forever. This changes no assertion, it only lets a long
  // build return its real verdict.
  if (longRunning) return requestJsonViaHttp(url, { token, method, body });
  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(30 * 60 * 1000),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed;
  try { parsed = text ? JSON.parse(text) : null; }
  catch { parsed = { raw: text.slice(0, 4000) }; }
  return { status: response.status, body: parsed, headers: response.headers };
}

// Same { status, body, headers } shape as requestJson, but over node:http /
// node:https with no headers timeout, for calls whose server legitimately
// takes minutes before responding (candidate Payload builds).
async function requestJsonViaHttp(url, { token, method = "GET", body } = {}) {
  const payload = body === undefined ? null : JSON.stringify(body);
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(url, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(payload === null ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }),
      },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed;
        try { parsed = text ? JSON.parse(text) : null; }
        catch { parsed = { raw: text.slice(0, 4000) }; }
        resolve({ status: response.statusCode, body: parsed, headers: response.headers });
      });
      response.on("error", reject);
    });
    request.setTimeout(30 * 60 * 1000, () => request.destroy(new Error("COD-006 long request timed out after 30 minutes")));
    request.on("error", reject);
    if (payload !== null) request.write(payload);
    request.end();
  });
}

function requireStatus(name, response, status) {
  expect(name, response.status === status, { status: response.status, body: response.body });
}

async function api(pathname, options = {}) {
  const response = await requestJson(new URL(pathname, context.apiBaseUrl), options);
  return response;
}

async function getCandidate(candidateId, apiToken) {
  const response = await api("/candidates", { token: apiToken });
  requireStatus(`GET /candidates for ${candidateId}`, response, 200);
  const candidate = response.body?.candidates?.find((item) => item.id === candidateId);
  expect(`Candidate ${candidateId} is visible through HTTP`, Boolean(candidate), { found: Boolean(candidate), candidateId });
  return candidate;
}

async function getRun(runId, apiToken) {
  const response = await api(`/runs/${encodeURIComponent(runId)}`, { token: apiToken });
  requireStatus(`GET /runs/${runId}`, response, 200);
  return response.body;
}

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function candidatePlan(projectId, runId) {
  const routes = [{
    page: "home",
    route: "/",
    file: "src/app/(frontend)/page.tsx",
    components: [{
      instanceId: "cod006-hero-instance",
      registryId: "cod006-hero",
      name: "Cod006Hero",
      source: {
        repository: lock.repositoryId,
        commit: lock.commit,
        path: "templates/website/src/heros/LowImpact/index.tsx",
      },
      props: { title: "COD006_LIVE_MARKER_A" },
    }],
  }];
  return {
    planVersion: "page-plan-v1",
    differentiationTrace: [],
    projectId,
    runId,
    routes,
    files: routes.map((route) => route.file),
    sourceManifestHash: hash(JSON.stringify(routes)),
    writesAllowed: false,
    requireSourceReview: false,
  };
}

const fixtureSource = `export default function Cod006Hero() {\n  return <section data-fixture-component="Cod006Hero"><h1>COD006_LIVE_MARKER_A</h1></section>;\n}\n`;
const brokenRouteSource = `export default function HomePage() {\n  return (\n    <main data-sitepilot-page="home">\n      <section><h1>COD006_BROKEN_SOURCE</h1>\n    </main>\n  );\n}\n`;

async function materializeCandidate({ store, run, designDraft, worktreeRoot, suffix, broken = false }) {
  const workspace = path.join(worktreeRoot, run.id, `${suffix}-workspace`);
  const sourceWorktree = new WorktreePolicy(workspace);
  const generated = await materializePagePlan({
    plan: run.pagePlan,
    designDraft,
    worktree: sourceWorktree,
    grant: { level: "L2" },
    expectedSourceManifestHash: run.pagePlan.sourceManifestHash,
    sourceResolver: async (source) => {
      if (source.repository !== lock.repositoryId || source.commit !== lock.commit || source.path !== "templates/website/src/heros/LowImpact/index.tsx") {
        throw new Error("COD006 fixture source did not match the frozen page plan");
      }
      return { ...source, content: fixtureSource, license: "MIT" };
    },
  });
  if (broken) await fs.writeFile(path.join(workspace, run.pagePlan.routes[0].file), brokenRouteSource, "utf8");
  const payloadWorktree = await bindGeneratedCandidateToPayloadWorktree({
    sourceRoot: workspace,
    files: generated.files,
    payloadRoot: worktreeRoot,
    payloadWorktree: run.payloadWorktree,
  });
  const validation = await validateGeneratedCandidate({ worktreeRoot: workspace, expectedDesignHash: designDraft.designHash });
  const candidate = store.createCandidate(run.id, {
    designDraftId: designDraft.id,
    codeArtifact: {
      workspace,
      files: generated.files,
      head: "local-uncommitted",
      designDraftId: designDraft.id,
      designHash: designDraft.designHash,
      payloadWorktree,
    },
    build: { ...validation, requiresPayloadBuild: true, mode: "payload-worktree-bound" },
    sourceRefs: run.research?.evidence || [],
  });
  return { candidate, generated, validation, workspace };
}

async function issueGrant({ runId, tool, candidateId, reviewerToken }) {
  const response = await api(`/runs/${encodeURIComponent(runId)}/grants`, {
    method: "POST",
    token: reviewerToken,
    body: {
      tool,
      ...(candidateId ? { candidateId } : {}),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    },
  });
  requireStatus(`Issue ${tool} grant`, response, 201);
  expect(`${tool} grant has an ID`, typeof response.body?.id === "string" && response.body.id.length > 0, { id: response.body?.id, tool });
  return response.body;
}

async function payloadLockHash({ worktreeRoot, payloadWorktree }) {
  const projectRoot = path.resolve(worktreeRoot, payloadWorktree.repositoryPathRef);
  return hash(await fs.readFile(path.join(projectRoot, "pnpm-lock.yaml")));
}

function tailBuildOutputs(value, label = "build") {
  const outputs = [];
  const visit = (node, location, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 6) return;
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${location}[${index}]`, depth + 1));
      return;
    }
    for (const key of ["stdout", "stderr"]) {
      if (typeof node[key] === "string" && node[key].trim()) outputs.push({ location: `${location}.${key}`, text: node[key] });
    }
    for (const [key, child] of Object.entries(node)) visit(child, `${location}.${key}`, depth + 1);
  };
  visit(value, label);
  if (!outputs.length) {
    console.log(`[COD006] No build stdout/stderr was exposed in the ${label} HTTP response or candidate build record.`);
    return;
  }
  for (const output of outputs) {
    console.log(`[COD006] Tail of ${output.location}:`);
    console.log(output.text.split(/\r?\n/).slice(-40).join("\n").slice(-8000));
  }
}

async function run() {
  const config = readConfiguration();
  const { paths, auth, port } = config;
  activeAuth = auth;
  expect("All pipeline roots are absolute and sandbox image is digest pinned", true, {
    sourceRoot: paths.sourceRoot,
    worktreeRoot: paths.worktreeRoot,
    pnpmStoreRoot: paths.pnpmStoreRoot,
    image: paths.image,
  });
  expect("API, reviewer, L2 and reviewer ID credentials are distinct and at least 32 characters", true,
    Object.fromEntries(Object.entries(auth).map(([key, value]) => [key, { length: value.length }])));

  const store = new SitePilotStore();
  activeStore = store;
  const evidence = new EvidenceStore();
  const registry = new BlockRegistry();
  const grants = new GrantStore();
  const payloadBuild = new PayloadBuildPipeline({
    sourceRoot: process.env.SITEPILOT_PAYLOAD_SOURCE_ROOT,
    worktreeRoot: process.env.SITEPILOT_WORKTREE_ROOT,
    image: process.env.SITEPILOT_SANDBOX_IMAGE,
    pnpmStoreRoot: process.env.SITEPILOT_PNPM_STORE_ROOT,
    previewNetwork: process.env.SITEPILOT_PAYLOAD_PREVIEW_NETWORK,
  });
  server = createServer(
    store,
    auth,
    evidence,
    registry,
    null,
    null,
    null,
    { worktreeRoot: paths.worktreeRoot },
    grants,
    payloadBuild,
  );

  stage("server boot");
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  serverStarted = true;
  const address = server.address();
  expect("Live SitePilot server listens on 127.0.0.1", Boolean(address && typeof address === "object" && address.port > 0), address);
  context.apiBaseUrl = `http://127.0.0.1:${address.port}`;

  stage("project creation over HTTP");
  const projectResponse = await api("/projects", {
    method: "POST",
    token: auth.apiToken,
    body: {
      goal: "COD-006 live Payload build acceptance",
      owner: "cod006-ci",
      version: "v1",
      locale: ["en"],
      primaryConversion: "contact",
      budget: { steps: 100, requests: 100, tokens: 100000, elapsedMs: 3600000 },
      forbiddenActions: [],
      industry: "saas",
    },
  });
  requireStatus("POST /projects", projectResponse, 201);
  context.projectId = projectResponse.body?.id;
  expect("Created project has an ID", typeof context.projectId === "string" && context.projectId.length > 0, { projectId: context.projectId });

  stage("run creation over HTTP");
  const runResponse = await api(`/projects/${encodeURIComponent(context.projectId)}/runs`, {
    method: "POST",
    token: auth.apiToken,
    body: {},
  });
  requireStatus("POST /projects/:id/runs", runResponse, 201);
  context.runId = runResponse.body?.id;
  expect("Created run has an ID", typeof context.runId === "string" && context.runId.length > 0, { runId: context.runId });
  const run = store.runs.get(context.runId);
  expect("HTTP-created run is present in the server store", Boolean(run), { found: Boolean(run), runId: context.runId });

  stage("payload worktree preparation over HTTP");
  const prepareGrant = await issueGrant({ runId: context.runId, tool: "prepare_payload_template", reviewerToken: auth.reviewerToken });
  const prepareResponse = await api(`/runs/${encodeURIComponent(context.runId)}/payload-prepare`, {
    method: "POST",
    token: auth.l2Token,
    body: { grantId: prepareGrant.id },
  });
  if (prepareResponse.status !== 201) {
    const observed = { status: prepareResponse.status, body: prepareResponse.body };
    record("POST /runs/:id/payload-prepare returns 201 and prepares the pinned worktree", false, observed);
    errorDetails = { stage: context.stage, ...observed };
    throw new StageFailure(`Payload preparation failed: ${printable(observed)}`);
  }
  record("POST /runs/:id/payload-prepare returns 201 and prepares the pinned worktree", true, {
    status: prepareResponse.status,
    baseCommit: prepareResponse.body?.baseCommit,
    repositoryPathRef: prepareResponse.body?.repositoryPathRef,
  });
  expect("Run has a prepared Payload worktree", Boolean(run.payloadWorktree?.repositoryPathRef), { payloadWorktree: run.payloadWorktree || null });
  expect("Prepared worktree uses the locked Payload commit", run.payloadWorktree?.baseCommit === lock.commit, { baseCommit: run.payloadWorktree?.baseCommit, expectedCommit: lock.commit });

  stage("design draft over HTTP");
  run.pagePlan = candidatePlan(context.projectId, context.runId);
  const draftResponse = await api(`/runs/${encodeURIComponent(context.runId)}/design-drafts`, {
    method: "POST",
    token: auth.apiToken,
    body: {},
  });
  requireStatus("POST /runs/:id/design-drafts", draftResponse, 201);
  const designDraft = draftResponse.body;
  expect("Single design draft is bound to the run", designDraft?.id && run.designDraftId === designDraft.id, {
    designDraftId: designDraft?.id,
    runDesignDraftId: run.designDraftId,
  });

  stage("candidate A materialization");
  const candidateAResult = await materializeCandidate({
    store,
    run,
    designDraft,
    worktreeRoot: paths.worktreeRoot,
    suffix: "a",
  });
  const candidateA = candidateAResult.candidate;
  context.candidateAId = candidateA.id;
  expect("Candidate A passes generated-candidate validation", candidateAResult.validation.passed === true, candidateAResult.validation);
  expect("Candidate A workspace is under the server-owned run root", candidateA.codeArtifact.workspace.startsWith(`${path.resolve(paths.worktreeRoot, run.id)}${path.sep}`), { workspace: candidateA.codeArtifact.workspace });

  stage("candidate A Payload build over HTTP");
  const buildGrantA = await issueGrant({ runId: run.id, tool: "build_payload_candidate", candidateId: candidateA.id, reviewerToken: auth.reviewerToken });
  const buildResponseA = await api(`/candidates/${encodeURIComponent(candidateA.id)}/payload-build`, {
    method: "POST",
    token: auth.l2Token,
    body: { grantId: buildGrantA.id },
    longRunning: true,
  });
  if (buildResponseA.status !== 201) tailBuildOutputs(buildResponseA.body, "candidate A build response");
  requireStatus("POST /candidates/A/payload-build succeeds", buildResponseA, 201);
  expect("Candidate A build response reports passed", buildResponseA.body?.build?.passed === true, buildResponseA.body?.build || buildResponseA.body);

  const candidateAOverHttp = await getCandidate(candidateA.id, auth.apiToken);
  const lockHashA = await payloadLockHash({ worktreeRoot: paths.worktreeRoot, payloadWorktree: candidateA.codeArtifact.payloadWorktree });
  expect("Candidate A buildRecord has a patch ID", Boolean(candidateAOverHttp.buildRecord?.patchId), { patchId: candidateAOverHttp.buildRecord?.patchId || null });
  expect("Candidate A buildRecord commit matches the source lock", candidateAOverHttp.buildRecord?.commit === lock.commit, { commit: candidateAOverHttp.buildRecord?.commit, expectedCommit: lock.commit });
  expect("Candidate A buildRecord lock hash matches its Payload worktree", candidateAOverHttp.buildRecord?.lockHash === lockHashA, { lockHash: candidateAOverHttp.buildRecord?.lockHash, expectedLockHash: lockHashA });
  expect("Candidate A buildRecord is a passed sandbox build", candidateAOverHttp.buildRecord?.buildResult?.passed === true && candidateAOverHttp.buildRecord?.buildResult?.buildState === "sandbox_build_passed", {
    passed: candidateAOverHttp.buildRecord?.buildResult?.passed,
    buildState: candidateAOverHttp.buildRecord?.buildResult?.buildState,
  });
  const runAfterA = await getRun(run.id, auth.apiToken);
  expect("Candidate A becomes the stable preview candidate", runAfterA.stablePreviewCandidateId === candidateA.id, { stablePreviewCandidateId: runAfterA.stablePreviewCandidateId, candidateAId: candidateA.id });

  stage("candidate A live preview socket");
  const previewResponseA = await api(`/candidates/${encodeURIComponent(candidateA.id)}/preview`, { method: "POST", token: auth.apiToken, body: {} });
  requireStatus("POST /candidates/A/preview starts a preview socket", previewResponseA, 201);
  context.previewSessionId = previewResponseA.body?.sessionId;
  context.previewBaseUrl = previewResponseA.body?.baseUrl;
  expect("Candidate A preview returns a local base URL and session ID", typeof context.previewBaseUrl === "string" && typeof context.previewSessionId === "string", {
    baseUrl: context.previewBaseUrl,
    sessionId: context.previewSessionId,
  });
  const htmlResponseA = await fetch(new URL("/", context.previewBaseUrl));
  const htmlBytesA = Buffer.from(await htmlResponseA.arrayBuffer());
  const htmlA = htmlBytesA.toString("utf8");
  expect("Candidate A live preview returns HTTP 200", htmlResponseA.status === 200, { status: htmlResponseA.status });
  expect("Candidate A live preview contains its unique marker", htmlA.includes("COD006_LIVE_MARKER_A"), { containsMarker: htmlA.includes("COD006_LIVE_MARKER_A"), marker: "COD006_LIVE_MARKER_A" });

  stage("candidate B materialization with broken TSX");
  const candidateBResult = await materializeCandidate({
    store,
    run,
    designDraft,
    worktreeRoot: paths.worktreeRoot,
    suffix: "b",
    broken: true,
  });
  const candidateB = candidateBResult.candidate;
  context.candidateBId = candidateB.id;
  expect("Candidate B passes the non-toolchain generated-file validation", candidateBResult.validation.passed === true, candidateBResult.validation);
  expect("Candidate B route contains an intentional TSX syntax error", (await fs.readFile(path.join(candidateBResult.workspace, run.pagePlan.routes[0].file), "utf8")) === brokenRouteSource, {
    syntaxError: "unclosed JSX section in src/app/(frontend)/page.tsx",
    workspace: candidateBResult.workspace,
  });
  const runAfterBMaterialization = await getRun(run.id, auth.apiToken);
  expect("Candidate B is the latest candidate before its build", runAfterBMaterialization.candidateIds?.at(-1) === candidateB.id, {
    latestCandidateId: runAfterBMaterialization.candidateIds?.at(-1),
    candidateBId: candidateB.id,
  });

  stage("candidate B failing Payload build over HTTP");
  const buildGrantB = await issueGrant({ runId: run.id, tool: "build_payload_candidate", candidateId: candidateB.id, reviewerToken: auth.reviewerToken });
  const buildResponseB = await api(`/candidates/${encodeURIComponent(candidateB.id)}/payload-build`, {
    method: "POST",
    token: auth.l2Token,
    body: { grantId: buildGrantB.id },
    longRunning: true,
  });
  if (buildResponseB.status === 201) {
    tailBuildOutputs(buildResponseB.body, "candidate B unexpected success response");
    record("Candidate B Payload build is rejected by the approved Website build toolchain", false, { status: buildResponseB.status, body: buildResponseB.body });
    throw new StageFailure("The intentionally broken candidate B unexpectedly built successfully");
  }
  const candidateBAfterBuild = await getCandidate(candidateB.id, auth.apiToken);
  const runAfterB = await getRun(run.id, auth.apiToken);
  const lockHashB = await payloadLockHash({ worktreeRoot: paths.worktreeRoot, payloadWorktree: candidateB.codeArtifact.payloadWorktree });
  const buildFailure = {
    httpStatus: buildResponseB.status,
    responseCode: buildResponseB.body?.code,
    responseMessage: buildResponseB.body?.message,
    recordedCode: candidateBAfterBuild.buildRecord?.buildResult?.code,
    recordedReason: candidateBAfterBuild.buildRecord?.buildResult?.reason,
  };
  context.buildFailure = buildFailure;
  const approvedWebsiteBuildFailure = buildResponseB.status === 400
    && Number.isInteger(buildResponseB.body?.code)
    && buildResponseB.body.code !== 0
    && typeof candidateBAfterBuild.buildRecord?.buildResult?.reason === "string"
    && /docker run/i.test(candidateBAfterBuild.buildRecord.buildResult.reason)
    && /--filter\s+website\s+build/.test(candidateBAfterBuild.buildRecord.buildResult.reason)
    && candidateBAfterBuild.buildRecord.buildResult.code === buildResponseB.body.code;
  if (!approvedWebsiteBuildFailure) tailBuildOutputs({ response: buildResponseB.body, candidate: candidateBAfterBuild }, "candidate B build failure");
  expect("Candidate B fails in the approved Website build command, not a policy or revision gate", approvedWebsiteBuildFailure, buildFailure);
  expect("Candidate B buildRecord has a patch ID", Boolean(candidateBAfterBuild.buildRecord?.patchId), { patchId: candidateBAfterBuild.buildRecord?.patchId || null });
  expect("Candidate B buildRecord commit matches the source lock", candidateBAfterBuild.buildRecord?.commit === lock.commit, { commit: candidateBAfterBuild.buildRecord?.commit, expectedCommit: lock.commit });
  expect("Candidate B buildRecord lock hash matches its Payload worktree", candidateBAfterBuild.buildRecord?.lockHash === lockHashB, { lockHash: candidateBAfterBuild.buildRecord?.lockHash, expectedLockHash: lockHashB });
  expect("Candidate B buildRecord is failed", candidateBAfterBuild.buildRecord?.buildResult?.passed === false, candidateBAfterBuild.buildRecord?.buildResult || null);
  expect("Candidate A remains the stable preview candidate after B fails", runAfterB.stablePreviewCandidateId === candidateA.id, {
    stablePreviewCandidateId: runAfterB.stablePreviewCandidateId,
    candidateAId: candidateA.id,
    candidateBId: candidateB.id,
  });

  stage("candidate A preview stability after B failure");
  const previewAgainResponse = await api(`/candidates/${encodeURIComponent(candidateA.id)}/preview`, { method: "POST", token: auth.apiToken, body: {} });
  expect("Candidate A can still be previewed after candidate B fails", [200, 201].includes(previewAgainResponse.status), {
    status: previewAgainResponse.status,
    body: previewAgainResponse.body,
  });
  const previewAgain = previewAgainResponse.body;
  const htmlResponseAgain = await fetch(new URL("/", previewAgain.baseUrl));
  const htmlBytesAgain = Buffer.from(await htmlResponseAgain.arrayBuffer());
  expect("Candidate A live preview still returns HTTP 200", htmlResponseAgain.status === 200, { status: htmlResponseAgain.status });
  expect("Candidate A preview HTML is byte-identical after B fails", htmlBytesAgain.equals(htmlBytesA), {
    firstByteLength: htmlBytesA.length,
    secondByteLength: htmlBytesAgain.length,
    firstSha256: hash(htmlBytesA),
    secondSha256: hash(htmlBytesAgain),
  });
}

try {
  await run();
} catch (error) {
  if (!error.assertionRecorded) record(`Stage ${context.stage} completed`, false, { name: error.name, code: error.code ?? null, message: error.message });
  errorDetails ||= { stage: context.stage, name: error.name, code: error.code ?? null, message: error.message };
  console.error(`[COD006] Failed at stage ${context.stage}: ${error.message}`);
} finally {
  if (serverStarted && context.previewSessionId) {
    try {
      const response = await api(`/previews/${encodeURIComponent(context.previewSessionId)}`, { method: "DELETE", token: activeAuth?.apiToken });
      const passed = response.status === 200 && response.body?.closed === true;
      cleanup.push(record("Candidate A preview socket is closed through HTTP", passed, { status: response.status, body: response.body }));
    } catch (error) {
      cleanup.push(record("Candidate A preview socket is closed through HTTP", false, { message: error.message }));
    }
  }
  if (serverStarted) {
    try {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      cleanup.push(record("SitePilot HTTP server is closed", true, { closed: true }));
    } catch (error) {
      cleanup.push(record("SitePilot HTTP server is closed", false, { message: error.message }));
    }
  }
  const passed = assertions.every((item) => item.passed) && cleanup.every((item) => item.passed);
  const summary = {
    schemaVersion: "sitepilot-cod006-live-build-v1",
    status: passed ? "passed" : "failed",
    stoppedAt: context.stage,
    error: errorDetails,
    sourceCommit: lock.commit,
    projectId: context.projectId,
    runId: context.runId,
    candidateAId: context.candidateAId,
    candidateBId: context.candidateBId,
    stablePreviewCandidateId: serverStarted && context.runId ? storeSafeStableId() : null,
    previewBaseUrl: context.previewBaseUrl,
    buildFailure: context.buildFailure,
    assertions,
    cleanup,
    adaptations: [
      "The live API returns raw execFile nonzero exits as HTTP 400 with a numeric code; the expected B failure is accepted only when its recorded reason names the approved pnpm --filter website build command.",
      "The build-failure route stores the process error message but does not expose exec stdout/stderr; output tails are printed whenever an API response or build record contains them.",
      "Candidate creation and pagePlan assignment are in-process, matching the production generation internals; route-backed project/run/design/grant/build/preview operations use HTTP fetch.",
    ],
    generatedAt: new Date().toISOString(),
  };
  function storeSafeStableId() {
    try {
      const runResult = activeStore?.runs?.get(context.runId);
      return runResult?.stablePreviewCandidateId || null;
    } catch { return null; }
  }
  try {
    await fs.mkdir(path.dirname(resultPath), { recursive: true });
    await fs.writeFile(resultPath, `${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    console.error(`[COD006] Could not write ${resultPath}: ${error.message}`);
    record("Summary artifact is written", false, { path: resultPath, message: error.message });
    process.exitCode = 1;
  }
  console.log("\nCOD006 SUMMARY");
  for (const item of [...assertions, ...cleanup]) console.log(`[${item.passed ? "PASS" : "FAIL"}] ${item.name}: ${printable(item.observed)}`);
  console.log(JSON.stringify({ status: summary.status, stoppedAt: summary.stoppedAt, error: summary.error, resultPath }, null, 2));
  if (!passed) process.exitCode = 1;
}
