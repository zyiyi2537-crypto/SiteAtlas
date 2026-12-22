// Project services MVP (P1, 2026-12-18): custom-domain binding,
// data export, monthly report and renewal/expiry records.
//
// Honesty rules, same as the rest of SiteAtlas:
// - a domain is only "verified" after its TXT proof actually resolves;
//   routing/HTTPS for custom domains additionally needs ops enablement
//   (wildcard cert + vhost), so verified-but-not-routed is its own
//   explicit state, never presented as live.
// - the monthly report aggregates only records that exist (inquiries,
//   generation jobs, publish state, hosting health passed in by the
//   caller, GEO mirror summary when a mirror file exists). GEO stays
//   not_connected until the 独角兽GEO mirror is really configured.
// - renewal is a record + confirmation flow; no online payment is
//   faked. Expiry only moves when a renewal is confirmed.

import crypto from "node:crypto";

const str = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ---------------------------------------------------------- custom domain

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const RESERVED_DOMAINS = new Set(["atcode.asia", "localhost"]);

export function normalizeDomain(input) {
  let domain = str(input, 253).toLowerCase()
    .replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  if (!domain || domain.length > 253) return { ok: false, error: "请输入域名，例如 www.example.com" };
  if (/^\d+\.\d+\.\d+\.\d+$/.test(domain)) return { ok: false, error: "不能绑定 IP 地址，请填写域名" };
  const labels = domain.split(".");
  if (labels.length < 2 || labels.some((l) => !DOMAIN_LABEL.test(l))) {
    return { ok: false, error: "域名格式不正确，请填写如 www.example.com" };
  }
  if (/^\d+$/.test(labels.at(-1))) return { ok: false, error: "域名格式不正确" };
  if (RESERVED_DOMAINS.has(domain) || domain.endsWith(".atcode.asia")) {
    return { ok: false, error: "该域名为平台域名，不能绑定" };
  }
  return { ok: true, domain };
}

export function newDomainBinding(domain, { targetHost = "atcode.asia", at } = {}) {
  const token = crypto.randomBytes(16).toString("hex");
  return {
    domain,
    state: "pending_dns", // pending_dns -> verified_dns -> active
    verifyToken: token,
    targetHost,
    createdAt: at || new Date().toISOString(),
    verifiedAt: null,
    lastCheckedAt: null,
    lastCheckNote: null,
  };
}

export function dnsInstructions(binding) {
  if (!binding) return null;
  const isApex = binding.domain.split(".").length === 2;
  return {
    domain: binding.domain,
    state: binding.state,
    records: [
      {
        type: "TXT",
        host: `_siteatlas-verify.${binding.domain}`,
        value: `siteatlas-verify=${binding.verifyToken}`,
        purpose: "证明域名归您所有（验证必需）",
      },
      isApex
        ? {
          type: "ALIAS/ANAME（或服务商支持的扁平 CNAME）",
          host: binding.domain,
          value: binding.targetHost,
          purpose: "把根域名指向 SiteAtlas 托管；若服务商不支持，请改绑 www 子域名",
        }
        : {
          type: "CNAME",
          host: binding.domain,
          value: binding.targetHost,
          purpose: "把该子域名指向 SiteAtlas 托管",
        },
    ],
    note: "DNS 生效通常需要几分钟到数小时。TXT 验证通过后状态变为「已验证」；"
      + "自定义域名正式对外访问还需服务方开启路由与 HTTPS 证书，未开启前请继续使用平台地址，"
      + "控制台不会把未开通状态显示为已上线。",
  };
}

// Check the TXT proof. `resolveTxt` is injectable for tests; the
// console passes node:dns/promises resolveTxt.
export async function verifyDomainBinding(binding, { resolveTxt, routingEnabled = false, at } = {}) {
  if (!binding) return { ok: false, error: "尚未绑定域名" };
  const now = at || new Date().toISOString();
  binding.lastCheckedAt = now;
  let records;
  try {
    records = await Promise.race([
      resolveTxt(`_siteatlas-verify.${binding.domain}`),
      new Promise((_, reject) => setTimeout(
        () => reject(Object.assign(new Error("dns timeout"), { code: "ETIMEOUT" })), 8000)),
    ]);
  } catch (error) {
    binding.lastCheckNote = `未查到验证 TXT 记录（${error?.code || "DNS 查询失败"}），请确认记录已添加并等待生效。`;
    return { ok: true, verified: false, binding };
  }
  const flat = (Array.isArray(records) ? records : [])
    .map((r) => (Array.isArray(r) ? r.join("") : String(r)));
  const expected = `siteatlas-verify=${binding.verifyToken}`;
  if (!flat.some((r) => r.trim() === expected)) {
    binding.lastCheckNote = "已查到 TXT 记录，但内容与验证值不一致，请按控制台给出的值修正。";
    return { ok: true, verified: false, binding };
  }
  binding.verifiedAt = binding.verifiedAt || now;
  binding.state = routingEnabled ? "active" : "verified_dns";
  binding.lastCheckNote = routingEnabled
    ? "TXT 验证通过，自定义域名已开通。"
    : "TXT 验证通过。路由与 HTTPS 证书待服务方开启，开通前站点仍通过平台地址访问。";
  return { ok: true, verified: true, binding };
}

export function publicDomain(binding) {
  if (!binding) return null;
  return {
    domain: binding.domain,
    state: binding.state,
    stateLabel: {
      pending_dns: "待完成 DNS 验证",
      verified_dns: "已验证，待服务方开通路由与证书",
      active: "已开通",
    }[binding.state] || binding.state,
    verifiedAt: binding.verifiedAt,
    lastCheckedAt: binding.lastCheckedAt,
    lastCheckNote: binding.lastCheckNote,
    instructions: dnsInstructions(binding),
  };
}

// ---------------------------------------------------------- data export

// Whitelist export: the customer's own project/materials/content/
// inquiries, never credentials, sessions, tokens or other tenants.
export function buildExportBundle({ project, leads = [], order = null, assetFiles = [], exportedAt } = {}) {
  const assets = (project.assets || []).map((a) => {
    const file = assetFiles.find((f) => f.id === a.id);
    return {
      id: a.id, fileName: a.fileName, originalName: a.originalName || null,
      alt: a.alt || "", kind: a.kind || null,
      ...(file?.base64 ? { base64: file.base64 } : { omitted: file?.omitted || "文件未包含（过大或缺失）" }),
    };
  });
  return {
    format: "siteatlas-export-v1",
    exportedAt: exportedAt || new Date().toISOString(),
    note: "本文件包含您项目的数据（资料、站点内容、图片、询盘）。图片以 base64 内嵌于 assets[].base64，可解码还原。",
    project: {
      id: project.id, name: project.name, slug: project.slug,
      language: project.language, style: project.style, colors: project.colors,
      status: project.status, createdAt: project.createdAt, updatedAt: project.updatedAt,
      generatedAt: project.generatedAt || null,
      publish: project.publish
        ? { publishedAt: project.publish.publishedAt, url: project.publish.url }
        : null,
      domain: project.domain
        ? { domain: project.domain.domain, state: project.domain.state }
        : null,
    },
    materials: project.materials,
    siteContent: project.siteContent
      ? {
        draft: project.siteContent.draft || null,
        published: project.siteContent.published || null,
        draftRevision: project.siteContent.draftRevision ?? null,
        publishedRevision: project.siteContent.publishedRevision ?? null,
      }
      : null,
    assets,
    inquiries: leads.map((l) => ({
      createdAt: l.createdAt, company: l.company || "", contactPerson: l.contactPerson || "",
      email: l.email || "", phone: l.phone || "", countryRegion: l.countryRegion || "",
      productLine: l.productLine || "", message: l.message || "",
    })),
    order: order
      ? {
        status: order.status, packageName: order.package?.name || null,
        createdAt: order.createdAt, renewal: publicRenewal(order),
      }
      : null,
  };
}

// ---------------------------------------------------------- monthly report

export function parseMonth(input, now = new Date()) {
  const m = /^(\d{4})-(\d{2})$/.exec(str(input, 7));
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[1]}-${m[2]}`;
  // Default month is the Beijing (UTC+8) month, matching G-15's
  // 北京时间日期口径; UTC slicing would flip the month 8h early.
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 7);
}

export function previousMonth(month) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

// Beijing-month bucketing: an inquiry at 2026-12-31T17:00Z is already
// 2027-01-01 in Beijing and belongs to the January report.
export function beijingMonthOf(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return null;
  return new Date(t + 8 * 3600000).toISOString().slice(0, 7);
}
const inMonth = (iso, month) => beijingMonthOf(iso) === month;

// ---------------------------------------------------------- S5 health history
//
// One observation per Beijing month on the project record. A real
// health check appends idempotently by checkId; within a month the
// latest checkedAt wins. Only status fields are stored — never
// credentials or request/response bodies. A report for a past month
// reads that month's snapshot or reports unknown; a live check today
// never backfills history (S678-NEXT-DESIGN A.5).
export function appendHealthMonthlySnapshot(project, healthCheck, { checkId, at } = {}) {
  if (!project || !healthCheck || typeof healthCheck !== "object") return null;
  const checkedAt = healthCheck.checkedAt || at || new Date().toISOString();
  const month = beijingMonthOf(checkedAt);
  const status = str(healthCheck.status, 60);
  if (!month || !status) return null;
  if (!Array.isArray(project.healthMonthlySnapshots)) project.healthMonthlySnapshots = [];
  const entry = {
    month,
    checkId: str(checkId || healthCheck.checkId, 80) || null,
    checkedAt,
    status,
    latencyMs: Number.isFinite(healthCheck.latencyMs) && healthCheck.latencyMs >= 0
      ? Math.round(healthCheck.latencyMs) : null,
    source: "s5",
  };
  // Observation history, not one slot per month: a report generated
  // mid-month must still find the latest check at or before its
  // generatedAt even after a newer check lands. checkId replay is a
  // no-op returning the original observation (a changed payload
  // under the same checkId never rewrites history).
  if (entry.checkId) {
    const replay = project.healthMonthlySnapshots.find((h) => h.checkId === entry.checkId);
    if (replay) return replay;
  }
  project.healthMonthlySnapshots.push(entry);
  project.healthMonthlySnapshots.sort(
    (a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt));
  const months = [...new Set(project.healthMonthlySnapshots.map((h) => h.month))]
    .sort().reverse().slice(0, 36);
  project.healthMonthlySnapshots = project.healthMonthlySnapshots
    .filter((h) => months.includes(h.month)).slice(0, 200);
  return entry;
}

// The health observation that belongs to `month`, or null. Only a
// check inside the month and not after `asOf` counts; the legacy
// project.health field counts only when its checkedAt is in-month
// (no timestamp => no backfill).
export function healthSnapshotForMonth(project, month, { asOf } = {}) {
  const m = parseMonth(month);
  const asOfMs = asOf ? Date.parse(asOf) : null;
  const usable = (checkedAt) => beijingMonthOf(checkedAt) === m
    && (asOfMs === null || !Number.isFinite(asOfMs) || Date.parse(checkedAt) <= asOfMs);
  const snap = (Array.isArray(project?.healthMonthlySnapshots)
    ? project.healthMonthlySnapshots : [])
    .filter((h) => h.month === m && usable(h.checkedAt))
    .sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt))[0];
  if (snap) {
    return {
      status: snap.status, checkedAt: snap.checkedAt,
      latencyMs: snap.latencyMs ?? null, source: snap.source || "s5",
    };
  }
  const legacy = project?.health;
  if (legacy && str(legacy.status, 60) && usable(legacy.checkedAt)) {
    return {
      status: legacy.status, checkedAt: legacy.checkedAt,
      latencyMs: Number.isFinite(legacy.latencyMs) ? legacy.latencyMs : null,
      source: "legacy",
    };
  }
  return null;
}

// geoMirror: null when no mirror is configured (honest not_connected),
// otherwise a whitelist summary object supplied by the caller:
// { syncedAt, brandMentions?, citations?, queries?, demo?, source? }.
// demo=true is the labelled GEO fixture (未接通独角兽GEO) and is
// reported as demo here, never as connected real data.
export function monthlyReport({ project, leads = [], jobs = [], order = null, health = null, geoMirror = null, month, generatedAt } = {}) {
  const m = parseMonth(month);
  const prev = previousMonth(m);
  const monthLeads = leads.filter((l) => inMonth(l.createdAt, m));
  const prevLeads = leads.filter((l) => inMonth(l.createdAt, prev));
  const monthJobs = jobs.filter((j) => inMonth(j.createdAt, m));
  const prevJobs = jobs.filter((j) => inMonth(j.createdAt, prev));
  const byCountry = {};
  for (const l of monthLeads) {
    const key = str(l.countryRegion, 80) || "未填写";
    byCountry[key] = (byCountry[key] || 0) + 1;
  }
  const genAt = generatedAt || new Date().toISOString();
  // Health belongs to the month it was checked in: prefer the stored
  // S5 monthly snapshot; a caller-supplied live check counts only
  // when it was actually taken inside the report month (and not
  // after generatedAt). Otherwise unknown — never backfilled.
  const snapshotHealth = healthSnapshotForMonth(project, m, { asOf: genAt });
  const liveHealth = !snapshotHealth && health && str(health.status, 60)
    && beijingMonthOf(health.checkedAt) === m
    && Date.parse(health.checkedAt) <= Date.parse(genAt)
    ? { status: health.status, checkedAt: health.checkedAt } : null;
  const resolvedHealth = snapshotHealth || liveHealth;
  return {
    format: "siteatlas-monthly-report-v1",
    month: m,
    timezone: "Asia/Shanghai",
    frozen: false,
    generatedAt: genAt,
    project: { name: project.name, slug: project.slug, status: project.status },
    hosting: {
      published: Boolean(project.publish),
      publishedAt: project.publish?.publishedAt || null,
      url: project.publish ? `/sites/${project.slug}/` : null,
      domain: project.domain
        ? { domain: project.domain.domain, state: project.domain.state }
        : null,
      health: resolvedHealth
        ? {
          status: resolvedHealth.status, checkedAt: resolvedHealth.checkedAt,
          note: snapshotHealth
            ? "该月 S5 健康检查快照"
            : "报告生成时健康检查（属报告月份）",
        }
        : {
          status: "unknown", checkedAt: null,
          note: "该月无健康检查记录，不以其他月份检查回填",
        },
    },
    inquiries: {
      total: monthLeads.length,
      cumulativeTotal: leads.length,
      byCountryRegion: byCountry,
      latestAt: monthLeads.length
        ? monthLeads.map((l) => l.createdAt).sort().at(-1) : null,
    },
    generation: {
      jobsInMonth: monthJobs.length,
      succeeded: monthJobs.filter((j) => j.state === "ready").length,
      failed: monthJobs.filter((j) => j.state === "failed").length,
    },
    // 环比 vs previous Beijing month. Counts are real records, so a
    // delta is arithmetic, not an estimate; pct is null when the
    // previous month had no sample (never divide by zero into ∞%).
    comparison: {
      previousMonth: prev,
      inquiries: {
        current: monthLeads.length, previous: prevLeads.length,
        delta: monthLeads.length - prevLeads.length,
        deltaPct: prevLeads.length
          ? Math.round(((monthLeads.length - prevLeads.length) / prevLeads.length) * 1000) / 10
          : null,
      },
      generationSucceeded: {
        current: monthJobs.filter((j) => j.state === "ready").length,
        previous: prevJobs.filter((j) => j.state === "ready").length,
      },
    },
    geo: geoMirror
      ? {
        status: geoMirror.status || (geoMirror.demo ? "demo" : "connected"),
        demo: geoMirror.demo === true,
        source: geoMirror.demo
          ? "演示数据（未接通独角兽GEO）"
          : geoMirror.status === "scope_mismatch"
            ? "工作区映射已变更，旧镜像已停止展示"
            : "本地 GEO 镜像数据",
        syncedAt: geoMirror.syncedAt || null,
        brandMentions: Number.isFinite(geoMirror.brandMentions) ? geoMirror.brandMentions : null,
        citations: Number.isFinite(geoMirror.citations) ? geoMirror.citations : null,
        queries: Number.isFinite(geoMirror.queries) ? geoMirror.queries : null,
        avgVisibility: Number.isFinite(geoMirror.avgVisibility) ? geoMirror.avgVisibility : null,
        trendPct: Number.isFinite(geoMirror.trendPct) ? geoMirror.trendPct : null,
        sentimentScore: Number.isFinite(geoMirror.sentimentScore) ? geoMirror.sentimentScore : null,
        topCompetitor: geoMirror.topCompetitor || null,
        label: geoMirror.label || null,
        note: geoMirror.demo
          ? "GEO 尚未接通独角兽GEO，以上为明确标注的演示数据，不代表真实监测结果。"
          : geoMirror.status === "scope_mismatch"
            ? "独角兽GEO key/workspace 已变更，旧镜像属于其他数据范围，本报告不展示其数字；核对配置并重新同步后恢复。"
            : geoMirror.partial
              ? "最近一次同步部分数据集未更新，相关板块为上一镜像数据；字段缺失显示为 null，不做估算填充。"
              : "数值为镜像同步时点的统计；字段缺失显示为 null，不做估算填充。",
      }
      : {
        status: "not_connected",
        reason: "独角兽GEO API key / 本地镜像未配置",
        note: "GEO 未开通且无镜像数据，本报告不包含 GEO 数据。",
      },
    renewal: order ? publicRenewal(order) : null,
  };
}

// G-15/G-16 frozen snapshot: once frozen for a month, the report is
// immutable — later data changes never rewrite a delivered month.
// Freezing the same month again returns the existing snapshot.
export function freezeMonthlyReport(store, report, { at } = {}) {
  if (!Array.isArray(store)) throw new Error("monthly report store must be an array");
  const existing = store.find((r) => r.month === report.month && r.frozen);
  if (existing) return { report: existing, created: false };
  const frozen = JSON.parse(JSON.stringify(report));
  frozen.frozen = true;
  frozen.frozenAt = at || new Date().toISOString();
  frozen.snapshotId = `mrep_${crypto.randomBytes(8).toString("base64url")}`;
  frozen.contentHash = crypto.createHash("sha256")
    .update(JSON.stringify({ ...frozen, contentHash: undefined, snapshotId: undefined }))
    .digest("hex");
  store.unshift(frozen);
  // Retention by report month, not insertion order: backfilling an
  // old month must never evict the newest reports.
  if (store.length > 36) {
    const keep = new Set([...store]
      .sort((a, b) => b.month.localeCompare(a.month)).slice(0, 36));
    for (let i = store.length - 1; i >= 0; i -= 1) {
      if (!keep.has(store[i])) store.splice(i, 1);
    }
  }
  return { report: frozen, created: true };
}

// ---------------------------------------------------------- org monthly report
//
// Organization-level rollup of the per-project monthly reports
// (S678-NEXT-DESIGN A). Pure aggregation over entries the caller has
// already scoped to one org — this function never sees other orgs'
// projects. Null semantics: no included project report => inquiry /
// generation totals are null (unknown), while a project that exists
// with zero records contributes a real 0. GEO demo projects are
// labelled and never enter the real GEO sums; missing GEO numbers
// stay null. The draft is view/export only — freezing stores a
// snapshot, nothing is sent anywhere.
const finiteOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// Start instant (UTC ms) of a Beijing month: 2026-11 begins
// 2026-10-31T16:00:00Z.
export function beijingMonthStartMs(month) {
  const [y, m] = parseMonth(month).split("-").map(Number);
  return Date.UTC(y, m - 1, 1) - 8 * 3600000;
}

export function monthlyReportForOrg({ org, projectReports = [], month, generatedAt } = {}) {
  const m = parseMonth(month);
  const prev = previousMonth(m);
  const prevStartMs = beijingMonthStartMs(prev);
  const entries = Array.isArray(projectReports) ? projectReports : [];
  // A report for another month is not this month's data: it counts
  // as missing (disclosed in sample), never silently aggregated.
  const included = entries.filter((e) => e && e.report
    && typeof e.report === "object" && e.report.month === m);
  const hasSample = included.length > 0;

  const projects = included.map((e) => {
    const r = e.report;
    return {
      projectId: e.projectId,
      projectName: r.project?.name ?? null,
      slug: r.project?.slug ?? null,
      snapshotId: e.snapshotId ?? null,
      contentHash: e.contentHash ?? null,
      frozen: e.frozen === true,
      inquiries: {
        total: finiteOrNull(r.inquiries?.total),
        latestAt: r.inquiries?.latestAt ?? null,
      },
      generation: {
        jobsInMonth: finiteOrNull(r.generation?.jobsInMonth),
        succeeded: finiteOrNull(r.generation?.succeeded),
        failed: finiteOrNull(r.generation?.failed),
      },
      hosting: {
        published: r.hosting?.published === true,
        health: {
          status: str(r.hosting?.health?.status, 60) || "unknown",
          checkedAt: r.hosting?.health?.checkedAt ?? null,
        },
      },
      geo: {
        status: ["connected", "demo", "not_connected"].includes(r.geo?.status)
          ? r.geo.status : "not_connected",
        demo: r.geo?.demo === true || r.geo?.status === "demo",
        source: r.geo?.source ?? null,
      },
    };
  });

  const sumField = (pick) => {
    let seen = false;
    let total = 0;
    for (const e of included) {
      const v = finiteOrNull(pick(e.report));
      if (v !== null) { seen = true; total += v; }
    }
    return seen ? total : null;
  };
  const byCountryRegion = {};
  for (const e of included) {
    for (const [key, count] of Object.entries(e.report.inquiries?.byCountryRegion || {})) {
      if (Number.isFinite(count)) byCountryRegion[key] = (byCountryRegion[key] || 0) + count;
    }
  }
  const latestAts = included.map((e) => e.report.inquiries?.latestAt).filter(Boolean).sort();

  const healthByStatus = {};
  let observedProjects = 0;
  for (const p of projects) {
    if (p.hosting.health.status === "unknown") continue;
    observedProjects += 1;
    healthByStatus[p.hosting.health.status] =
      (healthByStatus[p.hosting.health.status] || 0) + 1;
  }

  const geoStatusCounts = { connected: 0, demo: 0, not_connected: 0 };
  const demoProjects = [];
  for (const [i, p] of projects.entries()) {
    geoStatusCounts[p.geo.status] += 1;
    if (p.geo.demo) {
      demoProjects.push({
        projectId: p.projectId, projectName: p.projectName,
        source: p.geo.source || "演示数据（未接通独角兽GEO）",
        label: included[i].report.geo?.label ?? null,
        note: "GEO 演示数据，未接通独角兽GEO，不计入真实 GEO 汇总。",
      });
    }
  }
  // Real GEO sums: connected projects only, finite values only; a
  // field with no connected sample stays null, never 0.
  const geoRealField = (field) => {
    let seen = false;
    let total = 0;
    for (const e of included) {
      if (e.report.geo?.status !== "connected" || e.report.geo?.demo === true) continue;
      const v = finiteOrNull(e.report.geo?.[field]);
      if (v !== null) { seen = true; total += v; }
    }
    return seen ? total : null;
  };

  // Common-sample 环比: only projects known to exist before the
  // previous Beijing month began, whose report comparison actually
  // targets that month. New projects count in the month totals but
  // never in the comparison; an unknown creation time cannot prove
  // existence, so it stays out too.
  const common = included.filter((e) => {
    if (e.report.comparison?.previousMonth !== prev) return false;
    const createdMs = Date.parse(e.projectCreatedAt || "");
    return Number.isFinite(createdMs) && createdMs < prevStartMs;
  });
  const commonSum = (pick) => {
    if (!common.length) return null;
    let seen = false;
    let total = 0;
    for (const e of common) {
      const v = finiteOrNull(pick(e.report.comparison));
      if (v !== null) { seen = true; total += v; }
    }
    return seen ? total : null;
  };
  const cmpInqCurrent = commonSum((c) => c?.inquiries?.current);
  const cmpInqPrevious = commonSum((c) => c?.inquiries?.previous);

  return {
    format: "siteatlas-org-monthly-report-v1",
    org: { id: org?.id ?? null, name: org?.name ?? null },
    month: m,
    timezone: "Asia/Shanghai",
    generatedAt: generatedAt || new Date().toISOString(),
    frozen: false,
    sample: {
      projectCount: entries.length,
      projectReportsIncluded: included.length,
      projectReportsMissing: entries.length - included.length,
      // Missing is not zero: totals cover included reports only and
      // partial says so wherever the report is shown.
      partial: included.length < entries.length,
      missingProjectIds: entries
        .filter((e) => !included.includes(e)).map((e) => e?.projectId ?? null),
      commonSampleProjects: common.length,
    },
    projects,
    inquiries: {
      total: hasSample ? sumField((r) => r.inquiries?.total) : null,
      byCountryRegion,
      latestAt: latestAts.length ? latestAts.at(-1) : null,
    },
    generation: {
      jobsInMonth: hasSample ? sumField((r) => r.generation?.jobsInMonth) : null,
      succeeded: hasSample ? sumField((r) => r.generation?.succeeded) : null,
      failed: hasSample ? sumField((r) => r.generation?.failed) : null,
    },
    hosting: {
      publishedProjects: projects.filter((p) => p.hosting.published).length,
      unpublishedProjects: projects.filter((p) => !p.hosting.published).length,
      health: {
        byStatus: healthByStatus,
        observedProjects,
        unknownProjects: projects.length - observedProjects,
      },
    },
    geo: {
      statusCounts: geoStatusCounts,
      real: {
        brandMentions: geoRealField("brandMentions"),
        citations: geoRealField("citations"),
        queries: geoRealField("queries"),
      },
      demoProjects,
      note: demoProjects.length
        ? "含 GEO 演示项目（已标注），演示数据不计入真实 GEO 汇总；真实字段无接通样本时为 null。"
        : "GEO 真实汇总仅含已接通项目；无接通样本时字段为 null，不补零。",
    },
    comparison: {
      previousMonth: prev,
      definition: "同一组已知存在于上月月初的项目",
      commonSampleProjects: common.length,
      excludedProjects: included.length - common.length,
      inquiries: {
        current: cmpInqCurrent,
        previous: cmpInqPrevious,
        delta: cmpInqCurrent !== null && cmpInqPrevious !== null
          ? cmpInqCurrent - cmpInqPrevious : null,
        deltaPct: cmpInqCurrent !== null && cmpInqPrevious
          ? Math.round(((cmpInqCurrent - cmpInqPrevious) / cmpInqPrevious) * 1000) / 10
          : null,
      },
      generationSucceeded: {
        current: commonSum((c) => c?.generationSucceeded?.current),
        previous: commonSum((c) => c?.generationSucceeded?.previous),
      },
    },
    sourceSnapshots: included
      .filter((e) => e.snapshotId)
      .map((e) => ({
        projectId: e.projectId, snapshotId: e.snapshotId,
        contentHash: e.contentHash ?? null,
      })),
    deliveryNote: "组织月报草稿仅供查看与导出；冻结只保存快照，不自动发送邮件/短信。",
  };
}

// Freeze an org report into the shared orgMonthlyReports store,
// keyed (orgId, month) and idempotent like the project snapshot.
// Retention keeps the newest 36 months per org; pruning one org
// never touches another org's snapshots. The snapshot carries its
// own project summary copies, so it stays readable even if project
// snapshots are later pruned.
export function freezeOrgMonthlyReport(store, report, { at } = {}) {
  if (!Array.isArray(store)) throw new Error("org monthly report store must be an array");
  const orgId = report?.org?.id;
  if (!orgId || !report?.month) throw new Error("org report needs org.id and month to freeze");
  const existing = store.find((r) => r.orgId === orgId && r.month === report.month && r.frozen);
  if (existing) return { report: existing, created: false };
  const frozen = JSON.parse(JSON.stringify(report));
  frozen.orgId = orgId;
  frozen.frozen = true;
  frozen.frozenAt = at || new Date().toISOString();
  frozen.snapshotId = `orep_${crypto.randomBytes(8).toString("base64url")}`;
  frozen.contentHash = crypto.createHash("sha256")
    .update(JSON.stringify({ ...frozen, contentHash: undefined, snapshotId: undefined }))
    .digest("hex");
  store.unshift(frozen);
  const mine = store.filter((r) => r.orgId === orgId)
    .sort((a, b) => b.month.localeCompare(a.month));
  if (mine.length > 36) {
    const drop = new Set(mine.slice(36));
    for (let i = store.length - 1; i >= 0; i -= 1) {
      if (drop.has(store[i])) store.splice(i, 1);
    }
  }
  return { report: frozen, created: true };
}

// Collect org report entries: reuse each project's frozen snapshot
// for the month when present, otherwise build a temporary report via
// buildReport(project). Preview is read-only — buildReport for a
// preview must not write storage. A project whose report cannot be
// built counts as missing (disclosed in sample), never silently
// dropped and never fabricated.
export function orgProjectReportEntries({ projects = [], month, buildReport, orgId } = {}) {
  const m = parseMonth(month);
  return projects.map((project) => {
    if (orgId && project.orgId !== orgId) {
      return {
        projectId: project.id, projectCreatedAt: project.createdAt || null,
        report: null, snapshotId: null, contentHash: null, frozen: false,
        buildError: "项目不属于该组织",
      };
    }
    const frozen = (Array.isArray(project.monthlyReports) ? project.monthlyReports : [])
      .find((r) => r.month === m && r.frozen);
    if (frozen) {
      return {
        projectId: project.id, projectCreatedAt: project.createdAt || null,
        report: frozen, snapshotId: frozen.snapshotId || null,
        contentHash: frozen.contentHash || null, frozen: true,
      };
    }
    let report = null;
    let buildError = null;
    try {
      report = buildReport ? buildReport(project) : null;
    } catch (error) {
      buildError = String(error?.message || error).slice(0, 300);
    }
    return {
      projectId: project.id, projectCreatedAt: project.createdAt || null,
      report, snapshotId: null, contentHash: null, frozen: false,
      ...(buildError ? { buildError } : {}),
    };
  });
}

// Freeze orchestration: freeze each project's month report first
// (reusing existing snapshots), then aggregate and freeze the org
// report. If any project fails, no org snapshot is written; project
// snapshots already created stay and are reused on retry, so a
// retry converges instead of duplicating. Re-freezing a month that
// already has an org snapshot returns it untouched.
export function freezeOrgMonthlyReportOrchestrated({
  store, org, projects = [], month, generatedAt, buildReport, at,
} = {}) {
  const m = parseMonth(month);
  const existing = (Array.isArray(store) ? store : [])
    .find((r) => r.orgId === org?.id && r.month === m && r.frozen);
  if (existing) return { ok: true, report: existing, created: false, projectSnapshots: [] };
  const entries = [];
  const failedProjectIds = [];
  for (const project of projects) {
    if (org?.id && project.orgId !== org.id) {
      failedProjectIds.push(project.id);
      continue;
    }
    if (!Array.isArray(project.monthlyReports)) project.monthlyReports = [];
    const already = project.monthlyReports.find((r) => r.month === m && r.frozen);
    if (already) {
      entries.push({
        projectId: project.id, projectCreatedAt: project.createdAt || null,
        report: already, snapshotId: already.snapshotId || null,
        contentHash: already.contentHash || null, frozen: true,
      });
      continue;
    }
    try {
      const built = buildReport(project);
      if (!built || typeof built !== "object" || built.month !== m) {
        throw new Error("项目月报生成失败（月份不匹配）");
      }
      const { report: frozen } = freezeMonthlyReport(project.monthlyReports, built, { at });
      entries.push({
        projectId: project.id, projectCreatedAt: project.createdAt || null,
        report: frozen, snapshotId: frozen.snapshotId || null,
        contentHash: frozen.contentHash || null, frozen: true,
      });
    } catch {
      failedProjectIds.push(project.id);
    }
  }
  if (failedProjectIds.length) {
    return {
      ok: false, created: false, failedProjectIds,
      error: `${failedProjectIds.length} 个项目月报冻结失败，组织月报未冻结；已成功的项目快照保留，重试将复用。`,
    };
  }
  const draft = monthlyReportForOrg({
    org, projectReports: entries, month: m, generatedAt,
  });
  const { report, created } = freezeOrgMonthlyReport(store, draft, { at });
  return {
    ok: true, report, created,
    projectSnapshots: entries.map((e) => ({
      projectId: e.projectId, snapshotId: e.snapshotId, contentHash: e.contentHash,
    })),
  };
}

// ---------------------------------------------------------- renewal / expiry

export function ensureRenewal(order) {
  if (!order.renewal || typeof order.renewal !== "object") {
    order.renewal = {
      status: "trial", // trial -> pending_confirmation -> active -> expired
      expiresAt: null, // trial has no fabricated expiry
      history: [],
    };
  }
  if (!Array.isArray(order.renewal.history)) order.renewal.history = [];
  return order.renewal;
}

// Add months clamping to month-end (Jan 31 + 1mo = Feb 28, not Mar 3).
export function addMonthsClamped(date, months) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export function publicRenewal(order, now = new Date()) {
  if (!order) return null;
  const r = ensureRenewal(order);
  const expiresAt = r.expiresAt || null;
  const daysRemaining = expiresAt
    ? Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 86400000)
    : null;
  // Expired is derived from the date whatever the stored status is —
  // a pending request past expiry must not hide that service lapsed.
  // Exact timestamp comparison: ceil() days would hide the first
  // 24h past expiry as "0 days remaining, still active".
  const expired = expiresAt !== null && new Date(expiresAt).getTime() <= now.getTime();
  const status = expired && r.status !== "pending_confirmation" ? "expired" : r.status;
  const pending = r.history.find(
    (h) => h.id === r.pendingRecordId && h.status === "pending_confirmation") || null;
  return {
    status,
    statusLabel: {
      trial: "自助体验开通（无到期日，正式开通后确认）",
      pending_confirmation: expired
        ? "已到期，续费申请待服务方确认" : "续费申请待服务方确认",
      active: "已开通",
      expired: "已到期",
    }[status] || status,
    expiresAt,
    daysRemaining,
    expired,
    expiringSoon: !expired && daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 30,
    // S8 reminder schedule (30/7/1 days before expiry). Delivery is
    // in-console notification; no SMTP is faked.
    reminders: expiresAt ? [30, 7, 1].map((days) => ({
      daysBefore: days,
      at: new Date(new Date(expiresAt).getTime() - days * 86400000).toISOString(),
      due: daysRemaining !== null && daysRemaining <= days && daysRemaining >= 0,
    })) : [],
    pendingRequest: pending
      ? { id: pending.id, months: pending.months, at: pending.at } : null,
    priceStatus: "待定",
    price: null,
    history: r.history.slice(-20),
    note: "当前无在线支付，价格待定：续费先提交申请，服务方确认价格与开通条件后生效，到期日以确认结果为准。申请待确认期间可撤回。",
  };
}

// Customer requests a renewal; expiry does NOT move until confirmed.
export function requestRenewal(order, { months, by, at } = {}) {
  const m = Number(months);
  if (![1, 3, 6, 12].includes(m)) return { ok: false, error: "续费周期请选择 1 / 3 / 6 / 12 个月" };
  const r = ensureRenewal(order);
  if (r.status === "pending_confirmation") {
    return { ok: false, error: "已有续费申请待确认，请等待服务方处理" };
  }
  const now = at || new Date().toISOString();
  const record = {
    id: `ren_${crypto.randomBytes(8).toString("base64url")}`,
    type: "request", months: m, by: str(by, 200) || null, at: now,
    status: "pending_confirmation",
  };
  r.history.push(record);
  r.status = "pending_confirmation";
  r.pendingRecordId = record.id;
  return { ok: true, record, renewal: publicRenewal(order, new Date(now)) };
}

// Customer withdraws a pending request (previously pending was a
// dead end: no withdraw, no reject, duplicate requests blocked forever).
export function cancelRenewal(order, { by, at } = {}) {
  const r = ensureRenewal(order);
  const record = r.history.find((h) => h.id === r.pendingRecordId && h.status === "pending_confirmation");
  if (!record) return { ok: false, error: "没有待确认的续费申请可撤回" };
  const now = at || new Date().toISOString();
  record.status = "cancelled";
  record.cancelledBy = str(by, 200) || null;
  record.cancelledAt = now;
  delete r.pendingRecordId;
  r.status = r.expiresAt ? "active" : "trial";
  return { ok: true, record, renewal: publicRenewal(order, new Date(now)) };
}

// Ops/admin rejects a pending request with a reason; expiry untouched.
export function rejectRenewal(order, { by, at, reason } = {}) {
  const r = ensureRenewal(order);
  const record = r.history.find((h) => h.id === r.pendingRecordId && h.status === "pending_confirmation");
  if (!record) return { ok: false, error: "没有待确认的续费申请" };
  const now = at || new Date().toISOString();
  record.status = "rejected";
  record.rejectedBy = str(by, 200) || null;
  record.rejectedAt = now;
  record.rejectReason = str(reason, 500) || "服务方未确认本次续费申请";
  delete r.pendingRecordId;
  r.status = r.expiresAt ? "active" : "trial";
  return { ok: true, record, renewal: publicRenewal(order, new Date(now)) };
}

// Ops/admin confirms: expiry extends from max(now, current expiry).
export function confirmRenewal(order, { by, at, termsNote } = {}) {
  const r = ensureRenewal(order);
  const record = r.history.find((h) => h.id === r.pendingRecordId && h.status === "pending_confirmation");
  if (!record) return { ok: false, error: "没有待确认的续费申请" };
  const now = at ? new Date(at) : new Date();
  const base = r.expiresAt && new Date(r.expiresAt) > now ? new Date(r.expiresAt) : now;
  const expires = addMonthsClamped(base, record.months);
  r.expiresAt = expires.toISOString();
  r.status = "active";
  record.status = "confirmed";
  record.confirmedBy = str(by, 200) || null;
  record.confirmedAt = now.toISOString();
  // Terms-confirmation evidence without inventing a price: price
  // stays 待定 until pricing is decided; the note records what the
  // operator actually confirmed with the customer.
  record.priceStatus = "待定";
  record.price = null;
  record.termsNote = str(termsNote, 500) || null;
  record.expiresAt = r.expiresAt;
  delete r.pendingRecordId;
  if (r.history.length > 100) r.history = r.history.slice(-100);
  return { ok: true, record, renewal: publicRenewal(order, now) };
}
