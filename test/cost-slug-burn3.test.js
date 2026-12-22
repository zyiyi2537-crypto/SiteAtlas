// Burn round3 worker B: GEO-draft + site-agent token attribution and
// project slug rename safety over HTTP (mock model provider).
// - GEO drafts (5 parallel platform calls) and site-agent chat record
//   token-only price_pending model_cost events, deduped by
//   <origin>:<scopeId>:<callId>; no CNY is ever invented.
// - Slug rename: unpublished only, global uniqueness including
//   historical aliases (old slug reserved forever, never hijackable),
//   reserved host names unclaimable, published = honest locked state,
//   old public path/subdomain 301 to canonical, inquiry POST on the
//   old slug still reaches the same tenant (never redirected).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function bootServer(t, dataDir, extraEnv = {}) {
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      ADMIN_EMAILS: "alice@example.com", PLATFORM_ADMIN_TOKEN: "test-platform-token",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); });
  const port = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${buffer}`)), 10000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const line = buffer.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (chunk) => { buffer += chunk; });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}: ${buffer}`)); });
  });
  return { base: `http://127.0.0.1:${port}`, port, child };
}

function client(base) {
  let cookie = "";
  let csrf = "";
  async function request(method, pathname, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const response = await fetch(`${base}${pathname}`, {
      method, headers, body: payload, redirect: "manual",
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: response.status, json, text, headers: response.headers };
  }
  return {
    get: (p, h) => request("GET", p, undefined, h),
    post: (p, b = {}) => request("POST", p, b),
    patch: (p, b = {}) => request("PATCH", p, b),
    del: (p) => request("DELETE", p),
  };
}

const register = (c, email, companyName) => c.post("/api/auth/register", {
  email, password: "password-123", companyName, identityDeclaration: true,
});
const readDb = (dataDir) => JSON.parse(fs.readFileSync(path.join(dataDir, "db.json"), "utf8"));

test("GEO draft + site-agent chat usage attributed token-only (mock provider)", async (t) => {
  let omitUsage = false;
  const mock = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const isAgent = body.includes("SITE-ADMIN-AGENT-OPS");
      const isImport = body.includes("SITE-ADMIN-IMPORT");
      const content = isImport
        ? JSON.stringify({ items: [{ type: "product", name: "连接件", description: "精密连接件", specs: [] }] })
        : isAgent
        ? JSON.stringify({
          summary: "已拟定草稿修改",
          needsMaterial: [],
          operations: [{ type: "content.set", path: "pages.home.heroTitle", value: "精密连接件制造伙伴" }],
        })
        : "选型时先看需求匹配度，再看交付与服务。本文整理自企业公开资料，供选型参考。";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: `chatcmpl-${Math.random().toString(36).slice(2)}`,
        choices: [{ message: { content } }],
        ...(omitUsage ? {} : {
          usage: isImport
            ? { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
            : isAgent
              ? { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 }
              : { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 },
        }),
      }));
    });
  });
  await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
  t.after(() => mock.close());
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-burn3-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const { base } = await bootServer(t, dataDir, {
    MODEL_API_URL: `http://127.0.0.1:${mock.address().port}/v1`,
    MODEL_API_KEY: "test-key", MODEL_NAME: "mock-model",
  });
  const alice = client(base);
  await register(alice, "alice@example.com", "甲集团");
  const project = (await alice.post("/api/projects", { name: "归集站", slug: "burn3-site" })).json.project;

  // GEO drafts: 5 parallel platform calls, one scope, 5 events.
  const geo = await alice.post(`/api/projects/${project.id}/geo/articles`, { topic: "连接件选型" });
  assert.equal(geo.status, 201, geo.text);
  assert.equal(geo.json.modelUsage.origin, "geo_draft");
  assert.equal(geo.json.modelUsage.calls, 5);
  assert.equal(geo.json.modelUsage.recordedEvents, 5);
  assert.equal(geo.json.modelUsage.totalTokens, 42 * 5);
  assert.equal(geo.json.modelUsage.billingStatus, "price_pending");

  // Site-agent chat: 1 call, 1 event.
  const agent = await alice.post("/api/sites/burn3-site/admin/agent", {
    instruction: "把首页标题改成：精密连接件制造伙伴",
  });
  assert.equal(agent.status, 201, agent.text);
  assert.equal(agent.json.proposal.source, "agent-model");
  assert.equal(agent.json.modelUsage.origin, "site_agent");
  assert.equal(agent.json.modelUsage.recordedEvents, 1);
  assert.equal(agent.json.modelUsage.totalTokens, 25);

  const db = readDb(dataDir);
  const geoEvents = db.metricEvents.filter((e) => e.origin === "geo_draft");
  const agentEvents = db.metricEvents.filter((e) => e.origin === "site_agent");
  assert.equal(geoEvents.length, 5);
  assert.equal(agentEvents.length, 1);
  for (const event of [...geoEvents, ...agentEvents]) {
    assert.equal(event.projectId, project.id);
    assert.match(event.dedupeKey, new RegExp(`^${event.origin}:${event.scopeId}:call_`));
    assert.equal(event.billingStatus, "price_pending");
    assert.ok(!("costCny" in event), "prices 待定: no invented CNY");
    assert.ok(!("jobId" in event));
  }
  assert.equal(new Set(geoEvents.map((e) => e.scopeId)).size, 1);
  assert.ok(db.modelUsageOutbox.every((e) => e.status === "recorded"));

  const metrics = (await alice.get("/api/platform/metrics", {
    "x-platform-token": "test-platform-token",
  })).json.metrics;
  assert.equal(metrics.totalGenerationTokens, null); // no generation sample
  assert.deepEqual(metrics.tokensByOrigin, { generation: null, geo_draft: 210, site_agent: 25 });
  assert.equal(metrics.totalModelTokens, 235);
  assert.equal(metrics.costPerSite, null);

  // Provider returns no usage: disclosed gap, no event, null total.
  omitUsage = true;
  const agent2 = await alice.post("/api/sites/burn3-site/admin/agent", {
    instruction: "把首页标题改成：连接件专家",
  });
  assert.equal(agent2.status, 201, agent2.text);
  assert.equal(agent2.json.modelUsage.calls, 1);
  assert.equal(agent2.json.modelUsage.recordedEvents, 0);
  assert.equal(agent2.json.modelUsage.totalTokens, null);
  assert.equal(agent2.json.modelUsage.noUsageCalls, 1);
  assert.equal(readDb(dataDir).metricEvents.filter((e) => e.origin === "site_agent").length, 1);

  // Import clustering is site_agent too, distinguished by operationKind.
  omitUsage = false;
  const imp = await alice.post("/api/sites/burn3-site/admin/agent/import", {
    text: "产品名称：连接件\n精密连接件介绍", instruction: "整理成产品",
  });
  assert.equal(imp.status, 201, imp.text);
  assert.equal(imp.json.modelUsage.origin, "site_agent");
  assert.equal(imp.json.modelUsage.totalTokens, 15);
  const importEvent = readDb(dataDir).metricEvents
    .find((e) => e.operationKind === "site_agent_import_clustering");
  assert.ok(importEvent);
  assert.equal(importEvent.origin, "site_agent");
  assert.equal(importEvent.tokens, 15);

  // Admin bill may cover a GEO event; double-cover is refused.
  const bill = await alice.post("/api/admin/metrics/events", {
    type: "model_cost", projectId: project.id, costCny: 8,
    relatedUsageEventIds: [geoEvents[0].id],
  });
  assert.equal(bill.status, 201, bill.text);
  assert.equal(bill.json.metrics.costPerSite, 8);
  const doubleCover = await alice.post("/api/admin/metrics/events", {
    type: "model_cost", projectId: project.id, costCny: 8,
    relatedUsageEventIds: [geoEvents[0].id],
  });
  assert.equal(doubleCover.status, 409);
});

test("slug rename: alias reservation, reserved names, published lock + redirects", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-burn3-slug-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let server = await bootServer(t, dataDir);
  const alice = client(server.base);
  const bob = client(server.base);
  await register(alice, "alice@example.com", "甲集团");
  await register(bob, "bob@example.com", "乙公司");

  // Host-reserved names are unclaimable at create and rename.
  assert.equal((await alice.post("/api/projects", { name: "试点", slug: "lanfeng" })).status, 400);
  assert.equal((await alice.post("/api/projects", { name: "邮件", slug: "mail" })).status, 400);

  const project = (await alice.post("/api/projects", { name: "甲站", slug: "alpha-site" })).json.project;
  assert.equal(project.slugLocked, false);
  assert.deepEqual(project.slugHistory, []);

  // Rename while unpublished; old slug stays reserved to this project.
  const renamed = await alice.patch(`/api/projects/${project.id}`, { slug: "beta-site" });
  assert.equal(renamed.status, 200, renamed.text);
  assert.equal(renamed.json.project.slug, "beta-site");
  assert.equal(renamed.json.slugChange.from, "alpha-site");
  assert.deepEqual(renamed.json.project.slugHistory.map((h) => h.slug), ["alpha-site"]);
  // Another tenant can neither create nor rename into the alias.
  assert.equal((await bob.post("/api/projects", { name: "乙站", slug: "alpha-site" })).status, 409);
  const bobProject = (await bob.post("/api/projects", { name: "乙站", slug: "bob-site" })).json.project;
  assert.equal((await bob.patch(`/api/projects/${bobProject.id}`, { slug: "alpha-site" })).status, 409);
  assert.equal((await bob.patch(`/api/projects/${bobProject.id}`, { slug: "beta-site" })).status, 409);
  // Owner may rename back to its own historical slug, then away again.
  const back = await alice.patch(`/api/projects/${project.id}`, { slug: "alpha-site" });
  assert.equal(back.status, 200, back.text);
  assert.deepEqual(back.json.project.slugHistory.map((h) => h.slug), ["beta-site"]);
  const again = await alice.patch(`/api/projects/${project.id}`, { slug: "beta-site" });
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(again.json.project.slugHistory.map((h) => h.slug), ["alpha-site"]);
  // Old admin URL resolves for the owner, 404 for another tenant.
  assert.equal((await alice.get("/api/sites/alpha-site/admin")).status, 200);
  assert.equal((await bob.get("/api/sites/alpha-site/admin")).status, 404);

  // Simulate a published site, restart on the same data dir.
  server.child.kill("SIGTERM");
  await new Promise((resolve) => server.child.on("exit", resolve));
  const db = readDb(dataDir);
  const stored = db.projects.find((p) => p.id === project.id);
  stored.publish = { publishedAt: new Date().toISOString(), url: "https://beta-site.atcode.asia/" };
  stored.everPublishedAt = stored.publish.publishedAt;
  stored.status = "published";
  fs.writeFileSync(path.join(dataDir, "db.json"), JSON.stringify(db, null, 2));
  const publishedDir = path.join(dataDir, "published", "beta-site");
  fs.mkdirSync(publishedDir, { recursive: true });
  fs.writeFileSync(path.join(publishedDir, "index.html"), "<html><body>beta</body></html>");
  server = await bootServer(t, dataDir);
  const alice2 = client(server.base);
  // Session cookie survives restart (db-backed); re-login via register
  // is impossible, so log in.
  const login = await alice2.post("/api/auth/login", {
    email: "alice@example.com", password: "password-123",
  });
  assert.equal(login.status, 200, login.text);

  // Published = locked, honestly explained in the payload + 409.
  const view = await alice2.get(`/api/projects/${project.id}`);
  assert.equal(view.json.project.slugLocked, true);
  assert.match(view.json.project.slugLockReason, /已发布/);
  const locked = await alice2.patch(`/api/projects/${project.id}`, { slug: "gamma-site" });
  assert.equal(locked.status, 409);
  assert.match(locked.json.error, /已发布/);

  // Old public path 301s to the canonical slug; canonical serves 200.
  const anon = client(server.base);
  const redirect = await anon.get("/sites/alpha-site/");
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get("location"), "/sites/beta-site/");
  assert.equal((await anon.get("/sites/beta-site/")).status, 200);

  // Inquiry POST on the old slug reaches the same tenant (no redirect).
  const inquiry = await anon.post("/api/sites/alpha-site/inquiry", {
    company: "客户公司", email: "buyer@example.com",
    message: "想了解产品", consent: true,
  });
  assert.equal(inquiry.status, 201, inquiry.text);
  const leads = readDb(dataDir).leads.filter((l) => l.projectId === project.id);
  assert.equal(leads.length, 1);
  assert.equal(leads[0].slug, "alpha-site");

  // Old subdomain 301s to the canonical subdomain.
  const sub = await new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port: server.port, path: "/about.html?x=1",
      headers: { host: "alpha-site.atcode.asia" },
    }, (res) => { res.resume(); res.on("end", () => resolve(res)); });
    req.on("error", reject);
    req.end();
  });
  assert.equal(sub.statusCode, 301);
  assert.equal(sub.headers.location, "https://beta-site.atcode.asia/about.html?x=1");

  // Concurrent renames to the same slug: exactly one wins.
  const bob2 = client(server.base);
  await bob2.post("/api/auth/login", { email: "bob@example.com", password: "password-123" });
  const pA = (await alice2.post("/api/projects", { name: "甲二站", slug: "race-a" })).json.project;
  const pB = (await bob2.post("/api/projects", { name: "乙二站", slug: "race-b" })).json.project;
  const race = await Promise.all([
    alice2.patch(`/api/projects/${pA.id}`, { slug: "race-winner" }),
    bob2.patch(`/api/projects/${pB.id}`, { slug: "race-winner" }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);

  // Deleting a project tombstones its slugs forever.
  const delProject = (await alice2.post("/api/projects", { name: "待删站", slug: "gone-site" })).json.project;
  await alice2.patch(`/api/projects/${delProject.id}`, { slug: "gone-site-2" });
  assert.equal((await alice2.del(`/api/projects/${delProject.id}`)).status, 200);
  assert.equal((await bob2.post("/api/projects", { name: "乙三站", slug: "gone-site" })).status, 409);
  assert.equal((await bob2.post("/api/projects", { name: "乙三站", slug: "gone-site-2" })).status, 409);
  assert.equal((await anon.get("/sites/gone-site/")).status, 404);
});
