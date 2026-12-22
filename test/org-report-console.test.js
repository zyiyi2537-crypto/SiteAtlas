// Org monthly report routes + generation usage attribution over
// HTTP: org isolation, preview writes nothing, freeze idempotent,
// admin bill idempotency, and a mock model provider whose reported
// usage becomes token-only model_cost events (prices 待定).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const beijingMonth = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);

async function bootServer(t, extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-org-test-"));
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
  t.after(() => {
    child.kill("SIGTERM");
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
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
  return { base: `http://127.0.0.1:${port}`, dataDir };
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
    const response = await fetch(`${base}${pathname}`, { method, headers, body: payload });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: response.status, json, text };
  }
  return {
    get: (p, h) => request("GET", p, undefined, h),
    post: (p, b = {}) => request("POST", p, b),
  };
}

const register = (c, email, companyName) => c.post("/api/auth/register", {
  email, password: "password-123", companyName, identityDeclaration: true,
});

test("org monthly report routes: isolation, preview, freeze idempotent", async (t) => {
  const { base, dataDir } = await bootServer(t);
  const alice = client(base);
  const bob = client(base);
  assert.equal((await register(alice, "alice@example.com", "甲集团")).status, 201);
  assert.equal((await register(bob, "bob@example.com", "乙公司")).status, 201);
  const p1 = (await alice.post("/api/projects", { name: "甲站一", slug: "org-a-one" })).json.project;
  await alice.post("/api/projects", { name: "甲站二", slug: "org-a-two" });
  await bob.post("/api/projects", { name: "乙站", slug: "org-b-one" });
  const month = beijingMonth();

  assert.equal((await client(base).get(`/api/org/monthly-reports/${month}/preview`)).status, 401);
  assert.equal((await alice.get("/api/org/monthly-reports/2026-13/preview")).status, 400);

  // Preview: only alice's two projects, real zeros, nothing written.
  const preview = await alice.get(`/api/org/monthly-reports/${month}/preview`);
  assert.equal(preview.status, 200, preview.text);
  assert.equal(preview.json.report.sample.projectCount, 2);
  assert.equal(preview.json.report.inquiries.total, 0);
  assert.equal(preview.json.report.geo.statusCounts.not_connected
    + preview.json.report.geo.statusCounts.demo, 2);
  assert.equal(preview.json.frozenSnapshot, null);
  const dbAfterPreview = JSON.parse(fs.readFileSync(path.join(dataDir, "db.json"), "utf8"));
  assert.equal(dbAfterPreview.orgMonthlyReports.length, 0);
  assert.ok(dbAfterPreview.projects.every((p) => !(p.monthlyReports || []).length));

  // Not frozen yet is explicit, not an error page.
  const unfrozen = await alice.get(`/api/org/monthly-reports/${month}`);
  assert.equal(unfrozen.json.frozen, false);
  assert.equal(unfrozen.json.report, null);

  // Freeze: project snapshots first, then the org snapshot.
  const frozen = await alice.post(`/api/org/monthly-reports/${month}/freeze`);
  assert.equal(frozen.status, 201, frozen.text);
  assert.match(frozen.json.report.snapshotId, /^orep_/);
  assert.equal(frozen.json.report.sourceSnapshots.length, 2);
  assert.equal(frozen.json.projectSnapshots.length, 2);

  const again = await alice.post(`/api/org/monthly-reports/${month}/freeze`);
  assert.equal(again.status, 200);
  assert.equal(again.json.created, false);
  assert.equal(again.json.report.snapshotId, frozen.json.report.snapshotId);

  const read = await alice.get(`/api/org/monthly-reports/${month}`);
  assert.equal(read.json.frozen, true);
  assert.equal(read.json.report.contentHash, frozen.json.report.contentHash);
  const list = await alice.get("/api/org/monthly-reports");
  assert.equal(list.json.reports.length, 1);
  assert.equal(list.json.reports[0].month, month);

  // Bob's org sees none of it.
  const bobPreview = await bob.get(`/api/org/monthly-reports/${month}/preview`);
  assert.equal(bobPreview.json.report.sample.projectCount, 1);
  assert.equal((await bob.get(`/api/org/monthly-reports/${month}`)).json.frozen, false);
  assert.equal((await bob.get("/api/org/monthly-reports")).json.reports.length, 0);

  // Health check records this month's S5 snapshot.
  const health = await alice.get(`/api/projects/${p1.id}/health`);
  assert.equal(health.status, 200);
  const db = JSON.parse(fs.readFileSync(path.join(dataDir, "db.json"), "utf8"));
  const stored = db.projects.find((p) => p.id === p1.id);
  assert.ok(stored.healthMonthlySnapshots.length >= 1);
  assert.ok(stored.healthMonthlySnapshots.every((h) => h.month === month && h.source === "s5"));
});

test("admin bill idempotency + costCny still required", async (t) => {
  const { base } = await bootServer(t);
  const alice = client(base);
  await register(alice, "alice@example.com", "甲集团");
  const project = (await alice.post("/api/projects", { name: "甲站", slug: "bill-site" })).json.project;

  const missing = await alice.post("/api/admin/metrics/events", {
    type: "model_cost", projectId: project.id,
  });
  assert.equal(missing.status, 400); // token-only is generation-internal, not admin input

  const body = {
    type: "model_cost", projectId: project.id, costCny: 20,
    idempotencyKey: "bill-2026-12-001", billingRef: "INV-001",
  };
  const first = await alice.post("/api/admin/metrics/events", body);
  assert.equal(first.status, 201, first.text);
  const replay = await alice.post("/api/admin/metrics/events", body);
  assert.equal(replay.status, 200);
  assert.equal(replay.json.idempotentReplay, true);
  assert.equal(replay.json.event.id, first.json.event.id);
  assert.equal(replay.json.metrics.costPerSite, 20); // recorded once
  assert.equal(replay.json.metrics.sample.billedCostEvents, 1);
});

test("generation usage auto-collected as token-only events (mock provider)", async (t) => {
  let calls = 0;
  const mock = http.createServer((req, res) => {
    calls += 1;
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: `chatcmpl-mock-${calls}`,
        choices: [{ message: { content: "示例文案，仅供测试流水线调用。" } }],
        usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
      }));
    });
  });
  await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
  t.after(() => mock.close());
  const mockPort = mock.address().port;

  const { base, dataDir } = await bootServer(t, {
    MODEL_API_URL: `http://127.0.0.1:${mockPort}/v1`,
    MODEL_API_KEY: "test-key", MODEL_NAME: "mock-model",
  });
  const alice = client(base);
  await register(alice, "alice@example.com", "甲集团");
  const project = (await alice.post("/api/projects", { name: "归集站", slug: "usage-site" })).json.project;
  const started = await alice.post(`/api/projects/${project.id}/generate`);
  assert.equal(started.status, 202, started.text);
  const jobId = started.json.job.id;

  let job = null;
  for (let i = 0; i < 100; i += 1) {
    const res = await alice.get(`/api/jobs/${jobId}`);
    job = res.json.job;
    if (["ready", "failed"].includes(job.state)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(["ready", "failed"].includes(job.state), `job state ${job.state}`);
  assert.ok(calls >= 1, "mock provider was called");

  const db = JSON.parse(fs.readFileSync(path.join(dataDir, "db.json"), "utf8"));
  const events = db.metricEvents.filter((e) => e.origin === "generation");
  assert.ok(events.length >= 1, "usage events recorded");
  for (const event of events) {
    assert.equal(event.projectId, project.id);
    assert.equal(event.jobId, jobId);
    assert.match(event.dedupeKey, new RegExp(`^generation:${jobId}:`));
    assert.equal(event.tokens, 18);
    assert.equal(event.billingStatus, "price_pending");
    assert.ok(!("costCny" in event), "prices 待定: no invented CNY amount");
  }
  const storedJob = db.jobs.find((j) => j.id === jobId);
  assert.ok(storedJob.usageOutbox.length >= 1);
  assert.ok(storedJob.usageOutbox.every((e) => e.status === "recorded"));

  const metrics = (await alice.get("/api/platform/metrics", {
    "x-platform-token": "test-platform-token",
  })).json.metrics;
  assert.equal(metrics.totalGenerationTokens, 18 * events.length);
  assert.equal(metrics.sample.generationUsageEvents, events.length);
  assert.equal(metrics.costPerSite, null); // tokens never pose as cost

  // Admin bill covering a generation event, then an idempotent
  // retry: replay must return the original bill, not trip the
  // already-covered check its own first submission created.
  const bill = {
    type: "model_cost", projectId: project.id, costCny: 5,
    idempotencyKey: "bill-cover-001",
    relatedUsageEventIds: [events[0].id],
  };
  const billed = await alice.post("/api/admin/metrics/events", bill);
  assert.equal(billed.status, 201, billed.text);
  const billReplay = await alice.post("/api/admin/metrics/events", bill);
  assert.equal(billReplay.status, 200, billReplay.text);
  assert.equal(billReplay.json.idempotentReplay, true);
  assert.equal(billReplay.json.metrics.costPerSite, 5);
  assert.equal(billReplay.json.metrics.totalGenerationTokens, 18 * events.length);
  // A second bill claiming the same generation event is refused.
  const doubleCover = await alice.post("/api/admin/metrics/events", {
    type: "model_cost", projectId: project.id, costCny: 5,
    relatedUsageEventIds: [events[0].id],
  });
  assert.equal(doubleCover.status, 409);
});
