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
    event.source = typeof body.source === "string" ? body.source.trim().slice(0, 60) : "admin_bill";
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
  const sumByProject = (type, field) => {
    const per = new Map();
    for (const e of metricEvents) {
      if (e.type !== type || !e.projectId) continue;
      if (cohortOf(e.projectId, e) !== "customer") continue;
      const v = finite(Number(e[field]));
      if (v === null || v < 0) continue;
      per.set(e.projectId, (per.get(e.projectId) || 0) + v);
    }
    return per;
  };
  const costPerProject = sumByProject("model_cost", "costCny");
  const humanPerProject = sumByProject("human_time", "minutes");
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
      costEvents: metricEvents.filter((e) => e.type === "model_cost").length,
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
    costNote: costPerProject.size
      ? `已录入真实账单的 ${costPerProject.size} 个客户站平均模型成本（元/站）；未录入站点不计入分母${metricEventsTruncated ? "；事件库已截断，历史账单可能不完整" : ""}`
      : "无 model_cost 账单事件，null=未知不编造；经管理员接口按真实账单录入后计算",
    costCoverage: { sitesWithCost: costPerProject.size, customerSites: custTotal },
    humanMinutesPerSite: humanPerProject.size
      ? round(totalOf(humanPerProject) / humanPerProject.size, 1) : null,
    humanNote: humanPerProject.size
      ? `已计时 ${humanPerProject.size} 个客户站平均人工分钟；manual_intervention 事件计数=${interventionCount}`
      : `人工计时未采集，null；manual_intervention 事件计数=${interventionCount}，经管理员接口录入 human_time 后计算`,
    humanCoverage: { sitesWithHumanTime: humanPerProject.size, customerSites: custTotal },
  };
}
