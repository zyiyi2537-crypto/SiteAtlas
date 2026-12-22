// Production readiness: console /healthz gate-presence reporting
// (blind-test P0-1) + probe script contract. Boots the real console
// with a stub visual-review /healthz; asserts presence booleans only,
// rubric relay, no secret material, and that a dead reviewer never
// turns /healthz into a 5xx.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rubric = fs.readFileSync(path.join(repoRoot, "src", "visual-review.js"), "utf8")
  .match(/VISUAL_RUBRIC_VERSION\s*=\s*"([^"]+)"/)[1];

async function bootConsole(t, extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-healthz-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      FALLBACK_MODEL_API_URL: "", FALLBACK_MODEL_API_KEY: "", FALLBACK_MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "",
      NOTIFY_WEBHOOK_URL: "", MAIL_WEBHOOK_URL: "",
      GEO_API_KEY: "", UNICORN_GEO_API_KEY: "", GEO_WORKSPACE_ID: "", UNICORN_GEO_WORKSPACE: "",
      CUSTOM_DOMAIN_ROUTING_ENABLED: "",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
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
  return `http://127.0.0.1:${port}`;
}

async function stubVisualReview(t, body, status = 200) {
  const server = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(status, { "content-type": "application/json" });
      return res.end(JSON.stringify(body));
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/review`;
}

test("healthz reports gate absence honestly when nothing is configured", async (t) => {
  const base = await bootConsole(t);
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, "siteatlas-console");
  assert.equal(body.gates.visualReview.urlConfigured, false);
  assert.equal(body.gates.visualReview.tokenConfigured, false);
  assert.equal(body.gates.visualReview.service, null);
  assert.equal(body.gates.visualReview.rubricVersionExpected, rubric);
  assert.equal(body.gates.modelCopy.primaryConfigured, false);
  assert.equal(body.gates.modelCopy.fallbackConfigured, false);
  assert.equal(body.gates.deliveryReview.configured, true);
  assert.equal(body.gates.notify.configured, false);
  assert.equal(body.gates.geo.apiKeyConfigured, false);
  assert.equal(body.gates.geo.demo, true);
  assert.equal(body.gates.customDomainRouting.enabled, false);
  assert.equal(body.gates.siteDomainConfigured, true);
  assert.equal(body.releaseId, null);
});

test("healthz relays visual-review rubric + presence, leaks no secrets", async (t) => {
  const vrUrl = await stubVisualReview(t, {
    ok: true, service: "siteatlas-visual-review", rubricVersion: rubric,
    chromiumPresent: true, modelConfigured: true, tokenConfigured: true, busy: false,
    // Hostile extras must be whitelisted out of the relay.
    internalNote: "should-not-relay", modelName: "secret-model-name",
  });
  const base = await bootConsole(t, {
    VISUAL_REVIEW_URL: vrUrl,
    VISUAL_REVIEW_TOKEN: "vr-token-secret-value",
    MODEL_API_URL: "https://relay.example.invalid/v1",
    MODEL_API_KEY: "model-key-secret-value",
    MODEL_NAME: "some-model",
    NOTIFY_WEBHOOK_URL: "https://hooks.example.invalid/notify-secret-path",
    GEO_API_KEY: "geo-key-secret-value",
    GEO_WORKSPACE_ID: "ws-secret-id",
    CUSTOM_DOMAIN_ROUTING_ENABLED: "1",
    SITEATLAS_RELEASE_ID: "2026-12-22.test",
  });
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  const text = await res.text();
  const body = JSON.parse(text);
  assert.equal(body.gates.visualReview.urlConfigured, true);
  assert.equal(body.gates.visualReview.tokenConfigured, true);
  assert.equal(body.gates.visualReview.service.reachable, true);
  assert.equal(body.gates.visualReview.service.ok, true);
  assert.equal(body.gates.visualReview.service.rubricVersion, rubric);
  assert.equal(body.gates.modelCopy.primaryConfigured, true);
  assert.equal(body.gates.notify.configured, true);
  assert.equal(body.gates.notify.channel, "webhook");
  assert.equal(body.gates.geo.apiKeyConfigured, true);
  assert.equal(body.gates.geo.workspaceConfigured, true);
  assert.equal(body.gates.geo.demo, false);
  assert.equal(body.gates.customDomainRouting.enabled, true);
  assert.equal(body.releaseId, "2026-12-22.test");
  assert.ok(body.gates.visualReview.service.observedAt);
  assert.equal(body.gates.visualReview.service.ageSeconds, 0);
  for (const secret of ["vr-token-secret-value", "model-key-secret-value",
    "notify-secret-path", "geo-key-secret-value", "ws-secret-id",
    "should-not-relay", "secret-model-name", "relay.example.invalid",
    "hooks.example.invalid", "127.0.0.1"]) {
    assert.ok(!text.includes(secret), `healthz leaked: ${secret}`);
  }
  // Second call is served from the 30s cache and says so.
  const again = await (await fetch(`${base}/healthz`)).json();
  assert.equal(again.gates.visualReview.service.cached, true);
});

test("dead visual-review service: healthz stays 200, service unreachable", async (t) => {
  const base = await bootConsole(t, {
    VISUAL_REVIEW_URL: "http://127.0.0.1:9/review",
    VISUAL_REVIEW_TOKEN: "x",
  });
  const started = Date.now();
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.ok(Date.now() - started < 5000, "healthz must not hang on dead reviewer");
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.gates.visualReview.service.reachable, false);
  assert.equal(body.gates.visualReview.service.rubricVersion, null);
});

test("probe script is read-only by construction", () => {
  const src = fs.readFileSync(path.join(repoRoot, "scripts", "prod-readiness-probe.mjs"), "utf8");
  assert.doesNotMatch(src, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
  assert.doesNotMatch(src, /["']authorization["']\s*:/i);
  assert.doesNotMatch(src, /cookie/i);
  assert.match(src, /unverifiable/);
});
