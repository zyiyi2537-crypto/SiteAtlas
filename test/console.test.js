// SiteAtlas console end-to-end test: boots the real server on an
// ephemeral port with a temp data dir and drives the full self-serve
// flow over HTTP (register → project → materials → generate → preview
// → confirm → publish → public site → inquiry → leads), plus tenant
// isolation, auth requirement, and the completeness-gaps endpoint.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function bootServer(t, extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-console-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      // Gates start unconfigured unless a test opts in explicitly;
      // ambient CI env must never turn a not_configured gate into a pass.
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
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

// Minimal cookie-aware client.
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
      headers.accept = "application/json";
      payload = JSON.stringify(body);
    }
    const response = await fetch(`${base}${pathname}`, { method, headers, body: payload, redirect: "manual" });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: response.status, json, text, headers: response.headers };
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    put: (p, b) => request("PUT", p, b),
    patch: (p, b) => request("PATCH", p, b),
    delete: (p) => request("DELETE", p),
    raw: (method, p, b, h) => request(method, p, b, h),
  };
}

const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

test("console full self-serve flow", async (t) => {
  const { base, dataDir } = await bootServer(t);
  const anon = client(base);
  const alice = client(base);
  const bob = client(base);

  // Console SPA + auth required.
  const consolePage = await anon.get("/console");
  assert.equal(consolePage.status, 200);
  assert.match(consolePage.text, /衡图/);
  assert.equal((await anon.get("/api/projects")).status, 401);
  assert.equal((await anon.get("/api/auth/me")).status, 401);

  // Register creates user + org + order/entitlement (no fake payment).
  const registered = await alice.post("/api/auth/register", {
    email: "alice@example.com", password: "password-123", companyName: "示例制造有限公司", identityDeclaration: true,
  });
  assert.equal(registered.status, 201, registered.text);
  assert.equal(registered.json.organization.name, "示例制造有限公司");
  assert.equal(registered.json.order.priceStatus, "待定/开通后确认");
  assert.equal(registered.json.order.activationGate.status, "pending_confirmation");
  assert.ok(registered.json.csrfToken);
  assert.match(registered.headers.get("set-cookie"), /HttpOnly/);
  assert.match(registered.headers.get("set-cookie"), /SameSite=Lax/);

  // Duplicate registration and bad login are refused.
  assert.equal((await client(base).post("/api/auth/register", {
    email: "alice@example.com", password: "password-123", companyName: "另一家公司", identityDeclaration: true,
  })).status, 409);
  assert.equal((await client(base).post("/api/auth/login", {
    email: "alice@example.com", password: "wrong-password",
  })).status, 401);

  // Create project; slug validation + uniqueness.
  const created = await alice.post("/api/projects", {
    name: "公司官网", slug: "example-mfg", language: "zh", style: "现代简约",
    colors: { primary: "#14532d", surface: "#faf5eb", text: "#1c2a21" },
  });
  assert.equal(created.status, 201, created.text);
  const projectId = created.json.project.id;
  assert.equal((await alice.post("/api/projects", { name: "重复", slug: "example-mfg" })).status, 409);
  assert.equal((await alice.post("/api/projects", { name: "坏地址", slug: "Bad Slug!" })).status, 400);
  assert.equal((await alice.post("/api/projects", { name: "坏颜色", slug: "bad-color", colors: { primary: "red" } })).status, 400);

  // Completeness gaps are explicit before materials are supplied.
  const gapsBefore = await alice.get(`/api/projects/${projectId}/completeness`);
  assert.equal(gapsBefore.status, 200);
  const gapLabels = gapsBefore.json.gaps.map((g) => g.label).join(" ");
  assert.match(gapLabels, /缺公司简介/);
  assert.match(gapLabels, /缺联系方式/);
  assert.match(gapLabels, /缺产品/);
  assert.equal(gapsBefore.json.requiredComplete, false);

  // Upload a product image (png magic bytes enforced).
  const uploaded = await alice.post(`/api/projects/${projectId}/assets`, {
    fileName: "widget.png", contentType: "image/png", dataBase64: PNG_1PX, alt: "示例产品",
  });
  assert.equal(uploaded.status, 201, uploaded.text);
  const assetId = uploaded.json.asset.id;
  assert.equal((await alice.post(`/api/projects/${projectId}/assets`, {
    fileName: "evil.svg", contentType: "image/svg+xml",
    dataBase64: Buffer.from("<svg onload=alert(1)>").toString("base64"),
  })).status, 400);

  // Materials strictly from the customer.
  const materials = await alice.put(`/api/projects/${projectId}/materials`, {
    company: {
      name: "示例制造有限公司",
      intro: "示例制造有限公司专注于工业零部件的生产与交付，服务多家装备制造客户，坚持按客户图纸组织生产与检验。",
      contactEmail: "sales@example.com", phone: "0512-00000000", address: "苏州市工业园区示例路 1 号",
    },
    brand: { logoText: "示例制造", primaryColor: "#14532d" },
    products: [{
      name: "精密连接件", description: "用于装备装配的精密连接件，按客户图纸加工。",
      specs: [{ label: "材质", value: "不锈钢" }, { label: "交期", value: "按订单确认" }],
      imageAlt: "示例产品", assetId,
    }],
    audience: "装备制造企业的采购与工程团队",
    sellingPoints: ["按图纸生产", "出厂检验记录齐全"],
    forbiddenContent: "无",
  });
  assert.equal(materials.status, 200, materials.text);
  assert.equal(materials.json.completeness.requiredComplete, true);

  // Generate → poll until ready; QA report is honest about visual review.
  const started = await alice.post(`/api/projects/${projectId}/generate`);
  assert.equal(started.status, 202, started.text);
  let job = started.json.job;
  const deadline = Date.now() + 15000;
  while (!["ready", "failed"].includes(job.state) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    job = (await alice.get(`/api/jobs/${job.id}`)).json.job;
  }
  assert.equal(job.state, "ready", JSON.stringify(job));
  assert.ok(job.log.length >= 4);
  assert.equal(job.report.visualReview.state, "not_configured");
  const visualCheck = job.report.checks.find((c) => c.key === "visual_review");
  assert.equal(visualCheck.status, "not_configured");
  for (const check of job.report.checks.filter(
    (c) => !["visual_review", "delivery_review", "model_copy"].includes(c.key))) {
    assert.equal(check.status, "pass", `${check.key}: ${check.detail}`);
  }
  // Delivery-core report rides the job: evidence, components, library
  // version, review + model-copy gate states, pipeline stages. With no
  // model configured, modelCopy is honestly not_configured.
  const delivery = job.report.delivery;
  assert.ok(delivery, "job report must carry the delivery summary");
  assert.equal(typeof delivery.evidenceCount, "number");
  assert.ok(Array.isArray(delivery.evidenceRefs));
  assert.ok(Array.isArray(delivery.componentsUsed));
  assert.ok(delivery.libraryVersion === null || typeof delivery.libraryVersion === "string");
  assert.equal(typeof delivery.review.state, "string");
  assert.equal(delivery.modelCopy.state, "not_configured");
  assert.ok(Array.isArray(delivery.stages));
  assert.equal(job.report.checks.find((c) => c.key === "model_copy").status, "not_configured");

  // Preview is authenticated and renders materials + theme.
  assert.equal((await anon.get(`/console/preview/${projectId}/home`)).status, 401);
  const preview = await alice.get(`/console/preview/${projectId}/home`);
  assert.equal(preview.status, 200);
  assert.match(preview.text, /示例制造有限公司/);
  const previewContact = await alice.get(`/console/preview/${projectId}/contact`);
  assert.match(previewContact.text, /action="\/api\/sites\/example-mfg\/inquiry"/);
  assert.equal((await alice.get(`/console/preview/${projectId}/assets/${uploaded.json.asset.fileName}`)).status, 200);

  // Publish requires confirmation first.
  assert.equal((await alice.post(`/api/projects/${projectId}/publish`)).status, 409);
  assert.equal((await alice.post(`/api/projects/${projectId}/reject`, {})).status, 400);
  const confirmed = await alice.post(`/api/projects/${projectId}/confirm`, { comment: "确认无误" });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.json.project.review.state, "confirmed");

  // Publish is fail-closed: visual review and model copy are
  // not_configured here, so publishing is rejected with the reasons
  // even though preview + confirm above were allowed.
  const blocked = await alice.post(`/api/projects/${projectId}/publish`);
  assert.equal(blocked.status, 409, blocked.text);
  assert.match(blocked.json.error, /发布门禁未满足/);
  assert.match(blocked.json.error, /视觉评审未配置/);
  assert.match(blocked.json.error, /模型文案未配置/);
  assert.equal((await anon.get("/sites/example-mfg/")).status, 404);
  assert.equal((await alice.post(`/api/projects/${projectId}/rollback`)).status, 409);

  // Health + GEO demo-labeled state.
  const health = await alice.get(`/api/projects/${projectId}/health`);
  assert.equal(health.json.status, "not_published");
  const geo = await alice.get(`/api/projects/${projectId}/geo`);
  assert.deepEqual(
    { status: geo.json.status, reason: geo.json.reason },
    { status: "demo", reason: "独角兽GEO API key 未配置" },
  );

  // Tenant isolation: Bob cannot read or mutate Alice's project.
  const bobRegistered = await bob.post("/api/auth/register", {
    email: "bob@example.com", password: "password-456", companyName: "Bob 公司", identityDeclaration: true,
  });
  assert.equal(bobRegistered.status, 201);
  assert.equal((await bob.get(`/api/projects/${projectId}`)).status, 404);
  assert.equal((await bob.get(`/api/projects/${projectId}/leads`)).status, 404);
  assert.equal((await bob.post(`/api/projects/${projectId}/publish`)).status, 404);
  assert.equal((await bob.get(`/console/preview/${projectId}/home`)).status, 404);
  assert.equal((await bob.get("/api/projects")).json.projects.length, 0);

  // CSRF: mutation without token is refused (fresh client, cookie only).
  const noCsrf = client(base);
  await noCsrf.post("/api/auth/login", { email: "alice@example.com", password: "password-123" });
  // login response carries csrf; simulate a cross-site post by clearing it
  // via a raw fetch with only the cookie from a second login:
  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "alice@example.com", password: "password-123" }),
  });
  const cookieOnly = loginResponse.headers.get("set-cookie").split(";")[0];
  const csrfAttempt = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookieOnly },
    body: JSON.stringify({ name: "CSRF", slug: "csrf-attempt" }),
  });
  assert.equal(csrfAttempt.status, 403);

  // Official-site inquiry compatibility + honeypot.
  const official = await anon.post("/api/inquiry", {
    company: "意向客户", contactPerson: "李经理", contact: "13800000000",
    need: "想做官网", message: "请联系我", consent: true,
  });
  assert.equal(official.status, 201, official.text);
  const honeypot = await anon.post("/api/inquiry", {
    company: "机器人", contact: "x", need: "spam", consent: true, websiteUrl: "https://spam.example",
  });
  assert.equal(honeypot.status, 200);
  const jsonl = fs.readFileSync(path.join(dataDir, "official-inquiries.jsonl"), "utf8").trim().split("\n");
  assert.equal(jsonl.length, 1);
  assert.equal(JSON.parse(jsonl[0]).company, "意向客户");

  // Unpublish takes the site offline; logout ends the session.
  assert.equal((await alice.post(`/api/projects/${projectId}/unpublish`)).status, 200);
  assert.equal((await anon.get("/sites/example-mfg/")).status, 404);
  assert.equal((await alice.post("/api/auth/logout")).status, 200);
  assert.equal((await alice.get("/api/auth/me")).status, 401);
});

test("english site with missing materials renders Pending, invents nothing", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "en@example.com", password: "password-123", companyName: "Acme Widgets Ltd", identityDeclaration: true,
  });
  const created = await user.post("/api/projects", {
    name: "Export site", slug: "acme-widgets", language: "en", style: "modern",
    colors: { primary: "#1a56db", surface: "#ffffff", text: "#111827" },
  });
  assert.equal(created.status, 201, created.text);
  const projectId = created.json.project.id;

  const started = await user.post(`/api/projects/${projectId}/generate`);
  assert.equal(started.status, 202);
  let job = started.json.job;
  const deadline = Date.now() + 15000;
  while (!["ready", "failed"].includes(job.state) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    job = (await user.get(`/api/jobs/${job.id}`)).json.job;
  }
  assert.equal(job.state, "ready", JSON.stringify(job));
  assert.ok(job.report.gaps.length > 0);

  const home = await user.get(`/console/preview/${projectId}/home`);
  assert.equal(home.status, 200);
  assert.match(home.text, /Pending/);
  const bodyText = home.text.replace(/<style[\s\S]*?<\/style>/g, " ");
  assert.doesNotMatch(bodyText, /price|certified|certification/i);
  const contact = await user.get(`/console/preview/${projectId}/contact`);
  assert.match(contact.text, /action="\/api\/sites\/acme-widgets\/inquiry"/);
});

test("english export materials with short descriptions pass repetition gate", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "lanfeng@example.com", password: "password-123", companyName: "LANFENG OUTDOORS", identityDeclaration: true,
  });
  const created = await user.post("/api/projects", {
    name: "LANFENG OUTDOORS", slug: "lanfeng-demo", language: "en", style: "business-steady",
    colors: { primary: "#14532d", surface: "#faf6ec", text: "#1c2420" },
  });
  const projectId = created.json.project.id;
  const put = await user.put(`/api/projects/${projectId}/materials`, { materials: {
    company: { name: "LANFENG OUTDOORS", intro: "Ningbo Lanfeng Outdoor Products Co. makes outdoor camping products for export buyers.", contactEmail: "sales@example.com", address: "Ningbo, China" },
    brand: { logoText: "LANFENG OUTDOORS" },
    audience: "North American and European importers and retail-chain buyers",
    sellingPoints: ["Folding camping chairs", "Aluminum roll-top tables", "Camping lanterns"],
    products: [
      { name: "Folding camping chairs", description: "Portable seating with an aviation aluminum frame and a compact packed size.", specs: [{ label: "Load capacity", value: "150 kg" }] },
      { name: "Camping lanterns", description: "Rechargeable lanterns with Type-C fast charging, IPX5 and three brightness levels.", specs: [{ label: "Water resistance", value: "IPX5" }] },
    ],
  } });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.json.completeness.requiredComplete, true);
  const started = await user.post(`/api/projects/${projectId}/generate`);
  let job = started.json.job;
  const deadline = Date.now() + 15000;
  while (!["ready", "failed"].includes(job.state) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    job = (await user.get(`/api/jobs/${job.id}`)).json.job;
  }
  assert.equal(job.state, "ready", JSON.stringify(job));
});

test("nginx conf: console/api/sites locations use ^~ so asset regex cannot shadow them", () => {
  // Production incident 2026-12-17: plain prefix locations lost to the
  // regex static-asset location, /console/styles.css + app.js 404'd and
  // the console page hung unstyled.
  const conf = fs.readFileSync(
    path.join(repoRoot, "official-site", "deploy", "nginx-atcode.conf"),
    "utf8",
  );
  for (const prefix of ["/console", "/api/", "/sites/"]) {
    assert.match(conf, new RegExp(`location \\^~ ${prefix.replace("/", "\\/")}`), `missing ^~ for ${prefix}`);
    assert.doesNotMatch(conf, new RegExp(`location ${prefix.replace("/", "\\/")} \\{`), `plain prefix location for ${prefix} would be shadowed`);
  }
  // Audit 2026-12-17: XFF must be overwritten with $remote_addr (never
  // appended client-supplied values) and /healthz proxied to console.
  assert.doesNotMatch(conf, /proxy_add_x_forwarded_for/);
  assert.match(conf, /proxy_set_header X-Forwarded-For \$remote_addr;/);
  assert.match(conf, /location = \/healthz \{/);
});

test("official site copy is honest about unshipped capabilities", () => {
  const html = fs.readFileSync(
    path.join(repoRoot, "official-site", "public", "index.html"), "utf8");
  assert.match(html, /AI 建站/);
  assert.match(html, /已上线/);
  assert.match(html, /演示数据/);
  assert.match(html, /接口预留/);
  assert.match(html, /价格待定/);
  // Former now-tense false claims must not return.
  for (const claim of [
    "解析与证书配置由系统自动完成",
    "每个站自带后台",
    "可以查看每条内容来自哪份材料",
    "可以在控制台导出",
    "备份和 AI 搜索可见度监测都由系统持续托管",
  ]) {
    assert.ok(!html.includes(claim), `false claim still present: ${claim}`);
  }
});

// ---------------------------------------------------------------------------
// Audit 2026-12-17 fixes

async function waitJob(user, jobId) {
  let job;
  const deadline = Date.now() + 15000;
  do {
    job = (await user.get(`/api/jobs/${jobId}`)).json.job;
    if (["ready", "failed"].includes(job.state)) return job;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(`job did not finish: ${JSON.stringify(job)}`);
}

test("audit: security headers, healthz, db.json carries no secret and is 0600", async (t) => {
  const { base, dataDir } = await bootServer(t);
  const anon = client(base);

  const health = await anon.get("/healthz");
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.equal(health.headers.get("x-frame-options"), "DENY");
  assert.match(health.headers.get("content-security-policy"), /frame-ancestors 'none'/);

  const page = await anon.get("/console");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
  assert.match(page.headers.get("content-security-policy"), /frame-src 'self'/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");

  const api = await anon.get("/api/projects");
  assert.equal(api.status, 401);
  assert.equal(api.headers.get("x-frame-options"), "DENY");

  const user = client(base);
  const registered = await user.post("/api/auth/register", {
    email: "sec@example.com", password: "password-123", companyName: "安全示例公司", identityDeclaration: true,
  });
  assert.equal(registered.status, 201, registered.text);
  // Duplicate registration message must not confirm the email exists.
  const duplicate = await client(base).post("/api/auth/register", {
    email: "sec@example.com", password: "password-123", companyName: "另一家公司", identityDeclaration: true,
  });
  assert.equal(duplicate.status, 409);
  assert.doesNotMatch(duplicate.json.error, /已注册/);
  // Password cap.
  assert.equal((await client(base).post("/api/auth/register", {
    email: "long@example.com", password: "x".repeat(129), companyName: "长密码公司", identityDeclaration: true,
  })).status, 400);
  assert.equal((await client(base).post("/api/auth/login", {
    email: "sec@example.com", password: "x".repeat(129),
  })).status, 401);
  // Unknown user: same generic 401 (dummy scrypt path).
  const unknown = await client(base).post("/api/auth/login", {
    email: "nobody@example.com", password: "password-123",
  });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.json.error, "邮箱或密码不正确");

  await new Promise((resolve) => setTimeout(resolve, 200));
  const dbRaw = fs.readFileSync(path.join(dataDir, "db.json"), "utf8");
  assert.ok(!("secret" in JSON.parse(dbRaw)), "db.json must not persist a secret");
  assert.equal(fs.statSync(path.join(dataDir, "db.json")).mode & 0o777, 0o600);
});

test("audit: spoofed first X-Forwarded-For entry cannot rotate past rate limit", async (t) => {
  const { base } = await bootServer(t);
  const anon = client(base);
  let lastStatus = 0;
  for (let i = 0; i < 31; i += 1) {
    // Attacker rotates the first (client-supplied) XFF entry; the last
    // entry is what our nginx appended and must be the rate-limit key.
    const res = await anon.raw("POST", "/api/auth/login",
      { email: "not-an-email", password: "x" },
      { "x-forwarded-for": `10.0.0.${i}, 203.0.113.9` });
    lastStatus = res.status;
    if (i < 30) assert.equal(res.status, 400, `attempt ${i}`);
  }
  assert.equal(lastStatus, 429);
});

test("audit: per-email login failure throttling", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  assert.equal((await user.post("/api/auth/register", {
    email: "throttle@example.com", password: "password-123", companyName: "限流示例公司", identityDeclaration: true,
  })).status, 201);
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await client(base).post("/api/auth/login", {
      email: "throttle@example.com", password: "wrong-password",
    })).status, 401, `failure ${i}`);
  }
  // Even the correct password is throttled after 10 failures / 15 min.
  assert.equal((await client(base).post("/api/auth/login", {
    email: "throttle@example.com", password: "password-123",
  })).status, 429);
  // A different account is unaffected.
  assert.equal((await client(base).post("/api/auth/login", {
    email: "other@example.com", password: "password-123",
  })).status, 401);
});

test("audit: QA-failed generation keeps preview; confirm/publish bind to version", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "bind@example.com", password: "password-123", companyName: "绑定示例有限公司", identityDeclaration: true,
  });
  const created = await user.post("/api/projects", {
    name: "官网", slug: "bind-demo", language: "zh",
    colors: { primary: "#14532d", surface: "#faf5eb", text: "#1c2a21" },
  });
  const projectId = created.json.project.id;
  const materials = {
    company: { name: "绑定示例有限公司", intro: "绑定示例有限公司生产精密连接件，服务装备制造客户。", contactEmail: "sales@example.com" },
    brand: { logoText: "绑定示例" },
    products: [{ name: "精密连接件", description: "按客户图纸加工的精密连接件。" }],
    forbiddenContent: "无",
  };
  await user.put(`/api/projects/${projectId}/materials`, materials);
  const job1 = await waitJob(user, (await user.post(`/api/projects/${projectId}/generate`)).json.job.id);
  assert.equal(job1.state, "ready", JSON.stringify(job1));
  const previewBefore = (await user.get(`/console/preview/${projectId}/home`)).text;
  const project1 = (await user.get(`/api/projects/${projectId}`)).json.project;
  assert.ok(project1.generatedVersion?.hash);
  assert.equal(project1.generatedVersion.qaPassed, true);
  assert.equal(project1.materialsChangedSinceGeneration, false);
  assert.equal((await user.post(`/api/projects/${projectId}/confirm`, {})).status, 200);

  // Materials change after generation+confirm: confirm and publish refuse.
  const tampered = { ...materials, forbiddenContent: "精密连接件" };
  await user.put(`/api/projects/${projectId}/materials`, tampered);
  const project2 = (await user.get(`/api/projects/${projectId}`)).json.project;
  assert.equal(project2.materialsChangedSinceGeneration, true);
  assert.equal((await user.post(`/api/projects/${projectId}/confirm`, {})).status, 409);
  assert.equal((await user.post(`/api/projects/${projectId}/publish`)).status, 409);

  // Regeneration with forbidden content fails QA and must not overwrite
  // the previously generated preview or version binding.
  const job2 = await waitJob(user, (await user.post(`/api/projects/${projectId}/generate`)).json.job.id);
  assert.equal(job2.state, "failed", JSON.stringify(job2));
  const previewAfter = (await user.get(`/console/preview/${projectId}/home`)).text;
  assert.equal(previewAfter, previewBefore);
  const project3 = (await user.get(`/api/projects/${projectId}`)).json.project;
  assert.equal(project3.generatedVersion.hash, project1.generatedVersion.hash);
  assert.equal((await user.post(`/api/projects/${projectId}/publish`)).status, 409);

  // Confirmation was explicitly invalidated by the edit (gpt-6.3 P0):
  // restoring the exact inputs does not revive the old confirmation;
  // the customer must re-confirm, then publish is stopped only by the
  // (unconfigured) gates — proving binding and gates are separate.
  await user.put(`/api/projects/${projectId}/materials`, materials);
  assert.equal((await user.get(`/api/projects/${projectId}`)).json.project.review.state, "invalidated");
  assert.equal((await user.post(`/api/projects/${projectId}/confirm`, {})).status, 200);
  const gateBlocked = await user.post(`/api/projects/${projectId}/publish`);
  assert.equal(gateBlocked.status, 409, gateBlocked.text);
  assert.match(gateBlocked.json.error, /发布门禁未满足/);
  assert.doesNotMatch(gateBlocked.json.error, /材料已在生成/);
});

test("audit: visual review malformed response fails closed, explicit pass passes", async (t) => {
  let mode = "malformed";
  const stub = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(mode === "pass" ? JSON.stringify({ pass: true, message: "ok" }) : JSON.stringify({}));
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  t.after(() => stub.close());
  const { base } = await bootServer(t, {
    VISUAL_REVIEW_URL: `http://127.0.0.1:${stub.address().port}/review`,
  });
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "visual@example.com", password: "password-123", companyName: "视觉示例有限公司", identityDeclaration: true,
  });
  const created = await user.post("/api/projects", { name: "官网", slug: "visual-demo", language: "zh" });
  const projectId = created.json.project.id;
  await user.put(`/api/projects/${projectId}/materials`, {
    company: { name: "视觉示例有限公司", intro: "视觉示例有限公司生产工业零部件。", contactEmail: "sales@example.com" },
    products: [{ name: "零部件", description: "工业零部件。" }],
    forbiddenContent: "无",
  });
  const job1 = await waitJob(user, (await user.post(`/api/projects/${projectId}/generate`)).json.job.id);
  assert.equal(job1.state, "failed", JSON.stringify(job1));
  assert.equal(job1.report.visualReview.state, "failed");
  // QA-failed build is visible as a marked failed preview (2026-12-20),
  // but confirm/publish stay blocked.
  const failedPreview = await user.get(`/console/preview/${projectId}/home`);
  assert.equal(failedPreview.status, 200);
  assert.match(failedPreview.text, /质量门禁未通过的预览/);
  assert.equal((await user.post(`/api/projects/${projectId}/confirm`, {})).status, 409);

  mode = "pass";
  const job2 = await waitJob(user, (await user.post(`/api/projects/${projectId}/generate`)).json.job.id);
  assert.equal(job2.state, "ready", JSON.stringify(job2));
  assert.equal(job2.report.visualReview.state, "passed");
  assert.equal((await user.get(`/console/preview/${projectId}/home`)).status, 200);
  // Visual passed is not enough: model copy is still not_configured,
  // so confirm works but publish stays blocked with that reason.
  assert.equal((await user.post(`/api/projects/${projectId}/confirm`, {})).status, 200);
  const blocked = await user.post(`/api/projects/${projectId}/publish`);
  assert.equal(blocked.status, 409, blocked.text);
  assert.match(blocked.json.error, /模型文案未配置/);
  assert.doesNotMatch(blocked.json.error, /视觉评审未配置/);
});

test("style presets determine theme colors (no raw color picking)", async (t) => {
  const { base } = await bootServer(t);
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "preset@example.com", password: "password-123", companyName: "预设示例有限公司", identityDeclaration: true,
  });
  // Client-sent colors are overridden by the chosen preset palette.
  const created = await user.post("/api/projects", {
    name: "官网", slug: "preset-demo", language: "zh", style: "tech",
    colors: { primary: "#ff0000", surface: "#00ff00", text: "#0000ff" },
  });
  assert.equal(created.status, 201, created.text);
  assert.deepEqual(created.json.project.colors,
    { primary: "#57c7b5", surface: "#15212b", text: "#f3f7fa" });
  const projectId = created.json.project.id;
  // Switching preset in materials updates style + colors + brand primary.
  const switched = await user.put(`/api/projects/${projectId}/materials`, {
    company: { name: "预设示例有限公司" }, stylePreset: "retail",
  });
  assert.equal(switched.status, 200, switched.text);
  assert.equal(switched.json.project.style, "retail");
  assert.deepEqual(switched.json.project.colors,
    { primary: "#a92748", surface: "#fff5f1", text: "#3b2025" });
  assert.equal(switched.json.project.materials.brand.primaryColor, "#a92748");
  // Console UI offers preset preview cards, not color inputs.
  const appJs = await user.get("/console/app.js");
  assert.match(appJs.text, /preset-preview/);
  assert.doesNotMatch(appJs.text, /type="color"/);
});

// Publish succeeds only when visual + delivery review + model copy all
// actually pass; then publish is atomic and rollback swaps versions.
// The model is a local OpenAI-compatible stub: it proves the console
// builds chat from MODEL_* env and sends the key only as the
// Authorization header. Copy fields are a superset so the delivery
// core's validator sees evidence-based text (company + intro marker
// echoed from the prompt, no invented price/certification claims).
test("gated publish: all gates pass, atomic publish, rollback swaps versions", async (t) => {
  let modelAuth = "";
  const modelStub = http.createServer(async (req, res) => {
    modelAuth = req.headers.authorization || "";
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const prompt = (body.messages || []).map((m) => m.content).join("\n");
    let content;
    if (prompt.startsWith("TASK: REVIEW")) {
      content = JSON.stringify({ findings: [] });
    } else {
      const evidence = JSON.parse(prompt.match(/Evidence:\n(\[[\s\S]*?\])\nSlots:/)[1]);
      const byId = new Map(evidence.map((r) => [r.id, r]));
      const slots = {};
      for (const line of prompt.split("\n")) {
        const match = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
        if (!match) continue;
        const ids = match[2].split(", ");
        slots[match[1]] = { text: byId.get(ids[0]).text.slice(0, 300), evidenceIds: [ids[0]] };
      }
      if (slots.heroLede) slots.heroLede.text = slots.heroLede.text.slice(0, 50);
      content = JSON.stringify({ slots });
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
  });
  await new Promise((resolve) => modelStub.listen(0, "127.0.0.1", resolve));
  t.after(() => modelStub.close());
  const visualStub = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ pass: true, message: "ok" }));
  });
  await new Promise((resolve) => visualStub.listen(0, "127.0.0.1", resolve));
  t.after(() => visualStub.close());

  const { base, dataDir } = await bootServer(t, {
    MODEL_API_URL: `http://127.0.0.1:${modelStub.address().port}/v1`,
    MODEL_API_KEY: "test-model-key",
    MODEL_NAME: "stub-model",
    VISUAL_REVIEW_URL: `http://127.0.0.1:${visualStub.address().port}/review`,
  });
  const anon = client(base);
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "gated@example.com", password: "password-123", companyName: "门禁示例有限公司", identityDeclaration: true,
  });
  const created = await user.post("/api/projects", { name: "官网", slug: "gated-demo", language: "zh", style: "modern" });
  const projectId = created.json.project.id;
  const materialsFor = (marker) => ({
    company: {
      name: "门禁示例有限公司",
      intro: `门禁示例有限公司生产精密连接件，按客户图纸组织生产与检验。${marker}`,
      contactEmail: "sales@example.com", phone: "0512-00000000", address: "苏州市工业园区示例路 1 号",
    },
    brand: { logoText: "门禁示例" },
    products: [{ name: "精密连接件", description: "用于装备装配的精密连接件，按客户图纸加工。", specs: [{ label: "材质", value: "不锈钢" }] }],
    audience: "装备制造企业的采购与工程团队",
    sellingPoints: ["按图纸生产", "出厂检验记录齐全"],
    forbiddenContent: "无",
  });
  const siteText = async () => {
    let text = "";
    for (const pagePath of ["/sites/gated-demo/", "/sites/gated-demo/about", "/sites/gated-demo/products",
      "/sites/gated-demo/factory-quality", "/sites/gated-demo/contact"]) {
      const page = await anon.get(pagePath);
      assert.equal(page.status, 200, pagePath);
      text += page.text;
    }
    return text;
  };
  const generateConfirmPublish = async (marker) => {
    await user.put(`/api/projects/${projectId}/materials`, materialsFor(marker));
    const job = await waitJob(user, (await user.post(`/api/projects/${projectId}/generate`)).json.job.id);
    assert.equal(job.state, "ready", JSON.stringify(job));
    assert.equal(job.report.visualReview.state, "passed");
    assert.equal(job.report.delivery.review.state, "passed", JSON.stringify(job.report.delivery));
    assert.equal(job.report.delivery.modelCopy.state, "passed", JSON.stringify(job.report.delivery));
    assert.equal((await user.post(`/api/projects/${projectId}/confirm`, {})).status, 200);
    const published = await user.post(`/api/projects/${projectId}/publish`);
    assert.equal(published.status, 200, published.text);
    return published.json.project;
  };

  const first = await generateConfirmPublish("MARKERONE");
  assert.equal(first.siteUrl, "https://gated-demo.atcode.asia/");
  assert.equal(first.publish.siteAdmin.username, "gated@example.com");
  assert.equal(first.rollbackAvailable, false);
  assert.equal(modelAuth, "Bearer test-model-key");
  // The model key never lands in persisted state.
  assert.ok(!fs.readFileSync(path.join(dataDir, "db.json"), "utf8").includes("test-model-key"));
  let text = await siteText();
  assert.match(text, /门禁示例/);
  assert.match(text, /MARKERONE/);
  assert.doesNotMatch(text.replace(/<style[\s\S]*?<\/style>/g, " "), /价格|认证/);
  assert.equal((await user.get(`/api/projects/${projectId}/health`)).json.status, "live");

  // Public inquiry lands in the owner's inbox.
  const inquiry = await anon.post("/api/sites/gated-demo/inquiry", {
    company: "采购方公司", contactPerson: "王工", email: "buyer@example.com",
    countryRegion: "中国", productLine: "精密连接件", message: "请提供产品资料。", consent: true,
  });
  assert.equal(inquiry.status, 201, inquiry.text);
  const leads = await user.get(`/api/projects/${projectId}/leads`);
  assert.equal(leads.json.leads.length, 1);
  assert.equal(leads.json.leads[0].company, "采购方公司");

  // Second publish keeps the first as rollback target; rollback swaps
  // atomically and is itself reversible.
  const second = await generateConfirmPublish("MARKERTWO");
  assert.equal(second.rollbackAvailable, true);
  assert.ok(second.publish.previous?.publishedAt);
  text = await siteText();
  assert.match(text, /MARKERTWO/);
  assert.doesNotMatch(text, /MARKERONE/);

  const rolledBack = await user.post(`/api/projects/${projectId}/rollback`);
  assert.equal(rolledBack.status, 200, rolledBack.text);
  assert.equal(rolledBack.json.project.rollbackAvailable, true);
  text = await siteText();
  assert.match(text, /MARKERONE/);
  assert.doesNotMatch(text, /MARKERTWO/);

  assert.equal((await user.post(`/api/projects/${projectId}/rollback`)).status, 200);
  assert.match(await siteText(), /MARKERTWO/);

  // Unpublish removes live + previous; rollback then has no target.
  assert.equal((await user.post(`/api/projects/${projectId}/unpublish`)).status, 200);
  assert.equal((await anon.get("/sites/gated-demo/")).status, 404);
  assert.equal((await user.post(`/api/projects/${projectId}/rollback`)).status, 409);
});

// ---------------------------------------------------------------------------
// Per-site backend admin (/sites/<slug>/admin)

test("site admin: login/tenant isolation, draft, virtual image, agent proposal confirm/reject, audit", async (t) => {
  const { base } = await bootServer(t);
  const anon = client(base);
  const alice = client(base);
  const bob = client(base);
  await alice.post("/api/auth/register", {
    email: "admin-alice@example.com", password: "password-123", companyName: "后台示例有限公司", identityDeclaration: true,
  });
  await bob.post("/api/auth/register", {
    email: "admin-bob@example.com", password: "password-456", companyName: "Bob 公司", identityDeclaration: true,
  });
  const created = await alice.post("/api/projects", { name: "官网", slug: "admin-demo", language: "zh", style: "modern" });
  const projectId = created.json.project.id;
  assert.equal(created.json.project.siteAdminUrl, "/sites/admin-demo/admin");
  await alice.put(`/api/projects/${projectId}/materials`, {
    company: {
      name: "后台示例有限公司",
      intro: "后台示例有限公司生产精密连接件，按客户图纸组织生产与检验，服务装备制造客户。",
      contactEmail: "sales@example.com", phone: "0512-00000000", address: "苏州市工业园区示例路 1 号",
    },
    brand: { logoText: "后台示例" },
    products: [{
      name: "精密连接件", description: "用于装备装配的精密连接件，按客户图纸加工。",
      specs: [{ label: "材质", value: "不锈钢" }], imageKind: "virtual",
    }],
    audience: "装备制造企业的采购与工程团队",
    sellingPoints: ["按图纸生产", "出厂检验记录齐全"],
    forbiddenContent: "无",
  });

  // Admin surface: unauthenticated -> login path, other tenant -> 404,
  // owner -> usable Chinese admin UI.
  const anonPage = await anon.get("/sites/admin-demo/admin");
  assert.equal(anonPage.status, 302);
  assert.match(anonPage.headers.get("location"), /^\/console\?next=/);
  assert.equal((await anon.get("/api/sites/admin-demo/admin")).status, 401);
  assert.equal((await bob.get("/sites/admin-demo/admin")).status, 404);
  assert.equal((await bob.get("/api/sites/admin-demo/admin")).status, 404);
  assert.equal((await bob.put("/api/sites/admin-demo/admin/draft", { content: {} })).status, 404);
  const adminPage = await alice.get("/sites/admin-demo/admin");
  assert.equal(adminPage.status, 200);
  assert.match(adminPage.text, /站点后台/);
  assert.match(adminPage.text, /site-admin\.js/);
  const adminJs = await alice.get("/console/site-admin.js");
  assert.match(adminJs.text, /AI 助手/);
  assert.match(adminJs.text, /询盘管理/);
  assert.match(adminJs.text, /栏目管理/);
  assert.match(adminJs.text, /友情链接/);

  // Draft initialized/migrated from materials, virtual placeholder kept.
  const admin = await alice.get("/api/sites/admin-demo/admin");
  assert.equal(admin.status, 200, admin.text);
  assert.equal(admin.json.draft.companyName, "后台示例有限公司");
  assert.equal(admin.json.draft.products[0].imageKind, "virtual");
  assert.equal(admin.json.published, null);
  assert.deepEqual(admin.json.leads, []);

  // Virtual placeholder renders with the label in preview.
  const job1 = await waitJob(alice, (await alice.post(`/api/projects/${projectId}/generate`)).json.job.id);
  assert.equal(job1.state, "ready", JSON.stringify(job1));
  const previewProducts = await alice.get(`/console/preview/${projectId}/products`);
  assert.match(previewProducts.text, /sp-virtual-label/);
  assert.match(previewProducts.text, /虚拟产品仅供浏览/);

  // CSRF: cookie-only draft mutation is refused.
  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "admin-alice@example.com", password: "password-123" }),
  });
  const cookieOnly = loginResponse.headers.get("set-cookie").split(";")[0];
  const csrfAttempt = await fetch(`${base}/api/sites/admin-demo/admin/draft`, {
    method: "PUT",
    headers: { "content-type": "application/json", cookie: cookieOnly },
    body: JSON.stringify({ content: admin.json.draft }),
  });
  assert.equal(csrfAttempt.status, 403);

  // Draft edit (home hero / about / contact / product) + audit trail.
  const draft = structuredClone(admin.json.draft);
  draft.pages.home.heroTitle = "专注精密连接件";
  draft.pages.home.heroIntro = "按客户图纸生产精密连接件，服务装备制造客户。";
  draft.pages.about.intro = "后台示例有限公司专注于精密连接件的生产与交付，坚持按图纸组织生产与检验。";
  draft.contact.phone = "0512-11111111";
  draft.products[0].description = "用于装备装配的精密连接件，支持按客户图纸加工与检验。";
  const saved = await alice.put("/api/sites/admin-demo/admin/draft", { content: draft });
  assert.equal(saved.status, 200, saved.text);
  assert.ok(saved.json.changedFields.includes("pages.home.heroTitle"));
  assert.ok(saved.json.changedFields.includes("contact.phone"));
  const draftAudit = saved.json.audit.find((entry) => entry.action === "draft.update");
  assert.equal(draftAudit.actor, "admin-alice@example.com");
  assert.equal(draftAudit.source, "site-admin");
  assert.ok(draftAudit.at);
  assert.ok(draftAudit.fields.includes("pages.about.intro"));
  // Nothing is live (never published) and publish gates still block.
  assert.equal((await anon.get("/sites/admin-demo/")).status, 404);
  assert.equal((await alice.post(`/api/sites/admin-demo/admin/confirm`, {})).status, 409);

  // Agent (deterministic fallback, no model configured): proposal is
  // pending until the customer confirms; confirm writes draft only.
  const proposalRes = await alice.post("/api/sites/admin-demo/admin/agent", {
    instruction: "把首页标题改成：精密连接件制造伙伴",
  });
  assert.equal(proposalRes.status, 201, proposalRes.text);
  const proposal = proposalRes.json.proposal;
  assert.equal(proposal.state, "pending");
  assert.equal(proposal.source, "agent-deterministic");
  assert.equal(proposal.content.pages.home.heroTitle, "精密连接件制造伙伴");
  assert.equal(proposalRes.json.draft.pages.home.heroTitle, "专注精密连接件");
  const confirmedProposal = await alice.post(
    `/api/sites/admin-demo/admin/agent/proposals/${proposal.id}/confirm`, {});
  assert.equal(confirmedProposal.status, 200, confirmedProposal.text);
  assert.equal(confirmedProposal.json.draft.pages.home.heroTitle, "精密连接件制造伙伴");
  assert.equal(confirmedProposal.json.published, null);
  assert.ok(confirmedProposal.json.audit.some((entry) => entry.action === "agent.proposal.confirm"));

  // Agent must not invent price/certification facts: needs_material.
  const priceProposal = await alice.post("/api/sites/admin-demo/admin/agent", {
    instruction: "给产品加上价格和认证信息，突出性价比",
  });
  assert.equal(priceProposal.status, 201, priceProposal.text);
  assert.ok(priceProposal.json.proposal.needsMaterial.some((item) => /价格\/认证/.test(item)));
  assert.doesNotMatch(JSON.stringify(priceProposal.json.proposal.content), /价格|认证/);
  const rejected = await alice.post(
    `/api/sites/admin-demo/admin/agent/proposals/${priceProposal.json.proposal.id}/reject`, {});
  assert.equal(rejected.status, 200);
  assert.equal(rejected.json.proposal.state, "rejected");
  assert.equal(rejected.json.proposal.content, null);
  assert.ok(rejected.json.audit.some((entry) => entry.action === "agent.proposal.reject"));

  // Replace virtual placeholder with a real photo in the draft, then
  // regenerate: hero title from the agent draft renders, label gone.
  const productId = confirmedProposal.json.draft.products[0].id;
  const replaced = await alice.post(`/api/sites/admin-demo/admin/products/${productId}/image`, {
    dataBase64: PNG_1PX, fileName: "real.png", kind: "real", alt: "精密连接件实拍",
  });
  assert.equal(replaced.status, 200, replaced.text);
  assert.equal(replaced.json.draft.products[0].imageKind, "real");
  assert.ok(replaced.json.draft.products[0].imageAssetId);
  const job2 = await waitJob(alice, (await alice.post("/api/sites/admin-demo/admin/generate", {})).json.job.id);
  assert.equal(job2.state, "ready", JSON.stringify(job2));
  const previewHome = await alice.get(`/console/preview/${projectId}/home`);
  assert.match(previewHome.text, /精密连接件制造伙伴/);
  const previewProducts2 = await alice.get(`/console/preview/${projectId}/products`);
  assert.doesNotMatch(previewProducts2.text, /虚拟产品仅供浏览/);
  // Confirm works, publish remains fail-closed without gates.
  assert.equal((await alice.post("/api/sites/admin-demo/admin/confirm", {})).status, 200);
  const blocked = await alice.post("/api/sites/admin-demo/admin/publish", {});
  assert.equal(blocked.status, 409);
  assert.match(blocked.json.error, /发布门禁未满足/);
});

test("site admin: draft/agent edits never touch live site; gated publish records snapshot; inbox", async (t) => {
  const modelStub = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const prompt = (body.messages || []).map((m) => m.content).join("\n");
    let content;
    if (prompt.includes("TASK: SITE-ADMIN-AGENT")) {
      content = JSON.stringify({ summary: "已拟定首页标题修改", needsMaterial: [],
        operations: [{ type: "content.set", path: "pages.home.heroTitle", value: "模型拟定标题" }] });
    } else if (prompt.startsWith("TASK: REVIEW")) {
      content = JSON.stringify({ findings: [] });
    } else {
      const evidence = JSON.parse(prompt.match(/Evidence:\n(\[[\s\S]*?\])\nSlots:/)[1]);
      const byId = new Map(evidence.map((r) => [r.id, r]));
      const slots = {};
      for (const line of prompt.split("\n")) {
        const match = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
        if (!match) continue;
        const ids = match[2].split(", ");
        slots[match[1]] = { text: byId.get(ids[0]).text.slice(0, 300), evidenceIds: [ids[0]] };
      }
      if (slots.heroLede) slots.heroLede.text = slots.heroLede.text.slice(0, 50);
      content = JSON.stringify({ slots });
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
  });
  await new Promise((resolve) => modelStub.listen(0, "127.0.0.1", resolve));
  t.after(() => modelStub.close());
  const visualStub = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ pass: true, message: "ok" }));
  });
  await new Promise((resolve) => visualStub.listen(0, "127.0.0.1", resolve));
  t.after(() => visualStub.close());

  const { base } = await bootServer(t, {
    MODEL_API_URL: `http://127.0.0.1:${modelStub.address().port}/v1`,
    MODEL_API_KEY: "test-model-key",
    MODEL_NAME: "stub-model",
    VISUAL_REVIEW_URL: `http://127.0.0.1:${visualStub.address().port}/review`,
  });
  const anon = client(base);
  const user = client(base);
  await user.post("/api/auth/register", {
    email: "live-admin@example.com", password: "password-123", companyName: "上线后台有限公司", identityDeclaration: true,
  });
  const created = await user.post("/api/projects", { name: "官网", slug: "live-admin", language: "zh", style: "modern" });
  const projectId = created.json.project.id;
  const virtualAsset = await user.post(`/api/projects/${projectId}/assets`, {
    fileName: "virtual.png", dataBase64: PNG_1PX, alt: "虚拟产品图", kind: "virtual",
  });
  assert.equal(virtualAsset.json.asset.kind, "virtual");
  await user.put(`/api/projects/${projectId}/materials`, {
    company: {
      name: "上线后台有限公司",
      intro: "上线后台有限公司生产精密连接件，按客户图纸组织生产与检验，服务装备制造客户。",
      contactEmail: "sales@example.com", phone: "0512-00000000", address: "苏州市工业园区示例路 1 号",
    },
    brand: { logoText: "上线后台" },
    products: [{
      name: "精密连接件", description: "用于装备装配的精密连接件，按客户图纸加工。",
      specs: [{ label: "材质", value: "不锈钢" }],
      assetId: virtualAsset.json.asset.id, imageKind: "virtual", imageAlt: "虚拟产品图",
    }],
    audience: "装备制造企业的采购与工程团队",
    sellingPoints: ["按图纸生产", "出厂检验记录齐全"],
    forbiddenContent: "无",
  });
  const generateConfirmPublish = async () => {
    const job = await waitJob(user, (await user.post("/api/sites/live-admin/admin/generate", {})).json.job.id);
    assert.equal(job.state, "ready", JSON.stringify(job));
    assert.equal((await user.post("/api/sites/live-admin/admin/confirm", {})).status, 200);
    const published = await user.post("/api/sites/live-admin/admin/publish", {});
    assert.equal(published.status, 200, published.text);
  };
  await generateConfirmPublish();
  let liveHome = (await anon.get("/sites/live-admin/")).text;
  assert.match(liveHome, /上线后台有限公司/);
  const liveProducts = (await anon.get("/sites/live-admin/products")).text;
  assert.match(liveProducts, /虚拟产品仅供浏览/);
  let admin = (await user.get("/api/sites/live-admin/admin")).json;
  assert.equal(admin.published.companyName, "上线后台有限公司");
  assert.equal(admin.hasUnpublishedChanges, false);

  // Draft edit does not affect the live site.
  const draft = structuredClone(admin.draft);
  draft.pages.home.heroTitle = "未发布标题";
  const saved = await user.put("/api/sites/live-admin/admin/draft", { content: draft });
  assert.equal(saved.json.hasUnpublishedChanges, true);
  liveHome = (await anon.get("/sites/live-admin/")).text;
  assert.doesNotMatch(liveHome, /未发布标题/);

  // Agent proposal (model) + confirm: draft only, live untouched,
  // agent has no publish path.
  const proposalRes = await user.post("/api/sites/live-admin/admin/agent", {
    instruction: "把首页标题改得更醒目",
  });
  assert.equal(proposalRes.status, 201, proposalRes.text);
  assert.equal(proposalRes.json.proposal.source, "agent-model");
  assert.equal(proposalRes.json.proposal.state, "pending");
  const confirmed = await user.post(
    `/api/sites/live-admin/admin/agent/proposals/${proposalRes.json.proposal.id}/confirm`, {});
  assert.equal(confirmed.json.draft.pages.home.heroTitle, "模型拟定标题");
  liveHome = (await anon.get("/sites/live-admin/")).text;
  assert.doesNotMatch(liveHome, /模型拟定标题/);

  // Replace virtual image with a real photo, publish through gates:
  // live title updates, virtual label disappears, snapshot recorded.
  const productId = confirmed.json.draft.products[0].id;
  const replaced = await user.post(`/api/sites/live-admin/admin/products/${productId}/image`, {
    dataBase64: PNG_1PX, fileName: "real.png", kind: "real", alt: "精密连接件实拍",
  });
  assert.equal(replaced.status, 200, replaced.text);
  const realAsset = replaced.json.asset;
  await generateConfirmPublish();
  liveHome = (await anon.get("/sites/live-admin/")).text;
  assert.match(liveHome, /模型拟定标题/);
  assert.doesNotMatch((await anon.get("/sites/live-admin/products")).text, /虚拟产品仅供浏览/);
  admin = (await user.get("/api/sites/live-admin/admin")).json;
  assert.equal(admin.published.pages.home.heroTitle, "模型拟定标题");
  assert.equal(admin.published.products[0].imageKind, "real");
  assert.equal(admin.hasUnpublishedChanges, false);
  assert.ok(admin.audit.some((entry) => entry.action === "site.publish" && entry.actor === "live-admin@example.com"));
  assert.ok(admin.audit.some((entry) => entry.action === "agent.proposal.confirm"));

  // Rollback swaps the published snapshot too (title + virtual label
  // return), and rolling back again restores the newer snapshot.
  assert.equal((await user.post("/api/sites/live-admin/admin/rollback", {})).status, 200);
  assert.doesNotMatch((await anon.get("/sites/live-admin/")).text, /模型拟定标题/);
  assert.match((await anon.get("/sites/live-admin/products")).text, /虚拟产品仅供浏览/);
  admin = (await user.get("/api/sites/live-admin/admin")).json;
  assert.equal(admin.published.pages.home.heroTitle, "");
  assert.equal((await user.post("/api/sites/live-admin/admin/rollback", {})).status, 200);
  assert.match((await anon.get("/sites/live-admin/")).text, /模型拟定标题/);

  // Inquiry inbox in the site admin (reuses leads).
  const inquiry = await anon.post("/api/sites/live-admin/inquiry", {
    company: "采购方公司", contactPerson: "王工", email: "buyer@example.com",
    productLine: "精密连接件", message: "请提供产品资料。", consent: true,
  });
  assert.equal(inquiry.status, 201, inquiry.text);
  const leads = await user.get("/api/sites/live-admin/admin/leads");
  assert.equal(leads.json.leads.length, 1);
  assert.equal(leads.json.leads[0].company, "采购方公司");

  // Draft-only uploads are not public; published assets cannot be
  // deleted from under the live site.
  const draftOnly = await user.post("/api/sites/live-admin/admin/assets", {
    fileName: "draft-only.png", dataBase64: PNG_1PX, alt: "草稿图", kind: "real",
  });
  assert.equal(draftOnly.status, 201, draftOnly.text);
  assert.equal((await anon.get(`/sites/live-admin/assets/${draftOnly.json.asset.fileName}`)).status, 404);
  assert.equal((await anon.get(`/sites/live-admin/assets/${realAsset.fileName}`)).status, 200);
  assert.equal((await user.delete(`/api/projects/${projectId}/assets/${realAsset.id}`)).status, 409);
});
