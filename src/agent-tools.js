import { Type } from "@earendil-works/pi-ai";
import { assertRoleTool } from "./agent-roles.js";
import { assertTool, PolicyError } from "./core.js";

const textResult = (details, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(details) }],
  details,
  structuredContent: details,
  ...(isError ? { isError: true } : {}),
});

const descriptions = {
  retrieve_codeatlas: "Search only the server-approved CodeAtlas repository at its frozen full commit.",
  submit_site_strategy: "Submit a validated SiteStrategy artifact for this run.",
  submit_component_plan: "Submit component recommendations that cite evidence retrieved during this task.",
  submit_content_model: "Submit proposed page content with valid project Claim references; missing facts must stop the workflow.",
  submit_content_page: "Submit ONE page of the proposed content model (same fields as one page-map entry). The server assembles the page map across calls and validates the complete model when every page in the hierarchy has been submitted.",
  submit_code_patch_plan: "Submit a candidate-bound, reviewable code change plan without writing files or running commands.",
  submit_code_patch_file: "Submit one validated file change for the candidate code patch plan; kept server-side until submit_code_patch_plan finalizes the plan.",
  submit_review_decision: "Submit an independent, candidate-bound review decision from source and QA evidence.",
  delegate_architect: "Ask the Architect child agent to create a strategy artifact.",
  delegate_research: "Ask the Research child agent to inspect the supplied repository and commit.",
  delegate_content_cms: "Ask the ContentCMS child agent to validate a bounded content model for the current design.",
  delegate_coding: "Ask the Coding child agent to submit a candidate-bound, read-only code patch plan.",
  delegate_qa: "Ask the QA child agent to run read-only checks for the current candidate preview.",
  delegate_review: "Ask the independent Review child agent to inspect the current candidate and QA evidence.",
  request_customer_input: "Pause the run and return up to three questions that need customer input.",
  complete_plan: "Finish the current planning stage after required artifacts are available.",
  inspect_payload_schema: "Read the schema of a collection in the run's approved Payload schema, without changing CMS data. Read-only; collections outside the approved schema are denied, and a denial is not a stop condition.",
  create_payload_draft: "Create bounded draft-only content in the isolated Payload sandbox.",
  inspect_source_package: "Inspect a registered quarantined source package without executing it.",
  apply_code_patch: "Apply a reviewed patch only within the granted project worktree.",
  run_build_and_tests: "Run only pre-approved build and test commands in the isolated sandbox.",
  run_quality_checks: "Run read-only quality checks against the exact candidate revision.",
};
const SAFE_TOOL_NAMES = new Set([
  "retrieve_codeatlas",
  "inspect_payload_schema",
  "submit_site_strategy",
  "submit_component_plan",
  "submit_content_model",
  "submit_content_page",
  "submit_code_patch_plan",
  "submit_code_patch_file",
  "submit_review_decision",
  "inspect_source_package",
  "delegate_coding",
  "delegate_qa",
  "delegate_review",
  "delegate_architect",
  "delegate_research",
  "request_customer_input",
  "complete_plan",
]);

// The customer-question field allowlists are the single source of truth
// shared by the tool schemas below and the supervisor handlers that
// validate submitted questions (agent-supervisor.js imports these).
// Before this, the schemas declared `field` as a free string while the
// handlers enforced an undocumented allowlist, so models repeatedly
// submitted plausible-but-unsupported fields and every call was
// SCHEMA_REJECTED (LANFENG pilot finding F-content).
export const CUSTOMER_QUESTION_FIELDS = Object.freeze(["audience", "primaryConversion", "brandConstraints", "contentAvailable", "locale", "codeAtlasSource", "productFacts", "brandName", "productProof", "seoDetails"]);
export const STRATEGY_QUESTION_FIELDS = Object.freeze(["audience", "primaryConversion", "brandConstraints", "contentAvailable", "locale"]);

const questionObject = (fields) => Type.Object({
  field: Type.Union(fields.map((field) => Type.Literal(field))),
  question: Type.String({ minLength: 1, maxLength: 240 }),
  reason: Type.Optional(Type.String({ maxLength: 300 })),
});

const decisionFields = () => ({
  whyNow: Type.String({ minLength: 8, maxLength: 300 }),
  expectedObservation: Type.String({ minLength: 8, maxLength: 300 }),
  stopIf: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 5 }),
  risk: Type.Union([Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")]),
});

// One page entry of a ContentModel page map. Field set and the
// required/optional split are the schema-level mirror of
// validateContentModel (agent-supervisor.js): title and heroTitle are
// required, description/cta/metaTitle/metaDescription are optional,
// claimRefs must cite approved Claims, and blocks optionally overrides
// DesignDraft copy per block instanceId ({title, description} only).
const contentPageFields = () => ({
  title: Type.String({ minLength: 1, maxLength: 2000 }),
  heroTitle: Type.String({ minLength: 1, maxLength: 2000 }),
  description: Type.Optional(Type.String({ maxLength: 2000 })),
  cta: Type.Optional(Type.String({ maxLength: 2000 })),
  metaTitle: Type.Optional(Type.String({ maxLength: 2000 })),
  metaDescription: Type.Optional(Type.String({ maxLength: 2000 })),
  claimRefs: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 10 }),
  blocks: Type.Optional(Type.Object({}, {
    additionalProperties: Type.Object({
      title: Type.Optional(Type.String({ maxLength: 2000 })),
      description: Type.Optional(Type.String({ maxLength: 2000 })),
    }),
  })),
});
const contentPageSchema = () => Type.Object(contentPageFields());

const schemas = {
  retrieve_codeatlas: Type.Object({
    ...decisionFields(),
    query: Type.String({ minLength: 1, maxLength: 500 }),
    repository: Type.String({ minLength: 1, maxLength: 200 }),
    expectedCommit: Type.String({ minLength: 40, maxLength: 40 }),
    topK: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
  }),
  submit_site_strategy: Type.Object({
    audience: Type.String({ minLength: 1, maxLength: 300 }),
    businessGoal: Type.String({ minLength: 1, maxLength: 500 }),
    primaryConversion: Type.String({ minLength: 1, maxLength: 200 }),
    pageHierarchy: Type.Array(Type.String({ minLength: 1, maxLength: 64, description: "The customer's page name verbatim from the brief (a display name; spaces, punctuation and non-Latin text are allowed, e.g. \"About Us\", \"Factory & Quality\"). Do not slugify it yourself: the server deterministically converts each name to its route slug (lowercase, runs of non-alphanumerics become one hyphen) and records the name-to-slug mapping on the strategy." }), { minItems: 1, maxItems: 12, description: "The site's pages in the brief's order, named with the customer's own page names." }),
    blocks: Type.Array(Type.String({ minLength: 1, maxLength: 64, description: "Component block name from the approved component library list given in the brief (blockContract). Do not invent block or section names: the page plan can compose only approved library blocks, and any other name is rejected with the approved list repeated in the error." }), { minItems: 1, maxItems: 20 }),
    locales: Type.Array(Type.String({ minLength: 2, maxLength: 16 }), { minItems: 1, maxItems: 8 }),
    designDirection: Type.String({ minLength: 1, maxLength: 600 }),
    siteName: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: "The site's brand name / text wordmark exactly as the brief states it (e.g. \"LANFENG OUTDOORS\"): plain text, no markup. The generator renders it as the wordmark in the generated site's shared header and footer. Omit only when the brief states no brand name." })),
    designTokens: Type.Optional(Type.Object({
      color: Type.Optional(Type.Object({
        primary: Type.Optional(Type.String({ minLength: 1, maxLength: 32 })),
        surface: Type.Optional(Type.String({ minLength: 1, maxLength: 32 })),
        text: Type.Optional(Type.String({ minLength: 1, maxLength: 32 })),
      })),
      spacing: Type.Optional(Type.Object({
        unit: Type.Optional(Type.Number({ minimum: 1, maximum: 32 })),
        section: Type.Optional(Type.Number({ minimum: 1, maximum: 240 })),
      })),
      typography: Type.Optional(Type.Object({
        body: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "A CSS font-family list, not a prose description: only letters, digits, spaces, commas, quotes, hyphens and underscores — e.g. \"Inter, 'Noto Sans SC', system-ui, sans-serif\"." })),
        heading: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "A CSS font-family list, not a prose description: only letters, digits, spaces, commas, quotes, hyphens and underscores — e.g. \"Georgia, 'Noto Serif SC', serif\"." })),
      })),
    })),
    openQuestions: Type.Array(questionObject(STRATEGY_QUESTION_FIELDS), { maxItems: 3 }),
    evidenceRefs: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 30 }),
    qaChecks: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { minItems: 1, maxItems: 12 }),
    tradeoffs: Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 8 }),
  }),
  submit_component_plan: Type.Object({
    summary: Type.String({ minLength: 1, maxLength: 1000 }),
    decisions: Type.Array(Type.Object({
      component: Type.String({ minLength: 1, maxLength: 64 }),
      recommendation: Type.String({ minLength: 1, maxLength: 32 }),
      evidenceIds: Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 10 }),
      reason: Type.String({ minLength: 1, maxLength: 500 }),
    }), { maxItems: 20 }),
  }),
  delegate_architect: Type.Object(decisionFields()),
  delegate_research: Type.Object({
    ...decisionFields(),
    repository: Type.String({ minLength: 1, maxLength: 200 }),
    expectedCommit: Type.String({ minLength: 40, maxLength: 40 }),
  }),
  delegate_content_cms: Type.Object(decisionFields()),
  delegate_coding: Type.Object(decisionFields()),
  delegate_qa: Type.Object(decisionFields()),
  delegate_review: Type.Object(decisionFields()),
  request_customer_input: Type.Object({
    ...decisionFields(),
    questions: Type.Array(questionObject(CUSTOMER_QUESTION_FIELDS), { minItems: 1, maxItems: 3 }),
  }),
  submit_content_model: Type.Object({
    ...decisionFields(),
    status: Type.Union([Type.Literal("proposed"), Type.Literal("needs_input")]),
    // Typed page map (LANFENG pilot finding F-content-2): contentByPage
    // used to be Type.Unknown and the prompt showed no example of the
    // shape, so the largest structured call in the pipeline had the
    // least structural guidance and models submitted non-page-maps.
    // The map's values are typed page entries; the required/optional
    // split mirrors validateContentModel in agent-supervisor.js.
    contentByPage: Type.Optional(Type.Object({}, { additionalProperties: contentPageSchema() })),
    questions: Type.Optional(Type.Array(questionObject(CUSTOMER_QUESTION_FIELDS), { maxItems: 3 })),
  }),
  submit_content_page: Type.Object({
    page: Type.String({ minLength: 1, maxLength: 64 }),
    ...contentPageFields(),
  }),
  submit_code_patch_plan: Type.Object({
    ...decisionFields(),
    status: Type.Union([Type.Literal("proposed"), Type.Literal("needs_input")]),
    candidateId: Type.String({ minLength: 1, maxLength: 200 }),
    candidateHash: Type.String({ minLength: 64, maxLength: 64 }),
    designDraftId: Type.String({ minLength: 1, maxLength: 200 }),
    designHash: Type.String({ minLength: 64, maxLength: 64 }),
    pagePlanHash: Type.String({ minLength: 1, maxLength: 200 }),
    contentHash: Type.Union([Type.String({ minLength: 64, maxLength: 64 }), Type.Null()]),
    expectedHead: Type.String({ minLength: 1, maxLength: 200 }),
    reviewDecisionHash: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
    files: Type.Optional(Type.Array(Type.Object({
      path: Type.String({ minLength: 1, maxLength: 240 }),
      // Only "modify": validateCodePatchPlan has always rejected create
      // and delete ("CodePatch may only propose modifications to
      // existing candidate files"), but the schema advertised all three
      // — the same schema/handler mismatch family as finding F-content
      // (LANFENG pilot finding F-coding). The schema now states exactly
      // what the handler accepts.
      operation: Type.Literal("modify"),
      summary: Type.String({ minLength: 1, maxLength: 500 }),
      sourceRefs: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 10 }),
      findingIndexes: Type.Optional(Type.Array(Type.Integer({ minimum: 0, maximum: 11 }), { maxItems: 12 })),
      diff: Type.String({ minLength: 1, maxLength: 65536 }),
    }), { minItems: 1, maxItems: 20 })),
    expectedTests: Type.Array(Type.String({ minLength: 1, maxLength: 240 }), { minItems: 1, maxItems: 12 }),
    risks: Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 8 }),
    questions: Type.Optional(Type.Array(Type.Object({
      field: Type.String({ minLength: 1, maxLength: 64 }),
      question: Type.String({ minLength: 1, maxLength: 240 }),
      reason: Type.Optional(Type.String({ maxLength: 300 })),
    }), { maxItems: 3 })),
  }),
  // One file entry of a CodePatch plan, submitted on its own
  // (LANFENG pilot finding F-coding-2): the field shape mirrors the
  // files[] entry of submit_code_patch_plan exactly, and the handler
  // validates it with the same validateCodePatchFileEntry the plan
  // validator uses.
  submit_code_patch_file: Type.Object({
    path: Type.String({ minLength: 1, maxLength: 240 }),
    operation: Type.Literal("modify"),
    summary: Type.String({ minLength: 1, maxLength: 500 }),
    sourceRefs: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 10 }),
    findingIndexes: Type.Optional(Type.Array(Type.Integer({ minimum: 0, maximum: 11 }), { maxItems: 12 })),
    diff: Type.String({ minLength: 1, maxLength: 65536 }),
  }),
  submit_review_decision: Type.Object({
    ...decisionFields(),
    status: Type.Union([Type.Literal("approved"), Type.Literal("changes_requested"), Type.Literal("needs_input")]),
    candidateId: Type.String({ minLength: 1, maxLength: 200 }),
    candidateHash: Type.String({ minLength: 64, maxLength: 64 }),
    qualityReportHash: Type.String({ minLength: 1, maxLength: 200 }),
    summary: Type.String({ minLength: 8, maxLength: 1000 }),
    findings: Type.Array(Type.Object({
      severity: Type.Union([Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")]),
      path: Type.Optional(Type.String({ minLength: 1, maxLength: 240 })),
      message: Type.String({ minLength: 1, maxLength: 500 }),
      evidence: Type.Optional(Type.String({ maxLength: 500 })),
    }), { maxItems: 12 }),
    questions: Type.Optional(Type.Array(Type.Object({
      field: Type.String({ minLength: 1, maxLength: 64 }),
      question: Type.String({ minLength: 1, maxLength: 240 }),
      reason: Type.Optional(Type.String({ maxLength: 300 })),
    }), { maxItems: 3 })),
  }),
  complete_plan: Type.Object({
    ...decisionFields(),
    summary: Type.String({ minLength: 1, maxLength: 1000 }),
  }),
  inspect_payload_schema: Type.Object({
    collection: Type.String({ minLength: 1, maxLength: 64 }),
  }),
  create_payload_draft: Type.Object({
    operations: Type.Array(Type.Unknown(), { maxItems: 30 }),
    idempotencyKey: Type.String({ minLength: 8, maxLength: 200 }),
  }),
  inspect_source_package: Type.Object({
    sourceId: Type.String({ minLength: 1, maxLength: 200 }),
    paths: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 240 }), { minItems: 1, maxItems: 5 })),
  }),
  apply_code_patch: Type.Object({
    files: Type.Array(Type.Unknown(), { maxItems: 20 }),
  }),
  run_build_and_tests: Type.Object({}),
  run_quality_checks: Type.Object({
    candidateId: Type.String({ minLength: 1, maxLength: 200 }),
    candidateHash: Type.String({ minLength: 1, maxLength: 200 }),
  }),
};

export function createPiTool({ role, name, runContext, toolRuntime, handler } = {}) {
  assertRoleTool(role, name);
  assertTool(name, runContext?.grant?.level || "L0", runContext?.grant || {});
  if (!runContext?.runId || !runContext?.agentRunId || !runContext?.inputSnapshotId) {
    throw new PolicyError("Agent tool context is incomplete", "INVALID_INPUT");
  }
  if (typeof handler !== "function" && !toolRuntime) throw new PolicyError("Agent tool handler is required", "CONFIG_REQUIRED");
  const schema = schemas[name];
  if (!schema) throw new PolicyError(`No schema registered for ${name}`, "CONFIG_REQUIRED");
  return {
    name,
    label: `SitePilot ${name}`,
    description: descriptions[name],
    parameters: schema,
    replay: SAFE_TOOL_NAMES.has(name) ? "safe" : "never",
    executionMode: "sequential",
    async execute(toolCallId, params) {
      if (handler && toolRuntime) toolRuntime.handlers.set(name, handler);
      const execute = toolRuntime ? ((input) => toolRuntime.execute({
        tool: name,
        runId: runContext.runId,
        agentRunId: runContext.agentRunId,
        inputSnapshotId: runContext.inputSnapshotId,
        idempotencyKey: `${runContext.agentRunId}:${name}:${toolCallId}`,
        requestedScope: runContext.requestedScope || {},
        input,
        // delegate_* tools run an entire child agent session (multiple
        // model calls plus tool use); the 120s default tool timeout
        // kills them mid-session (LANFENG pilot: delegate_content_cms
        // timed out at exactly 120s on every attempt once the claim
        // set grew). Give delegations the runtime's 15-minute ceiling;
        // ordinary tools keep the default.
        timeoutMs: name.startsWith("delegate_") ? 900_000 : undefined,
        replay: SAFE_TOOL_NAMES.has(name) ? "safe" : "unsafe",
      })) : handler;
      try {
        const result = await execute(params);
        return { ...textResult(result?.output ?? result), ...(result?.terminate === true || result?.output?.terminate === true ? { terminate: true } : {}) };
      } catch (error) {
        return textResult({ code: error.code || "TOOL_FAILED", message: error.message || "Tool failed" }, true);
      }
    },
  };
}

export function createRoleTools({ role, tools = {}, runContext, toolRuntime } = {}) {
  return Object.entries(tools).map(([name, handler]) => createPiTool({ role, name, runContext, toolRuntime, handler }));
}
