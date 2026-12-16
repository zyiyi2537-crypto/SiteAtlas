import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { fetchWithTimeout } from "./http";
import { resolveUnicornRoute } from "./unicorn-routes";
import { cacheableGeoPath, geoValidator } from '../shared/geo-cache';
import { renderUnicornReport, type FrozenReport } from '../shared/unicorn-report';

export type GeoMonitorEnv = Record<string, string | undefined>;
export const GEO_ENGINES = ["deepseek", "doubao", "yuanbao", "wenxin", "qwen"] as const;
const engine = z.enum(GEO_ENGINES);
const text = (max: number) => z.string().trim().min(1).max(max);
const httpUrl = z.string().trim().max(4096).url().refine((value) => {
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
}, "必须是无凭据的 HTTP(S) URL");
// Empty resets the platform to its official endpoint. DNS/TLS checks live at the outbound boundary.
const providerEndpoint = z.string().trim().max(2048).refine(value => {
  if (value === "") return true;
  if (!/^https:\/\//i.test(value) || /[?#\\\s]/.test(value)) return false;
  try { const u = new URL(value); return !!u.hostname && !u.username && !u.password; }
  catch { return false; }
}, "请填写不含凭据、查询参数和片段的 HTTPS API 地址");
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const geoMonitorSchemas = {
  job: z.object({
    workspace_id: id.optional(),
    brand: text(200),
    engines: z.array(engine).min(1).max(5).optional(),
    collection_modes: z.record(z.string().regex(/^(deepseek|doubao|yuanbao|wenxin|qwen)$/), z.enum(["browser", "api"])).optional(),
    questions: z.array(text(2000)).min(1).max(50),
    articles: z.array(z.object({ title: z.string().trim().max(500).optional(), url: httpUrl }).strict()).min(1).max(100),
  }).strict(),
  generate: z.object({
    brand: text(200), article_urls: z.array(httpUrl).max(100).default([]),
    keywords: z.array(text(200)).max(50).default([]),
  }).strict(),
  generateKeywords: z.object({
    brand: text(200), article_urls: z.array(httpUrl).max(100).default([]),
    business_context: z.string().trim().max(2000).default(""),
  }).strict(),
  importAnalyze: z.object({
    filename: text(255).regex(/\.(xlsx|xls|csv)$/i),
    sheets: z.array(z.object({
      name: text(100),
      rows: z.array(z.object({
        row: z.number().int().min(1).max(1048576),
        cells: z.array(z.string().max(2000)).min(1).max(50),
      }).strict()).max(1000),
    }).strict()).min(1).max(20),
  }).strict().refine((value) => value.sheets.reduce((total, sheet) => total + sheet.rows.length, 0) <= 1000 && Buffer.byteLength(JSON.stringify(value)) <= 180000, "表格文字内容超过限制"),
  model: z.object({ base_url: httpUrl, model: text(200), api_key: z.string().max(4096).optional(), wire_api: z.enum(["chat", "responses"]).default("chat") }).strict(),
  password: z.object({ engine, identifier: text(320), password: z.string().min(1).max(4096) }).strict(),
  start: z.object({ engine }).strict(),
  cancel: z.object({ session_id: id }).strict(),
  action: z.discriminatedUnion("action", [
    z.object({ session_id: id, action: z.literal("click"), x: z.number().int().min(0).max(1279), y: z.number().int().min(0).max(899) }).strict(),
    z.object({ session_id: id, action: z.literal("text"), text: z.string().min(1).max(4096) }).strict(),
    z.object({ session_id: id, action: z.literal("key"), key: z.enum(["Enter", "Backspace", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) }).strict(),
  ]),
  access: z.object({ token: z.string().min(1).max(4096) }).strict(),
  empty: z.object({}).strict(),
};

type Rule = { service: "monitor" | "browser"; path: string; schema?: z.ZodType; timeout?: number; report?: boolean; download?: boolean; reportFormat?: 'preview' | 'png' | 'pdf'; replayVideo?: boolean; replayImage?: boolean };
class BridgeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const COOKIE = "geo_monitor_access";
const COOKIE_PATH = "/api/geo-monitor";
const WRITE = new Set(["POST", "PUT", "DELETE", "PATCH"]);
function json(data: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers } });
}
export function signGeoMonitorJwt(secret: string, now = Math.floor(Date.now() / 1000)): string {
  if (!secret) throw new BridgeError(503, "监测服务签名密钥尚未配置");
  const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const input = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: "tracker-local", tenant_id: "tracker-local", iat: now, exp: now + 120 })}`;
  return `${input}.${createHmac("sha256", secret).update(input).digest("base64url")}`;
}
function equalToken(actual: string, expected: string) {
  const a = createHmac("sha256", "geo-monitor-compare").update(actual).digest();
  const b = createHmac("sha256", "geo-monitor-compare").update(expected).digest();
  return timingSafeEqual(a, b);
}
function cookieToken(request: Request) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === COOKIE) {
      try { return decodeURIComponent(value.join("=")); } catch { return ""; }
    }
  }
  return "";
}
function requestOrigin(request: Request, env: GeoMonitorEnv) {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  // Never trust Forwarded or X-Forwarded-* for local access or CSRF checks.
  if (!host) throw new BridgeError(403, "请求主机不匹配");
  if (env.GEO_MONITOR_PUBLIC_ORIGIN) {
    const configured = new URL(env.GEO_MONITOR_PUBLIC_ORIGIN);
    if (configured.origin !== env.GEO_MONITOR_PUBLIC_ORIGIN || configured.host !== host) throw new BridgeError(403, "请求主机不匹配");
    return configured;
  }
  if (host !== url.host) {
    // Next's Node adapter may normalize a 127.0.0.1 request URL to localhost.
    // Accept that exact loopback alias only; preserve the actual Host for Origin.
    const actual = new URL(`${url.protocol}//${host}`);
    const loopbacks = ["localhost", "127.0.0.1", "[::1]"];
    if (actual.host !== host || !loopbacks.includes(actual.hostname) || !loopbacks.includes(url.hostname) || actual.port !== url.port) {
      throw new BridgeError(403, "请求主机不匹配");
    }
    return actual;
  }
  return url;
}
export function checkGeoMonitorAccess(request: Request, env: GeoMonitorEnv): void {
  const url = requestOrigin(request, env);
  const origin = request.headers.get("origin");
  if ((origin && origin !== url.origin) || (WRITE.has(request.method) && origin !== url.origin)) {
    throw new BridgeError(403, "仅接受同源请求");
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") throw new BridgeError(403, "仅接受同源请求");
  if (env.GEO_MONITOR_ACCESS_MODE === "open") return;
  const token = env.GEO_MONITOR_ACCESS_TOKEN;
  if (env.NODE_ENV === "production" && !token) throw new BridgeError(503, "监测访问令牌尚未配置");
  if (token) {
    const actual = request.headers.get("x-geo-monitor-token") || cookieToken(request);
    if (!actual || !equalToken(actual, token)) throw new BridgeError(401, "监测访问令牌无效");
  } else if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new BridgeError(403, "本机开发仅接受 loopback 主机");
  }
}
function assertQuery(url: URL, allowed: string[]) {
  for (const key of url.searchParams.keys()) {
    if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1) throw new BridgeError(400, "查询参数无效");
  }
}
export function resolveGeoMonitorRoute(method: string, parts: string[], url: URL): Rule {
  const path = parts.join("/");
  if (parts[0] === "upstream") {
    if (method === 'GET' && parts.length === 8 && parts[1] === 'brands' && z.string().uuid().safeParse(parts[2]).success && parts[3] === 'replays' && /^\d{4}-\d{2}-\d{2}$/.test(parts[4]) && parts[5] === 'snapshots' && z.string().uuid().safeParse(parts[6]).success && parts[7] === 'video' && Number.isFinite(Date.parse(parts[4])) && new Date(parts[4]).toISOString().slice(0,10) === parts[4]) {
      assertQuery(url, []);
      return {service:'monitor',path:`/api/upstream/brands/${parts[2]}/replays/${parts[4]}/snapshots/${parts[6]}/video`,replayVideo:true,timeout:420_000};
    }
    if (method === 'GET' && parts.length === 8 && parts[1] === 'brands' && z.string().uuid().safeParse(parts[2]).success && parts[3] === 'replays' && /^\d{4}-\d{2}-\d{2}$/.test(parts[4]) && parts[5] === 'snapshots' && z.string().uuid().safeParse(parts[6]).success && parts[7] === 'screenshot' && Number.isFinite(Date.parse(parts[4])) && new Date(parts[4]).toISOString().slice(0,10) === parts[4]) {
      assertQuery(url, []);
      return {service:'monitor',path:`/api/upstream/brands/${parts[2]}/replays/${parts[4]}/snapshots/${parts[6]}/screenshot`,replayImage:true,timeout:120_000};
    }
    const format = parts[5];
    if (method === 'GET' && parts.length === 6 && parts[1] === 'brands' && z.string().uuid().safeParse(parts[2]).success && parts[3] === 'reports' && z.string().uuid().safeParse(parts[4]).success && (format === 'image' || format === 'pdf' || format === 'preview')) {
      assertQuery(url, []);
      return {
        service: 'monitor',
        path: `/api/upstream/brands/${parts[2]}/reports/${parts[4]}`,
        reportFormat: format === 'image' ? 'png' : format,
        timeout: 120_000,
      };
    }
    try { return resolveUnicornRoute(method, parts, url); }
    catch (error) { throw new BridgeError(400, error instanceof Error ? error.message : "上游请求无效"); }
  }
  assertQuery(url, path === "jobs" && method === "GET" ? ["limit", "brand", "workspace_id"] : ["auth/status", "auth/screenshot"].includes(path) && method === "GET" ? ["session_id"] : []);
  const monitor = (path: string, schema?: z.ZodType, timeout?: number): Rule => ({ service: "monitor", path, schema, timeout });
  if (path === "platforms" && method === "GET") return monitor("/api/platform-status", undefined, 150_000);
  if (path === "providers" && method === "GET") return monitor("/api/providers");
  if (parts.length === 2 && parts[0] === "providers" && engine.safeParse(parts[1]).success && method === "PUT") {
    return monitor(`/api/providers/${parts[1]}`, z.object({ api_key: z.string().max(4096).optional(), model: z.string().trim().max(200).optional(), endpoint: providerEndpoint.optional() }).strict());
  }
  if (path === "jobs" && method === "GET") {
    const limit = url.searchParams.get("limit");
    if (limit !== null && !/^(?:[1-9]|[1-9][0-9]|100)$/.test(limit)) throw new BridgeError(400, "limit 应为 1–100");
    const brand = url.searchParams.get("brand");
    const workspace = url.searchParams.get("workspace_id");
    if (brand !== null && !text(200).safeParse(brand).success) throw new BridgeError(400, "品牌无效");
    if (workspace !== null && !id.safeParse(workspace).success) throw new BridgeError(400, "工作区无效");
    return monitor(`/api/jobs${url.search}`);
  }
  if (path === "jobs" && method === "POST") return monitor("/api/jobs", geoMonitorSchemas.job);
  if (parts[0] === "jobs" && id.safeParse(parts[1]).success && method === "GET") {
    if (parts.length === 2) return monitor(`/api/jobs/${parts[1]}`);
    if (parts.length === 4 && parts[2] === "dashboard" && parts[3] === "download") {
      return { ...monitor(`/api/jobs/${parts[1]}/dashboard/download`), report: true, download: true };
    }
    if (parts.length === 3 && ["report", "dashboard", "results"].includes(parts[2])) return { ...monitor(`/api/jobs/${parts[1]}/${parts[2]}`), report: ["report", "dashboard"].includes(parts[2]) };
  }
  if (path === "import/analyze" && method === "POST") return monitor("/api/import/analyze", geoMonitorSchemas.importAnalyze, 150_000);
  if (path === "questions/generate" && method === "POST") return monitor("/api/questions/generate", geoMonitorSchemas.generate, 150_000);
  if (path === "keywords/generate" && method === "POST") return monitor("/api/keywords/generate", geoMonitorSchemas.generateKeywords, 150_000);
  if (path === "model" && method === "GET") return monitor("/api/admin/model", undefined, 150_000);
  if (path === "model" && method === "PUT") return monitor("/api/admin/model", geoMonitorSchemas.model, 150_000);
  if (path === "model/test" && method === "POST") return monitor("/api/admin/model/test", geoMonitorSchemas.empty, 150_000);
  if (path === "auth/password" && method === "POST") return monitor("/api/auth/password", geoMonitorSchemas.password, 150_000);
  if (path === "auth/start" && method === "POST") return { service: "browser", path: "/authorization/start", schema: geoMonitorSchemas.start };
  if (["auth/status", "auth/screenshot"].includes(path) && method === "GET") {
    const session = id.safeParse(url.searchParams.get("session_id"));
    if (!session.success) throw new BridgeError(400, "session_id 无效");
    return { service: "browser", path: `/authorization/${session.data}${path === "auth/screenshot" ? "/screenshot" : ""}` };
  }
  if (path === "auth/action" && method === "POST") return { service: "browser", path: "/authorization/", schema: geoMonitorSchemas.action };
  if (path === "auth/cancel" && method === "POST") return { service: "browser", path: "/authorization/", schema: geoMonitorSchemas.cancel };
  throw new BridgeError(404, "监测接口不存在或方法不支持");
}
function serviceUrl(service: "monitor" | "browser", path: string, env: GeoMonitorEnv) {
  const base = service === "monitor" ? env.GEO_MONITOR_URL || "http://127.0.0.1:8092" : env.GEO_BROWSER_URL || "http://127.0.0.1:8091";
  const url = new URL(base);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new BridgeError(503, "监测服务地址配置无效");
  return new URL(`${url.pathname.replace(/\/$/, "")}${path}`, url.origin);
}
async function parseBody(request: Request, schema: z.ZodType, limit=256_000) {
  const declared = Number(request.headers.get("content-length") || "");
  if (Number.isFinite(declared) && declared > limit) throw new BridgeError(413, "请求内容过大");
  let raw: string;
  const reader = request.body?.getReader();
  if (!reader) {
    raw = await request.text();
  } else {
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        total += part.value.byteLength;
        if (total > limit) {
          await reader.cancel();
          throw new BridgeError(413, "请求内容过大");
        }
        chunks.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    raw = Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString("utf8");
  }
  if (Buffer.byteLength(raw) > limit) throw new BridgeError(413, "请求内容过大");
  let data: unknown;
  try { data = raw ? JSON.parse(raw) : {}; } catch { throw new BridgeError(400, "请求必须是 JSON"); }
  const result = schema.safeParse(data);
  // Do not echo validation input: it may contain a password or API key.
  if (!result.success) throw new BridgeError(400, "请求字段无效，请检查字段名称、长度及格式");
  return result.data as Record<string, unknown>;
}
function stripCredentialFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCredentialFields);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !/^(?:api_key|password|access_token|admin_token|jwt_secret|authorization|cookie|cookies)$/i.test(key)).map(([key, item]) => [key, stripCredentialFields(item)]));
  }
  return value;
}
function redact(value: string, secrets: string[]) {
  for (const secret of secrets) {
    if (secret) value = value.split(secret).join("[redacted]");
  }
  return value;
}

/** Fixed local identity bridge; no client tenant, upstream path or authorization is forwarded. */
export async function handleGeoMonitorRequest(request: Request, parts: string[], env: GeoMonitorEnv = process.env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const path = parts.join("/");
    if (path === "status" && request.method === "GET") {
      assertQuery(url, []);
      const openAccess = env.GEO_MONITOR_ACCESS_MODE === "open";
      const configured = Boolean(env.GEO_MONITOR_JWT_SECRET) && (openAccess || env.NODE_ENV !== "production" || Boolean(env.GEO_MONITOR_ACCESS_TOKEN));
      const access_required = !openAccess && Boolean(env.GEO_MONITOR_ACCESS_TOKEN);
      try { checkGeoMonitorAccess(request, env); } catch { return json({ configured, access_required, access_authenticated: false }); }
      const health = async (service: "monitor" | "browser", endpoint: string) => {
        try {
          const response = await fetchWithTimeout(serviceUrl(service, endpoint, env), { cache: "no-store", redirect: "manual", signal: request.signal }, 3000);
          const body = service === "monitor" && endpoint === "/readyz"
            ? await response.json().catch(() => ({}))
            : undefined;
          if (body === undefined) await response.body?.cancel();
          return { ok: response.ok, body };
        } catch { return { ok: false, body: undefined }; }
      };
      const [monitor, monitorReady, browser] = await Promise.all([
        health("monitor", "/healthz"), health("monitor", "/readyz"), health("browser", "/engines"),
      ]);
      return json({ configured, monitor_ok: monitor.ok, monitor_ready: monitorReady.ok,
        monitor_readiness: monitorReady.body, browser_ok: browser.ok, access_required, access_authenticated: true });
    }
    if (path === "access" && ["POST", "DELETE"].includes(request.method)) {
      assertQuery(url, []);
      // Bootstrap may validate the body token, but still requires same-origin CSRF checks.
      const supplied = request.method === "POST" ? await parseBody(request, geoMonitorSchemas.access) : undefined;
      const headers = new Headers(request.headers);
      if (supplied) headers.set("x-geo-monitor-token", String(supplied.token));
      checkGeoMonitorAccess(new Request(request.url, { method: request.method, headers }), env);
      const cookie = `${COOKIE}=${supplied ? encodeURIComponent(String(supplied.token)) : ""}; HttpOnly; SameSite=Strict; Path=${COOKIE_PATH}; Max-Age=${supplied ? 28800 : 0}${url.protocol === "https:" ? "; Secure" : ""}`;
      return json({ ok: true }, 200, { "Set-Cookie": cookie });
    }
    checkGeoMonitorAccess(request, env);
    const rule = resolveGeoMonitorRoute(request.method, parts, url);
    const payload = rule.schema ? await parseBody(request, rule.schema, /^\/api\/upstream\/brands\/[0-9a-f-]+\/workspace$/.test(rule.path) ? 1_600_000 : 256_000) : undefined;
    const cancel = path === "auth/cancel";
    const inputAction = path === "auth/action";
    const upstreamPath = cancel ? `${rule.path}${payload!.session_id}` : inputAction ? `${rule.path}${payload!.session_id}/action` : rule.path;
    const upstreamPayload = inputAction ? Object.fromEntries(Object.entries(payload!).filter(([key]) => key !== "session_id")) : payload;
    const headers = new Headers({ Accept: rule.replayVideo ? (request.headers.get("accept") || "video/*") : rule.replayImage ? (request.headers.get("accept") || "image/*") : "application/json" });
    const displayRead = request.method === 'GET' && parts[0] === 'upstream'
      && cacheableGeoPath('/' + parts.slice(1).join('/'));
    const validator = displayRead ? geoValidator(request.headers.get('if-none-match')) : undefined;
    if (validator) headers.set('If-None-Match', validator);
    if (rule.replayVideo) {
      for (const name of ["range", "if-range"]) {
        const value=request.headers.get(name);
        if(value)headers.set(name,value);
      }
    }
    if (rule.service === "monitor") headers.set("Authorization", `Bearer ${signGeoMonitorJwt(env.GEO_MONITOR_JWT_SECRET || "")}`);
    else if (env.GEO_MONITOR_ADMIN_TOKEN) headers.set("Authorization", `Bearer ${env.GEO_MONITOR_ADMIN_TOKEN}`);
    if (payload && !cancel) headers.set("Content-Type", "application/json");
    const response = await fetchWithTimeout(serviceUrl(rule.service, upstreamPath, env), {
      method: cancel ? "DELETE" : request.method, headers,
      body: payload && !cancel ? JSON.stringify(upstreamPayload) : undefined,
      cache: "no-store", redirect: "manual", signal: request.signal,
    }, rule.timeout || 30_000);
    const outputHeaders = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    if (displayRead && (response.status === 200 || response.status === 304)) {
      const etag = geoValidator(response.headers.get('etag'));
      const account = response.headers.get('x-geo-cache-namespace');
      const syncedAt = response.headers.get('x-geo-synced-at');
      if (etag) outputHeaders.set('ETag', etag);
      if (account && /^[0-9a-f-]{36}$/.test(account)) outputHeaders.set('X-Geo-Cache-Namespace', account);
      if (syncedAt && /^\d{4}-[0-9T:.+Z-]{10,36}$/.test(syncedAt)) outputHeaders.set('X-Geo-Synced-At', syncedAt);
      if (response.status === 304 && validator && etag === validator) {
        return new Response(null, { status: 304, headers: outputHeaders });
      }
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new BridgeError(502, "监测服务返回了意外重定向");
    }
    if (rule.replayVideo || rule.replayImage) {
      const mediaHeaders=new Headers({"Cache-Control":"private, max-age=3600","X-Content-Type-Options":"nosniff"});
      for (const name of ["content-type","content-length","content-range","accept-ranges","last-modified","etag"]) {
        const value=response.headers.get(name);
        if(value)mediaHeaders.set(name,value);
      }
      return new Response(response.body,{status:response.status,headers:mediaHeaders});
    }
    if (rule.reportFormat && response.ok) {
      const frozen = await response.json() as {data:FrozenReport};
      if (!frozen.data || frozen.data.id !== parts[4] || frozen.data.brand?.id !== parts[2]) throw new BridgeError(502,'报告归属不匹配');
      const html = renderUnicornReport(frozen.data);
      if (rule.reportFormat === 'preview') return new Response(html,{headers:{
        'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        'X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'no-referrer',
      }});
      if (!env.GEO_MONITOR_ADMIN_TOKEN) throw new BridgeError(503,'报告生成服务尚未配置');
      const format = rule.reportFormat;
      const contentType = format === 'pdf' ? 'application/pdf' : 'image/png';
      const rendered = await fetchWithTimeout(serviceUrl('browser',`/internal/reports/${format}`,env), {
        method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${env.GEO_MONITOR_ADMIN_TOKEN}`},
        body:JSON.stringify({html}),cache:'no-store',redirect:'manual',signal:request.signal,
      },100_000);
      if (!rendered.ok) {
        const status = [422,429,504].includes(rendered.status)?rendered.status:502;
        await rendered.body?.cancel();
        const message = status === 422 ? '报告内容过长，请缩小区间后重试'
          : status === 429 ? '有报告正在生成，请稍后重试'
          : status === 504 ? '报告生成超时，请稍后重试'
          : '报告文件生成失败，请稍后重试';
        throw new BridgeError(status, message);
      }
      if (rendered.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== contentType) {
        await rendered.body?.cancel();
        throw new BridgeError(502, '报告生成服务未返回有效文件');
      }
      const bytes = await rendered.arrayBuffer();
      const magic = format === 'pdf' ? Buffer.from('%PDF-') : Buffer.from([137,80,78,71,13,10,26,10]);
      if (!Buffer.from(bytes).subarray(0, magic.length).equals(magic)) throw new BridgeError(502, '报告生成服务未返回有效文件');
      const reportLabel = frozen.data.report_type === 'snapshot' ? '快照型' : frozen.data.report_type === 'trend' ? '趋势型' : '历史报告';
      const filename = `GEO体检报告-${frozen.data.brand.name}-${reportLabel}-${frozen.data.period?.to || frozen.data.created_at.slice(0,10)}.${format}`;
      const encodedFilename = encodeURIComponent(filename).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
      return new Response(bytes, { headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="GEO-${parts[4]}.${format}"; filename*=UTF-8''${encodedFilename}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      } });
    }
    outputHeaders.set("Content-Type", response.headers.get("content-type") || "application/json");
    if (rule.report) {
      outputHeaders.set("Content-Security-Policy", "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'");
    }
    if (rule.download && response.ok) {
      if (!/^text\/html(?:;|$)/i.test(outputHeaders.get("Content-Type") || "")) {
        await response.body?.cancel();
        throw new BridgeError(502, "监测服务未返回 HTML 报告");
      }
      // Use only the allowlisted job ID, never a filename supplied by an upstream header.
      outputHeaders.set("Content-Disposition", `attachment; filename="GEO-${parts[1]}.html"`);
    }
    const bytes = await response.arrayBuffer();
    const secrets = [env.GEO_MONITOR_JWT_SECRET, env.GEO_MONITOR_ADMIN_TOKEN, env.GEO_MONITOR_ACCESS_TOKEN, payload?.password, payload?.api_key, payload?.text].filter((value): value is string => typeof value === "string" && value.length > 0);
    // Reports/results retain their bytes; control responses never expose credential fields.
    let body: BodyInit = bytes;
    const contentType = outputHeaders.get("Content-Type") || "";
    if (!rule.report && parts[2] !== "results" && /json/i.test(contentType)) {
      const raw = new TextDecoder().decode(bytes);
      try { body = redact(JSON.stringify(stripCredentialFields(JSON.parse(raw))), secrets); }
      catch { body = redact(raw, secrets); }
    } else if (!response.ok && /json|text/i.test(contentType)) {
      body = redact(new TextDecoder().decode(bytes), secrets);
    }
    return new Response([204, 205, 304].includes(response.status) ? null : body, { status: response.status, headers: outputHeaders });
  } catch (error) {
    if (error instanceof BridgeError) return json({ detail: error.message }, error.status);
    return json({ detail: "监测服务暂时连接失败，请检查服务状态后重试" }, 502);
  }
}
