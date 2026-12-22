// Org monthly report + generation cost attribution
// (S678-NEXT-DESIGN implementation): org rollup null semantics,
// common-sample 环比, frozen versioning + per-org retention, S5
// health monthly snapshots, GEO demo exclusion, token-only cost
// events with dedupe/outbox, admin bill coexistence.
import assert from "node:assert/strict";
import test from "node:test";

import {
  monthlyReport, freezeMonthlyReport, monthlyReportForOrg,
  freezeOrgMonthlyReport, orgProjectReportEntries,
  freezeOrgMonthlyReportOrchestrated, appendHealthMonthlySnapshot,
  healthSnapshotForMonth,
} from "../src/project-services.js";
import {
  computeCommercialMetrics, validateMetricEventInput,
  modelCostEventFromGenerationUsage, recordGenerationModelCost,
  flushGenerationUsageOutbox, normalizeProviderUsage,
  modelCostEventFromUsage, flushModelUsageOutbox,
} from "../src/commercial-metrics.js";

const org = { id: "org_1", name: "示例集团" };
const mkProject = (over = {}) => ({
  id: "prj_1", orgId: "org_1", name: "甲站", slug: "jia",
  status: "published", publish: { publishedAt: "2026-10-05T00:00:00Z" },
  createdAt: "2026-09-01T00:00:00Z", monthlyReports: [], ...over,
});
const lead = (createdAt, countryRegion = "德国") => ({ createdAt, countryRegion });
const jobRec = (createdAt, state) => ({ createdAt, state });
const entryOf = (project, report, over = {}) => ({
  projectId: project.id, projectCreatedAt: project.createdAt,
  report, snapshotId: null, contentHash: null, frozen: false, ...over,
});

// ---------------------------------------------------------- org rollup

test("org report: multi-project sums, country merge, GEO demo excluded from real", () => {
  const a = mkProject();
  const b = mkProject({ id: "prj_2", name: "乙站", slug: "yi", publish: null, status: "draft" });
  const repA = monthlyReport({
    project: a, month: "2026-12", generatedAt: "2026-12-31T00:00:00Z",
    leads: [lead("2026-12-03T00:00:00Z"), lead("2026-12-04T00:00:00Z", "美国"),
      lead("2026-11-03T00:00:00Z")],
    jobs: [jobRec("2026-12-02T00:00:00Z", "ready"), jobRec("2026-12-05T00:00:00Z", "failed"),
      jobRec("2026-11-02T00:00:00Z", "ready")],
    geoMirror: { demo: false, syncedAt: "2026-12-30T00:00:00Z", brandMentions: 10, citations: 3, queries: 5 },
  });
  const repB = monthlyReport({
    project: b, month: "2026-12", generatedAt: "2026-12-31T00:00:00Z",
    leads: [lead("2026-12-06T00:00:00Z")],
    jobs: [jobRec("2026-12-06T00:00:00Z", "ready")],
    geoMirror: { demo: true, brandMentions: 999, citations: 999, queries: 999 },
  });
  const report = monthlyReportForOrg({
    org, month: "2026-12", projectReports: [entryOf(a, repA), entryOf(b, repB)],
  });
  assert.equal(report.format, "siteatlas-org-monthly-report-v1");
  assert.equal(report.inquiries.total, 3);
  assert.equal(report.inquiries.byCountryRegion["德国"], 2);
  assert.equal(report.inquiries.byCountryRegion["美国"], 1);
  assert.equal(report.generation.jobsInMonth, 3);
  assert.equal(report.generation.succeeded, 2);
  assert.equal(report.generation.failed, 1);
  assert.equal(report.hosting.publishedProjects, 1);
  assert.equal(report.hosting.unpublishedProjects, 1);
  assert.deepEqual(report.geo.statusCounts, { connected: 1, demo: 1, not_connected: 0 });
  assert.equal(report.geo.real.brandMentions, 10); // demo 999 never enters real sums
  assert.equal(report.geo.real.citations, 3);
  assert.equal(report.geo.demoProjects.length, 1);
  assert.equal(report.geo.demoProjects[0].projectId, "prj_2");
  assert.match(report.geo.demoProjects[0].note, /演示/);
  assert.equal(report.sample.projectReportsIncluded, 2);
  assert.equal(report.sample.projectReportsMissing, 0);
});

test("org report: empty org totals are null; existing project with no records is real 0", () => {
  const empty = monthlyReportForOrg({ org, month: "2026-12", projectReports: [] });
  assert.equal(empty.inquiries.total, null);
  assert.equal(empty.generation.jobsInMonth, null);
  assert.equal(empty.generation.succeeded, null);
  assert.equal(empty.geo.real.brandMentions, null);
  assert.equal(empty.hosting.publishedProjects, 0);
  assert.equal(empty.comparison.inquiries.current, null);
  assert.equal(empty.comparison.inquiries.deltaPct, null);

  const p = mkProject();
  const rep = monthlyReport({ project: p, month: "2026-12", leads: [], jobs: [] });
  const report = monthlyReportForOrg({
    org, month: "2026-12", projectReports: [entryOf(p, rep)],
  });
  assert.equal(report.inquiries.total, 0);
  assert.equal(report.generation.jobsInMonth, 0);
  assert.equal(report.geo.statusCounts.not_connected, 1);
  assert.equal(report.geo.real.queries, null); // missing never zero-filled
});

test("org report: missing project report disclosed, totals over included only", () => {
  const p = mkProject();
  const rep = monthlyReport({
    project: p, month: "2026-12", leads: [lead("2026-12-01T00:00:00Z")], jobs: [],
  });
  const report = monthlyReportForOrg({
    org, month: "2026-12",
    projectReports: [entryOf(p, rep),
      { projectId: "prj_x", projectCreatedAt: null, report: null, snapshotId: null, contentHash: null, frozen: false }],
  });
  assert.equal(report.sample.projectCount, 2);
  assert.equal(report.sample.projectReportsMissing, 1);
  assert.equal(report.inquiries.total, 1);
});

test("org comparison: new project in totals but out of common sample; zero previous => deltaPct null", () => {
  const oldP = mkProject();
  const newP = mkProject({ id: "prj_new", createdAt: "2026-12-10T00:00:00Z" });
  const repOld = monthlyReport({
    project: oldP, month: "2026-12",
    leads: [lead("2026-12-03T00:00:00Z"), lead("2026-12-04T00:00:00Z")], // prev month 0
    jobs: [jobRec("2026-12-02T00:00:00Z", "ready")],
  });
  const repNew = monthlyReport({
    project: newP, month: "2026-12",
    leads: [lead("2026-12-11T00:00:00Z"), lead("2026-12-12T00:00:00Z"), lead("2026-12-13T00:00:00Z")],
    jobs: [],
  });
  const report = monthlyReportForOrg({
    org, month: "2026-12",
    projectReports: [entryOf(oldP, repOld), entryOf(newP, repNew)],
  });
  assert.equal(report.inquiries.total, 5); // new project counts in month total
  assert.equal(report.comparison.commonSampleProjects, 1);
  assert.equal(report.comparison.excludedProjects, 1);
  assert.equal(report.comparison.inquiries.current, 2);
  assert.equal(report.comparison.inquiries.previous, 0);
  assert.equal(report.comparison.inquiries.delta, 2);
  assert.equal(report.comparison.inquiries.deltaPct, null);
  assert.equal(report.comparison.generationSucceeded.current, 1);
  assert.equal(report.comparison.generationSucceeded.previous, 0);
});

test("org comparison: previousMonth mismatch or unknown creation exits sample with coverage gap", () => {
  const p = mkProject();
  const rep = monthlyReport({ project: p, month: "2026-12", leads: [], jobs: [] });
  const stale = JSON.parse(JSON.stringify(rep));
  stale.comparison.previousMonth = "2026-10";
  const report = monthlyReportForOrg({
    org, month: "2026-12", projectReports: [entryOf(p, stale)],
  });
  assert.equal(report.comparison.commonSampleProjects, 0);
  assert.equal(report.comparison.excludedProjects, 1);
  assert.equal(report.comparison.inquiries.current, null);

  const unknownAge = monthlyReportForOrg({
    org, month: "2026-12",
    projectReports: [{ ...entryOf(p, rep), projectCreatedAt: null }],
  });
  assert.equal(unknownAge.comparison.commonSampleProjects, 0);
});

// ---------------------------------------------------------- freeze orchestration

test("org freeze: freezes projects first, idempotent, snapshot copies immutable", () => {
  const a = mkProject();
  const b = mkProject({ id: "prj_2", name: "乙站", slug: "yi" });
  const store = [];
  const buildReport = (project) => monthlyReport({
    project, month: "2026-12",
    leads: [lead("2026-12-03T00:00:00Z")], jobs: [],
  });
  const first = freezeOrgMonthlyReportOrchestrated({
    store, org, projects: [a, b], month: "2026-12", buildReport,
  });
  assert.equal(first.ok, true);
  assert.equal(first.created, true);
  assert.match(first.report.snapshotId, /^orep_/);
  assert.equal(first.report.sourceSnapshots.length, 2);
  assert.equal(a.monthlyReports.length, 1);
  assert.equal(first.report.projects[0].inquiries.total, 1);

  // Later data changes never rewrite the frozen org snapshot.
  const again = freezeOrgMonthlyReportOrchestrated({
    store, org, projects: [a, b], month: "2026-12",
    buildReport: () => { throw new Error("must not rebuild"); },
  });
  assert.equal(again.created, false);
  assert.equal(again.report.snapshotId, first.report.snapshotId);
  assert.equal(store.length, 1);
});

test("org freeze: reuses already-frozen project snapshot", () => {
  const a = mkProject();
  const frozen = freezeMonthlyReport(a.monthlyReports, monthlyReport({
    project: a, month: "2026-12", leads: [lead("2026-12-01T00:00:00Z")], jobs: [],
  })).report;
  const result = freezeOrgMonthlyReportOrchestrated({
    store: [], org, projects: [a], month: "2026-12",
    buildReport: () => { throw new Error("must not rebuild frozen project"); },
  });
  assert.equal(result.ok, true);
  assert.equal(result.report.sourceSnapshots[0].snapshotId, frozen.snapshotId);
  assert.equal(result.report.sourceSnapshots[0].contentHash, frozen.contentHash);
});

test("org freeze: partial project failure writes no org snapshot; retry reuses successes", () => {
  const a = mkProject();
  const b = mkProject({ id: "prj_2", name: "乙站", slug: "yi" });
  const store = [];
  let failB = true;
  const buildReport = (project) => {
    if (project.id === "prj_2" && failB) throw new Error("boom");
    return monthlyReport({ project, month: "2026-12", leads: [], jobs: [] });
  };
  const failed = freezeOrgMonthlyReportOrchestrated({
    store, org, projects: [a, b], month: "2026-12", buildReport,
  });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.failedProjectIds, ["prj_2"]);
  assert.equal(store.length, 0); // no incomplete org snapshot
  assert.equal(a.monthlyReports.length, 1); // success kept for retry
  const aSnapshot = a.monthlyReports[0].snapshotId;

  failB = false;
  const retried = freezeOrgMonthlyReportOrchestrated({
    store, org, projects: [a, b], month: "2026-12", buildReport,
  });
  assert.equal(retried.ok, true);
  assert.equal(a.monthlyReports.length, 1); // reused, not duplicated
  assert.equal(retried.report.sourceSnapshots
    .find((s) => s.projectId === "prj_1").snapshotId, aSnapshot);
});

test("org freeze: retention prunes per org, other org untouched", () => {
  const store = [];
  const orgB = { id: "org_2", name: "另一家" };
  for (let i = 0; i < 40; i += 1) {
    const y = 2023 + Math.floor(i / 12);
    const m = String((i % 12) + 1).padStart(2, "0");
    freezeOrgMonthlyReport(store, monthlyReportForOrg({
      org, month: `${y}-${m}`, projectReports: [],
    }));
  }
  freezeOrgMonthlyReport(store, monthlyReportForOrg({
    org: orgB, month: "2023-01", projectReports: [],
  }));
  assert.equal(store.filter((r) => r.orgId === "org_1").length, 36);
  assert.equal(store.filter((r) => r.orgId === "org_2").length, 1);
  const months = store.filter((r) => r.orgId === "org_1").map((r) => r.month).sort();
  assert.equal(months[0], "2023-05"); // oldest four pruned
});

test("org preview entries: frozen reused, build failure counts missing, no writes", () => {
  const a = mkProject();
  freezeMonthlyReport(a.monthlyReports, monthlyReport({
    project: a, month: "2026-12", leads: [], jobs: [],
  }));
  const b = mkProject({ id: "prj_2", name: "乙站", slug: "yi" });
  const before = JSON.stringify([a, b]);
  const entries = orgProjectReportEntries({
    projects: [a, b], month: "2026-12",
    buildReport: () => { throw new Error("preview build failed"); },
  });
  assert.equal(entries[0].frozen, true);
  assert.ok(entries[0].snapshotId);
  assert.equal(entries[1].report, null);
  assert.match(entries[1].buildError, /preview build failed/);
  assert.equal(JSON.stringify([a, b]), before); // preview wrote nothing
});

// ---------------------------------------------------------- S5 health history

test("health snapshots: checkId replay, latest in month wins, no backfill", () => {
  const p = mkProject();
  appendHealthMonthlySnapshot(p, { status: "live", checkedAt: "2026-12-05T00:00:00Z" }, { checkId: "hc_1" });
  appendHealthMonthlySnapshot(p, { status: "degraded", checkedAt: "2026-12-20T00:00:00Z" }, { checkId: "hc_2" });
  appendHealthMonthlySnapshot(p, { status: "live", checkedAt: "2026-12-20T00:00:00Z" }, { checkId: "hc_2" });
  appendHealthMonthlySnapshot(p, { status: "live", checkedAt: "2026-12-01T00:00:00Z" }, { checkId: "hc_0" });
  assert.equal(healthSnapshotForMonth(p, "2026-12").status, "degraded");
  assert.equal(healthSnapshotForMonth(p, "2026-11"), null); // no borrowing December
  // asOf picks the latest check at or before it, even after a newer
  // check landed; a future check never enters an earlier report.
  assert.equal(
    healthSnapshotForMonth(p, "2026-12", { asOf: "2026-12-10T00:00:00Z" }).status, "live");
  assert.equal(
    healthSnapshotForMonth(p, "2026-12", { asOf: "2026-11-30T00:00:00Z" }), null);
  // Legacy health without in-month timestamp never backfills.
  const legacy = mkProject({ health: { status: "live", checkedAt: "2026-12-31T00:00:00Z" } });
  assert.equal(healthSnapshotForMonth(legacy, "2026-12").status, "live");
  assert.equal(healthSnapshotForMonth(legacy, "2026-11"), null);
  const noTs = mkProject({ health: { status: "live" } });
  assert.equal(healthSnapshotForMonth(noTs, "2026-12"), null);
});

test("monthly report health: past month unknown, live check only in its own month", () => {
  const p = mkProject();
  const past = monthlyReport({
    project: p, month: "2026-11", leads: [], jobs: [],
    health: { status: "live", checkedAt: "2026-12-22T00:00:00Z" },
    generatedAt: "2026-12-22T00:00:00Z",
  });
  assert.equal(past.hosting.health.status, "unknown");
  const current = monthlyReport({
    project: p, month: "2026-12", leads: [], jobs: [],
    health: { status: "live", checkedAt: "2026-12-22T00:00:00Z" },
    generatedAt: "2026-12-22T01:00:00Z",
  });
  assert.equal(current.hosting.health.status, "live");
  // Frozen report does not change when a later check lands.
  const store = [];
  const { report: frozen } = freezeMonthlyReport(store, current);
  appendHealthMonthlySnapshot(p,
    { status: "degraded", checkedAt: "2026-12-25T00:00:00Z" }, { checkId: "hc_9" });
  assert.equal(frozen.hosting.health.status, "live");
});

// ---------------------------------------------------------- generation cost events

test("usage normalization: total, input+output, partial, none", () => {
  assert.equal(normalizeProviderUsage({ total_tokens: 100 }).totalTokens, 100);
  assert.equal(normalizeProviderUsage({ prompt_tokens: 30, completion_tokens: 12 }).totalTokens, 42);
  const partial = normalizeProviderUsage({ prompt_tokens: 30 });
  assert.equal(partial.inputTokens, 30);
  assert.equal(partial.totalTokens, null); // no invented total
  assert.equal(normalizeProviderUsage(null), null);
  assert.equal(normalizeProviderUsage({}), null);
  assert.equal(normalizeProviderUsage({ prompt_tokens: "x" }), null);
});

test("generation event: price pending token-only, no costCny field at all", () => {
  const event = modelCostEventFromGenerationUsage({
    projectId: "prj_1", jobId: "job_1", callId: "call_1",
    provider: "primary", model: "m1",
    usage: { prompt_tokens: 100, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 10 } },
  });
  assert.equal(event.tokens, 150);
  assert.equal(event.usage.cachedInputTokens, 10);
  assert.equal(event.billingStatus, "price_pending");
  assert.ok(!("costCny" in event)); // never costCny: 0 while prices 待定
  assert.equal(event.dedupeKey, "generation:job_1:call_1");
  // No usage => no event; no dedupe identity => no event.
  assert.equal(modelCostEventFromGenerationUsage({
    projectId: "prj_1", jobId: "job_1", callId: "call_2", usage: null,
  }), null);
  assert.equal(modelCostEventFromGenerationUsage({
    projectId: "prj_1", jobId: "job_1", usage: { total_tokens: 5 },
  }), null);
});

test("generation event: real CNY bill counts, other currency stored raw unconverted", () => {
  const cny = modelCostEventFromGenerationUsage({
    projectId: "prj_1", jobId: "j", callId: "c1",
    usage: { total_tokens: 10 }, billedAmount: 1.23456, billedCurrency: "CNY",
  });
  assert.equal(cny.costCny, 1.2346);
  assert.equal(cny.billingStatus, "billed");
  const usd = modelCostEventFromGenerationUsage({
    projectId: "prj_1", jobId: "j", callId: "c2",
    usage: { total_tokens: 10 }, billedAmount: 0.5, billedCurrency: "USD",
  });
  assert.ok(!("costCny" in usd));
  assert.equal(usd.billedAmount, 0.5);
  assert.equal(usd.billedCurrency, "USD");
  assert.equal(usd.billingStatus, "billed_other_currency");
});

test("record + outbox: replay dedupes, crash replay safe, started is a gap", () => {
  const store = [];
  const job = {
    id: "job_1", projectId: "prj_1", orgId: "org_1",
    usageOutbox: [
      { callId: "call_1", status: "pending", usage: { total_tokens: 100 } },
      { callId: "call_2", status: "started" },
      { callId: "call_3", status: "pending", usage: null },
    ],
  };
  const first = flushGenerationUsageOutbox({ jobStore: [job], metricEventStore: store });
  assert.deepEqual(first, { recorded: 1, duplicates: 0, noUsage: 1, uncollected: 1, pending: 0 });
  assert.equal(store.length, 1);
  assert.equal(job.usageOutbox[0].status, "recorded");
  assert.equal(job.usageOutbox[2].status, "no_usage");

  // Crash between event write and outbox marking: replay the same
  // pending entry — dedupeKey prevents a second event.
  job.usageOutbox[0].status = "pending";
  const replay = flushGenerationUsageOutbox({ jobStore: [job], metricEventStore: store });
  assert.equal(replay.duplicates, 1);
  assert.equal(store.length, 1);

  // Two real calls = two events.
  const e2 = modelCostEventFromGenerationUsage({
    projectId: "prj_1", jobId: "job_1", callId: "call_9", usage: { total_tokens: 7 },
  });
  assert.equal(recordGenerationModelCost(store, e2).recorded, true);
  assert.equal(store.length, 2);
});

// ---------------------------------------------------------- metrics coexistence

const cust = {
  id: "prj_1", orgId: "org_1", slug: "jia", name: "甲站",
  materials: { company: { name: "甲公司" } }, publish: null,
};
const genEvent = (over = {}) => ({
  id: "mce_1", type: "model_cost", projectId: "prj_1", origin: "generation",
  dedupeKey: "generation:job_1:call_1", tokens: 150,
  billingStatus: "price_pending", at: "2026-12-01T00:00:00Z", ...over,
});

test("metrics: token-only events never move costPerSite or denominator", () => {
  const m = computeCommercialMetrics({
    projects: [cust], jobs: [], metricEvents: [genEvent()],
  });
  assert.equal(m.costPerSite, null);
  assert.equal(m.costCoverage.sitesWithCost, 0);
  assert.equal(m.totalGenerationTokens, 150);
  assert.equal(m.sample.generationUsageEvents, 1);
  assert.equal(m.sample.billedCostEvents, 0);
  assert.equal(m.sample.sitesWithTokenUsage, 1);
  assert.match(m.costNote, /只记 token/);

  const none = computeCommercialMetrics({ projects: [cust], jobs: [], metricEvents: [] });
  assert.equal(none.totalGenerationTokens, null); // no sample => null
  const zero = computeCommercialMetrics({
    projects: [cust], jobs: [], metricEvents: [genEvent({ tokens: 0 })],
  });
  assert.equal(zero.totalGenerationTokens, 0); // explicit recorded 0 stays 0
});

test("metrics: admin bill covering generation usage counts cost once", () => {
  const billedGen = genEvent({ costCny: 10, billingStatus: "billed" });
  const admin = {
    id: "met_1", type: "model_cost", projectId: "prj_1", origin: "admin",
    costCny: 12, relatedUsageEventIds: ["mce_1"], at: "2026-12-02T00:00:00Z",
  };
  const m = computeCommercialMetrics({
    projects: [cust], jobs: [], metricEvents: [billedGen, admin],
  });
  assert.equal(m.costPerSite, 12); // not 22
  assert.equal(m.totalGenerationTokens, 150); // tokens still reported
  // Uncovered provider-billed CNY does count.
  const uncovered = computeCommercialMetrics({
    projects: [cust], jobs: [], metricEvents: [billedGen],
  });
  assert.equal(uncovered.costPerSite, 10);
  // Other-currency event never enters CNY cost.
  const usd = computeCommercialMetrics({
    projects: [cust], jobs: [],
    metricEvents: [genEvent({ billedAmount: 5, billedCurrency: "USD" })],
  });
  assert.equal(usd.costPerSite, null);
});

test("metrics: duplicate dedupe/idempotency keys count once; null cost is not zero", () => {
  const dup = computeCommercialMetrics({
    projects: [cust], jobs: [],
    metricEvents: [genEvent({ costCny: 10 }), genEvent({ id: "mce_2", costCny: 10 })],
  });
  assert.equal(dup.costPerSite, 10);
  assert.equal(dup.totalGenerationTokens, 150);
  const nullCost = computeCommercialMetrics({
    projects: [cust], jobs: [],
    metricEvents: [{ type: "model_cost", projectId: "prj_1", costCny: null, at: "2026-12-01T00:00:00Z" }],
  });
  assert.equal(nullCost.costPerSite, null);
  assert.equal(nullCost.costCoverage.sitesWithCost, 0);
});

test("admin validation: costCny still required; optional idempotency/related/billingRef", () => {
  assert.equal(validateMetricEventInput({ type: "model_cost", projectId: "prj_1" }).ok, false);
  assert.equal(validateMetricEventInput({
    type: "model_cost", projectId: "prj_1", costCny: null,
  }).ok, false);
  const ok = validateMetricEventInput({
    type: "model_cost", projectId: "prj_1", costCny: 3.5,
    idempotencyKey: "bill-2026-12", relatedUsageEventIds: ["mce_1"],
    billingRef: "INV-1",
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.event.origin, "admin");
  assert.equal(ok.event.idempotencyKey, "bill-2026-12");
  assert.deepEqual(ok.event.relatedUsageEventIds, ["mce_1"]);
  assert.equal(validateMetricEventInput({
    type: "model_cost", projectId: "prj_1", costCny: 1,
    relatedUsageEventIds: "mce_1",
  }).ok, false);
});

test("org report: partial disclosed; boundary creation and cross-year comparison", () => {
  const p = mkProject();
  const rep = monthlyReport({ project: p, month: "2026-01", leads: [], jobs: [] });
  assert.equal(rep.comparison.previousMonth, "2025-12");
  const report = monthlyReportForOrg({
    org, month: "2026-01",
    projectReports: [entryOf(p, rep),
      { projectId: "prj_x", projectCreatedAt: null, report: null, snapshotId: null, contentHash: null, frozen: false }],
  });
  assert.equal(report.sample.partial, true);
  assert.deepEqual(report.sample.missingProjectIds, ["prj_x"]);
  assert.equal(report.comparison.previousMonth, "2025-12");
  // Created exactly at previous-month Beijing start: not "before" it,
  // so it stays out of the common sample (design: 早于上月月初).
  const edge = mkProject({ createdAt: "2025-11-30T16:00:00Z" }); // 2025-12-01 00:00 Beijing
  const edgeReport = monthlyReportForOrg({
    org, month: "2026-01", projectReports: [entryOf(edge, rep)],
  });
  assert.equal(edgeReport.comparison.commonSampleProjects, 0);
  const justBefore = mkProject({ createdAt: "2025-11-30T15:59:59Z" });
  assert.equal(monthlyReportForOrg({
    org, month: "2026-01", projectReports: [entryOf(justBefore, rep)],
  }).comparison.commonSampleProjects, 1);
});

test("dedupe ledger: replay after event truncation still dedupes", () => {
  const store = [];
  const ledger = [];
  const event = modelCostEventFromGenerationUsage({
    projectId: "prj_1", jobId: "job_1", callId: "call_1", usage: { total_tokens: 9 },
  });
  assert.equal(recordGenerationModelCost(store, event, ledger).recorded, true);
  store.length = 0; // simulate 5000-cap truncation dropping the event
  const replay = recordGenerationModelCost(store, event, ledger);
  assert.equal(replay.duplicate, true);
  assert.equal(store.length, 0);
});

test("outbox: terminal job closes started as uncollected gap", () => {
  const job = {
    id: "job_9", projectId: "prj_1", state: "failed",
    usageOutbox: [{ callId: "call_1", status: "started" }],
  };
  const store = [];
  const summary = flushGenerationUsageOutbox({ jobStore: [job], metricEventStore: store });
  assert.equal(job.usageOutbox[0].status, "uncollected");
  assert.equal(summary.uncollected, 1);
  assert.equal(store.length, 1);
  assert.equal(store[0].type, "model_usage_gap");
  assert.equal(store[0].dedupeKey, "usage_gap:generation:job_9:call_1");
});

test("metrics: strict numerics reject false/empty; truncated history flagged", () => {
  const m = computeCommercialMetrics({
    projects: [cust], jobs: [], metricEventsTruncated: true,
    metricEvents: [
      { type: "model_cost", projectId: "prj_1", costCny: false, at: "2026-12-01T00:00:00Z" },
      { type: "model_cost", projectId: "prj_1", costCny: "", at: "2026-12-01T00:00:00Z" },
      genEvent(),
    ],
  });
  assert.equal(m.costPerSite, null);
  assert.equal(m.historyComplete, false);
  assert.match(m.generationTokenNote, /不完整/);
});


// ------------------------------------------------- GEO / site-agent usage

test("geo/agent events: scoped dedupeKey, token-only price_pending, no jobId", () => {
  const geo = modelCostEventFromUsage({
    origin: "geo_draft", projectId: "prj_1", scopeId: "geo_1", callId: "call_1",
    usage: { prompt_tokens: 30, completion_tokens: 12 },
  });
  assert.equal(geo.origin, "geo_draft");
  assert.equal(geo.source, "geo_draft_provider_usage");
  assert.equal(geo.dedupeKey, "geo_draft:geo_1:call_1");
  assert.equal(geo.tokens, 42);
  assert.equal(geo.billingStatus, "price_pending");
  assert.ok(!("costCny" in geo));
  assert.ok(!("jobId" in geo));
  const agent = modelCostEventFromUsage({
    origin: "site_agent", projectId: "prj_1", scopeId: "agent_1", callId: "call_2",
    usage: { total_tokens: 9 },
  });
  assert.equal(agent.dedupeKey, "site_agent:agent_1:call_2");
  // Unknown origin / missing scope / no usage => no event, never invented.
  assert.equal(modelCostEventFromUsage({
    origin: "admin", projectId: "prj_1", scopeId: "s", callId: "c",
    usage: { total_tokens: 1 },
  }), null);
  assert.equal(modelCostEventFromUsage({
    origin: "geo_draft", projectId: "prj_1", callId: "c",
    usage: { total_tokens: 1 },
  }), null);
  assert.equal(modelCostEventFromUsage({
    origin: "site_agent", projectId: "prj_1", scopeId: "s", callId: "c", usage: null,
  }), null);
});

test("request outbox: parallel entries record once; boot closes started as gap", () => {
  const store = [];
  const ledger = [];
  const outbox = [
    { callId: "c1", origin: "geo_draft", scopeId: "geo_1", projectId: "prj_1",
      status: "pending", usage: { total_tokens: 10 } },
    { callId: "c2", origin: "geo_draft", scopeId: "geo_1", projectId: "prj_1",
      status: "pending", usage: { total_tokens: 20 } },
    { callId: "c3", origin: "site_agent", scopeId: "agent_1", projectId: "prj_1",
      status: "started" },
    { callId: "c4", origin: "site_agent", scopeId: "agent_1", projectId: "prj_1",
      status: "pending", usage: null },
  ];
  // In-process drain must not close an in-flight started entry.
  const first = flushModelUsageOutbox({
    outboxStore: outbox, metricEventStore: store, dedupeLedger: ledger,
  });
  assert.deepEqual(first, { recorded: 2, duplicates: 0, noUsage: 1, uncollected: 1, pending: 0 });
  assert.equal(outbox[2].status, "started");
  // Crash replay of a recorded entry dedupes by key + ledger.
  outbox[0].status = "pending";
  const replay = flushModelUsageOutbox({
    outboxStore: outbox, metricEventStore: store, dedupeLedger: ledger,
  });
  assert.equal(replay.duplicates, 1);
  assert.equal(store.length, 2);
  // Boot drain closes the orphaned started entry as an explicit gap.
  const boot = flushModelUsageOutbox({
    outboxStore: outbox, metricEventStore: store, dedupeLedger: ledger,
    closeRequestStarted: true,
  });
  assert.equal(outbox[2].status, "uncollected");
  assert.equal(boot.uncollected, 1);
  // Gap is disclosed as a model_usage_gap event, never as tokens/cost.
  assert.equal(store.length, 3);
  const gap = store.find((e) => e.type === "model_usage_gap");
  assert.equal(gap.dedupeKey, "usage_gap:site_agent:agent_1:c3");
  assert.ok(!("tokens" in gap) && !("costCny" in gap));
  // Replaying the boot drain does not duplicate the gap event.
  flushModelUsageOutbox({
    outboxStore: outbox, metricEventStore: store, dedupeLedger: ledger,
    closeRequestStarted: true,
  });
  assert.equal(store.length, 3);
});

test("metrics: tokens split by origin; generation total keeps exact meaning", () => {
  const events = [
    genEvent(),
    { id: "mce_g", type: "model_cost", projectId: "prj_1", origin: "geo_draft",
      dedupeKey: "geo_draft:geo_1:c1", tokens: 42, billingStatus: "price_pending",
      at: "2026-12-01T00:00:00Z" },
    { id: "mce_a", type: "model_cost", projectId: "prj_1", origin: "site_agent",
      dedupeKey: "site_agent:agent_1:c2", tokens: 9, billingStatus: "price_pending",
      at: "2026-12-01T00:00:00Z" },
    // Duplicate replay of the GEO event counts once.
    { id: "mce_g2", type: "model_cost", projectId: "prj_1", origin: "geo_draft",
      dedupeKey: "geo_draft:geo_1:c1", tokens: 42, billingStatus: "price_pending",
      at: "2026-12-01T00:00:00Z" },
  ];
  const m = computeCommercialMetrics({ projects: [cust], jobs: [], metricEvents: events });
  assert.equal(m.totalGenerationTokens, 150);
  assert.deepEqual(m.tokensByOrigin, { generation: 150, geo_draft: 42, site_agent: 9 });
  assert.equal(m.totalModelTokens, 201);
  assert.equal(m.sample.generationUsageEvents, 1);
  assert.equal(m.sample.modelUsageEvents, 3);
  assert.deepEqual(m.sample.modelUsageEventsByOrigin,
    { generation: 1, geo_draft: 1, site_agent: 1 });
  assert.equal(m.costPerSite, null); // token-only never poses as cost
  assert.match(m.costNote, /GEO 草稿 1 \/ 站点助手 1/);
  // GEO-only sample: generation stays null, model total is real.
  const geoOnly = computeCommercialMetrics({
    projects: [cust], jobs: [], metricEvents: [events[1]],
  });
  assert.equal(geoOnly.totalGenerationTokens, null);
  assert.equal(geoOnly.totalModelTokens, 42);
  assert.equal(geoOnly.tokensByOrigin.site_agent, null);
});

test("metrics: admin bill covering a GEO event counts billed cost once", () => {
  const billedGeo = {
    id: "mce_g", type: "model_cost", projectId: "prj_1", origin: "geo_draft",
    dedupeKey: "geo_draft:geo_1:c1", tokens: 42, costCny: 3,
    billingStatus: "billed", at: "2026-12-01T00:00:00Z",
  };
  const admin = {
    id: "met_1", type: "model_cost", projectId: "prj_1", origin: "admin",
    costCny: 5, relatedUsageEventIds: ["mce_g"], at: "2026-12-02T00:00:00Z",
  };
  const m = computeCommercialMetrics({
    projects: [cust], jobs: [], metricEvents: [billedGeo, admin],
  });
  assert.equal(m.costPerSite, 5); // not 8
  assert.equal(m.tokensByOrigin.geo_draft, 42); // tokens still reported
});
