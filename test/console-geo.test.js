// GEO module: labelled demo fixture without a 独角兽GEO key, config,
// points ledger, article drafts (customer publishes), monthly GEO
// report, tenant isolation, and the live provider contract (allowlist,
// headers, 429 retry, read-only sync) via a fake fetch.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  GEO_PLATFORMS, GEO_DEMO_LABEL, createGeoProvider, demoGeoMirror,
  ensureGeo, geoEstimate, geoPathAllowed, generateArticleDrafts,
} from "../src/geo-console.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-geo-"));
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
  return { base: `http://127.0.0.1:${port}`, dataDir };
}

function client(base) {
  let cookie = ""; let csrf = "";
  async function request(method, pathname, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${base}${pathname}`, { method, headers, body: payload, redirect: "manual" });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json, text };
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    put: (p, b) => request("PUT", p, b),
  };
}

async function registerProject(base, email, slug) {
  const customer = client(base);
  assert.equal((await customer.post("/api/auth/register", {
    companyName: "GEO演示有限公司", email,
    password: "password123", identityDeclaration: true,
  })).status, 201);
  const created = await customer.post("/api/projects", { name: "GEO演示有限公司", slug });
  assert.equal(created.status, 201, created.text);
  return { customer, pid: created.json.project.id };
}

test("GEO demo overview: labelled fixture, default config, estimate, ledger", async (t) => {
  const { base } = await boot(t);
  const { customer, pid } = await registerProject(base, "geo-demo@test.local", "geo-demo-co");

  const geo = await customer.get(`/api/projects/${pid}/geo`);
  assert.equal(geo.status, 200, geo.text);
  assert.equal(geo.json.status, "demo");
  assert.equal(geo.json.mode, "demo");
  assert.equal(geo.json.demo, true);
  assert.equal(geo.json.label, GEO_DEMO_LABEL);
  assert.match(geo.json.banner.text, /演示数据/);
  assert.equal(geo.json.provider, "独角兽GEO");
  assert.equal(geo.json.reason, "独角兽GEO API key 未配置");
  // Default config derived from the project/company name.
  assert.equal(geo.json.config.brandName, "GEO演示有限公司");
  assert.ok(geo.json.config.questions.length >= 1);
  assert.deepEqual(geo.json.config.competitors, []); // never invented
  assert.equal(geo.json.config.platforms.length, 6);
  // Demo mirror schema.
  const data = geo.json.data;
  assert.equal(data.demo, true);
  assert.equal(data.source, "demo");
  assert.equal(data.trend.length, 30);
  assert.equal(data.platforms.length, 6);
  assert.ok(data.brandMentions > 0 && data.citations > 0);
  assert.equal(geo.json.brandMentions, data.brandMentions); // backward compat
  assert.equal(geo.json.queries, geo.json.config.questions.length);
  assert.ok(geo.json.syncedAt);
  const sentiment = data.sentiment;
  assert.equal(sentiment.positive + sentiment.neutral + sentiment.negative, 100);
  // Estimate: questions x 7.2 积分/题/天 for the default 6 platforms.
  assert.equal(geo.json.estimate.perQuestionDaily, 7.2);
  assert.equal(geo.json.estimate.daily,
    Math.round(geo.json.config.questions.length * 7.2 * 100) / 100);
  assert.equal(geo.json.ledger.quota, 4800);
  assert.equal(geo.json.ledger.balance, 4800);
  assert.equal(geo.json.ledger.demo, true);
});

test("GEO config + sync + articles + report + ledger (demo, no debit)", async (t) => {
  const { base } = await boot(t);
  const { customer, pid } = await registerProject(base, "geo-flow@test.local", "geo-flow-co");

  const configured = await customer.put(`/api/projects/${pid}/geo/config`, {
    brandName: "演示品牌",
    questions: ["工业阀门哪家好？", "工业阀门怎么选？"],
    competitors: ["竞品甲", "竞品乙"],
    platforms: ["doubao-app", "kimi-app"],
    ownDomains: ["example.com"],
  });
  assert.equal(configured.status, 200, configured.text);
  assert.equal(configured.json.config.brandName, "演示品牌");
  // 2 questions x (0.8 + 1.2) = 4 积分/天, 120/月.
  assert.equal(configured.json.estimate.daily, 4);
  assert.equal(configured.json.estimate.monthly, 120);

  const synced = await customer.post(`/api/projects/${pid}/geo/sync`);
  assert.equal(synced.status, 200, synced.text);
  assert.equal(synced.json.mode, "demo");
  assert.equal(synced.json.demo, true);
  assert.equal(synced.json.mirror.label, GEO_DEMO_LABEL);
  assert.deepEqual(
    synced.json.mirror.competitors.map((c) => c.name).sort(),
    ["竞品乙", "竞品甲"],
  );
  assert.equal(synced.json.mirror.platforms.length, 2);
  // Demo sync records a projected estimate, balance untouched.
  assert.equal(synced.json.ledgerEntry.type, "monitor_estimate");
  assert.equal(synced.json.ledgerEntry.points, -4);
  assert.equal(synced.json.ledgerEntry.demo, true);
  assert.equal(synced.json.ledgerEntry.balanceAfter, 4800);

  const ledger = await customer.get(`/api/projects/${pid}/geo/ledger`);
  assert.equal(ledger.status, 200, ledger.text);
  assert.equal(ledger.json.summary.balance, 4800);
  assert.equal(ledger.json.summary.spent, 0);
  assert.ok(ledger.json.ledger.some((e) => e.type === "grant" && e.points === 4800));
  assert.ok(ledger.json.ledger.some((e) => e.type === "monitor_estimate" && e.demo));

  const articles = await customer.post(`/api/projects/${pid}/geo/articles`,
    { topic: "工业阀门选型" });
  assert.equal(articles.status, 201, articles.text);
  assert.equal(articles.json.drafts.length, 5);
  assert.deepEqual(
    articles.json.drafts.map((d) => d.platformName),
    ["知乎", "小红书", "微信公众号", "百家号", "头条号"],
  );
  for (const draft of articles.json.drafts) {
    assert.equal(draft.status, "draft");
    assert.equal(draft.publishing, "customer");
    assert.match(draft.publishNote, /不代发/);
    assert.ok(draft.body.length > 50);
  }
  const listed = await customer.get(`/api/projects/${pid}/geo/articles`);
  assert.equal(listed.json.articles.length, 5);

  const report = await customer.post(`/api/projects/${pid}/geo/report`,
    { month: "2026-12" });
  assert.equal(report.status, 201, report.text);
  assert.equal(report.json.report.month, "2026-12");
  assert.equal(report.json.report.demo, true);
  assert.equal(report.json.report.label, GEO_DEMO_LABEL);
  assert.ok(report.json.report.highlights.length >= 2);
  assert.ok(report.json.report.risks.some((r) => r.includes("演示数据")));
  assert.ok(report.json.report.actions.length >= 3);

  // Monthly site report carries the demo flag honestly.
  const monthly = await customer.get(`/api/projects/${pid}/report?month=2026-12`);
  assert.equal(monthly.status, 200, monthly.text);
  assert.equal(monthly.json.report.geo.status, "demo");
  assert.equal(monthly.json.report.geo.demo, true);
  assert.match(monthly.json.report.geo.source, /演示数据/);
});

test("GEO tenant isolation: another org gets 404 everywhere", async (t) => {
  const { base } = await boot(t);
  const { pid } = await registerProject(base, "geo-owner@test.local", "geo-owner-co");
  const other = client(base);
  await other.post("/api/auth/register", {
    companyName: "别人家有限公司", email: "geo-other@test.local",
    password: "password123", identityDeclaration: true,
  });
  assert.equal((await other.get(`/api/projects/${pid}/geo`)).status, 404);
  assert.equal((await other.put(`/api/projects/${pid}/geo/config`,
    { brandName: "x" })).status, 404);
  assert.equal((await other.post(`/api/projects/${pid}/geo/sync`)).status, 404);
  assert.equal((await other.get(`/api/projects/${pid}/geo/ledger`)).status, 404);
  assert.equal((await other.post(`/api/projects/${pid}/geo/articles`, {})).status, 404);
  assert.equal((await other.post(`/api/projects/${pid}/geo/report`, {})).status, 404);
});

test("demo fixture is deterministic per project+config", () => {
  const project = { id: "prj_demo", name: "演示公司", slug: "demo-co", materials: {} };
  ensureGeo(project, {});
  const first = demoGeoMirror(project);
  const second = demoGeoMirror(project);
  assert.equal(first.brandMentions, second.brandMentions);
  assert.deepEqual(first.trend, second.trend);
  assert.equal(Math.round(GEO_PLATFORMS.reduce((s, p) => s + p.points, 0) * 100) / 100, 7.2);
  assert.equal(geoEstimate(project.geo.config).perQuestionDaily, 7.2);
});

test("article drafts: model claims outside materials fall back to template", async () => {
  const project = {
    id: "prj_art", name: "演示公司", slug: "art-co",
    materials: {
      company: { name: "演示公司", intro: "我们生产工业阀门。" },
      products: [{ name: "工业阀门", description: "用于化工管线。" }],
      sellingPoints: ["交期稳定"], audience: "化工企业",
    },
  };
  const drafts = await generateArticleDrafts(project, {
    topic: "工业阀门选型",
    chat: async () => "我们是行业第一，价格最低，已获权威认证。",
    env: {},
  });
  assert.equal(drafts.length, 5);
  for (const draft of drafts) {
    assert.equal(draft.generatedBy, "template");
    assert.ok(!draft.body.includes("行业第一"));
    assert.equal(draft.publishing, "customer");
  }
});

test("live provider: allowlist, headers, 429 retry, read-only sync", async () => {
  assert.equal(geoPathAllowed("/brands"), true);
  assert.equal(geoPathAllowed("/brands/b1/trend?from=2026-11-20&to=2026-12-19"), true);
  assert.equal(geoPathAllowed("/platforms"), true);
  assert.equal(geoPathAllowed("/account/balance"), true);
  assert.equal(geoPathAllowed("/press/orders"), false);
  assert.equal(geoPathAllowed("/press/media"), false);
  assert.equal(geoPathAllowed("/brands/../press/orders"), false);
  assert.equal(geoPathAllowed("/account/keys"), false);

  const calls = [];
  let platformCalls = 0;
  const fakeFetch = async (url, options) => {
    calls.push({ url, options });
    const json = (body, status = 200, headers = {}) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => headers[name.toLowerCase()] ?? null },
      json: async () => body,
    });
    if (url.endsWith("/platforms")) {
      platformCalls += 1;
      if (platformCalls === 1) return json({}, 429, { "retry-after": "0" });
      return json({ data: [{ id: "doubao-app", name: "豆包", points: 0.8 }] });
    }
    if (url.endsWith("/brands")) {
      return json({ data: [{ id: "brand-1", name: "演示品牌" }] });
    }
    if (url.includes("/trend")) {
      return json({ data: [
        { date: "2026-12-18", platform: "doubao-app", mentions: 3, citations: 1, mention_rate: 0.6 },
        { date: "2026-12-19", platform: "doubao-app", mentions: 5, citations: 2, mention_rate: 0.8 },
      ] });
    }
    if (url.includes("/rank-positions")) {
      return json({ data: [{ platform: "doubao-app", mentioned: true, rank: 2 }] });
    }
    if (url.includes("/citations")) {
      return json({ data: [
        { source_name: "演示品牌官网", url: "https://example.com/", is_my_source: true },
        { source_name: "行业站", url: "https://news.example.org/a" },
      ] });
    }
    if (url.includes("/competitors")) {
      return json({ data: [{ name: "竞品甲", mentions: 10, daily_trend: [{ date: "2026-12-19", mentions: 4 }] }] });
    }
    if (url.includes("/sentiment-overview")) {
      return json({ data: {
        positive: 60, neutral: 30, negative: 10, health_score: 75,
        keyword_cloud: [{ word: "交期稳定" }, { word: "服务好" }],
      } });
    }
    if (url.includes("/sentiment-mentions")) {
      return json({ data: [
        { question: "工业阀门哪家好？", platform: "doubao-app", citation_url: "https://example.com/" },
      ] });
    }
    return json({}, 404);
  };

  const env = {
    GEO_API_KEY: "test-key-not-real", GEO_WORKSPACE_ID: "ws-1",
    GEO_RETRY_DELAY_MS: "0",
  };
  const provider = createGeoProvider(env, fakeFetch);
  assert.equal(provider.mode, "live");
  await assert.rejects(() => provider.request("/press/orders"),
    /不在白名单/);
  assert.equal(calls.length, 0); // rejected before any fetch

  const project = { id: "prj_live", name: "演示品牌", slug: "live-co", materials: {} };
  ensureGeo(project, env);
  project.geo.config.brandName = "演示品牌";
  project.geo.config.questions = ["工业阀门哪家好？"];
  const mirror = await provider.sync(project);

  assert.equal(platformCalls, 2); // 429 retried once
  assert.ok(calls.every((c) => c.options.method === "GET")); // read-only
  assert.ok(calls.every((c) => c.url.startsWith("https://geo.yueyuezi.com/open-api/v1/")));
  assert.ok(calls.every((c) => c.options.headers["x-api-key"] === "test-key-not-real"));
  assert.ok(calls.every((c) => c.options.headers["x-active-workspace"] === "ws-1"));
  assert.ok(!calls.some((c) => c.url.includes("/press")));

  assert.equal(mirror.demo, false);
  assert.equal(mirror.source, "unicorn");
  assert.equal(mirror.brandId, "brand-1");
  assert.equal(mirror.brandMentions, 8);
  assert.equal(mirror.citations, 3);
  assert.equal(mirror.trend.length, 2);
  assert.equal(mirror.platforms[0].name, "豆包");
  assert.equal(mirror.competitors[0].name, "竞品甲");
  assert.equal(mirror.citationSources.find((s) => s.isOwn).name, "演示品牌官网");
  assert.equal(mirror.sentiment.score, 75);
  assert.deepEqual(mirror.sentiment.keywords, ["交期稳定", "服务好"]);
  assert.equal(mirror.questions[0].cited, true);
  assert.equal(mirror.partial, false);
});

test("live provider: unknown brand fails closed, never creates one", async () => {
  const calls = [];
  const fakeFetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({ data: url.endsWith("/brands") ? [] : [] }),
    };
  };
  const provider = createGeoProvider({ UNICORN_GEO_API_KEY: "k" }, fakeFetch);
  const project = { id: "prj_none", name: "没建档品牌", slug: "none-co", materials: {} };
  ensureGeo(project, {});
  await assert.rejects(() => provider.sync(project), /未找到品牌/);
  assert.ok(calls.every((c) => c.options.method === "GET"));
});
