// S6/S7/S8 surfaces + commercial metrics (2026-12-22 burn round):
// GEO missing-semantics + own-domain boundary + frozen report
// versions + draft citation-gap annotation; monthly report Beijing
// bucketing/环比/frozen snapshot; renewal cancel/reject/clamp/
// reminders; metrics cohort split + real cost/human event capture.
import assert from "node:assert/strict";
import test from "node:test";

import {
  computeCommercialMetrics, validateMetricEventInput,
} from "../src/commercial-metrics.js";
import {
  monthlyReport, freezeMonthlyReport, beijingMonthOf, previousMonth,
  publicRenewal, requestRenewal, confirmRenewal, cancelRenewal,
  rejectRenewal, addMonthsClamped,
} from "../src/project-services.js";
import {
  ensureGeo, buildGeoReport, generateArticleDrafts, geoOverview,
  isOwnDomainUrl, normalizeGeoConfig, GEO_DEMO_LABEL,
} from "../src/geo-console.js";

// ---------------------------------------------------------- metrics

const custProject = {
  id: "prj_c", orgId: "org_c", slug: "acme", name: "Acme 制造",
  materials: { company: { name: "Acme 制造有限公司" } },
  publish: { publishedAt: "2026-12-10T00:00:00Z" },
};
const testProject = {
  id: "prj_t", orgId: "org_t", slug: "metrics-test-site", name: "测试项目",
  materials: { company: { name: "虚拟测试公司" } }, publish: null,
};
const job = (projectId, state, start, end) => ({
  projectId, state, createdAt: start, startedAt: start, finishedAt: end,
});

test("metrics: no customer sample => nulls, test P95 separate", () => {
  const m = computeCommercialMetrics({
    projects: [testProject], users: [],
    jobs: [job("prj_t", "ready", "2026-12-01T00:00:00Z", "2026-12-01T00:01:00Z")],
    metricEvents: [],
  });
  assert.equal(m.unattendedRate, null);
  assert.equal(m.generationLatencyP95Ms, null); // test latency never poses as customer
  assert.equal(m.testGenerationLatencyP95Ms, 60000);
  assert.equal(m.costPerSite, null);
  assert.equal(m.humanMinutesPerSite, null);
  assert.equal(m.sample.testFirstGenerations, 1);
});

test("metrics: unattended window ends at first publish; cost/human from real events", () => {
  const m = computeCommercialMetrics({
    projects: [custProject], users: [],
    jobs: [job("prj_c", "ready", "2026-12-09T00:00:00Z", "2026-12-09T00:02:00Z")],
    metricEvents: [
      { type: "published", projectId: "prj_c", at: "2026-12-10T00:00:00Z" },
      // Intervention AFTER first publish (e.g. takedown) must not
      // retroactively break first-delivery 无人干预.
      { type: "manual_intervention", projectId: "prj_c", at: "2026-12-20T00:00:00Z", action: "takedown" },
      { type: "model_cost", projectId: "prj_c", at: "2026-12-11T00:00:00Z", costCny: 12.5 },
      { type: "model_cost", projectId: "prj_c", at: "2026-12-12T00:00:00Z", costCny: 7.5 },
      { type: "human_time", projectId: "prj_c", at: "2026-12-11T00:00:00Z", minutes: 30 },
    ],
  });
  assert.equal(m.unattendedRate, 1);
  assert.equal(m.generationLatencyP95Ms, 120000);
  assert.equal(m.costPerSite, 20);
  assert.equal(m.humanMinutesPerSite, 30);
  assert.equal(m.costCoverage.sitesWithCost, 1);

  const intervened = computeCommercialMetrics({
    projects: [custProject], users: [],
    jobs: [job("prj_c", "ready", "2026-12-09T00:00:00Z", "2026-12-09T00:02:00Z")],
    metricEvents: [
      { type: "manual_intervention", projectId: "prj_c", at: "2026-12-09T12:00:00Z" },
    ],
  });
  assert.equal(intervened.unattendedRate, 0);
});

test("metrics event validation: whitelisted, bounded, project-scoped", () => {
  assert.equal(validateMetricEventInput({ type: "model_cost", projectId: "p", costCny: 3 }).ok, true);
  assert.equal(validateMetricEventInput({ type: "model_cost", costCny: 3 }).ok, false);
  assert.equal(validateMetricEventInput({ type: "model_cost", projectId: "p", costCny: -1 }).ok, false);
  assert.equal(validateMetricEventInput({ type: "human_time", projectId: "p", minutes: 0 }).ok, false);
  assert.equal(validateMetricEventInput({ type: "fake", projectId: "p" }).ok, false);
  // Number(null)/Number("")/Number(false) === 0 must not pose as a bill.
  for (const bad of [null, "", false, undefined]) {
    assert.equal(validateMetricEventInput({ type: "model_cost", projectId: "p", costCny: bad }).ok, false);
  }
  assert.equal(validateMetricEventInput({ type: "model_cost", projectId: "p", costCny: 0 }).ok, true);
  const v = validateMetricEventInput({ type: "human_time", projectId: "p", minutes: 15, email: "x@y.z" });
  assert.equal(v.ok, true);
  assert.ok(!("email" in v.event)); // no PII passthrough
});

// ---------------------------------------------------------- monthly report

test("monthly report: Beijing bucketing + 环比 null pct without prev sample", () => {
  assert.equal(beijingMonthOf("2026-12-31T17:00:00Z"), "2027-01");
  assert.equal(previousMonth("2027-01"), "2026-12");
  const report = monthlyReport({
    project: { name: "示例", slug: "example", status: "published", publish: null },
    leads: [
      { createdAt: "2026-12-31T17:00:00Z", countryRegion: "德国" }, // Beijing Jan
      { createdAt: "2026-12-15T00:00:00Z", countryRegion: "法国" },
    ],
    jobs: [], month: "2027-01",
  });
  assert.equal(report.timezone, "Asia/Shanghai");
  assert.equal(report.inquiries.total, 1);
  assert.equal(report.comparison.previousMonth, "2026-12");
  assert.equal(report.comparison.inquiries.previous, 1);
  assert.equal(report.comparison.inquiries.deltaPct, 0);

  const noPrev = monthlyReport({
    project: { name: "示例", slug: "example", status: "draft", publish: null },
    leads: [{ createdAt: "2026-12-15T00:00:00Z" }], jobs: [], month: "2026-12",
  });
  assert.equal(noPrev.comparison.inquiries.deltaPct, null);
});

test("monthly report freeze: immutable snapshot, re-freeze returns existing", () => {
  const store = [];
  const report = monthlyReport({
    project: { name: "示例", slug: "example", status: "draft", publish: null },
    leads: [], jobs: [], month: "2026-12",
  });
  const first = freezeMonthlyReport(store, report, { at: "2027-01-02T00:00:00Z" });
  assert.equal(first.created, true);
  assert.equal(first.report.frozen, true);
  assert.ok(first.report.contentHash);
  report.inquiries.total = 999; // later data must not rewrite snapshot
  const again = freezeMonthlyReport(store, report);
  assert.equal(again.created, false);
  assert.equal(again.report.inquiries.total, 0);
  assert.equal(store.length, 1);
});

// ---------------------------------------------------------- renewal

test("renewal: cancel/reject unblock, month-end clamp, reminders, price 待定", () => {
  assert.equal(addMonthsClamped(new Date("2027-01-31T00:00:00Z"), 1).toISOString(),
    "2027-02-28T00:00:00.000Z");

  const order = { id: "ord_1", orgId: "org_1", createdAt: "2026-12-01T00:00:00Z" };
  requestRenewal(order, { months: 12, at: "2026-12-18T00:00:00Z" });
  const cancelled = cancelRenewal(order, { by: "c@x.co", at: "2026-12-19T00:00:00Z" });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.renewal.status, "trial");
  assert.equal(cancelled.renewal.priceStatus, "待定");
  assert.equal(cancelled.renewal.price, null);

  requestRenewal(order, { months: 1, at: "2027-01-31T00:00:00Z" });
  const rejected = rejectRenewal(order, { by: "admin", reason: "价格未确认" });
  assert.equal(rejected.ok, true);
  assert.equal(rejected.record.rejectReason, "价格未确认");

  requestRenewal(order, { months: 1, at: "2027-01-31T00:00:00Z" });
  const confirmed = confirmRenewal(order, { at: "2027-01-31T00:00:00Z" });
  assert.equal(confirmed.renewal.expiresAt, "2027-02-28T00:00:00.000Z");
  const view = publicRenewal(order, new Date("2027-02-20T00:00:00Z"));
  assert.equal(view.expiringSoon, true);
  assert.ok(view.reminders.some((r) => r.daysBefore === 30 && r.due));
  const justLapsed = publicRenewal(order, new Date("2027-02-28T01:00:00Z"));
  assert.equal(justLapsed.expired, true); // <24h past expiry is expired
  assert.equal(justLapsed.expiringSoon, false);
  const lapsed = publicRenewal(order, new Date("2027-03-05T00:00:00Z"));
  assert.equal(lapsed.status, "expired");
  assert.equal(lapsed.expired, true);
});

// ---------------------------------------------------------- GEO

test("geo own-domain attribution is exact DNS boundary (G-14)", () => {
  assert.equal(isOwnDomainUrl("https://example.com/a", ["example.com"]), true);
  assert.equal(isOwnDomainUrl("https://www.example.com/a", ["example.com"]), true);
  assert.equal(isOwnDomainUrl("https://evil-example.com/a", ["example.com"]), false);
  assert.equal(isOwnDomainUrl("https://example.com.evil.cn/a", ["example.com"]), false);
  assert.equal(isOwnDomainUrl("not a url", ["example.com"]), false);
  const cfg = normalizeGeoConfig({ ownDomains: ["https://Example.com/x", "garbage", "a..com"] });
  assert.deepEqual(cfg.ownDomains, ["example.com"]);
});

test("geo overview: key configured but never synced is awaiting_sync, not connected", () => {
  const project = { id: "prj_g", name: "示例", slug: "example", materials: {} };
  const overview = geoOverview(project, { GEO_API_KEY: "k".repeat(32) });
  assert.equal(overview.status, "awaiting_sync");
  assert.equal(overview.demo, false);
});

test("geo report: demo labelled, frozen versions never overwrite", () => {
  const project = {
    id: "prj_g2", name: "示例制造", slug: "example2",
    materials: { company: { name: "示例制造有限公司" }, products: [{ name: "产品A" }] },
  };
  ensureGeo(project, {});
  const v1 = buildGeoReport(project, "2026-12", {});
  assert.equal(v1.demo, true);
  assert.equal(v1.label, GEO_DEMO_LABEL);
  assert.equal(v1.frozen, true);
  assert.equal(v1.version, 1);
  assert.ok(v1.contentHash);
  const v2 = buildGeoReport(project, "2026-12", {});
  assert.equal(v2.version, 2);
  assert.equal(project.geo.reports.length, 2); // v1 snapshot retained
  assert.equal(project.geo.reports[1].id, v1.id);
});

test("geo drafts: citation-gap annotation + explicit missing material, draft only", async () => {
  const project = {
    id: "prj_g3", name: "示例", slug: "example3",
    materials: { company: { name: "示例有限公司" } },
  };
  ensureGeo(project, {});
  const drafts = await generateArticleDrafts(project, { env: {} });
  assert.equal(drafts.length, 5);
  for (const d of drafts) {
    assert.equal(d.status, "draft");
    assert.equal(d.publishing, "customer");
    assert.equal(d.citationGap.demo, true);
    assert.match(d.citationGap.note, /演示数据/);
    assert.ok(d.missingMaterial.includes("products"));
    assert.ok(!d.body.includes("\n- \n")); // no empty bullets
    assert.match(d.body, /待补充/);
  }
});

test("geo drafts: key configured but never synced => gap not evaluable", async () => {
  const project = {
    id: "prj_g4", name: "示例", slug: "example4",
    materials: { company: { name: "示例有限公司" }, products: [{ name: "产品A" }] },
  };
  ensureGeo(project, { GEO_API_KEY: "k".repeat(32) });
  const drafts = await generateArticleDrafts(project, { env: { GEO_API_KEY: "k".repeat(32) } });
  assert.match(drafts[0].citationGap.note, /不可评估/);
  assert.equal(drafts[0].citationGap.demo, false);
});

// ---------------------------------------------------------- console routes

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("console S7/S8/metrics routes: freeze, cancel, admin record, entitlement sync", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-s678-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      GEO_API_KEY: "", UNICORN_GEO_API_KEY: "",
      ADMIN_EMAILS: "admin@example.com",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(buf)), 10000);
    child.stdout.on("data", (c) => {
      buf += c;
      const line = buf.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (c) => { buf += c; });
  });
  const base = `http://127.0.0.1:${port}`;
  const mkClient = () => {
    let cookie = "", csrf = "";
    const req = async (method, p, body) => {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
      let payload;
      if (body !== undefined) {
        headers["content-type"] = "application/json";
        payload = JSON.stringify(body);
      }
      const res = await fetch(`${base}${p}`, { method, headers, body: payload });
      const sc = res.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      const json = await res.json().catch(() => null);
      if (json?.csrfToken) csrf = json.csrfToken;
      return { status: res.status, json };
    };
    return {
      get: (p) => req("GET", p), post: (p, b = {}) => req("POST", p, b),
      delete: (p) => req("DELETE", p),
    };
  };
  const customer = mkClient();
  const reg = await customer.post("/api/auth/register", {
    email: "owner@acme.example.com", password: "password-123",
    companyName: "Acme 制造有限公司", identityDeclaration: true,
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.json));
  const orgId = reg.json.user.orgId;
  const entitlementBefore = reg.json.order.entitlement.expiresAt;
  const created = await customer.post("/api/projects", { name: "官网", slug: "acme-site" });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const pid = created.json.project.id;

  // S7: freeze monthly snapshot; re-freeze is idempotent; GEO demo labelled.
  const frozen = await customer.post(`/api/projects/${pid}/report`, { month: "2026-12" });
  assert.equal(frozen.status, 201, JSON.stringify(frozen.json));
  assert.equal(frozen.json.report.frozen, true);
  assert.equal(frozen.json.report.geo.status, "demo");
  assert.match(frozen.json.report.geo.note, /演示数据/);
  const refrozen = await customer.post(`/api/projects/${pid}/report`, { month: "2026-12" });
  assert.equal(refrozen.status, 200);
  assert.equal(refrozen.json.created, false);
  assert.equal(refrozen.json.report.snapshotId, frozen.json.report.snapshotId);
  const list = await customer.get(`/api/projects/${pid}/reports`);
  assert.equal(list.json.reports.length, 1);
  const preview = await customer.get(`/api/projects/${pid}/report?month=2026-12`);
  assert.equal(preview.json.report.frozen, true);

  // S8: request -> cancel -> request again (previously deadlocked).
  assert.equal((await customer.post(`/api/projects/${pid}/renewal`, { months: 12 })).status, 201);
  const cancelled = await customer.delete(`/api/projects/${pid}/renewal`);
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
  assert.equal(cancelled.json.renewal.priceStatus, "待定");
  assert.equal((await customer.post(`/api/projects/${pid}/renewal`, { months: 12 })).status, 201);

  // Admin: pending queue, record real cost/human events, confirm renewal
  // and verify entitlement expiry (the generation/publish gate) moved.
  const admin = mkClient();
  assert.equal((await admin.post("/api/auth/register", {
    email: "admin@example.com", password: "password-123",
    companyName: "运营", identityDeclaration: true,
  })).status, 201);
  const queue = await admin.get("/api/admin/renewals");
  assert.equal(queue.status, 200, JSON.stringify(queue.json));
  assert.ok(queue.json.pending.some((row) => row.orgId === orgId));
  const badEvent = await admin.post("/api/admin/metrics/events",
    { type: "model_cost", projectId: pid, costCny: -5 });
  assert.equal(badEvent.status, 400);
  const costEvent = await admin.post("/api/admin/metrics/events",
    { type: "model_cost", projectId: pid, costCny: 18.5, tokens: 123456 });
  assert.equal(costEvent.status, 201, JSON.stringify(costEvent.json));
  assert.equal(costEvent.json.metrics.costPerSite, 18.5);
  const humanEvent = await admin.post("/api/admin/metrics/events",
    { type: "human_time", projectId: pid, minutes: 25 });
  assert.equal(humanEvent.json.metrics.humanMinutesPerSite, 25);
  // Non-admin cannot record metric events.
  assert.equal((await customer.post("/api/admin/metrics/events",
    { type: "model_cost", projectId: pid, costCny: 1 })).status, 403);

  const confirmed = await admin.post(`/api/admin/renewals/${orgId}/confirm`, {});
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));
  const me = await customer.get("/api/org/entitlement");
  assert.equal(me.status, 200, JSON.stringify(me.json));
  assert.ok(Date.parse(me.json.order.entitlement.expiresAt) > Date.parse(entitlementBefore),
    "entitlement expiry must move with confirmed renewal");
  assert.equal(me.json.order.entitlement.expiresAt, confirmed.json.renewal.expiresAt);
});
