// Commercial metrics (S6-S8 instrumentation, 2026-12-22).
//
// Honesty rules, same as the rest of SiteAtlas:
// - real events only; no sample => null, never 0 or an estimate.
// - customer and test cohorts are always reported separately; test
//   runs never inflate 无人干预率 / P95 / 单站成本 / 人工时间.
// - 单站成本 / 人工时间 are computed only from explicitly recorded
//   model_cost / human_time events (admin-recorded from real bills /
//   real operator timing). Until such events exist they stay null
//   and the coverage counters say exactly why.
// - a manual intervention only breaks 无人干预 for the first
//   generation when it happens no later than the first publish;
//   later ops work (takedown, renewal confirm, ...) does not
//   retroactively rewrite the first-delivery outcome.
// - model calls are auto-collected as token-only model_cost events
//   for every customer-facing path: generation (origin "generation",
//   dedupeKey generation:<jobId>:<callId>), GEO article drafts
//   (origin "geo_draft") and site-agent chat/import (origin
//   "site_agent"), the latter two scoped by a per-request scopeId
//   (dedupeKey <origin>:<scopeId>:<callId>). Prices are 待定, so no
//   CNY amount
//   is invented from tokens. costCny appears only from a real bill
//   (admin-recorded, or a provider-billed CNY amount); other
//   currencies are stored raw and never converted without a settled
//   rate. Token-only events never enter 单站成本 or its denominator.

import crypto from "node:crypto";

const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
// Strict numeric input: Number(null)/Number("")/Number(false) are 0
// and must not pose as a real zero-cost bill event.
const strictNum = (v) => {
  if (typeof v === "number") return finite(v);
  if (typeof v === "string" && v.trim()) return finite(Number(v));
  return null;
};
const ts = (v) => {
  const n = Date.parse(v || "");
  return Number.isFinite(n) ? n : null;
};

export function percentile(sortedAsc, q) {
  if (!sortedAsc.length) return null;
  const idx = Math.min(sortedAsc.length - 1, Math.ceil(sortedAsc.length * q) - 1);
  return sortedAsc[Math.max(0, idx)];
}

export function cohortOfProject(project, users = []) {
  // Explicit cohort wins; the name regex is only a fallback for
  // legacy projects (a real customer named "Test..." must not be
  // silently excluded once explicitly marked customer).
  if (project?.cohort === "test" || project?.cohort === "customer") return project.cohort;
  const owner = users.find((u) => u.orgId === project?.orgId);
  const hay = [project?.slug, project?.name, project?.materials?.company?.name,
    project?.materials?.company?.contactEmail, owner?.email].filter(Boolean).join(" ");
  return /test|e2e|demo|测试|虚拟|example\.invalid/i.test(hay) ? "test" : "customer";
}

// Validate an admin-recorded metric event. Returns {ok, event} with a
// whitelisted shape (no PII, bounded numbers) or {ok:false, error}.
export const RECORDABLE_METRIC_TYPES = ["model_cost", "human_time", "manual_intervention"];
export function validateMetricEventInput(body = {}) {
  const type = typeof body.type === "string" ? body.type.trim() : "";
  if (!RECORDABLE_METRIC_TYPES.includes(type)) {
    return { ok: false, error: `type 必须是 ${RECORDABLE_METRIC_TYPES.join(" / ")}` };
  }
  const projectId = typeof body.projectId === "string" ? body.projectId.trim().slice(0, 80) : "";
  if (!projectId) return { ok: false, error: "projectId 必填（成本/人工必须归集到站点，P-5）" };
  const event = { type, projectId };
  if (type === "model_cost") {
    const costCny = strictNum(body.costCny);
    if (costCny === null || costCny < 0 || costCny > 100000) {
      return { ok: false, error: "costCny 必须是 0–100000 的真实账单金额（元）" };
    }
    event.costCny = Math.round(costCny * 10000) / 10000;
    const tokens = strictNum(body.tokens);
    if (body.tokens !== undefined && body.tokens !== null) {
      if (tokens === null || tokens < 0 || tokens > 1e9) return { ok: false, error: "tokens 不合法" };
      event.tokens = Math.round(tokens);
    }
    event.source = typeof body.source === "string" && body.source.trim()
      ? body.source.trim().slice(0, 60) : "admin_bill";
    event.origin = "admin";
    // Optional retry dedupe: same idempotencyKey = same bill request
    // replayed, recorded once. Historical events without a key stay
    // independent records (equal amounts can be two real bills).
    if (body.idempotencyKey !== undefined && body.idempotencyKey !== null) {
      const key = typeof body.idempotencyKey === "string"
        ? body.idempotencyKey.trim().slice(0, 120) : "";
      if (!key) return { ok: false, error: "idempotencyKey 不合法" };
      event.idempotencyKey = key;
    }
    // Admin bill covering already-collected generation usage: the
    // covered events stop counting toward cost so the same calls are
    // never billed twice (admin amount is the real bill).
    if (body.relatedUsageEventIds !== undefined && body.relatedUsageEventIds !== null) {
      if (!Array.isArray(body.relatedUsageEventIds)
        || body.relatedUsageEventIds.length > 50
        || body.relatedUsageEventIds.some((v) => typeof v !== "string" || !v.trim())) {
        return { ok: false, error: "relatedUsageEventIds 必须是事件 id 数组（≤50）" };
      }
      event.relatedUsageEventIds = body.relatedUsageEventIds
        .map((v) => v.trim().slice(0, 80));
    }
    if (body.billingRef !== undefined && body.billingRef !== null) {
      const ref = typeof body.billingRef === "string"
        ? body.billingRef.trim().slice(0, 120) : "";
      if (!ref) return { ok: false, error: "billingRef 不合法" };
      event.billingRef = ref;
    }
  }
  if (type === "human_time") {
    const minutes = strictNum(body.minutes);
    if (minutes === null || minutes <= 0 || minutes > 100000) {
      return { ok: false, error: "minutes 必须是 >0 的真实人工分钟数" };
    }
    event.minutes = Math.round(minutes * 10) / 10;
    event.action = typeof body.action === "string" ? body.action.trim().slice(0, 60) : "manual_ops";
  }
  if (type === "manual_intervention") {
    event.action = typeof body.action === "string" && body.action.trim()
      ? body.action.trim().slice(0, 60) : "manual_ops";
  }
  return { ok: true, event };
}

// ---------------------------------------------------------- generation usage
//
// Build a model_cost event from one real provider call's usage.
// Returns null when there is nothing real to record: no usage and
// no billed amount (never a zero-token placeholder), or no
// jobId/callId dedupe identity. Token totals are only the provider's
// explicit total, or input+output when both are known; partial
// usage keeps the known fields without inventing a total.
const usageNum = (v) => {
  const n = strictNum(v);
  return n !== null && n >= 0 && n <= 1e9 ? Math.round(n) : null;
};
export function normalizeProviderUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const inputTokens = usageNum(usage.inputTokens ?? usage.prompt_tokens
    ?? usage.input_tokens);
  const outputTokens = usageNum(usage.outputTokens ?? usage.completion_tokens
    ?? usage.output_tokens);
  const cachedInputTokens = usageNum(usage.cachedInputTokens
    ?? usage.prompt_tokens_details?.cached_tokens
    ?? usage.cache_read_input_tokens);
  let totalTokens = usageNum(usage.totalTokens ?? usage.total_tokens);
  if (totalTokens === null && inputTokens !== null && outputTokens !== null) {
    totalTokens = inputTokens + outputTokens;
  }
  if (inputTokens === null && outputTokens === null
    && cachedInputTokens === null && totalTokens === null) return null;
  return { inputTokens, outputTokens, cachedInputTokens, totalTokens };
}

export const MODEL_USAGE_ORIGINS = ["generation", "geo_draft", "site_agent"];
export const isModelUsageOrigin = (origin) => MODEL_USAGE_ORIGINS.includes(origin);

export function modelCostEventFromUsage({
  origin = "generation", operationKind, projectId, jobId, scopeId, callId,
  providerRequestId, provider, model,
  usage, billedAmount, billedCurrency, at, orgId, cohort,
} = {}) {
  if (!isModelUsageOrigin(origin)) return null;
  const pid = typeof projectId === "string" ? projectId.trim().slice(0, 80) : "";
  const jid = typeof jobId === "string" ? jobId.trim().slice(0, 80) : "";
  // Generation scopes by job; request-scoped paths (GEO drafts,
  // site-agent chat) scope by the per-request scopeId. Either way a
  // call without a dedupe identity is never recorded.
  const sid = (typeof scopeId === "string" && scopeId.trim()
    ? scopeId.trim() : jid).slice(0, 80);
  const cid = typeof callId === "string" ? callId.trim().slice(0, 80) : "";
  if (!pid || !sid || !cid) return null;
  const normalized = normalizeProviderUsage(usage);
  const amount = strictNum(billedAmount);
  const currency = typeof billedCurrency === "string"
    ? billedCurrency.trim().toUpperCase().slice(0, 8) : "";
  const hasBill = amount !== null && amount >= 0 && amount <= 100000 && Boolean(currency);
  if (!normalized && !hasBill) return null;
  const event = {
    type: "model_cost",
    projectId: pid,
    at: at || new Date().toISOString(),
    origin,
    source: `${origin}_provider_usage`,
    provider: typeof provider === "string" ? provider.trim().slice(0, 60) || null : null,
    model: typeof model === "string" ? model.trim().slice(0, 80) || null : null,
    scopeId: sid,
    operationKind: typeof operationKind === "string" && operationKind.trim()
      ? operationKind.trim().slice(0, 60) : origin,
    callId: cid,
    providerRequestId: typeof providerRequestId === "string"
      ? providerRequestId.trim().slice(0, 120) || null : null,
    dedupeKey: `${origin}:${sid}:${cid}`,
    billingStatus: "price_pending",
  };
  if (jid) event.jobId = jid;
  if (orgId) event.orgId = orgId;
  if (cohort === "test" || cohort === "customer") event.cohort = cohort;
  if (normalized) {
    event.usage = {
      inputTokens: normalized.inputTokens,
      outputTokens: normalized.outputTokens,
      cachedInputTokens: normalized.cachedInputTokens,
    };
    if (normalized.totalTokens !== null) event.tokens = normalized.totalTokens;
  }
  if (hasBill && currency === "CNY") {
    // Real provider-billed CNY amount — the only automatic path to
    // costCny. Prices are otherwise 待定: tokens never convert.
    event.costCny = Math.round(amount * 10000) / 10000;
    event.billingStatus = "billed";
  } else if (hasBill) {
    event.billedAmount = Math.round(amount * 10000) / 10000;
    event.billedCurrency = currency;
    event.billingStatus = "billed_other_currency";
  }
  return event;
}

export function modelCostEventFromGenerationUsage(input = {}) {
  return modelCostEventFromUsage({ ...input, origin: "generation" });
}

// Idempotent write into the metric-event store: a replayed
// jobId+callId returns the existing event and never double-counts
// tokens or cost. The dedupe ledger is a separate tombstone list so
// metric-event truncation (5000 cap) cannot resurrect a replay as a
// new event; ledger entries are {key, eventId, payloadHash?, at}.
export function dedupeLedgerHas(ledger, key) {
  return Array.isArray(ledger) ? ledger.find((e) => e.key === key) || null : null;
}
export function dedupeLedgerAdd(ledger, entry) {
  if (!Array.isArray(ledger) || !entry?.key) return;
  if (dedupeLedgerHas(ledger, entry.key)) return;
  ledger.push(entry);
  // Tombstones are small; the bound is far above the event cap and
  // pruning is oldest-first (a replay older than the ledger horizon
  // is the documented residual risk, surfaced via truncation flags).
  if (ledger.length > 50000) ledger.splice(0, ledger.length - 50000);
}
export function recordModelCost(store, event, ledger = null) {
  if (!Array.isArray(store)) throw new Error("metric event store must be an array");
  if (!event || !["model_cost", "model_usage_gap"].includes(event.type) || !event.dedupeKey) {
    return { recorded: false, duplicate: false, event: null };
  }
  const existing = store.find((e) => e.dedupeKey === event.dedupeKey);
  if (existing) return { recorded: false, duplicate: true, event: existing };
  const tombstone = dedupeLedgerHas(ledger, event.dedupeKey);
  if (tombstone) {
    return { recorded: false, duplicate: true, event: { id: tombstone.eventId } };
  }
  const stored = { id: `mce_${crypto.randomBytes(8).toString("base64url")}`, ...event };
  store.push(stored);
  dedupeLedgerAdd(ledger, {
    key: event.dedupeKey, eventId: stored.id, at: stored.at,
  });
  return { recorded: true, duplicate: false, event: stored };
}

export const recordGenerationModelCost = recordModelCost;

// Drain persisted usage outboxes into the metric-event
// store. Entry lifecycle: "started" (callId persisted before the
// request; usage unknown — a crash here is an uncollected gap,
// counted, never fabricated) -> "pending" (usage saved, not yet
// recorded) -> "recorded" | "no_usage". Replaying after a crash
// between event write and outbox marking is deduped by dedupeKey.
// Disclosure event for an attempt whose usage is unknowable (crash
// or provider error before usage arrived): counts the gap, never
// tokens, never cost. Deduped like cost events so replay is safe.
export function modelUsageGapEvent(entry = {}) {
  const origin = isModelUsageOrigin(entry.origin) ? entry.origin : "generation";
  const scopeId = String(entry.scopeId || entry.jobId || "").trim().slice(0, 80);
  const callId = String(entry.callId || "").trim().slice(0, 80);
  const projectId = String(entry.projectId || "").trim().slice(0, 80);
  if (!scopeId || !callId || !projectId) return null;
  const event = {
    type: "model_usage_gap",
    status: "uncollected",
    projectId, origin,
    source: `${origin}_provider_usage`,
    operationKind: typeof entry.operationKind === "string" && entry.operationKind.trim()
      ? entry.operationKind.trim().slice(0, 60) : origin,
    scopeId, callId,
    dedupeKey: `usage_gap:${origin}:${scopeId}:${callId}`,
    reason: typeof entry.uncollectedReason === "string" && entry.uncollectedReason.trim()
      ? entry.uncollectedReason.trim().slice(0, 120) : "usage_not_reported",
    at: entry.at || new Date().toISOString(),
  };
  if (entry.jobId) event.jobId = String(entry.jobId).slice(0, 80);
  if (entry.orgId) event.orgId = entry.orgId;
  if (entry.cohort === "test" || entry.cohort === "customer") event.cohort = entry.cohort;
  return event;
}

// One outbox entry -> at most one deduped token event. Entries carry
// their own origin/scope (request-scoped GEO/agent entries live in a
// top-level outbox, not on a job); legacy job entries default to
// origin "generation" scoped by the job id. closeStarted marks
// "started" entries whose owner can never deliver usage (terminal
// job, or request-scoped entries found at process boot) as explicit
// uncollected gaps — never as no_usage or zero tokens.
function flushUsageEntries(entries, { metricEventStore, dedupeLedger, summary, defaults = {}, closeStarted = false }) {
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.status === "started" && closeStarted) {
      entry.status = "uncollected";
      entry.uncollectedReason = entry.uncollectedReason || "process_restarted_before_usage";
    }
    if (entry.status === "started" || entry.status === "uncollected") {
      summary.uncollected += 1;
      if (entry.status === "uncollected") {
        const gap = modelUsageGapEvent({
          ...entry,
          origin: isModelUsageOrigin(entry.origin) ? entry.origin : defaults.origin,
          projectId: entry.projectId || defaults.projectId,
          jobId: entry.jobId || defaults.jobId,
          scopeId: entry.scopeId || defaults.scopeId,
          orgId: entry.orgId || defaults.orgId,
        });
        if (gap) recordModelCost(metricEventStore, gap, dedupeLedger);
      }
      continue;
    }
    if (entry.status !== "pending") continue;
    const origin = isModelUsageOrigin(entry.origin) ? entry.origin : (defaults.origin || "generation");
    const event = modelCostEventFromUsage({
      origin, operationKind: entry.operationKind,
      projectId: entry.projectId || defaults.projectId,
      jobId: entry.jobId || defaults.jobId,
      scopeId: entry.scopeId || defaults.scopeId,
      callId: entry.callId,
      providerRequestId: entry.providerRequestId,
      provider: entry.provider,
      model: entry.model,
      usage: entry.usage,
      billedAmount: entry.billedAmount,
      billedCurrency: entry.billedCurrency,
      at: entry.at,
      orgId: entry.orgId || defaults.orgId,
      cohort: entry.cohort,
    });
    if (!event) {
      entry.status = "no_usage";
      summary.noUsage += 1;
      continue;
    }
    const result = recordModelCost(metricEventStore, event, dedupeLedger);
    entry.status = "recorded";
    entry.eventId = result.event?.id || null;
    if (result.recorded) summary.recorded += 1;
    else summary.duplicates += 1;
  }
  summary.pending += entries.filter((e) => e?.status === "pending").length;
}

export function flushModelUsageOutbox({
  jobStore = [], outboxStore = [], metricEventStore, dedupeLedger = null,
  closeRequestStarted = false,
} = {}) {
  const summary = { recorded: 0, duplicates: 0, noUsage: 0, uncollected: 0, pending: 0 };
  for (const job of Array.isArray(jobStore) ? jobStore : []) {
    if (!Array.isArray(job?.usageOutbox)) continue;
    flushUsageEntries(job.usageOutbox, {
      metricEventStore, dedupeLedger, summary,
      defaults: { origin: "generation", projectId: job.projectId, jobId: job.id, scopeId: job.id, orgId: job.orgId },
      closeStarted: ["ready", "failed"].includes(job.state),
    });
  }
  // Request-scoped entries (GEO drafts / site-agent chat): a "started"
  // entry still present at boot belongs to a request that died with
  // the previous process; only the boot drain may close it.
  flushUsageEntries(Array.isArray(outboxStore) ? outboxStore : [], {
    metricEventStore, dedupeLedger, summary, closeStarted: closeRequestStarted,
  });
  return summary;
}

export function flushGenerationUsageOutbox({ jobStore = [], metricEventStore, dedupeLedger = null } = {}) {
  return flushModelUsageOutbox({ jobStore, metricEventStore, dedupeLedger });
}

export function computeCommercialMetrics({
  jobs = [], projects = [], users = [], metricEvents = [], generatedAt,
  metricEventsTruncated = false,
} = {}) {
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const cohortByProject = new Map(projects.map((p) => [p.id, cohortOfProject(p, users)]));
  const cohortOf = (projectId, event) =>
    cohortByProject.get(projectId) || (event?.cohort === "test" ? "test" : "customer");

  const finished = jobs.filter((j) => ["ready", "failed"].includes(j.state) && j.finishedAt);
  const durations = { customer: [], test: [] };
  for (const j of finished) {
    if (j.state !== "ready") continue;
    const start = ts(j.startedAt || j.createdAt);
    const end = ts(j.finishedAt);
    if (start === null || end === null || end < start) continue;
    durations[cohortOf(j.projectId)].push(end - start);
  }
  for (const list of Object.values(durations)) list.sort((a, b) => a - b);

  // First finished generation per project (by createdAt, then finishedAt).
  const byProject = new Map();
  const ordered = [...finished].sort((a, b) =>
    String(a.createdAt || a.finishedAt).localeCompare(String(b.createdAt || b.finishedAt)));
  for (const j of ordered) if (!byProject.has(j.projectId)) byProject.set(j.projectId, j);

  const firstPublishAt = new Map();
  for (const e of metricEvents) {
    if (e.type !== "published" || !e.projectId) continue;
    const at = ts(e.at);
    if (at === null) continue;
    if (!firstPublishAt.has(e.projectId) || at < firstPublishAt.get(e.projectId)) {
      firstPublishAt.set(e.projectId, at);
    }
  }
  const intervenedBeforePublish = (projectId, project) => {
    const publishAt = firstPublishAt.get(projectId)
      ?? ts(project?.publish?.publishedAt) ?? null;
    return metricEvents.some((e) => {
      if (e.type !== "manual_intervention" || e.projectId !== projectId) return false;
      const at = ts(e.at);
      // Unknown timestamp: count it (fail closed, never inflate the rate).
      if (at === null) return true;
      return publishAt === null ? true : at <= publishAt;
    });
  };

  let custTotal = 0, custUnattended = 0, custReady = 0, custPublished = 0, testTotal = 0;
  for (const [projectId, firstJob] of byProject) {
    const project = projectById.get(projectId);
    if (!project) continue;
    if (cohortOf(projectId) === "test") { testTotal += 1; continue; }
    custTotal += 1;
    if (firstJob.state === "ready") custReady += 1;
    if (project.publish) custPublished += 1;
    if (firstJob.state === "ready" && project.publish
      && !intervenedBeforePublish(projectId, project)) custUnattended += 1;
  }

  // 单站成本 / 人工时间: only from recorded events, customer cohort,
  // denominator = distinct customer projects carrying such events
  // (coverage is reported so a partial ledger cannot pose as complete).
  // Strict numeric reads: a token-only generation event has no
  // costCny field and must not become a 0-cost bill via Number(null).
  // Defensive dedupe: the same dedupeKey / idempotencyKey counts
  // once even if a replay slipped past the write path, and a
  // generation event covered by an admin bill (relatedUsageEventIds)
  // stops counting so the same calls are billed exactly once.
  const coveredUsageIds = new Set();
  for (const e of metricEvents) {
    if (e.type !== "model_cost" || isModelUsageOrigin(e.origin)) continue;
    if (strictNum(e.costCny) === null) continue;
    for (const id of Array.isArray(e.relatedUsageEventIds) ? e.relatedUsageEventIds : []) {
      coveredUsageIds.add(id);
    }
  }
  const seenCostKeys = new Set();
  const costEventsAll = metricEvents.filter((e) => e.type === "model_cost");
  const dedupedCostEvents = [];
  const seenSampleKeys = new Set();
  for (const e of costEventsAll) {
    const key = e.dedupeKey || (e.idempotencyKey ? `admin:${e.idempotencyKey}` : null);
    if (key) {
      if (seenSampleKeys.has(key)) continue;
      seenSampleKeys.add(key);
    }
    dedupedCostEvents.push(e);
  }
  const billedCostEvents = dedupedCostEvents.filter((e) => {
    const v = strictNum(e.costCny);
    return v !== null && v >= 0;
  }).length;
  const generationUsageEvents = dedupedCostEvents
    .filter((e) => e.origin === "generation").length;
  const modelUsageEventsByOrigin = Object.fromEntries(MODEL_USAGE_ORIGINS.map(
    (origin) => [origin, dedupedCostEvents.filter((e) => e.origin === origin).length]));
  const modelUsageEvents = MODEL_USAGE_ORIGINS
    .reduce((sum, origin) => sum + modelUsageEventsByOrigin[origin], 0);
  const sumByProject = (type, field) => {
    const per = new Map();
    for (const e of metricEvents) {
      if (e.type !== type || !e.projectId) continue;
      if (cohortOf(e.projectId, e) !== "customer") continue;
      if (type === "model_cost") {
        if (e.id && coveredUsageIds.has(e.id)) continue;
        const key = e.dedupeKey || (e.idempotencyKey ? `admin:${e.idempotencyKey}` : null);
        if (key) {
          if (seenCostKeys.has(key)) continue;
          seenCostKeys.add(key);
        }
      }
      const v = strictNum(e[field]);
      if (v === null || v < 0) continue;
      per.set(e.projectId, (per.get(e.projectId) || 0) + v);
    }
    return per;
  };
  const costPerProject = sumByProject("model_cost", "costCny");
  const humanPerProject = sumByProject("human_time", "minutes");
  // Auto-collected token usage (customer cohort), split by origin so
  // generation / GEO-draft / site-agent tokens never pose as each
  // other: recorded tokens only, prices 待定 so tokens stay tokens.
  // No sample for an origin => null; an explicit recorded 0 stays 0.
  // totalGenerationTokens keeps its exact generation-only meaning.
  const tokenSites = new Set();
  const modelTokenSites = new Set();
  const seenTokenKeys = new Set();
  const tokensByOrigin = Object.fromEntries(
    MODEL_USAGE_ORIGINS.map((origin) => [origin, null]));
  for (const e of costEventsAll) {
    if (!isModelUsageOrigin(e.origin) || !e.projectId) continue;
    if (cohortOf(e.projectId, e) !== "customer") continue;
    const v = strictNum(e.tokens);
    if (v === null || v < 0) continue;
    if (e.dedupeKey) {
      if (seenTokenKeys.has(e.dedupeKey)) continue;
      seenTokenKeys.add(e.dedupeKey);
    }
    modelTokenSites.add(e.projectId);
    if (e.origin === "generation") tokenSites.add(e.projectId);
    tokensByOrigin[e.origin] = (tokensByOrigin[e.origin] ?? 0) + v;
  }
  const totalGenerationTokens = tokensByOrigin.generation;
  const totalModelTokens = MODEL_USAGE_ORIGINS.some((o) => tokensByOrigin[o] !== null)
    ? MODEL_USAGE_ORIGINS.reduce((sum, o) => sum + (tokensByOrigin[o] ?? 0), 0)
    : null;
  const gapByOrigin = Object.fromEntries(MODEL_USAGE_ORIGINS.map((o) => [o, 0]));
  const seenGapKeys = new Set();
  for (const e of metricEvents) {
    if (e.type !== "model_usage_gap" || !isModelUsageOrigin(e.origin)) continue;
    if (e.projectId && cohortOf(e.projectId, e) !== "customer") continue;
    if (e.dedupeKey) {
      if (seenGapKeys.has(e.dedupeKey)) continue;
      seenGapKeys.add(e.dedupeKey);
    }
    gapByOrigin[e.origin] += 1;
  }
  const uncollectedModelUsageAttempts = MODEL_USAGE_ORIGINS
    .reduce((sum, o) => sum + gapByOrigin[o], 0);
  const totalOf = (per) => [...per.values()].reduce((s, v) => s + v, 0);
  const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

  const interventionCount = metricEvents.filter((e) => e.type === "manual_intervention").length;
  return {
    generatedAt: generatedAt || new Date().toISOString(),
    sample: {
      finishedJobs: finished.length,
      readyJobs: durations.customer.length + durations.test.length,
      customerReadyJobs: durations.customer.length,
      testReadyJobs: durations.test.length,
      customerFirstGenerations: custTotal,
      testFirstGenerations: testTotal,
      metricEvents: metricEvents.length,
      manualInterventions: interventionCount,
      costEvents: costEventsAll.length,
      billedCostEvents,
      generationUsageEvents,
      modelUsageEvents,
      modelUsageEventsByOrigin,
      sitesWithTokenUsage: tokenSites.size,
      sitesWithModelTokenUsage: modelTokenSites.size,
      humanTimeEvents: metricEvents.filter((e) => e.type === "human_time").length,
    },
    unattendedRate: custTotal ? custUnattended / custTotal : null,
    unattendedNote: custTotal
      ? "客户首次生成中 ready+已发布+首次发布前无人工干预占比"
      : "无客户样本，null=未知不编造（测试运行单独计数）",
    firstGenerationReadyRate: custTotal ? custReady / custTotal : null,
    publishRate: custTotal ? custPublished / custTotal : null,
    // Headline P95 is the customer cohort; test P95 is separate so
    // internal runs can never pose as customer latency.
    generationLatencyP95Ms: percentile(durations.customer, 0.95),
    generationLatencyP50Ms: percentile(durations.customer, 0.5),
    generationLatencyNote: durations.customer.length
      ? `客户 ready 任务 startedAt→finishedAt，n=${durations.customer.length}`
      : "无客户 ready 样本，null（测试 P95 单独列出）",
    testGenerationLatencyP95Ms: percentile(durations.test, 0.95),
    costPerSite: costPerProject.size
      ? round(totalOf(costPerProject) / costPerProject.size) : null,
    metricEventsTruncated: Boolean(metricEventsTruncated),
    // Truncated history means cost/token totals are a floor, not a
    // complete ledger — consumers must not present them as complete.
    historyComplete: !metricEventsTruncated,
    costNote: (costPerProject.size
      ? `已录入真实账单的 ${costPerProject.size} 个客户站平均模型成本（元/站）；未录入站点不计入分母`
      : "无真实账单金额事件，null=未知不编造；经管理员接口按真实账单录入后计算")
      + (modelUsageEvents
        ? `；另有 ${modelUsageEvents} 条自动归集的 token 用量（generation ${modelUsageEventsByOrigin.generation} / GEO 草稿 ${modelUsageEventsByOrigin.geo_draft} / 站点助手 ${modelUsageEventsByOrigin.site_agent}；价格待定，只记 token，不计入人民币成本与分母）`
        : "")
      + (metricEventsTruncated ? "；事件库已截断，历史账单可能不完整" : ""),
    costCoverage: { sitesWithCost: costPerProject.size, customerSites: custTotal },
    totalGenerationTokens,
    tokensByOrigin,
    totalModelTokens,
    totalAttributedModelTokens: totalModelTokens,
    totalGeoDraftTokens: tokensByOrigin.geo_draft,
    totalSiteAgentTokens: tokensByOrigin.site_agent,
    uncollectedModelUsageAttempts,
    uncollectedModelUsageByOrigin: gapByOrigin,
    modelTokenNote: (totalModelTokens === null
      ? "无客户模型 token 归集样本，null=未知不编造（provider 未返回 usage 时不补零）"
      : `客户模型自动归集 token 合计（${modelTokenSites.size} 个站；generation/GEO 草稿/站点助手分账见 tokensByOrigin）；价格待定，不换算人民币`)
      + (metricEventsTruncated ? "；事件库已截断，token 合计为下限、历史不完整" : ""),
    generationTokenNote: (totalGenerationTokens === null
      ? "无客户 generation token 归集样本，null=未知不编造（provider 未返回 usage 时不补零）"
      : `客户 generation 自动归集 token 合计（${tokenSites.size} 个站）；价格待定，不换算人民币`)
      + (metricEventsTruncated ? "；事件库已截断，token 合计为下限、历史不完整" : ""),
    humanMinutesPerSite: humanPerProject.size
      ? round(totalOf(humanPerProject) / humanPerProject.size, 1) : null,
    humanNote: humanPerProject.size
      ? `已计时 ${humanPerProject.size} 个客户站平均人工分钟；manual_intervention 事件计数=${interventionCount}`
      : `人工计时未采集，null；manual_intervention 事件计数=${interventionCount}，经管理员接口录入 human_time 后计算`,
    humanCoverage: { sitesWithHumanTime: humanPerProject.size, customerSites: custTotal },
  };
}
