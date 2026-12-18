// SiteAtlas visual-review service.
//
// Receives generated page HTML from the console, renders desktop/mobile
// screenshots with headless Chromium, asks a vision model to score the
// render against the shared rubric (src/visual-review.js), and returns
// an explicit pass/fail. Every failure path is fail-closed: no token,
// no screenshots, model timeout, or an unparsable verdict all return
// pass:false. The model key is read from env only and is never logged
// or echoed.

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  visualReviewPrompt,
  parseVisualVerdict,
  visualVerdictPassed,
} from "../src/visual-review.js";

const PAGES = ["home", "about", "products", "factory-quality", "contact"];
const MOBILE_PAGES = new Set(["home", "products", "contact"]);
const MAX_BODY_BYTES = 20 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;

const str = (value, max = 500) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function timingEq(a, b) {
  const ba = Buffer.from(String(a ?? ""));
  const bb = Buffer.from(String(b ?? ""));
  return ba.length === bb.length && ba.length > 0 && crypto.timingSafeEqual(ba, bb);
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("request body too large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad body");
    return parsed;
  } catch {
    const error = new Error("request body is not valid JSON");
    error.status = 400;
    throw error;
  }
}

// Generated pages must render without any network access: customer
// content can never make the reviewer fetch external/internal URLs.
// Inline styles and embedded data-URI images are all a generated page
// legitimately needs for a screenshot.
function sandboxHtml(html, assets) {
  let out = String(html);
  for (const [fileName, dataUri] of Object.entries(assets || {})) {
    if (!/^[A-Za-z0-9._-]+$/.test(fileName)) continue;
    if (typeof dataUri !== "string" || !dataUri.startsWith("data:image/")) continue;
    out = out.split(`assets/${fileName}`).join(dataUri);
  }
  const csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\">";
  if (/<head[^>]*>/i.test(out)) return out.replace(/<head[^>]*>/i, (m) => `${m}${csp}`);
  return `<!doctype html><html><head><meta charset="utf-8">${csp}</head><body>${out}</body></html>`;
}

function cdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || "CDP error"));
      else resolve(msg.result || {});
    } else if (msg.method && listeners.has(msg.method)) {
      for (const resolve of listeners.get(msg.method).splice(0)) resolve(msg.params || {});
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP websocket failed")), { once: true });
  });
  return {
    async call(method, params = {}) {
      await ready;
      const id = nextId++;
      const result = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
      ws.send(JSON.stringify({ id, method, params }));
      return Promise.race([
        result,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`CDP ${method} timed out`)), 45000)),
      ]);
    },
    waitEvent(method, timeoutMs = 45000) {
      return Promise.race([
        new Promise((resolve) => {
          if (!listeners.has(method)) listeners.set(method, []);
          listeners.get(method).push(resolve);
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`CDP event ${method} timed out`)), timeoutMs)),
      ]);
    },
    close() { try { ws.close(); } catch {} },
  };
}

export async function captureScreenshots(pagesHtml, assets, {
  chromiumBin = process.env.CHROMIUM_BIN || "chromium",
} = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "siteatlas-visual-"));
  const profile = path.join(dir, "profile");
  const child = spawn(chromiumBin, [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--force-prefers-reduced-motion",
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  try {
    const wsBrowserUrl = await new Promise((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => reject(new Error("Chromium DevTools did not start")), 30000);
      child.stderr.on("data", (chunk) => {
        buffer += chunk;
        const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`Chromium exited ${code}`)); });
    });
    const debugPort = new URL(wsBrowserUrl).port;
    const targetResponse = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" });
    if (!targetResponse.ok) throw new Error(`Chromium target creation HTTP ${targetResponse.status}`);
    const target = await targetResponse.json();
    const cdp = cdpClient(target.webSocketDebuggerUrl);
    try {
      await cdp.call("Page.enable");
      await cdp.call("Runtime.enable");
      const shots = [];
      for (const page of PAGES) {
        const htmlPath = path.join(dir, `${page}.html`);
        await fsp.writeFile(htmlPath, sandboxHtml(pagesHtml[page], assets), "utf8");
        const variants = [
          { name: "desktop", width: 1440, height: 1000, scale: 0.5, mobile: false },
          ...(MOBILE_PAGES.has(page)
            ? [{ name: "mobile", width: 390, height: 844, scale: 0.75, mobile: true }]
            : []),
        ];
        for (const variant of variants) {
          await cdp.call("Emulation.setDeviceMetricsOverride", {
            width: variant.width,
            height: variant.height,
            deviceScaleFactor: variant.scale,
            mobile: variant.mobile,
          });
          const loaded = cdp.waitEvent("Page.loadEventFired");
          await cdp.call("Page.navigate", { url: `file://${htmlPath}` });
          await loaded;
          await new Promise((resolve) => setTimeout(resolve, 250));
          const metrics = await cdp.call("Runtime.evaluate", {
            expression: "Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)",
            returnByValue: true,
          });
          const contentHeight = Math.min(12000, Math.max(variant.height, Math.ceil(metrics.result?.value || variant.height)));
          const shot = await cdp.call("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: true,
            clip: { x: 0, y: 0, width: variant.width, height: contentHeight, scale: 1 },
          });
          const png = Buffer.from(shot.data || "", "base64");
          if (png.length < 1000 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
            throw new Error(`screenshot for ${page}/${variant.name} is not a valid PNG`);
          }
          shots.push({
            route: page === "home" ? "/" : `/${page}`,
            viewport: variant.name,
            dataUri: `data:image/png;base64,${png.toString("base64")}`,
          });
        }
      }
      return shots;
    } finally {
      cdp.close();
    }
  } finally {
    child.kill("SIGTERM");
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export function modelEndpoint(apiUrl) {
  const url = new URL(apiUrl);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("MODEL_API_URL is invalid");
  }
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = pathname.endsWith("/chat/completions") ? pathname : `${pathname}/chat/completions`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

export async function callVisionModel(shots, env = process.env, fetchImpl = fetch) {
  const apiUrl = str(env.MODEL_API_URL, 500);
  const apiKey = typeof env.MODEL_API_KEY === "string" ? env.MODEL_API_KEY.trim() : "";
  const model = str(env.VISUAL_REVIEW_MODEL, 200) || "gpt-6.3-astra";
  if (!apiUrl || !apiKey) throw new Error("visual review model is not configured");
  const timeoutMs = Math.min(300000, Math.max(10000, Number(env.VISUAL_REVIEW_MODEL_TIMEOUT_MS) || 180000));
  const content = [
    { type: "text", text: visualReviewPrompt({ routes: [...new Set(shots.map((s) => s.route))] }) },
    ...shots.map((shot) => ({
      type: "image_url",
      image_url: { url: shot.dataUri },
    })),
  ];
  const response = await fetchImpl(modelEndpoint(apiUrl), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content }],
      max_tokens: 2000,
      reasoning_effort: "high",
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`vision model HTTP ${response.status}`);
  const body = await response.json().catch(() => null);
  const text = body?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("vision model returned no verdict text");
  return text;
}

export function createVisualReviewServer({
  env = process.env,
  capture = captureScreenshots,
  chat = (shots) => callVisionModel(shots, env),
} = {}) {
  let busy = false;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/healthz" && req.method === "GET") {
        return sendJson(res, 200, { ok: true, service: "siteatlas-visual-review" });
      }
      if (url.pathname !== "/review" || req.method !== "POST") {
        return sendJson(res, 404, { pass: false, message: "not found" });
      }
      const token = typeof env.VISUAL_REVIEW_TOKEN === "string" ? env.VISUAL_REVIEW_TOKEN.trim() : "";
      if (!token) return sendJson(res, 503, { pass: false, message: "visual review token is not configured" });
      const auth = String(req.headers.authorization || "");
      if (!timingEq(auth, `Bearer ${token}`)) {
        return sendJson(res, 401, { pass: false, message: "unauthorized" });
      }
      if (busy) return sendJson(res, 429, { pass: false, message: "visual review busy; retry" });
      busy = true;
      try {
        const body = await readJsonBody(req);
        const pagesHtml = body.pagesHtml;
        if (!pagesHtml || typeof pagesHtml !== "object" || Array.isArray(pagesHtml)) {
          return sendJson(res, 400, { pass: false, message: "pagesHtml is required" });
        }
        for (const page of PAGES) {
          const html = pagesHtml[page];
          if (typeof html !== "string" || !html.trim() || Buffer.byteLength(html) > MAX_PAGE_BYTES) {
            return sendJson(res, 400, { pass: false, message: `page ${page} missing or too large` });
          }
        }
        const assets = body.assets && typeof body.assets === "object" && !Array.isArray(body.assets)
          ? body.assets : {};
        let shots;
        try {
          shots = await capture(pagesHtml, assets);
        } catch (error) {
          return sendJson(res, 502, { pass: false, message: `screenshot capture failed: ${error.message}` });
        }
        if (!Array.isArray(shots) || !shots.length) {
          return sendJson(res, 502, { pass: false, message: "screenshot capture produced no images" });
        }
        let verdict = null;
        try {
          verdict = parseVisualVerdict(await chat(shots));
        } catch {
          verdict = null;
        }
        if (!verdict) {
          return sendJson(res, 502, { pass: false, message: "vision model verdict unavailable or unparsable (fail closed)" });
        }
        const pass = visualVerdictPassed(verdict);
        const scoreLine = Object.entries(verdict.scores)
          .map(([key, value]) => `${key} ${value}/10`).join(", ");
        return sendJson(res, 200, {
          pass,
          message: `视觉评审 overall ${verdict.overall}/10 (${scoreLine}), deliverable=${verdict.deliverable}${pass ? "" : "，未达发布阈值"}`,
          scores: verdict.scores,
          overall: verdict.overall,
          deliverable: verdict.deliverable,
          findings: verdict.findings,
          screenshots: shots.length,
        });
      } finally {
        busy = false;
      }
    } catch (error) {
      return sendJson(res, error.status || 500, { pass: false, message: error.message || "visual review failed" });
    }
  });
  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const port = Number(process.env.PORT || 3340);
  const host = process.env.HOST || "0.0.0.0";
  const server = createVisualReviewServer();
  server.listen(port, host, () => {
    console.log(JSON.stringify({
      event: "listening", service: "siteatlas-visual-review", host, port: server.address().port,
    }));
  });
}
