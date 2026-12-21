// gpt-6.3 revised P0 hardening: tenant/member isolation, confirm
// invalidation, recovery, final-artifact evidence, quota/idempotency,
// entitlement, deleted-product tombstones, material authorization,
// impersonation takedown, image provenance, mobile critical path.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { finalArtifactProblems } from "../src/final-artifact-guard.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function boot(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-p0-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "", VISUAL_REVIEW_URL: "",
      PLATFORM_ADMIN_TOKEN: "test-platform-token", GENERATIONS_PER_MONTH: "2", SITES_LIMIT: "2", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buf = ""; const timer = setTimeout(() => reject(new Error(buf)), 10000);
    child.stdout.on("data", (c) => { buf += c; const l = buf.split("\n").find((x) => x.includes('"listening"'));
      if (l) { clearTimeout(timer); resolve(JSON.parse(l).port); } });
    child.stderr.on("data", (c) => { buf += c; });
  });
  return { base: `http://127.0.0.1:${port}`, dataDir };
}
function client(base) {
  let cookie = "", csrf = "";
  async function req(method, p, body, headers = {}) {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    if (csrf && method !== "GET") h["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) { h["content-type"] = "application/json"; h.accept = "application/json"; payload = JSON.stringify(body); }
    const r = await fetch(`${base}${p}`, { method, headers: h, body: payload, redirect: "manual" });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: r.status, json, text };
  }
  return { get: (p) => req("GET", p), post: (p, b = {}, h) => req("POST", p, b, h),
    put: (p, b) => req("PUT", p, b), patch: (p, b) => req("PATCH", p, b), delete: (p) => req("DELETE", p) };
}
async function register(c, email, company) {
  const r = await c.post("/api/auth/register", { email, password: "password-123", companyName: company, identityDeclaration: true });
  assert.equal(r.status, 201, r.text); return r;
}
async function waitJob(c, id) {
  for (let i = 0; i < 100; i++) {
    const j = (await c.get(`/api/jobs/${id}`)).json.job;
    if (["ready", "failed"].includes(j.state)) return j;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("job timeout");
}
const materials = (extra = {}) => ({
  company: { name: "甲公司", intro: "甲公司做工业连接件，按图纸生产。", contactEmail: "a@example.com", phone: "0512-11111111", address: "苏州示例路" },
  brand: { logoText: "甲公司" },
  products: [
    { name: "连接件A", description: "工业连接件。", specs: [{ label: "材质", value: "不锈钢" }] },
    { name: "内部产品B", description: "未发布内部资料XYZ", visibility: "internal" },
  ],
  audience: "采购团队", sellingPoints: ["按图纸生产"], forbiddenContent: "无",
  internalNotes: "内部报价底线SECRET99", ...extra,
});

test("final artifact guard catches SEO/JSON-LD/numbers/virtual/internal/deleted", () => {
  const project = { name: "甲", materials: materials(), assets: [{ fileName: "v.png", kind: "virtual", alt: "图" }],
    deletedProducts: [{ name: "已删产品" }] };
  const pages = { home: `<html><head><title>甲 9999家客户</title><meta name="description" content="ISO 9001 认证">
    <script type="application/ld+json">{"name":"已删产品","foundingDate":"1999"}</script></head>
    <body><img src="assets/v.png" alt="虚拟图"><p>内部报价底线SECRET99</p></body></html>` };
  const problems = finalArtifactProblems(project, pages).join(";");
  assert.match(problems, /认证/); assert.match(problems, /9999|1999/);
  assert.match(problems, /虚拟产品/); assert.match(problems, /内部资料泄漏/); assert.match(problems, /复活/);
});

test("P0 flow: isolation, member, entitlement, quota, idempotency, invalidation, tombstone, takedown", async (t) => {
  const { base } = await boot(t);
  const alice = client(base), bob = client(base), anon = client(base);
  // No identity declaration -> refused.
  assert.equal((await anon.post("/api/auth/register", { email: "x@example.com", password: "password-123", companyName: "冒充公司" })).status, 400);
  const reg = await register(alice, "alice@example.com", "甲公司");
  assert.equal(reg.json.user.role, "owner");
  assert.equal(reg.json.order.entitlement.sitesLimit, 2);
  assert.ok(reg.json.order.entitlement.expiresAt);
  assert.match(reg.json.order.entitlement.expiryPolicy, /宽限期/);
  await register(bob, "bob@example.com", "乙公司");

  // Idempotent project creation + site limit.
  const c1 = await alice.post("/api/projects", { name: "官网", slug: "jia-site", idempotencyKey: "create-1" });
  assert.equal(c1.status, 201, c1.text);
  const pid = c1.json.project.id;
  const c1r = await alice.post("/api/projects", { name: "官网", slug: "jia-site", idempotencyKey: "create-1" });
  assert.equal(c1r.json.project.id, pid); assert.equal(c1r.json.idempotentReplay, true);

  // Tenant isolation: bob cannot see/edit/generate/admin alice's project.
  assert.equal((await bob.get(`/api/projects/${pid}`)).status, 404);
  assert.equal((await bob.put(`/api/projects/${pid}/materials`, materials())).status, 404);
  assert.equal((await bob.get(`/api/sites/jia-site/admin`)).status, 404);
  assert.equal((await bob.get(`/console/preview/${pid}/home`)).status, 404);

  // Member: can edit, cannot publish/delete/invite.
  const inv = await alice.post("/api/org/members", { email: "member@example.com", password: "password-123" });
  assert.equal(inv.status, 201, inv.text);
  const member = client(base);
  assert.equal((await member.post("/api/auth/login", { email: "member@example.com", password: "password-123" })).status, 200);
  assert.equal((await member.get(`/api/projects/${pid}`)).status, 200);
  assert.equal((await member.post(`/api/projects/${pid}/publish`)).status, 403);
  assert.equal((await member.delete(`/api/projects/${pid}`)).status, 403);
  assert.equal((await member.post("/api/org/members", { email: "m2@example.com", password: "password-123" })).status, 403);

  // Image provenance: public-web without license refused; virtual ok.
  assert.equal((await alice.post(`/api/projects/${pid}/assets`, { fileName: "web.png", dataBase64: PNG,
    provenance: { source: "public_web", sourceUrl: "https://example.com/x.png" } })).status, 400);
  const up = await alice.post(`/api/projects/${pid}/assets`, { fileName: "v.png", dataBase64: PNG, kind: "virtual", alt: "连接件A" });
  assert.equal(up.status, 201, up.text);
  assert.equal(up.json.asset.provenance.source, "ai_generated");

  const m = materials();
  m.products[0].assetId = up.json.asset.id; m.products[0].imageKind = "virtual"; m.products[0].imageAlt = "连接件A";
  assert.equal((await alice.put(`/api/projects/${pid}/materials`, m)).status, 200);

  // Idempotent generation: same key same job, quota counted once.
  const g1 = await alice.post(`/api/projects/${pid}/generate`, { idempotencyKey: "gen-1" });
  assert.equal(g1.status, 202, g1.text);
  const g1r = await alice.post(`/api/projects/${pid}/generate`, { idempotencyKey: "gen-1" });
  assert.equal(g1r.json.job.id, g1.json.job.id);
  const job = await waitJob(alice, g1.json.job.id);
  assert.equal(job.state, "ready", JSON.stringify(job));
  const preview = await alice.get(`/console/preview/${pid}/products`);
  assert.doesNotMatch(preview.text, /内部产品B|SECRET99/);
  assert.match(preview.text, /虚拟产品仅供浏览/);
  const ent1 = await alice.get("/api/org/entitlement");
  assert.equal(ent1.json.order.usage.generationsUsedThisMonth, 1);

  // Confirm then edit -> confirmation explicitly invalidated.
  assert.equal((await alice.post(`/api/projects/${pid}/confirm`, {})).status, 200);
  const m2 = materials(); m2.company.phone = "0512-22222222";
  m2.products[0].assetId = up.json.asset.id; m2.products[0].imageKind = "virtual";
  const edited = await alice.put(`/api/projects/${pid}/materials`, m2);
  assert.equal(edited.json.project.review.state, "invalidated");
  assert.equal((await alice.post(`/api/projects/${pid}/publish`)).status, 409);

  // Deleted product tombstone: remove 连接件A, resubmit old materials, stays gone.
  const m3 = materials(); m3.products = m3.products.filter((p) => p.name !== "连接件A");
  await alice.put(`/api/projects/${pid}/materials`, m3);
  const afterDelete = await alice.get(`/api/projects/${pid}`);
  assert.ok(afterDelete.json.project.deletedProducts.some((d) => d.name === "连接件A"));
  await alice.put(`/api/projects/${pid}/materials`, materials());
  const afterResubmit = await alice.get(`/api/projects/${pid}`);
  assert.ok(!afterResubmit.json.project.materials.products.some((p) => p.name === "连接件A"),
    "deleted product must not resurrect from old materials");

  // Recovery view gives next actions.
  const rec = await alice.get(`/api/projects/${pid}/recovery`);
  assert.equal(rec.status, 200); assert.ok(Array.isArray(rec.json.recovery.actions));

  // Quota: one more generation (2/month), third refused.
  const g2 = await alice.post(`/api/projects/${pid}/generate`, { idempotencyKey: "gen-2" });
  assert.equal(g2.status, 202, g2.text);
  await waitJob(alice, g2.json.job.id);
  assert.equal((await alice.post(`/api/projects/${pid}/generate`, { idempotencyKey: "gen-3" })).status, 429);

  // Complaint + takedown + appeal + restore.
  const complaint = await anon.post("/api/sites/jia-site/complaint",
    { complainant: "甲公司法务", contact: "legal@example.com", reason: "疑似冒充我司" });
  assert.equal(complaint.status, 201, complaint.text);
  assert.equal((await anon.post("/api/platform/sites/jia-site/takedown", { reason: "核实冒充" })).status, 403);
  const td = await anon.post("/api/platform/sites/jia-site/takedown", { reason: "核实冒充" },
    { "x-platform-token": "test-platform-token" });
  assert.equal(td.status, 200, td.text);
  assert.equal((await alice.post(`/api/projects/${pid}/publish`)).status, 403);
  assert.equal((await alice.post(`/api/projects/${pid}/appeal`, { statement: "我司营业执照主体一致，申请恢复" })).status, 200);
  const rs = await anon.post("/api/platform/sites/jia-site/restore", { reason: "申诉成立" },
    { "x-platform-token": "test-platform-token" });
  assert.equal(rs.status, 200);
});

test("mobile critical path assets", () => {
  const html = fs.readFileSync(path.join(repoRoot, "console/public/index.html"), "utf8");
  const css = fs.readFileSync(path.join(repoRoot, "console/public/styles.css"), "utf8");
  const app = fs.readFileSync(path.join(repoRoot, "console/public/app.js"), "utf8");
  assert.match(html, /name="viewport"[^>]*width=device-width/);
  assert.match(css, /@media \(max-width:640px\)[^}]*min-height:44px/s);
  assert.match(css, /overflow-x:hidden/);
  assert.match(app, /identityDeclaration/);
  assert.match(app, /站点额度/);
});

test("visual gate 3x reject gives self-service recovery, never lowers threshold", async (t) => {
  const http = await import("node:http");
  const stub = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ pass: false, message: "视觉评审未通过：层级不足", overall: 5, findings: ["层级不足"] }));
  });
  await new Promise((r) => stub.listen(0, "127.0.0.1", r));
  t.after(() => stub.close());
  const { base } = await boot(t, { VISUAL_REVIEW_URL: `http://127.0.0.1:${stub.address().port}/review`,
    GENERATIONS_PER_MONTH: "30" });
  const c = client(base);
  await register(c, "vis@example.com", "视觉公司");
  const pid = (await c.post("/api/projects", { name: "官网", slug: "vis-site" })).json.project.id;
  await c.put(`/api/projects/${pid}/materials`, materials());
  for (let i = 0; i < 3; i++) {
    const g = await c.post(`/api/projects/${pid}/generate`, { idempotencyKey: `vis-${i}` });
    const job = await waitJob(c, g.json.job.id);
    assert.equal(job.state, "failed");
    assert.equal(job.failure.code, "visual_gate");
  }
  const rec = await c.get(`/api/projects/${pid}/recovery`);
  assert.equal(rec.json.recovery.visualRejects, 3);
  assert.ok(rec.json.recovery.actions.some((a) => a.code === "visual_gate_repeated_reject"));
});

test("commercial metrics endpoint: platform token auth, nulls not invented, failed preview visible (2026-12-20)", async (t) => {
  const http = await import("node:http");
  const stub = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ pass: false, message: "视觉评审未通过", overall: 5, trust: 5, findings: ["层级不足"] }));
  });
  await new Promise((r) => stub.listen(0, "127.0.0.1", r));
  t.after(() => stub.close());
  const { base } = await boot(t, { VISUAL_REVIEW_URL: `http://127.0.0.1:${stub.address().port}/review` });
  const c = client(base);
  assert.equal((await c.get("/api/platform/metrics")).status, 403);
  const m = await c.get("/api/platform/metrics", undefined, { "x-platform-token": "test-platform-token" });
  // client.get ignores headers arg shape; fall back to fetch if needed
  const metrics = m.json?.metrics || (await (await fetch(`${base}/api/platform/metrics`,
    { headers: { "x-platform-token": "test-platform-token" } })).json()).metrics;
  assert.equal(metrics.unattendedRate, null);
  assert.equal(metrics.costPerSite, null);
  assert.equal(metrics.humanMinutesPerSite, null);
  await register(c, "metrics-test@example.invalid", "指标测试公司（虚拟测试）");
  const pid = (await c.post("/api/projects", { name: "测试项目", slug: "metrics-test-site" })).json.project.id;
  await c.put(`/api/projects/${pid}/materials`, materials());
  const g = await c.post(`/api/projects/${pid}/generate`, {});
  const job = await waitJob(c, g.json.job.id);
  assert.equal(job.state, "failed");
  const preview = await c.get(`/console/preview/${pid}`);
  assert.equal(preview.status, 200);
  assert.match(preview.text, /质量门禁未通过的预览/);
  const proj = (await c.get(`/api/projects/${pid}`)).json.project;
  assert.ok(proj.failedPreview);
  assert.equal(proj.lastJob.state, "failed");
  const after = await (await fetch(`${base}/api/platform/metrics`,
    { headers: { "x-platform-token": "test-platform-token" } })).json();
  assert.equal(after.metrics.sample.testFirstGenerations, 1);
  assert.equal(after.metrics.unattendedRate, null);
});
