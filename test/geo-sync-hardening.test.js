// GEO sync hardening (burn6): fixture mirror only — no real key, no
// fake live. Covers idempotent sync (concurrent dedupe, once-per-day
// debit, delta on estimate increase), workspace mapping fail-closed
// (scope fingerprint, brand resolution never guesses), common-sample
// trend, partial-sync mirror retention, sentiment-mentions complete
// pagination, and contract tests against the OpenAPI documentation
// in repo (docs/GEO-DATA-PIPELINE.md).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  GEO_API_BASE, GEO_PLATFORMS, buildGeoReport, createGeoProvider,
  ensureGeo, geoEstimate, geoMirrorForReport, geoOverview, geoPathAllowed,
  geoScopeFingerprint, geoTrendComparison, geoWindowDates,
  recordGeoLedger, resolveGeoBrand, syncGeo,
} from "../src/geo-console.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIVE_ENV = {
  GEO_API_KEY: "fixture-key-not-real", GEO_WORKSPACE_ID: "ws-1",
  GEO_RETRY_DELAY_MS: "0", GEO_MIN_INTERVAL_MS: "0",
};
const NOW = new Date("2026-12-22T02:00:00Z"); // 10:00 Asia/Shanghai

function jsonResponse(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
  };
}

// Fixture upstream shaped after docs/GEO-DATA-PIPELINE.md §2.
// Trend: 10 days x 2 platforms. doubao-app present both halves
// (10/day -> 15/day), kimi-app only in the first half (100/day,
// drops out) — common-sample trend must be +50%, not a crash.
function trendRows() {
  // Relative to the Shanghai window the adapter requests (30 days
  // ending today, midpoint today-14): first half = offsets 19..15,
  // second half = offsets 14..10.
  const rows = [];
  const dayKey = (offset) => new Date(Date.now() - offset * 86400000 + 8 * 3600000)
    .toISOString().slice(0, 10);
  for (let offset = 19; offset >= 10; offset -= 1) {
    const date = dayKey(offset);
    rows.push({
      date, platform: "doubao-app",
      mentions: offset >= 15 ? 10 : 15, citations: 2, mention_rate: 0.5,
    });
    if (offset >= 15) {
      rows.push({ date, platform: "kimi-app", mentions: 100, citations: 5, mention_rate: 0.9 });
    }
  }
  return rows;
}

function fixtureFetch(overrides = {}, calls = []) {
  return async (url, options) => {
    calls.push({ url, options });
    const route = (name) => overrides[name];
    if (url.endsWith("/platforms")) {
      return route("platforms")?.(url) ?? jsonResponse({ data: [
        { id: "doubao-app", name: "豆包", points: 0.8 },
        { id: "kimi-app", name: "Kimi", points: 1.2 },
      ] });
    }
    if (url.endsWith("/brands")) {
      return route("brands")?.(url) ?? jsonResponse({
        data: [{ id: "brand-1", name: "演示品牌" }],
      });
    }
    if (url.includes("/trend")) {
      return route("trend")?.(url) ?? jsonResponse({ data: trendRows() });
    }
    if (url.includes("/rank-positions")) {
      return route("ranks")?.(url) ?? jsonResponse({ data: [
        { platform: "doubao-app", mentioned: true, rank: 2 },
        { platform: "kimi-app", mentioned: true, rank: 3 },
      ] });
    }
    if (url.includes("/sentiment-overview")) {
      return route("sentimentOverview")?.(url) ?? jsonResponse({ data: {
        positive: 60, neutral: 30, negative: 10, health_score: 75,
        keyword_cloud: [{ word: "交期稳定" }],
      } });
    }
    if (url.includes("/sentiment-mentions")) {
      return route("sentimentMentions")?.(url) ?? jsonResponse({
        data: [
          { question: "工业阀门哪家好？", platform: "doubao-app", citation_url: "https://example.com/" },
          { question: "工业阀门怎么选？", platform: "kimi-app" },
        ],
        total: 2,
      });
    }
    if (url.includes("/citations")) {
      return route("citations")?.(url) ?? jsonResponse({ data: [
        { source_name: "演示品牌官网", url: "https://example.com/", is_my_source: true, count: 7 },
        { source_name: "行业站", url: "https://news.example.org/a", count: 3 },
      ] });
    }
    if (url.includes("/competitors")) {
      return route("competitors")?.(url) ?? jsonResponse({ data: [
        { name: "竞品甲", mentions: 40, daily_trend: [{ date: "2026-12-19", mentions: 4 }] },
      ] });
    }
    return jsonResponse({ data: null }, 404);
  };
}

function liveProject(id = "prj_hard") {
  const project = { id, name: "演示品牌", slug: "hard-co", materials: {} };
  ensureGeo(project, LIVE_ENV);
  project.geo.config.brandName = "演示品牌";
  project.geo.config.questions = ["工业阀门哪家好？", "工业阀门怎么选？"];
  project.geo.config.platforms = ["doubao-app", "kimi-app"];
  project.geo.config.ownDomains = ["example.com"];
  return project;
}

// ------------------------------------------------------------ contract

test("contract: adapter requests only documented consumed read endpoints", async () => {
  const doc = fs.readFileSync(path.join(repoRoot, "docs/GEO-DATA-PIPELINE.md"), "utf8");
  // Base URL in doc == adapter base.
  const baseMatch = doc.match(/Base URL：`(https:\/\/[^`]+)`/);
  assert.ok(baseMatch, "doc states base URL");
  assert.equal(GEO_API_BASE, baseMatch[1]);
  assert.match(doc, /`X-API-Key`/);
  assert.match(doc, /可选 `X-Active-Workspace`/);
  // Documented endpoint table (#1..#21).
  const sectionStart = doc.indexOf("## 2. 上游清单与消费对照");
  const sectionEnd = doc.indexOf("## 3.", sectionStart);
  assert.ok(sectionStart >= 0 && sectionEnd > sectionStart,
    "contract section §2 must exist (parser fails loudly, never skips)");
  const section = doc.slice(sectionStart, sectionEnd);
  const documented = new Map();
  for (const m of section.matchAll(/^\| (\d+) \| `([^`]+)`/gm)) {
    documented.set(Number(m[1]), m[2]);
  }
  assert.ok(documented.size >= 15, "endpoint table parsed");
  // Consumed read set per doc §2 (console sync): #2,3,6,7,8,9,10,13.
  const consumed = [2, 3, 6, 7, 8, 9, 10, 13].map((n) => documented.get(n));
  for (const endpoint of consumed) assert.ok(endpoint, "consumed endpoint documented");
  const consumedPaths = consumed.map((e) => e.replace(/^GET /, "").replace("{id}", "brand-1"));

  const calls = [];
  const project = liveProject("prj_contract");
  await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch({}, calls), now: NOW });
  assert.ok(calls.length >= 8);
  for (const call of calls) {
    assert.equal(call.options.method, "GET", "read-only");
    assert.ok(call.url.startsWith(`${GEO_API_BASE}/`), call.url);
    assert.ok(!call.url.includes("/press"), "never press");
    const pathname = new URL(call.url).pathname.replace("/open-api/v1", "");
    assert.ok(consumedPaths.includes(pathname),
      `${pathname} must be a documented consumed endpoint (${consumedPaths.join(", ")})`);
    assert.equal(call.options.headers["x-api-key"], LIVE_ENV.GEO_API_KEY);
    assert.equal(call.options.headers["x-active-workspace"], "ws-1");
    const params = new URL(call.url).searchParams;
    if (params.has("page_size")) {
      assert.ok(Number(params.get("page_size")) <= 100, "sentiment-mentions page_size <= 100 (doc #9)");
    }
    if (params.has("from")) {
      const from = new Date(`${params.get("from")}T00:00:00Z`);
      const to = new Date(`${params.get("to")}T00:00:00Z`);
      assert.equal((to - from) / 86400000, 29, "30-day window");
    }
  }
  // Without a workspace configured, the optional header is omitted.
  const calls2 = [];
  const provider = createGeoProvider(
    { GEO_API_KEY: "k", GEO_RETRY_DELAY_MS: "0", GEO_MIN_INTERVAL_MS: "0" },
    fixtureFetch({}, calls2));
  await provider.request("/platforms");
  assert.equal(calls2[0].options.headers["x-active-workspace"], undefined);
});

test("contract: default platform points match doc example prices (7.2/day)", () => {
  const doc = fs.readFileSync(path.join(repoRoot, "docs/GEO-DATA-PIPELINE.md"), "utf8");
  const m = doc.match(/默认 6 平台（([^）]+)）= \*\*7\.2/);
  assert.ok(m, "doc states default 6-platform pricing");
  const docPrices = {};
  for (const part of m[1].split("+")) {
    const [id, points] = part.trim().split(/\s+/);
    docPrices[id] = Number(points);
  }
  assert.deepEqual(Object.keys(docPrices).sort(),
    GEO_PLATFORMS.map((p) => p.id).sort());
  for (const platform of GEO_PLATFORMS) {
    assert.equal(platform.points, docPrices[platform.id], platform.id);
  }
  assert.equal(geoEstimate({ questions: ["q"], platforms: GEO_PLATFORMS.map((p) => p.id) })
    .perQuestionDaily, 7.2);
});

test("contract: envelope without data is a bad response, upstream message never echoed", async () => {
  const noEnvelope = createGeoProvider(LIVE_ENV, async () =>
    jsonResponse({ items: [] }));
  await assert.rejects(() => noEnvelope.request("/platforms"),
    (error) => error.code === "GEO_UPSTREAM_BAD_RESPONSE");

  const leaky = createGeoProvider(LIVE_ENV, async () =>
    jsonResponse({ message: "account ws-secret-123 quota detail" }, 500));
  await assert.rejects(() => leaky.request("/platforms"), (error) => {
    assert.equal(error.code, "GEO_UPSTREAM_ERROR");
    assert.ok(!error.message.includes("ws-secret-123"), "upstream message not echoed");
    assert.match(error.message, /HTTP 500/);
    return true;
  });
});

test("contract: 429 retried exactly once, then fails", async () => {
  let calls = 0;
  const provider = createGeoProvider(LIVE_ENV, async () => {
    calls += 1;
    return jsonResponse({}, 429, { "retry-after": "0" });
  });
  await assert.rejects(() => provider.request("/platforms"),
    (error) => error.status === 429);
  assert.equal(calls, 2, "one retry, no third call");
});

// ---------------------------------------------------------- idempotent

test("idempotent live sync: repeat same day refreshes mirror, debits once", async () => {
  const project = liveProject("prj_idem");
  const first = await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  // 2 questions x (0.8 + 1.2) catalog points = 4/day.
  assert.equal(first.ledgerEntry.type, "sync");
  assert.equal(first.ledgerEntry.points, -4);
  assert.equal(first.deduplicated, false);
  assert.equal(first.mirror.scope, geoScopeFingerprint(LIVE_ENV));
  assert.equal(project.geo.config.brandId, "brand-1");
  assert.equal(project.geo.config.brandScope, geoScopeFingerprint(LIVE_ENV));

  const second = await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  assert.equal(second.deduplicated, true);
  assert.equal(second.unchanged, true, "identical fixture data => same fingerprint");
  assert.equal(second.mirror.fingerprint, first.mirror.fingerprint);
  const debits = project.geo.ledger.filter((e) => e.type === "sync");
  assert.equal(debits.length, 1, "exactly one debit entry");
  assert.equal(debits[0].balanceAfter, 4800 - 4);

  // Next Shanghai day debits again.
  const third = await syncGeo(project, {
    env: LIVE_ENV, fetchImpl: fixtureFetch(),
    now: new Date(NOW.getTime() + 86400000),
  });
  assert.equal(third.deduplicated, false);
  assert.equal(project.geo.ledger.filter((e) => e.type === "sync").length, 2);
});

test("idempotent sync: concurrent calls share one upstream run", async () => {
  const project = liveProject("prj_conc");
  const calls = [];
  const slow = fixtureFetch({}, calls);
  const delayed = async (url, options) => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    return slow(url, options);
  };
  const results = await Promise.all([
    syncGeo(project, { env: LIVE_ENV, fetchImpl: delayed, now: NOW }),
    syncGeo(project, { env: LIVE_ENV, fetchImpl: delayed, now: NOW }),
    syncGeo(project, { env: LIVE_ENV, fetchImpl: delayed, now: NOW }),
  ]);
  assert.equal(calls.filter((c) => c.url.endsWith("/brands")).length, 1);
  assert.equal(project.geo.ledger.filter((e) => e.type === "sync").length, 1);
  assert.equal(results.filter((r) => r.deduplicated).length, 2);
});

test("idempotent sync: mid-day estimate increase debits only the delta", async () => {
  const project = liveProject("prj_delta");
  await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  project.geo.config.questions.push("工业阀门价格多少？"); // 3 x 2 = 6/day
  const grown = await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  assert.equal(grown.deduplicated, false);
  assert.equal(grown.ledgerEntry.points, -2, "delta only");
  assert.match(grown.ledgerEntry.note, /补扣差额/);
  // Decrease never refunds and records nothing new.
  project.geo.config.questions = ["工业阀门哪家好？"];
  const shrunk = await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  assert.equal(shrunk.deduplicated, true);
  const total = project.geo.ledger.filter((e) => e.type === "sync")
    .reduce((sum, e) => sum - e.points, 0);
  assert.equal(total, 6);
});

test("idempotent demo sync: one estimate entry, balance untouched", async () => {
  const project = { id: "prj_demo_idem", name: "演示公司", slug: "demo-idem", materials: {} };
  ensureGeo(project, {});
  const first = await syncGeo(project, { env: {}, now: NOW });
  const second = await syncGeo(project, { env: {}, now: NOW });
  assert.equal(first.demo, true);
  assert.equal(second.deduplicated, true);
  assert.equal(second.unchanged, true);
  assert.equal(project.geo.ledger.filter((e) => e.type === "monitor_estimate").length, 1);
  assert.equal(second.ledgerEntry.balanceAfter, 4800);
  assert.equal(second.mirror.scope, null);
  // Config growth same day records only the estimate delta.
  project.geo.config.questions.push("演示公司售后怎么样？");
  const grown = await syncGeo(project, { env: {}, now: NOW });
  const estimates = project.geo.ledger.filter((e) => e.type === "monitor_estimate");
  assert.equal(estimates.length, 2);
  assert.equal(grown.ledgerEntry.points, -7.2);
  assert.equal(estimates.reduce((sum, e) => sum - e.points, 0), 14.4);
});

test("live debit uses upstream catalog points when available", async () => {
  const project = liveProject("prj_catalog");
  const fetchImpl = fixtureFetch({
    platforms: () => jsonResponse({ data: [
      { id: "doubao-app", name: "豆包", points: 1 },
      { id: "kimi-app", name: "Kimi", points: 2 },
    ] }),
  });
  const result = await syncGeo(project, { env: LIVE_ENV, fetchImpl, now: NOW });
  assert.equal(result.estimate.pointsBasis, "catalog");
  assert.equal(result.ledgerEntry.points, -6, "2 questions x (1 + 2) catalog points");
  assert.match(result.ledgerEntry.note, /上游平台目录价/);
});

// ------------------------------------------------------- partial merge

test("partial sync retains previous sections, labelled stale", async () => {
  const project = liveProject("prj_partial");
  const first = await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  const failing = fixtureFetch({
    trend: () => jsonResponse({ message: "boom" }, 500),
    citations: () => jsonResponse({ message: "boom" }, 500),
  });
  const second = await syncGeo(project, { env: LIVE_ENV, fetchImpl: failing, now: NOW });
  assert.equal(second.mirror.partial, true);
  assert.deepEqual(second.mirror.staleDatasets.sort(), ["citations", "trend"]);
  assert.equal(second.mirror.datasetStates.trend, "stale_retained");
  assert.deepEqual(second.mirror.trend, first.mirror.trend, "old trend retained");
  assert.deepEqual(second.mirror.citationSources, first.mirror.citationSources);
  assert.equal(second.mirror.sectionSyncedAt.trend, first.mirror.syncedAt);
  assert.ok(second.mirror.errors.some((e) => e.dataset === "trend"));
  const overview = geoOverview(project, LIVE_ENV);
  assert.equal(overview.status, "connected");
  assert.equal(overview.partial, true);
  assert.match(overview.banner.text, /部分|未更新|上一镜像/);
});

test("empty return does not erase old non-empty section (absence != deletion)", async () => {
  const project = liveProject("prj_empty");
  const first = await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  const empty = fixtureFetch({ trend: () => jsonResponse({ data: [] }) });
  const second = await syncGeo(project, { env: LIVE_ENV, fetchImpl: empty, now: NOW });
  assert.equal(second.mirror.datasetStates.trend, "stale_retained");
  assert.equal(second.mirror.datasetDetails.trend.effective, "retained_stale");
  assert.ok(second.mirror.staleDatasets.includes("trend"));
  assert.deepEqual(second.mirror.trend, first.mirror.trend);
  assert.ok(second.mirror.emptyDatasets.includes("trend"),
    "attempt state still records the empty return");
  assert.equal(second.mirror.partial, true);
});

test("sentiment mentions: complete pagination or whole set discarded", async () => {
  // Complete: total 150 over 2 pages (100 + 50).
  const page = (n, count) => Array.from({ length: count }, (_, i) => ({
    question: `问题${(n - 1) * 100 + i}？`, platform: "doubao-app",
  }));
  const complete = fixtureFetch({
    sentimentMentions: (url) => {
      const p = new URL(url).searchParams.get("page");
      return jsonResponse({ data: page(Number(p), p === "1" ? 100 : 50), total: 150 });
    },
  });
  const project = liveProject("prj_page");
  const result = await syncGeo(project, { env: LIVE_ENV, fetchImpl: complete, now: NOW });
  assert.equal(result.mirror.questions.length, 150);
  assert.equal(result.mirror.datasetStates.questions, "synced_with_data");

  // Total changes mid-pagination: dataset fails, previous questions retained.
  const shifting = fixtureFetch({
    sentimentMentions: (url) => {
      const p = new URL(url).searchParams.get("page");
      return jsonResponse({
        data: page(Number(p), 100), total: p === "1" ? 150 : 151,
      });
    },
  });
  const second = await syncGeo(project, { env: LIVE_ENV, fetchImpl: shifting, now: NOW });
  assert.equal(second.mirror.datasetStates.questions, "stale_retained");
  assert.equal(second.mirror.questions.length, 150, "previous set retained");
  assert.ok(second.mirror.errors.some((e) => e.code === "GEO_SYNC_INCOMPLETE"));
});

// ------------------------------------------------- workspace fail-closed

test("workspace mapping fail-closed: scope change withholds mirror everywhere", async () => {
  const project = liveProject("prj_scope");
  await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  assert.equal(geoOverview(project, LIVE_ENV).status, "connected");

  for (const env of [
    { ...LIVE_ENV, GEO_WORKSPACE_ID: "ws-2" },
    { ...LIVE_ENV, GEO_API_KEY: "another-key" },
    {}, // key removed
  ]) {
    const overview = geoOverview(project, env);
    assert.equal(overview.status, "scope_mismatch");
    assert.equal(overview.data, null, "foreign-scope numbers withheld");
    assert.equal(overview.brandMentions, null);
    assert.equal(overview.demo, false);
    assert.match(overview.banner.text, /工作区|串号/);
  }
  // Legacy mirror without scope: also withheld.
  const legacy = liveProject("prj_legacy");
  await syncGeo(legacy, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  delete legacy.geo.mirror.scope;
  assert.equal(geoOverview(legacy, LIVE_ENV).status, "scope_mismatch");

  // Report paths surface the state instead of substituting demo data.
  const otherEnv = { ...LIVE_ENV, GEO_WORKSPACE_ID: "ws-2" };
  const summary = geoMirrorForReport(project, otherEnv);
  assert.equal(summary.status, "scope_mismatch");
  assert.equal(summary.brandMentions, null);
  assert.throws(() => buildGeoReport(project, "2026-12", otherEnv),
    (error) => error.code === "GEO_SCOPE_MISMATCH");

  // Demo sync must not overwrite the real mirror after key removal.
  const before = project.geo.mirror;
  await assert.rejects(() => syncGeo(project, { env: {}, now: NOW }),
    (error) => error.code === "GEO_SCOPE_MISMATCH");
  assert.equal(project.geo.mirror, before, "real mirror preserved");
});

test("brand resolution never guesses", async () => {
  const scope = geoScopeFingerprint(LIVE_ENV);
  const config = { brandName: "演示品牌", brandId: "", brandScope: "", aliases: [] };
  // Ambiguous same-name brands.
  assert.throws(() => resolveGeoBrand(
    [{ id: "b1", name: "演示品牌" }, { id: "b2", name: "演示品牌" }], config, scope, "ws-1"),
  (error) => error.code === "GEO_BRAND_AMBIGUOUS");
  // Configured brandId missing: no name fallback to another brand.
  assert.throws(() => resolveGeoBrand(
    [{ id: "b2", name: "演示品牌" }],
    { ...config, brandId: "b-missing" }, scope, "ws-1"),
  (error) => error.code === "GEO_BRAND_NOT_FOUND");
  // Legacy/manual brandId whose upstream name differs: mismatch.
  assert.throws(() => resolveGeoBrand(
    [{ id: "b1", name: "别家品牌" }], { ...config, brandId: "b1" }, scope, "ws-1"),
  (error) => error.code === "GEO_BRAND_MISMATCH");
  // BrandId verified under this scope survives an upstream rename.
  assert.equal(resolveGeoBrand(
    [{ id: "b1", name: "改名后的品牌" }],
    { ...config, brandId: "b1", brandScope: scope }, scope, "ws-1").id, "b1");
  // BrandId verified under another scope + name mismatch: fail.
  assert.throws(() => resolveGeoBrand(
    [{ id: "b1", name: "别家品牌" }],
    { ...config, brandId: "b1", brandScope: "otherscope000000" }, scope, "ws-1"),
  (error) => error.code === "GEO_BRAND_MISMATCH");
  // Row marked as another workspace: never bound.
  assert.throws(() => resolveGeoBrand(
    [{ id: "b1", name: "演示品牌", workspace_id: "ws-9" }], config, scope, "ws-1"),
  (error) => error.code === "GEO_WORKSPACE_MISMATCH");
  // Name normalization: full-width / extra spaces still exact-match.
  assert.equal(resolveGeoBrand(
    [{ id: "b1", name: " 演示品牌 " }],
    { ...config, brandName: "演示品牌" }, scope, "ws-1").id, "b1");
  // Alias match.
  assert.equal(resolveGeoBrand(
    [{ id: "b1", name: "演示别名" }],
    { ...config, aliases: ["演示别名"] }, scope, "ws-1").id, "b1");
});

test("ambiguous brand sync fails before any dataset call", async () => {
  const project = liveProject("prj_amb");
  const calls = [];
  const fetchImpl = fixtureFetch({
    brands: () => jsonResponse({ data: [
      { id: "b1", name: "演示品牌" }, { id: "b2", name: "演示品牌" },
    ] }),
  }, calls);
  await assert.rejects(
    () => syncGeo(project, { env: LIVE_ENV, fetchImpl, now: NOW }),
    (error) => error.code === "GEO_BRAND_AMBIGUOUS");
  assert.ok(!calls.some((c) => c.url.includes("/trend")), "no dataset fetched");
  assert.equal(project.geo.mirror, null);
});

// ---------------------------------------------------- common-sample trend

test("common-sample trend: dropout platform excluded, no double counting", async () => {
  const project = liveProject("prj_common");
  const { mirror } = await syncGeo(project, {
    env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW,
  });
  const comparison = geoTrendComparison(mirror);
  assert.equal(comparison.basis, "common_platforms");
  assert.deepEqual(comparison.commonPlatforms, ["doubao-app"]);
  assert.deepEqual(comparison.excludedPlatforms, ["kimi-app"]);
  assert.equal(comparison.firstMentions, 50);
  assert.equal(comparison.secondMentions, 75);
  assert.equal(comparison.trendPct, 50);
  // Platform totals from trend only: doubao 125 (not +rank rows),
  // kimi 500.
  assert.equal(mirror.platforms.find((p) => p.id === "doubao-app").mentions, 125);
  assert.equal(mirror.platforms.find((p) => p.id === "kimi-app").mentions, 500);
  assert.equal(mirror.platforms.find((p) => p.id === "doubao-app").avgRank, 2);
  assert.equal(mirror.competitors[0].share, null,
    "no upstream share => no invented denominator");
  const summary = geoMirrorForReport(project, LIVE_ENV);
  assert.equal(summary.trendPct, 50);
  assert.equal(summary.trendBasis, "common_platforms");
});

test("common-sample trend: insufficient or absent common sample => null", () => {
  const rows = (platformId, dates, mentions) =>
    dates.map((date) => ({ date, platformId, mentions, citations: 0, visibility: null }));
  const window = { from: "2026-12-01", to: "2026-12-06" };
  // No platform in both halves.
  let c = geoTrendComparison({ window, platformTrend: [
    ...rows("a", ["2026-12-01", "2026-12-02", "2026-12-03"], 5),
    ...rows("b", ["2026-12-04", "2026-12-05", "2026-12-06"], 5),
  ] });
  assert.equal(c.trendPct, null);
  assert.equal(c.reason, "no_common_platform");
  // Fewer than 3 sample days per half.
  c = geoTrendComparison({ window, platformTrend:
    rows("a", ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"], 5) });
  assert.equal(c.trendPct, null);
  assert.equal(c.reason, "insufficient_days");
  // Zero baseline.
  c = geoTrendComparison({ window, platformTrend: [
    ...rows("a", ["2026-12-01", "2026-12-02", "2026-12-03"], 0),
    ...rows("a", ["2026-12-04", "2026-12-05", "2026-12-06"], 5),
  ] });
  assert.equal(c.trendPct, null);
  assert.equal(c.reason, "zero_baseline");
  // Legacy mirror without per-platform rows.
  c = geoTrendComparison({ trend: [{ date: "2026-12-01", mentions: 5 }] });
  assert.equal(c.trendPct, null);
  assert.equal(c.reason, "no_platform_trend");
  // Rows without a sync window: calendar midpoint unverifiable.
  c = geoTrendComparison({ platformTrend:
    rows("a", ["2026-12-01", "2026-12-02", "2026-12-03",
      "2026-12-04", "2026-12-05", "2026-12-06"], 5) });
  assert.equal(c.trendPct, null);
  assert.equal(c.reason, "missing_window");
});

test("demo report trend uses common sample and stays labelled demo", async () => {
  const project = { id: "prj_demo_rep", name: "演示公司", slug: "demo-rep", materials: {} };
  ensureGeo(project, {});
  await syncGeo(project, { env: {}, now: NOW });
  const report = buildGeoReport(project, "2026-12", {});
  assert.equal(report.demo, true);
  assert.equal(report.summary.trendBasis, "common_platforms");
  assert.ok(Number.isFinite(report.summary.trendPct));
  assert.equal(report.summary.commonPlatforms.length, 6);
});

test("all monitor datasets failed: mirror retained, no debit", async () => {
  const project = liveProject("prj_allfail");
  await syncGeo(project, { env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW });
  const failing = fixtureFetch(Object.fromEntries(
    ["trend", "ranks", "citations", "competitors", "sentimentOverview", "sentimentMentions"]
      .map((name) => [name, () => jsonResponse({ message: "boom" }, 500)])));
  const second = await syncGeo(project, {
    env: LIVE_ENV, fetchImpl: failing,
    now: new Date(NOW.getTime() + 86400000),
  });
  assert.equal(second.allDatasetsFailed, true);
  assert.equal(second.ledgerEntry, null);
  assert.equal(second.chargeDelta, 0);
  assert.equal(project.geo.ledger.filter((e) => e.type === "sync").length, 1,
    "only the first day debited");
  assert.equal(second.mirror.partial, true);
  assert.ok(second.mirror.trend.length > 0, "previous trend retained");
});

test("catalog missing a selected price: mixed basis labelled, sync proceeds", async () => {
  const project = liveProject("prj_noprice");
  const fetchImpl = fixtureFetch({
    platforms: () => jsonResponse({ data: [
      { id: "doubao-app", name: "豆包", points: 1 },
    ] }),
  });
  const result = await syncGeo(project, { env: LIVE_ENV, fetchImpl, now: NOW });
  assert.equal(result.estimate.pointsBasis, "mixed");
  assert.equal(result.ledgerEntry.points, -4.4, "2 x (1 catalog + 1.2 default)");
  assert.match(result.ledgerEntry.note, /部分平台按上游目录价/);
});

test("ledger truncation never resurrects balance", () => {
  const project = { id: "prj_ledger", name: "账本公司", slug: "ledger-co", materials: {} };
  ensureGeo(project, LIVE_ENV);
  for (let i = 0; i < 501; i += 1) {
    recordGeoLedger(project, { type: "sync", points: -1, demo: false }, LIVE_ENV);
  }
  assert.ok(project.geo.ledger.length <= 500);
  const overview = geoOverview(project, LIVE_ENV);
  assert.equal(overview.ledger.balance, 4800 - 501);
  assert.equal(overview.ledger.spent, 501);
});

test("allowlist is exact documented read templates only", () => {
  assert.equal(geoPathAllowed("/platforms"), true);
  assert.equal(geoPathAllowed("/brands"), true);
  assert.equal(geoPathAllowed("/brands/b1/trend"), true);
  assert.equal(geoPathAllowed("/account/balance"), true);
  assert.equal(geoPathAllowed("/brands/b1/delete"), false);
  assert.equal(geoPathAllowed("/brands/b1/topics"), false);
  assert.equal(geoPathAllowed("/topics/t1"), false);
  assert.equal(geoPathAllowed("/press/media"), false);
});

test("scope fingerprint is full-length and redacted from customer overview", async () => {
  const project = liveProject("prj_redact");
  const { mirror } = await syncGeo(project, {
    env: LIVE_ENV, fetchImpl: fixtureFetch(), now: NOW,
  });
  assert.match(mirror.scope, /^[a-f0-9]{64}$/);
  const overview = geoOverview(project, LIVE_ENV);
  assert.equal(overview.status, "connected");
  assert.equal(overview.data.scope, undefined);
  assert.equal(overview.config.brandScope, undefined);
  assert.ok(!JSON.stringify(overview).includes(mirror.scope),
    "fingerprint never reaches the browser payload");
  assert.deepEqual(geoWindowDates(new Date("2025-01-01T16:30:00Z")),
    { from: "2024-12-04", to: "2025-01-02" });
});

// ------------------------------------------- legacy mirror file (console)

test("console monthly report ignores unscoped legacy geo-mirror file (no fake live)", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-geo-hard-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      GEO_API_KEY: "", UNICORN_GEO_API_KEY: "",
      GEO_WORKSPACE_ID: "", UNICORN_GEO_WORKSPACE: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(`no start: ${buf}`)), 10000);
    child.stdout.on("data", (c) => {
      buf += c;
      const line = buf.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (c) => { buf += c; });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`exit ${code}: ${buf}`)); });
  });
  const base = `http://127.0.0.1:${port}`;
  let cookie = ""; let csrf = "";
  const request = async (method, pathname, body) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${base}${pathname}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const json = await res.json().catch(() => null);
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json };
  };
  assert.equal((await request("POST", "/api/auth/register", {
    companyName: "硬化演示有限公司", email: "geo-hard@test.local",
    password: "password123", identityDeclaration: true,
  })).status, 201);
  const created = await request("POST", "/api/projects",
    { name: "硬化演示有限公司", slug: "geo-hard-co" });
  assert.equal(created.status, 201);
  const pid = created.json.project.id;
  // Drop an unscoped "real" mirror file with invented numbers.
  fs.mkdirSync(path.join(dataDir, "geo-mirror"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "geo-mirror", `${pid}.json`), JSON.stringify({
    syncedAt: "2026-12-22T00:00:00Z", brandMentions: 99999, citations: 8888,
    queries: 10, demo: false, source: "unicorn", scope: null,
  }));
  const monthly = await request("GET", `/api/projects/${pid}/report?month=2026-12`);
  assert.equal(monthly.status, 200);
  assert.equal(monthly.json.report.geo.status, "demo",
    "unscoped file ignored, labelled demo fixture used");
  assert.notEqual(monthly.json.report.geo.brandMentions, 99999);
});
