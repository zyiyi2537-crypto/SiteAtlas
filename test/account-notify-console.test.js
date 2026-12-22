// Burn round4 A: account/org deletion (export-first, tenant isolation,
// slug tombstones, audit) + inquiry notification outbox (honest
// not-configured, webhook delivery, retry/idempotent) over HTTP.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t, dataDir, extraEnv = {}) {
  const dir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), "sa-burn4-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      MAIL_WEBHOOK_URL: "", NOTIFY_WEBHOOK_URL: "",
      SMTP_HOST: "", SMTP_FROM: "", SMTP_USER: "", SMTP_PASS: "",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return; stopped = true;
    child.kill("SIGTERM");
    await new Promise((r) => child.once("exit", r));
  };
  t.after(stop);
  const port = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`no start: ${buffer}`)), 10000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const line = buffer.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (chunk) => { buffer += chunk; });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`exit ${code}: ${buffer}`)); });
  });
  return { base: `http://127.0.0.1:${port}`, dataDir: dir, stop };
}

function client(base) {
  let cookie = ""; let csrf = "";
  async function request(method, pathname, body, headers = {}) {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    if (csrf && method !== "GET") h["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) { h["content-type"] = "application/json"; payload = JSON.stringify(body); }
    const res = await fetch(`${base}${pathname}`, { method, headers: h, body: payload, redirect: "manual" });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json, text, headers: res.headers };
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    del: (p) => request("DELETE", p),
  };
}

const register = (c, email, companyName) => c.post("/api/auth/register", {
  email, companyName, password: "password-123", identityDeclaration: true,
});
const readDb = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "db.json"), "utf8"));

async function seedPublished(t, extraEnv = {}) {
  const first = await boot(t, null, extraEnv);
  const owner = client(first.base);
  const reg = await register(owner, "owner-a@example.com", "甲公司");
  assert.equal(reg.status, 201, reg.text);
  const created = await owner.post("/api/projects", { name: "甲公司", slug: "alpha-co" });
  assert.equal(created.status, 201, created.text);
  const pid = created.json.project.id;
  const pubDir = path.join(first.dataDir, "published", "alpha-co");
  fs.mkdirSync(pubDir, { recursive: true });
  fs.writeFileSync(path.join(pubDir, "index.html"), "<html><body>alpha</body></html>");
  await first.stop();
  const dbFile = path.join(first.dataDir, "db.json");
  const db = readDb(first.dataDir);
  const project = db.projects.find((p) => p.id === pid);
  project.publish = { publishedAt: new Date().toISOString(), url: "https://alpha-co.atcode.asia/", versionHash: "t" };
  project.status = "published";
  project.slugHistory = [{ slug: "alpha-old", changedAt: new Date().toISOString(), wasPublished: true }];
  fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));
  const second = await boot(t, first.dataDir, extraEnv);
  const owner2 = client(second.base);
  const login = await owner2.post("/api/auth/login", { email: "owner-a@example.com", password: "password-123" });
  assert.equal(login.status, 200, login.text);
  return { ...second, owner: owner2, pid };
}

const inquiryBody = {
  company: "买家公司", contactPerson: "张三", email: "buyer@example.com",
  message: "想了解产品报价", consent: true,
};

test("inquiry without channel: lead stored, outbox queued honestly, never fake-sent", async (t) => {
  const s = await seedPublished(t);
  const anon = client(s.base);
  const res = await anon.post("/api/sites/alpha-co/inquiry", inquiryBody);
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.notification.delivered, false);
  assert.equal(res.json.notification.status, "queued");
  assert.equal(res.json.notification.channelState, "not_configured");

  const channel = await s.owner.get("/api/notifications/channel");
  assert.equal(channel.status, 200, channel.text);
  assert.equal(channel.json.channel.configured, false);
  assert.equal(channel.json.channel.state, "not_configured");

  const outbox = await s.owner.get("/api/notifications/outbox");
  assert.equal(outbox.status, 200, outbox.text);
  assert.equal(outbox.json.entries.length, 1);
  assert.equal(outbox.json.entries[0].kind, "inquiry");
  assert.equal(outbox.json.entries[0].status, "queued");
  assert.equal(outbox.json.entries[0].attempts, 0, "not-configured must not burn attempts");
  assert.ok(outbox.json.entries[0].blockedReason);

  // Manual dispatch while unconfigured: still queued, still not sent.
  const dispatch = await s.owner.post("/api/notifications/outbox/dispatch", {});
  assert.equal(dispatch.status, 200, dispatch.text);
  assert.equal(dispatch.json.dispatch.sent, 0);
  assert.ok(dispatch.json.dispatch.blocked >= 1);
  const after = await s.owner.get("/api/notifications/outbox");
  assert.equal(after.json.entries[0].status, "queued");
  assert.equal(after.json.entries[0].attempts, 0);
});

test("inquiry with webhook: delivered once, idempotency key, re-dispatch no resend", async (t) => {
  const received = [];
  const receiver = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      received.push({ headers: req.headers, json: JSON.parse(body || "{}") });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise((r) => receiver.listen(0, "127.0.0.1", r));
  t.after(() => receiver.close());
  const hook = `http://127.0.0.1:${receiver.address().port}/hook`;
  const s = await seedPublished(t, { NOTIFY_WEBHOOK_URL: hook });

  const anon = client(s.base);
  const res = await anon.post("/api/sites/alpha-co/inquiry", inquiryBody);
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.notification.delivered, true);
  assert.equal(res.json.notification.status, "sent");
  assert.equal(received.length, 1);
  assert.equal(received[0].headers["idempotency-key"], `inquiry:${res.json.leadId}`);
  assert.equal(received[0].json.to, "owner-a@example.com");
  assert.match(received[0].json.subject, /新询盘/);

  const dispatch = await s.owner.post("/api/notifications/outbox/dispatch", {});
  assert.equal(dispatch.json.dispatch.sent, 0);
  assert.equal(received.length, 1, "sent entry must never be re-sent");
});

test("org deletion: export-first gate, password, tenant isolation, slug tombstones, audit", async (t) => {
  const s = await seedPublished(t);
  const anon = client(s.base);
  await anon.post("/api/sites/alpha-co/inquiry", inquiryBody);

  // Other tenant that must survive untouched.
  const other = client(s.base);
  assert.equal((await register(other, "owner-b@example.com", "乙公司")).status, 201);
  assert.equal((await other.post("/api/projects", { name: "乙公司", slug: "beta-co" })).status, 201);

  const preview = await s.owner.get("/api/account/deletion-preview");
  assert.equal(preview.status, 200, preview.text);
  assert.equal(preview.json.scope, "org");
  assert.ok(preview.json.slugs.includes("alpha-co"));
  assert.ok(preview.json.slugs.includes("alpha-old"));
  assert.equal(preview.json.counts.projects, 1);
  assert.equal(preview.json.counts.leads, 1);

  // Export-first: no export yet and no explicit skip => blocked.
  const blocked = await s.owner.post("/api/account/delete", {
    password: "password-123", confirm: "DELETE", exportAcknowledged: true,
  });
  assert.equal(blocked.status, 409, blocked.text);
  assert.match(blocked.json.error, /导出/);

  // Wrong password / wrong confirm blocked even after export.
  const exported = await s.owner.get("/api/account/export");
  assert.equal(exported.status, 200, exported.text);
  assert.equal(exported.json.format, "siteatlas-account-export-v1");
  assert.equal(exported.json.projects.length, 1);
  assert.equal(exported.json.projects[0].inquiries.length, 1);
  assert.ok(!exported.text.includes("passwordHash"), "export must not carry credentials");
  assert.ok(!exported.text.includes("owner-b@example.com"), "export must not leak other tenant");

  const wrongPw = await s.owner.post("/api/account/delete", {
    password: "wrong-password", confirm: "DELETE", exportAcknowledged: true,
  });
  assert.equal(wrongPw.status, 403, wrongPw.text);
  const wrongConfirm = await s.owner.post("/api/account/delete", {
    password: "password-123", confirm: "delete", exportAcknowledged: true,
  });
  assert.equal(wrongConfirm.status, 400, wrongConfirm.text);

  const done = await s.owner.post("/api/account/delete", {
    password: "password-123", confirm: "DELETE", exportAcknowledged: true,
  });
  assert.equal(done.status, 200, done.text);
  assert.ok(done.json.slugsTombstoned.includes("alpha-co"));
  assert.ok(done.json.slugsTombstoned.includes("alpha-old"));

  // Session dead, login impossible, published files gone.
  assert.equal((await s.owner.get("/api/auth/me")).status, 401);
  const relogin = await client(s.base).post("/api/auth/login",
    { email: "owner-a@example.com", password: "password-123" });
  assert.equal(relogin.status, 401);
  assert.ok(!fs.existsSync(path.join(s.dataDir, "published", "alpha-co")));

  // Other tenant intact; tombstoned slugs unclaimable by them.
  assert.equal((await other.get("/api/auth/me")).status, 200);
  const claim = await other.post("/api/projects", { name: "抢注", slug: "alpha-co" });
  assert.equal(claim.status, 409, claim.text);
  const claimOld = await other.post("/api/projects", { name: "抢注", slug: "alpha-old" });
  assert.equal(claimOld.status, 409, claimOld.text);

  // Db: org A rows gone, org B rows present, audit retained without PII.
  const db = readDb(s.dataDir);
  assert.ok(!db.users.some((u) => u.email === "owner-a@example.com"));
  assert.ok(db.users.some((u) => u.email === "owner-b@example.com"));
  assert.ok(!db.projects.some((p) => p.slug === "alpha-co"));
  assert.ok(db.projects.some((p) => p.slug === "beta-co"));
  assert.equal(db.leads.length, 0);
  assert.ok(!(db.notificationOutbox || []).some((e) => e.to === "owner-a@example.com"));
  const audit = (db.deletionAudit || []).find((a) => a.type === "org_deleted");
  assert.ok(audit, "deletion audit retained");
  assert.ok(!JSON.stringify(audit).includes("owner-a@example.com"), "audit carries no raw email");
  assert.ok(audit.actorEmailHash && audit.actorEmailHash.length === 64);
  assert.ok(db.slugReservations.some((r) => r.slug === "alpha-co" && r.reason === "account_deleted"));
});

test("member self-deletion removes only the member; owner cannot use member path", async (t) => {
  const s = await boot(t);
  const owner = client(s.base);
  assert.equal((await register(owner, "boss@example.com", "丙公司")).status, 201);
  await owner.post("/api/projects", { name: "丙公司", slug: "gamma-co" });
  const invite = await owner.post("/api/org/members",
    { email: "member@example.com", password: "member-pass-1" });
  assert.equal(invite.status, 201, invite.text);

  const member = client(s.base);
  assert.equal((await member.post("/api/auth/login",
    { email: "member@example.com", password: "member-pass-1" })).status, 200);
  const preview = await member.get("/api/account/deletion-preview");
  assert.equal(preview.json.scope, "member");

  const exported = await member.get("/api/account/export");
  assert.equal(exported.status, 200, exported.text);
  assert.ok(!exported.text.includes("passwordHash"));

  const done = await member.post("/api/account/delete", {
    password: "member-pass-1", confirm: "DELETE", exportAcknowledged: true,
  });
  assert.equal(done.status, 200, done.text);
  assert.equal((await member.get("/api/auth/me")).status, 401);
  // Org + project + owner survive.
  assert.equal((await owner.get("/api/auth/me")).status, 200);
  const projects = await owner.get("/api/projects");
  assert.equal(projects.json.projects.length, 1);
  const db = readDb(s.dataDir);
  assert.ok((db.deletionAudit || []).some((a) => a.type === "member_deleted"));
});

test("password reset without channel: token never persisted in outbox/db", async (t) => {
  const s = await boot(t);
  const owner = client(s.base);
  assert.equal((await register(owner, "reset@example.com", "丁公司")).status, 201);
  const forgot = await client(s.base).post("/api/auth/forgot", { email: "reset@example.com" });
  assert.equal(forgot.status, 200, forgot.text);
  const raw = fs.readFileSync(path.join(s.dataDir, "db.json"), "utf8");
  assert.ok(!raw.includes("reset="), "reset link/token must not rest in db.json");
  const db = JSON.parse(raw);
  const entry = (db.notificationOutbox || []).find((e) => e.kind === "password_reset");
  assert.ok(entry, "blocked reset mail is recorded honestly");
  assert.equal(entry.status, "dead");
  assert.equal(entry.blockedReason, "not_configured");
  assert.ok(!entry.text.includes("reset="));
});
