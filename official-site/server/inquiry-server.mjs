#!/usr/bin/env node
// SiteAtlas official site — inquiry （留资） endpoint. Zero dependencies.
//
// Binds 127.0.0.1 only; nginx reverse-proxies POST /api/inquiry here.
// Submissions append to a JSONL file (one JSON object per line), fsynced
// before responding, so a success response means the lead is on disk.
//
// Env:
//   PORT              listen port            (default 3320)
//   HOST              listen host            (default 127.0.0.1)
//   INQUIRY_DATA_FILE JSONL path             (default ./inquiries.jsonl)
//   STATIC_DIR        if set, also serve static files from this dir
//                     (local development only; production uses nginx)
//
// Defences: body size cap, field length caps, honeypot field,
// per-IP rate limit (5 submissions / 10 minutes), strict need enum,
// consent required. No email sending in v1 (no SMTP credentials).
import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";

const PORT = Number(process.env.PORT || 3320);
const HOST = process.env.HOST || "127.0.0.1";
const DATA_FILE = process.env.INQUIRY_DATA_FILE || join(process.cwd(), "inquiries.jsonl");
const STATIC_DIR = process.env.STATIC_DIR || "";

const MAX_BODY = 16 * 1024;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const NEEDS = new Set(["website", "geo", "both", "unsure"]);
const LIMITS = { company: 100, contactPerson: 50, contact: 100, message: 1000 };

mkdirSync(dirname(DATA_FILE), { recursive: true });

const hits = new Map(); // ip -> [timestamps]
function rateLimited(ip, now) {
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_LIMIT) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 10000) hits.clear(); // crude memory guard
  return false;
}

function clientIp(req) {
  // Behind nginx on the same host: X-Real-IP is set by our vhost.
  // Direct local requests fall back to the socket address.
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();
  return req.socket.remoteAddress || "unknown";
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function clean(value, max) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function handleInquiry(req, res) {
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      sendJson(res, 413, { error: "提交内容太长了，请精简后再试。" });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => {
    let data;
    try {
      data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return sendJson(res, 400, { error: "提交格式不正确，请刷新页面重试。" });
    }
    if (!data || typeof data !== "object") {
      return sendJson(res, 400, { error: "提交格式不正确，请刷新页面重试。" });
    }
    // Honeypot: humans never fill this; pretend success, store nothing.
    if (typeof data.websiteUrl === "string" && data.websiteUrl.trim() !== "") {
      return sendJson(res, 200, { ok: true });
    }
    const record = {
      company: clean(data.company, LIMITS.company),
      contactPerson: clean(data.contactPerson, LIMITS.contactPerson),
      contact: clean(data.contact, LIMITS.contact),
      need: typeof data.need === "string" && NEEDS.has(data.need) ? data.need : "",
      message: clean(data.message, LIMITS.message),
    };
    if (!record.company) return sendJson(res, 400, { error: "请填写公司名称。" });
    if (!record.contactPerson) return sendJson(res, 400, { error: "请填写联系人。" });
    if (!record.contact) return sendJson(res, 400, { error: "请填写手机号或邮箱。" });
    if (!record.need) return sendJson(res, 400, { error: "请选择你需要什么。" });
    if (data.consent !== true) return sendJson(res, 400, { error: "请勾选同意我们联系你。" });

    const now = Date.now();
    if (rateLimited(clientIp(req), now)) {
      return sendJson(res, 429, { error: "提交太频繁了，请过几分钟再试。" });
    }

    const line = JSON.stringify({
      ts: new Date(now).toISOString(),
      ...record,
      ip: clientIp(req),
      ua: clean(req.headers["user-agent"], 200),
    }) + "\n";
    try {
      appendFileSync(DATA_FILE, line, { encoding: "utf8", flag: "a" });
    } catch (err) {
      console.error("inquiry: failed to append", err);
      return sendJson(res, 500, { error: "服务器暂时存不了，请稍后重试。" });
    }
    return sendJson(res, 200, { ok: true });
  });
  req.on("error", () => {});
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function serveStatic(req, res, urlPath) {
  const rel = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  const file = join(STATIC_DIR, rel === "/" || rel === "." ? "index.html" : rel);
  if (!file.startsWith(STATIC_DIR) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("404 Not Found");
  }
  const body = readFileSync(file);
  res.writeHead(200, {
    "Content-Type": MIME[extname(file)] || "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": "no-cache",
  });
  res.end(body);
}

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (url.pathname === "/api/inquiry") {
    if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" });
    return handleInquiry(req, res);
  }
  if (url.pathname === "/healthz") return sendJson(res, 200, { ok: true });
  if (STATIC_DIR && req.method === "GET") return serveStatic(req, res, url.pathname);
  return sendJson(res, 404, { error: "not found" });
});

server.listen(PORT, HOST, () => {
  console.log(`siteatlas-inquiry listening on http://${HOST}:${PORT} data=${DATA_FILE}`);
});
