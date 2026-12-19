// Wildcard subdomain form: <slug>.atcode.asia serves the published
// site at the root; path form /sites/<slug>/ stays compatible;
// admin/console redirect to the main domain; inquiry API passes
// through for the matching slug only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-sub-"))) {
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      child.once("exit", resolve);
      setTimeout(resolve, 3000);
    });
  };
  t.after(async () => {
    await stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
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
  return { base: `http://127.0.0.1:${port}`, port, dataDir, stop };
}

function hostRequest(port, host, pathname, { method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request({
      host: "127.0.0.1", port, path: pathname, method,
      headers: {
        host,
        ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
      },
    }, (res) => {
      let text = "";
      res.on("data", (c) => { text += c; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test("subdomain form serves published site; path form compatible", async (t) => {
  const first = await boot(t);
  const register = await fetch(`${first.base}/api/auth/register`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      companyName: "子域示例有限公司", email: "sub@test.local",
      password: "password123", identityDeclaration: true,
    }),
  });
  assert.equal(register.status, 201, await register.clone().text().catch(() => ""));
  const cookie = (register.headers.get("set-cookie") || "").split(";")[0];
  const regJson = await register.json();
  const created = await fetch(`${first.base}/api/projects`, {
    method: "POST",
    headers: {
      "content-type": "application/json", cookie,
      "x-csrf-token": regJson.csrfToken || "",
    },
    body: JSON.stringify({ name: "子域示例有限公司", slug: "sub-demo" }),
  });
  assert.equal(created.status, 201, await created.clone().text().catch(() => ""));
  const pid = (await created.json()).project.id;

  // Seed a published site directly (publish itself is gate-tested
  // elsewhere), then reboot on the same data dir.
  const publishedDir = path.join(first.dataDir, "published", "sub-demo");
  fs.mkdirSync(publishedDir, { recursive: true });
  fs.writeFileSync(path.join(publishedDir, "index.html"),
    "<!DOCTYPE html><html lang=\"zh-CN\"><head><title>子域示例</title></head><body><h1>子域首页</h1></body></html>");
  fs.writeFileSync(path.join(publishedDir, "about.html"),
    "<!DOCTYPE html><html lang=\"zh-CN\"><head><title>关于</title></head><body><h1>关于我们</h1></body></html>");
  await first.stop();
  const dbFile = path.join(first.dataDir, "db.json");
  const db = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const project = db.projects.find((p) => p.id === pid);
  project.publish = {
    publishedAt: new Date().toISOString(), url: "https://sub-demo.atcode.asia/",
    versionHash: "test", snapshot: null, previous: null,
  };
  project.status = "published";
  fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));

  const second = await boot(t, first.dataDir);

  const home = await hostRequest(second.port, "sub-demo.atcode.asia", "/");
  assert.equal(home.status, 200, home.text);
  assert.match(home.text, /子域首页/);
  assert.equal(home.headers["content-security-policy"], undefined,
    "published site must not get the console/api CSP");

  const about = await hostRequest(second.port, "sub-demo.atcode.asia", "/about");
  assert.equal(about.status, 200);
  assert.match(about.text, /关于我们/);

  // Path form on the main domain still works.
  const pathForm = await fetch(`${second.base}/sites/sub-demo/`);
  assert.equal(pathForm.status, 200);
  assert.match(await pathForm.text(), /子域首页/);

  // Path form on the subdomain redirects to the root form.
  const compat = await hostRequest(second.port, "sub-demo.atcode.asia", "/sites/sub-demo/about");
  assert.equal(compat.status, 302);
  assert.equal(compat.headers.location, "/about");

  // Admin/console live on the main domain.
  const admin = await hostRequest(second.port, "sub-demo.atcode.asia", "/admin");
  assert.equal(admin.status, 302);
  assert.equal(admin.headers.location, "https://atcode.asia/sites/sub-demo/admin");
  const console_ = await hostRequest(second.port, "sub-demo.atcode.asia", "/console");
  assert.equal(console_.status, 302);
  assert.equal(console_.headers.location, "https://atcode.asia/console");

  // Inquiry API passes through for the matching slug only.
  const inquiry = await hostRequest(second.port, "sub-demo.atcode.asia",
    "/api/sites/sub-demo/inquiry", {
      method: "POST",
      body: {
        company: "买家公司", contactPerson: "张三", email: "buyer@example.com",
        country: "中国", productLine: "示例", message: "想了解产品", consent: true,
      },
    });
  assert.ok([200, 201, 303].includes(inquiry.status), `inquiry ${inquiry.status} ${inquiry.text}`);
  const wrongSlug = await hostRequest(second.port, "sub-demo.atcode.asia",
    "/api/sites/other-co/inquiry", { method: "POST", body: {} });
  assert.equal(wrongSlug.status, 404);
  const apiLeak = await hostRequest(second.port, "sub-demo.atcode.asia", "/api/projects");
  assert.equal(apiLeak.status, 404);

  // Reserved / unknown subdomains do not serve a site.
  const reserved = await hostRequest(second.port, "lanfeng.atcode.asia", "/");
  assert.equal(reserved.status, 302); // falls through to main-domain root
  const unknown = await hostRequest(second.port, "no-such-co.atcode.asia", "/");
  assert.equal(unknown.status, 404);
});
