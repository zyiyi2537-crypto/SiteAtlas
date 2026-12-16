import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, test } from "node:test";
import { checkGeoMonitorAccess, geoMonitorSchemas, handleGeoMonitorRequest, resolveGeoMonitorRoute, signGeoMonitorJwt } from "../lib/server/geo-monitor.ts";

const env = { NODE_ENV: "development", GEO_MONITOR_JWT_SECRET: "offline-jwt-secret" };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
test("production compose defaults to token-protected access and requires its token", async () => {
  const compose = await readFile(new URL("../deploy/compose.yml", import.meta.url), "utf8");
  assert.match(compose, /GEO_MONITOR_ACCESS_MODE:\s*\$\{GEO_MONITOR_ACCESS_MODE:-locked\}/);
  assert.match(compose, /GEO_MONITOR_ACCESS_TOKEN:\s*\$\{GEO_MONITOR_ACCESS_TOKEN:\?required\}/);
});
function req(path, method = "GET", body, headers = {}) {
  return new Request(`http://localhost:3000/api/geo-monitor/${path}`, {
    method, headers: { host: "localhost:3000", ...(method !== "GET" ? { origin: "http://localhost:3000", "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
test("configured public origin supports container port mapping and rejects other hosts", () => {
  const publicEnv = { NODE_ENV: "production", GEO_MONITOR_ACCESS_TOKEN: "test", GEO_MONITOR_PUBLIC_ORIGIN: "http://192.168.31.34:3010" };
  const request = (host, origin) => new Request("http://localhost:3000/api/geo-monitor/access", { method: "POST", headers: { host, origin, "x-geo-monitor-token": "test" } });
  assert.doesNotThrow(() => checkGeoMonitorAccess(request("192.168.31.34:3010", "http://192.168.31.34:3010"), publicEnv));
  assert.throws(() => checkGeoMonitorAccess(request("evil.example", "http://192.168.31.34:3010"), publicEnv));
  assert.throws(() => checkGeoMonitorAccess(request("192.168.31.34:3010", "http://evil.example"), publicEnv));
});
const job = { brand: "Example", questions: ["品牌是什么？"], articles: [{ title: "Example", url: "https://example.com/article" }] };

test('authenticated display reads forward only scoped validators and relay an empty matching 304', async () => {
  const path = 'upstream/brands/42662791-6c9c-45f3-a77d-a3d8fc46d3f2/data';
  const tag = 'W/"geo-' + 'f'.repeat(64) + '"';
  const account = 'a90b8f33-8637-4c31-91e9-66a7479edcab';
  const headers = {ETag:tag,'X-Geo-Cache-Namespace':account,'X-Geo-Synced-At':'2026-01-02T03:04:05Z','X-Private':'hidden'};
  let calls=0;
  globalThis.fetch=async (_,init)=>{
    calls++;
    assert.match(init.headers.get('authorization'),/^Bearer /);
    if (init.headers.has('if-none-match')) {
      assert.equal(init.headers.get('if-none-match'),tag);
      return new Response(null,{status:304,headers});
    }
    return Response.json({value:1,api_key:'hidden'},{headers});
  };
  const read=(validator,config=env)=>handleGeoMonitorRequest(req(path+'?view=visibility','GET',undefined,{'if-none-match':validator}),path.split('/'),config);
  assert.equal((await read(tag,{...env,GEO_MONITOR_ACCESS_TOKEN:'required'})).status,401);
  assert.equal(calls,0);
  const first=await read('*');
  assert.deepEqual(await first.json(),{value:1});
  assert.equal(first.headers.get('etag'),tag);
  const cached=await read(tag);
  assert.equal(cached.status,304);
  assert.equal(await cached.text(),'');
  assert.equal(cached.headers.get('etag'),tag);
  assert.equal(cached.headers.get('x-geo-cache-namespace'),account);
  assert.equal(cached.headers.get('x-geo-synced-at'),headers['X-Geo-Synced-At']);
  assert.equal(cached.headers.get('x-private'),null);
  assert.equal(cached.headers.get('cache-control'),'no-store');
  const live=await handleGeoMonitorRequest(req('upstream/status','GET',undefined,{'if-none-match':tag}),['upstream','status'],env);
  assert.equal(live.status,200);
  assert.equal(live.headers.has('etag'),false);
  globalThis.fetch=async()=>new Response(null,{status:304,headers:{ETag:'"unrelated"'}});
  assert.equal((await read(tag)).status,502);
});

test("HS256 JWT uses a verifiable, short-lived fixed local identity", () => {
  const token = signGeoMonitorJwt("secret", 1000);
  const [header, payload, signature] = token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "HS256", typ: "JWT" });
  assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url")), { sub: "tracker-local", tenant_id: "tracker-local", iat: 1000, exp: 1120 });
  assert.equal(signature, createHmac("sha256", "secret").update(`${header}.${payload}`).digest("base64url"));
});

test("fixed route and query allowlist rejects arbitrary proxy paths", () => {
  for (const parts of [["admin", "jobs"], ["jobs", ".."], ["jobs", "a%2fb"], ["jobs", "id", "report", "extra"], ["http:", "example.com"]]) {
    assert.throws(() => resolveGeoMonitorRoute("GET", parts, new URL("http://localhost:3000/")));
  }
  for (const search of ["?token=secret", "?limit=101", "?limit=1&limit=2", "?limit=1e1"]) {
    assert.throws(() => resolveGeoMonitorRoute("GET", ["jobs"], new URL(`http://localhost:3000/${search}`)));
  }
  assert.equal(resolveGeoMonitorRoute("GET", ["jobs"], new URL("http://localhost:3000/?limit=100")).path, "/api/jobs?limit=100");
  assert.throws(() => resolveGeoMonitorRoute("DELETE", ["jobs", "id"], new URL("http://localhost:3000/")));
});

test("strict schemas cap prompts, validate engines and HTTP URLs without fetching them", () => {
  assert.equal(geoMonitorSchemas.job.safeParse(job).success, true);
  assert.equal(geoMonitorSchemas.job.safeParse({ ...job, engines: ["qwen"], collection_modes: { qwen: "api" } }).success, true);
  assert.equal(geoMonitorSchemas.job.safeParse({ ...job, collection_modes: { deepseek: "api" } }).success, true);
  assert.equal(geoMonitorSchemas.job.safeParse({ ...job, collection_modes: { unknown: "api" } }).success, false);
  assert.equal(geoMonitorSchemas.job.safeParse({ ...job, collection_modes: { qwen: "other" } }).success, false);
  assert.equal(resolveGeoMonitorRoute("GET", ["providers"], new URL("http://localhost:3000/")).path, "/api/providers");
  assert.equal(resolveGeoMonitorRoute("PUT", ["providers", "qwen"], new URL("http://localhost:3000/")).path, "/api/providers/qwen");
  const config = resolveGeoMonitorRoute("PUT", ["providers", "qwen"], new URL("http://localhost/")).schema;
  for (const endpoint of ["", "https://gateway.example/v1", "https://gateway.example/v1/chat/completions"]) {
    assert.equal(config.safeParse({ endpoint }).success, true);
  }
  for (const endpoint of ["http://gateway.example/v1", "https://a:b@gateway.example", "https://gateway.example?key=x", "https://gateway.example#x"]) {
    assert.equal(config.safeParse({ endpoint }).success, false);
  }
  assert.throws(() => resolveGeoMonitorRoute("PUT", ["providers", "unknown"], new URL("http://localhost:3000/")));
  for (const invalid of [
    { ...job, tenant_id: "other" }, { ...job, brand: " " },
    { ...job, questions: Array(51).fill("question") }, { ...job, questions: ["a".repeat(2001)] },
    { ...job, articles: [{ url: "file:///etc/passwd" }] }, { ...job, articles: [] },
    { ...job, articles: [{ url: "https://user:pass@example.com/" }] },
  ]) assert.equal(geoMonitorSchemas.job.safeParse(invalid).success, false);
  assert.equal(geoMonitorSchemas.password.safeParse({ engine: "grok", identifier: "user", password: "pass" }).success, false);
  assert.equal(geoMonitorSchemas.model.safeParse({ base_url: "ftp://example.com", model: "test" }).success, false);
  assert.equal(geoMonitorSchemas.generate.safeParse({ brand: "test", article_urls: ["https://example.com"], keywords: ["k".repeat(201)] }).success, false);
  assert.equal(geoMonitorSchemas.generate.safeParse({ brand: "test", article_urls: [], keywords: [] }).success, true);
  assert.equal(geoMonitorSchemas.generate.safeParse({ brand: "test", keywords: ["GEO"] }).success, true);
});

test("local mode requires exact real host and same Origin on writes", () => {
  assert.doesNotThrow(() => checkGeoMonitorAccess(req("jobs"), env));
  for (const headers of [{ origin: "https://evil.test" }, { origin: "null" }, { origin: "" }, { host: "localhost.evil.test" }, { "sec-fetch-site": "cross-site" }]) {
    assert.throws(() => checkGeoMonitorAccess(req("jobs", "POST", job, headers), env));
  }
  const remote = new Request("http://evil.test/api/geo-monitor/jobs", { headers: { host: "evil.test", "x-forwarded-host": "localhost:3000", "x-forwarded-for": "127.0.0.1" } });
  assert.throws(() => checkGeoMonitorAccess(remote, env));
  const ipv6 = new Request("http://[::1]:3000/api/geo-monitor/jobs", { headers: { host: "[::1]:3000" } });
  assert.doesNotThrow(() => checkGeoMonitorAccess(ipv6, env));
});

test("production fails closed, accepts header or cookie, rejects cross-origin even with token", async () => {
  assert.equal((await handleGeoMonitorRequest(req("jobs"), ["jobs"], { ...env, NODE_ENV: "production" })).status, 503);
  const locked = { ...env, NODE_ENV: "production", GEO_MONITOR_ACCESS_TOKEN: "access-secret" };
  assert.throws(() => checkGeoMonitorAccess(req("jobs"), locked));
  assert.doesNotThrow(() => checkGeoMonitorAccess(req("jobs", "GET", undefined, { "x-geo-monitor-token": "access-secret" }), locked));
  assert.doesNotThrow(() => checkGeoMonitorAccess(req("jobs", "GET", undefined, { cookie: "geo_monitor_access=access-secret" }), locked));
  assert.throws(() => checkGeoMonitorAccess(req("jobs", "POST", job, { origin: "https://evil.test", "x-geo-monitor-token": "access-secret" }), locked));
});

test("explicit open mode needs no browser password and preserves same-origin and upstream authentication", async () => {
  const open = { ...env, NODE_ENV: "production", GEO_MONITOR_ACCESS_MODE: "open", GEO_MONITOR_ADMIN_TOKEN: "internal-admin" };
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/healthz" || path === "/engines") return Response.json({ ok: true });
    if (path === "/readyz") return Response.json({ ready: true, service: "monitor", checks: { database: true, worker: "running", reports: true } });
    assert.equal(path, "/authorization/start");
    assert.equal(init.headers.get("authorization"), "Bearer internal-admin");
    return Response.json({ session_id: "test-session", mode: "remote", status: "pending" });
  };
  const status = await handleGeoMonitorRequest(req("status"), ["status"], open);
  assert.deepEqual(await status.json(), { configured: true, monitor_ok: true, monitor_ready: true,
    monitor_readiness: { ready: true, service: "monitor", checks: { database: true, worker: "running", reports: true } },
    browser_ok: true, access_required: false, access_authenticated: true });
  assert.equal((await handleGeoMonitorRequest(req("auth/start", "POST", { engine: "qwen" }), ["auth", "start"], open)).status, 200);
  for (const headers of [{ origin: "https://evil.test" }, { origin: "" }, { "sec-fetch-site": "cross-site" }]) {
    assert.equal((await handleGeoMonitorRequest(req("auth/start", "POST", { engine: "qwen" }, headers), ["auth", "start"], open)).status, 403);
  }
  assert.throws(() => checkGeoMonitorAccess(req("jobs"), { ...open, GEO_MONITOR_ACCESS_MODE: "OPEN" }));
  assert.doesNotThrow(() => checkGeoMonitorAccess(req("jobs"), { ...open, GEO_MONITOR_ACCESS_TOKEN: "legacy-token" }));
});

test("access establishes HttpOnly Strict cookie and DELETE expires it", async () => {
  const locked = { ...env, GEO_MONITOR_ACCESS_TOKEN: "access-secret" };
  assert.equal((await handleGeoMonitorRequest(req("access", "POST", { token: "wrong" }), ["access"], locked)).status, 401);
  const response = await handleGeoMonitorRequest(req("access", "POST", { token: "access-secret" }), ["access"], locked);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Strict; Path=\/api\/geo-monitor; Max-Age=28800/);
  const logout = await handleGeoMonitorRequest(req("access", "DELETE", undefined, { cookie: "geo_monitor_access=access-secret" }), ["access"], locked);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
});

test("public status reveals only configured; authenticated health uses short deadlines", async () => {
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++;
    const pathname = new URL(url).pathname;
    assert.ok(new URL(url).port === "8092" ? ["/healthz", "/readyz"].includes(pathname) : pathname === "/engines");
    assert.equal(init.redirect, "manual");
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json(pathname === "/readyz"
      ? { ready: true, service: "monitor", checks: { database: true, worker: "running", reports: true } }
      : { ok: true, internal_path: "private" });
  };
  const locked = { ...env, GEO_MONITOR_ACCESS_TOKEN: "access-secret" };
  const publicResponse = await handleGeoMonitorRequest(req("status"), ["status"], locked);
  assert.deepEqual(await publicResponse.json(), { configured: true, access_required: true, access_authenticated: false });
  assert.equal(calls, 0);
  const health = await handleGeoMonitorRequest(req("status", "GET", undefined, { "x-geo-monitor-token": "access-secret" }), ["status"], locked);
  assert.deepEqual(await health.json(), { configured: true, monitor_ok: true, monitor_ready: true,
    monitor_readiness: { ready: true, service: "monitor", checks: { database: true, worker: "running", reports: true } },
    browser_ok: true, access_required: true, access_authenticated: true });
  assert.equal(calls, 3);
});

test("job forwarding signs server JWT and never fetches article URLs or forwards client credentials", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    assert.match(init.headers.get("authorization"), /^Bearer ey/);
    assert.equal(init.headers.get("cookie"), null);
    assert.equal(init.headers.get("x-geo-monitor-token"), null);
    assert.deepEqual(JSON.parse(init.body), job);
    return Response.json({ id: "job1" }, { status: 202, headers: { "Set-Cookie": "upstream=private" } });
  };
  const response = await handleGeoMonitorRequest(req("jobs", "POST", job, { authorization: "Bearer attacker", cookie: "private=cookie" }), ["jobs"], env);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(calls, ["http://127.0.0.1:8092/api/jobs"]);
});

test("offline export uses a fixed authenticated GET and an attachment only for successful HTML", async () => {
  const parts = ["jobs", "test-123", "dashboard", "download"];
  const path = parts.join("/");
  const locked = { ...env, GEO_MONITOR_ACCESS_TOKEN: "access" };
  assert.equal((await handleGeoMonitorRequest(req(path), parts, locked)).status, 401);
  for (const [method, list] of [["POST", parts], ["GET", [...parts, "extra"]], ["GET", ["jobs", "..", "dashboard", "download"]]]) {
    assert.throws(() => resolveGeoMonitorRoute(method, list, new URL("http://localhost/")));
  }
  const html = "<!doctype html><h1>检测报告</h1>";
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url).pathname, `/api/${path}`);
    assert.match(init.headers.get("authorization"), /^Bearer /);
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Disposition": "inline; filename=bad.txt" } });
  };
  const ok = await handleGeoMonitorRequest(req(path), parts, env);
  assert.equal(await ok.text(), html);
  assert.equal(ok.headers.get("content-disposition"), 'attachment; filename="GEO-test-123.html"');
  assert.match(ok.headers.get("content-security-policy"), /^sandbox /);
  for (const [status, expected] of [[404, 404], [200, 502]]) {
    globalThis.fetch = async () => Response.json({ detail: "未生成" }, { status });
    const err = await handleGeoMonitorRequest(req(path), parts, env);
    assert.equal(err.status, expected);
    assert.equal(err.headers.get("content-disposition"), null);
  }
});

test("report and dashboard bytes pass through inline with script-sandbox", async () => {
  const html = "<script>parent.document.body.innerHTML='bad'</script><h1>Report</h1>";
  for (const endpoint of ["report", "dashboard"]) {
    let requestedPath = "";
    globalThis.fetch = async (url) => {
      requestedPath = new URL(url).pathname;
      return new Response(html, { headers: { "Content-Type": "text/html", "Set-Cookie": "secret=value" } });
    };
    const response = await handleGeoMonitorRequest(req(`jobs/id/${endpoint}`), ["jobs", "id", endpoint], env);
    assert.equal(requestedPath, `/api/jobs/id/${endpoint}`);
    assert.equal(await response.text(), html);
    assert.match(response.headers.get("content-security-policy"), /^sandbox allow-scripts allow-downloads;/);
    assert.match(response.headers.get("content-security-policy"), /script-src 'unsafe-inline'/);
    assert.doesNotMatch(response.headers.get("content-security-policy"), /allow-same-origin/);
    assert.equal(response.headers.get("content-disposition"), null);
    assert.equal(response.headers.get("set-cookie"), null);
  }
});

test("browser status/cancel only address validated session endpoints", async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "http://127.0.0.1:8091/authorization/session-1");
    assert.equal(init.method, "DELETE");
    assert.equal(init.body, undefined);
    return Response.json({ ok: true });
  };
  assert.equal((await handleGeoMonitorRequest(req("auth/cancel", "POST", { session_id: "session-1" }), ["auth", "cancel"], env)).status, 200);
  assert.equal((await handleGeoMonitorRequest(req("auth/status?session_id=..%2Fadmin"), ["auth", "status"], env)).status, 400);
});

test("upstream details preserve status, redact passwords, network errors and redirects are generic", async () => {
  const password = { engine: "qwen", identifier: "example", password: "password-secret" };
  globalThis.fetch = async () => Response.json({ detail: "password-secret failed upstream" }, { status: 422 });
  const failure = await handleGeoMonitorRequest(req("auth/password", "POST", password), ["auth", "password"], env);
  assert.equal(failure.status, 422);
  assert.deepEqual(await failure.json(), { detail: "[redacted] failed upstream" });
  globalThis.fetch = async () => { throw new Error("http://internal/?token=secret"); };
  const network = await handleGeoMonitorRequest(req("jobs"), ["jobs"], env);
  assert.equal(network.status, 502);
  assert.doesNotMatch(await network.text(), /internal|token=secret/);
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
  assert.equal((await handleGeoMonitorRequest(req("jobs"), ["jobs"], env)).status, 502);
});

test("successful control responses strip credential fields while preserving readiness flags", async () => {
  globalThis.fetch = async () => Response.json({ ok: true, api_key: "stored-key", api_key_set: true, nested: { password: "private", engine: "qwen" } });
  const response = await handleGeoMonitorRequest(req("model"), ["model"], env);
  assert.deepEqual(await response.json(), { ok: true, api_key_set: true, nested: { engine: "qwen" } });
});

test("Unicorn OpenAPI key is sent only to monitor and stripped from the response", async () => {
  const apiKey = "0123456789abcdef0123456789abcdef";
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls += 1;
    assert.equal(String(url), "http://127.0.0.1:8092/api/upstream/settings");
    assert.match(init.headers.get("authorization"), /^Bearer ey/);
    assert.deepEqual(JSON.parse(init.body), { api_key: apiKey, workspace_id: "12345678" });
    return Response.json({ ok: true, configured: true, api_key: apiKey });
  };
  const response = await handleGeoMonitorRequest(
    req("upstream/settings", "POST", { api_key: apiKey, workspace_id: "12345678" }),
    ["upstream", "settings"],
    env,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, configured: true });
  assert.equal(calls, 1);

  const invalid = await handleGeoMonitorRequest(
    req("upstream/settings", "POST", { api_key: "short", workspace_id: "12345678" }),
    ["upstream", "settings"],
    env,
  );
  assert.equal(invalid.status, 400);
  assert.equal(calls, 1);
  assert.doesNotMatch(await invalid.text(), /short/);
});

test("malformed, oversized and unknown payloads stop before upstream", async () => {
  globalThis.fetch = async () => { assert.fail("invalid input must not reach upstream"); };
  assert.equal((await handleGeoMonitorRequest(req("jobs", "POST", { ...job, token: "injected" }), ["jobs"], env)).status, 400);
  assert.equal((await handleGeoMonitorRequest(req("jobs", "POST", { ...job, brand: "a".repeat(260000) }), ["jobs"], env)).status, 413);
  assert.equal((await handleGeoMonitorRequest(req("admin/jobs"), ["admin", "jobs"], env)).status, 404);
});


test("remote screenshots and input are allowlisted, validated and use server credentials", async () => {
  const locked = { ...env, GEO_MONITOR_ACCESS_TOKEN: "access", GEO_MONITOR_ADMIN_TOKEN: "admin" };
  assert.equal((await handleGeoMonitorRequest(req("auth/screenshot?session_id=session-1"), ["auth", "screenshot"], locked)).status, 401);
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "http://127.0.0.1:8091/authorization/session-1/screenshot");
    assert.equal(init.headers.get("authorization"), "Bearer admin");
    return Response.json({ image: "data:image/jpeg;base64,ZmFrZQ==", width: 1280, height: 900 });
  };
  const screenshot = await handleGeoMonitorRequest(req("auth/screenshot?session_id=session-1", "GET", undefined, { "x-geo-monitor-token": "access" }), ["auth", "screenshot"], locked);
  assert.equal(screenshot.status, 200);
  assert.equal((await screenshot.json()).width, 1280);
  for (const input of [{ action: "click", x: 1279, y: 899 }, { action: "text", text: "  login  " }, { action: "key", key: "Enter" }]) {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "http://127.0.0.1:8091/authorization/session-1/action");
      assert.equal(init.method, "POST");
      assert.equal(init.headers.get("authorization"), "Bearer admin");
      assert.deepEqual(JSON.parse(init.body), input);
      return Response.json({ ok: true });
    };
    assert.equal((await handleGeoMonitorRequest(req("auth/action", "POST", { session_id: "session-1", ...input }, { "x-geo-monitor-token": "access" }), ["auth", "action"], locked)).status, 200);
  }
});

test("remote input bounds, keys, strict shape and screenshot queries reject invalid requests", async () => {
  globalThis.fetch = async () => assert.fail("invalid input reached browser");
  for (const input of [
    { action: "click", x: -1, y: 0 }, { action: "click", x: 1280, y: 0 },
    { action: "click", x: 0, y: 900 }, { action: "click", x: 0.5, y: 0 },
    { action: "text", text: "" }, { action: "text", text: "x".repeat(4097) },
    { action: "key", key: "Control+L" }, { action: "key", key: "Enter", url: "https://example.com" },
  ]) assert.equal((await handleGeoMonitorRequest(req("auth/action", "POST", { session_id: "fixture", ...input }), ["auth", "action"], env)).status, 400);
  for (const query of ["session_id=../admin", "session_id=x&session_id=y", "session_id=x&url=evil"]) {
    assert.equal((await handleGeoMonitorRequest(req(`auth/screenshot?${query}`), ["auth", "screenshot"], env)).status, 400);
  }
  assert.equal((await handleGeoMonitorRequest(req("auth/action", "POST", { session_id: "fixture", action: "key", key: "Enter" }, { origin: "https://evil.test" }), ["auth", "action"], env)).status, 403);
});
