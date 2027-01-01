// P1 console integration: custom domain, export, monthly report,
// renewal flow, admin component-feedback queue, generation feedback
// recording (desensitized), mobile materials DOM structure.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-p1-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      ADMIN_EMAILS: "admin@test.local",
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
    return { status: res.status, json, text, headers: res.headers };
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    put: (p, b) => request("PUT", p, b),
    delete: (p) => request("DELETE", p),
  };
}

test("P1: domain/export/report/renewal/admin-feedback over HTTP", async (t) => {
  const { base, dataDir } = await boot(t);
  const customer = client(base);
  const admin = client(base);
  const reg = await customer.post("/api/auth/register", {
    companyName: "秘密客户有限公司XYZ", email: "c@test.local", password: "password123", identityDeclaration: true,
  });
  assert.equal(reg.status, 201, reg.text);
  assert.equal((await admin.post("/api/auth/register", {
    companyName: "运营", email: "admin@test.local", password: "password123", identityDeclaration: true,
  })).status, 201);

  const created = await customer.post("/api/projects", { name: "秘密客户有限公司XYZ", slug: "secret-xyz" });
  assert.equal(created.status, 201, created.text);
  const pid = created.json.project.id;
  assert.equal(created.json.project.domain, null);
  assert.equal(created.json.project.renewal.status, "trial");

  // Materials + generation (verbatim copy, visual not_configured):
  // feedback must be recorded without customer identifiers.
  const mats = await customer.put(`/api/projects/${pid}/materials`, {
    company: { name: "秘密客户有限公司XYZ", intro: "我们生产工业阀门，服务化工客户。", contactEmail: "boss@secret-xyz.example", phone: "13812345678", address: "苏州" },
    brand: { logoText: "XYZ阀门" },
    products: [{ name: "秘密产品Q", description: "工业阀门产品介绍，适用于化工管线。", specs: [] }],
    audience: "化工企业采购", sellingPoints: ["交期稳定"], forbiddenContent: ["无"],
  });
  assert.equal(mats.status, 200, mats.text);
  const gen = await customer.post(`/api/projects/${pid}/generate`, {});
  assert.equal(gen.status, 202, gen.text);
  let job = null;
  for (let i = 0; i < 60; i++) {
    const r = await customer.get(`/api/projects/${pid}/generate`);
    job = r.json.job;
    if (["ready", "failed"].includes(job.state)) break;
    await new Promise((r2) => setTimeout(r2, 500));
  }
  assert.equal(job.state, "ready", JSON.stringify(job));

  // Admin queue: customer forbidden, admin sees recorded build.
  assert.equal((await customer.get("/api/admin/component-feedback")).status, 403);
  const queue = await admin.get("/api/admin/component-feedback");
  assert.equal(queue.status, 200, queue.text);
  assert.ok(queue.json.buildsRecorded >= 1);
  assert.ok(queue.json.summary.length > 0);
  const db = JSON.parse(fs.readFileSync(path.join(dataDir, "db.json"), "utf8"));
  const feedbackJson = JSON.stringify(db.componentFeedback);
  for (const leak of ["秘密客户", "secret-xyz", "秘密产品Q", "boss@secret", "13812345678"]) {
    assert.ok(!feedbackJson.includes(leak), `feedback leaked ${leak}`);
  }

  // Domain binding: invalid rejected, valid gives DNS instructions,
  // verify without real TXT stays pending (honest).
  assert.equal((await customer.put(`/api/projects/${pid}/domain`, { domain: "1.2.3.4" })).status, 400);
  const bound = await customer.put(`/api/projects/${pid}/domain`, { domain: "www.example.invalid" });
  assert.equal(bound.status, 200, bound.text);
  assert.equal(bound.json.domain.state, "pending_dns");
  assert.equal(bound.json.domain.instructions.records[0].type, "TXT");
  assert.equal(bound.json.domain.instructions.records[1].type, "CNAME");
  const verify = await customer.post(`/api/projects/${pid}/domain/verify`, {});
  assert.equal(verify.status, 200, verify.text);
  assert.equal(verify.json.verified, false);
  assert.equal(verify.json.domain.state, "pending_dns");
  assert.ok(verify.json.domain.lastCheckNote);
  // Another tenant cannot steal the bound domain.
  const other = client(base);
  await other.post("/api/auth/register", { companyName: "乙", email: "o@test.local", password: "password123", identityDeclaration: true });
  const otherProject = await other.post("/api/projects", { name: "乙", slug: "other-co" });
  assert.equal((await other.put(
    `/api/projects/${otherProject.json.project.id}/domain`,
    { domain: "www.example.invalid" })).status, 409);
  // Cross-tenant project access still 404.
  assert.equal((await other.get(`/api/projects/${pid}/domain`)).status, 404);
  assert.equal((await customer.delete(`/api/projects/${pid}/domain`)).status, 200);

  // Export: attachment JSON with materials, no credentials.
  const exp = await customer.get(`/api/projects/${pid}/export`);
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get("content-disposition") || "", /attachment/);
  assert.equal(exp.json.format, "siteatlas-export-v1");
  assert.equal(exp.json.materials.company.name, "秘密客户有限公司XYZ");
  assert.ok(!exp.text.includes("passwordHash"));

  // Monthly report: real aggregates, GEO demo-labeled.
  const month = new Date().toISOString().slice(0, 7);
  const report = await customer.get(`/api/projects/${pid}/report?month=${month}`);
  assert.equal(report.status, 200, report.text);
  assert.equal(report.json.report.month, month);
  assert.equal(report.json.report.generation.succeeded, 1);
  assert.equal(report.json.report.geo.status, "demo");
  assert.equal(report.json.report.inquiries.total, 0);

  // Renewal: request -> pending (expiry unmoved) -> admin confirms.
  const reqRenewal = await customer.post(`/api/projects/${pid}/renewal`, { months: 12 });
  assert.equal(reqRenewal.status, 201, reqRenewal.text);
  assert.equal(reqRenewal.json.renewal.status, "pending_confirmation");
  assert.equal(reqRenewal.json.renewal.expiresAt, null);
  assert.equal((await customer.post(`/api/projects/${pid}/renewal`, { months: 12 })).status, 409);
  const orgId = reg.json.organization.id;
  assert.equal((await customer.post(`/api/admin/renewals/${orgId}/confirm`, {})).status, 403);
  const confirmed = await admin.post(`/api/admin/renewals/${orgId}/confirm`, {});
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(confirmed.json.renewal.status, "active");
  assert.ok(confirmed.json.renewal.expiresAt > new Date().toISOString());
  const renewal = await customer.get(`/api/projects/${pid}/renewal`);
  assert.equal(renewal.json.renewal.status, "active");
});

test("P1 mobile materials: collapsible sections + sticky progress DOM", () => {
  const app = fs.readFileSync(path.join(repoRoot, "console/public/app.js"), "utf8");
  const css = fs.readFileSync(path.join(repoRoot, "console/public/styles.css"), "utf8");
  // Eight collapsible sections (company/audience/history/factory/
  // products/brand/assets/documents).
  assert.equal((app.match(/<details class="card mat-section"/g) || []).length, 8);
  assert.match(app, /materials-progress/);
  assert.match(app, /matchMedia\("\(max-width: 640px\)"\)/); // mobile auto-collapse
  assert.match(app, /removeAttribute\("open"\)/);
  assert.match(css, /\.materials-progress\{position:sticky/);
  assert.match(css, /\.materials-savebar\{position:sticky/);
  assert.match(css, /\.mat-section>summary/);
  // Publish tab cards for domain/export/report/renewal.
  for (const marker of ["自定义域名", "导出我的数据", "生成月度报告", "续费与到期", "立即验证"]) {
    assert.ok(app.includes(marker), `missing UI: ${marker}`);
  }
});
