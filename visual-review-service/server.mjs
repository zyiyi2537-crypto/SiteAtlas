// SiteAtlas visual-review service.
//
// Receives generated page HTML from the console, renders desktop/mobile
// screenshots with headless Chromium, asks a vision model to score the
// render against the shared rubric (src/visual-review.js), and returns
// an explicit pass/fail. Every failure path is fail-closed: no token,
// no screenshots, model timeout, or an unparsable verdict all return
// pass:false. The model key is read from env only and is never logged
// or echoed.
//
// 2026-12-22 hardening (burn/visual-review):
// - Mobile full-page screenshots for ALL five pages (was 3/5; the
//   unshot pages were exactly where cramped mobile layouts hid).
// - Hero motion probe: home first viewport (desktop + mobile) is
//   captured twice ~1s apart with motion allowed; frame-diff.mjs
//   measures real pixel change. Declared motion (video/canvas/CSS
//   animation) with identical or blank frames fails closed outside
//   the model — a still cannot prove an invisible video moves
//   (incident 2026-12-21). Static heroes record not_applicable.
// - Every image sent to the model is labeled (route/viewport/kind);
//   previously images were anonymous and findings guessed routes.
// - Capture and model phases have explicit budgets that fit inside
//   the console's 240s gate timeout; expiry fails closed.
// - /healthz reports rubric version + chromium/model/token presence
//   (booleans only) and is 503 when the service cannot actually
//   review, so a deploy smoke cannot go green on a broken image.

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  VISUAL_RUBRIC_VERSION,
  visualReviewPrompt,
  parseVisualVerdict,
  visualVerdictPassed,
} from "../src/visual-review.js";
import { providersFromEnv, callWithFallback, ModelHttpError, modelEndpoint } from "../src/model-fallback.js";
import { assessMotion, frameDifference } from "./frame-diff.mjs";
export { modelEndpoint };

const PAGES = ["home", "about", "products", "factory-quality", "contact"];
const MAX_BODY_BYTES = 20 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const VIEWPORTS = Object.freeze({
  desktop: { name: "desktop", width: 1440, height: 1000, scale: 0.5, mobile: false },
  mobile: { name: "mobile", width: 390, height: 844, scale: 0.75, mobile: true },
});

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
//
// The hero motion probe is the one exception: a canvas/video hero
// cannot move with scripts and media blocked, and reviewing it frozen
// is how an invisible hero passed. The probe variant therefore allows
// inline scripts + data:/blob: media, while connect-src, form-action,
// worker-src and frame-src stay 'none' (no fetch/XHR/WebSocket, no
// exfiltration channel, no subframes), img/font stay data:-only, and
// the probe verifies the page did not navigate away before trusting
// the frames. The strict variant still renders every full-page shot.
function sandboxHtml(html, assets, { motionProbe = false } = {}) {
  let out = String(html);
  for (const [fileName, dataUri] of Object.entries(assets || {})) {
    if (!/^[A-Za-z0-9._-]+$/.test(fileName)) continue;
    if (typeof dataUri !== "string" || !dataUri.startsWith("data:image/")) continue;
    out = out.split(`assets/${fileName}`).join(dataUri);
  }
  const csp = motionProbe
    ? "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; worker-src 'none'; frame-src 'none'; base-uri 'none'\">"
    : "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\">";
  if (/<head[^>]*>/i.test(out)) return out.replace(/<head[^>]*>/i, (m) => `${m}${csp}`);
  return `<!doctype html><html><head><meta charset="utf-8">${csp}</head><body>${out}</body></html>`;
}
export { sandboxHtml };

function cdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  const handlers = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || "CDP error"));
      else resolve(msg.result || {});
    } else if (msg.method && handlers.has(msg.method)) {
      handlers.get(msg.method)(msg.params || {});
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
    on(method, handler) { handlers.set(method, handler); },
    close() { try { ws.close(); } catch {} },
  };
}

async function evaluate(cdp, expression) {
  const result = await cdp.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error("page evaluation failed");
  return result.result?.value;
}

// What motion does the first viewport declare? Counted in-page so a
// hero below the fold or a footer marquee does not force the gate.
const MOTION_PROBE_EXPRESSION = `(() => {
  const vh = window.innerHeight || 0;
  const inFirstViewport = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top < vh && r.bottom > 0;
  };
  const displayed = (el) => {
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden"
      && Number(style.opacity) > 0.05;
  };
  // A displayed but zero-sized/hidden-by-layout hero video is declared
  // motion that renders nothing — it must fail, not read as static.
  // display:none (a deliberate responsive fallback) is not counted.
  const count = (selector) => [...document.querySelectorAll(selector)]
    .filter((el) => displayed(el) && el.getBoundingClientRect().top < vh).length;
  let cssAnimations = 0;
  try {
    cssAnimations = document.getAnimations().filter((a) =>
      a.playState === "running" && a.effect && a.effect.target && inFirstViewport(a.effect.target)).length;
  } catch {}
  const videos = [...document.querySelectorAll("video")].filter((el) => displayed(el) && el.getBoundingClientRect().top < vh)
    .map((v) => ({ paused: v.paused, readyState: v.readyState, currentTime: v.currentTime }));
  // Union rect of declared-motion elements intersecting the viewport:
  // frame difference is measured inside this region, so an unrelated
  // animated widget cannot supply the motion evidence for a frozen
  // hero, and a blank hero panel is judged on its own pixels.
  const rects = [];
  const collect = (el) => {
    if (!displayed(el)) return;
    const r = el.getBoundingClientRect();
    const x = Math.max(0, r.left), y = Math.max(0, r.top);
    const width = Math.min(window.innerWidth, r.right) - x;
    const height = Math.min(vh, r.bottom) - y;
    if (width > 0 && height > 0) rects.push({ x, y, width, height });
  };
  document.querySelectorAll("video, canvas, [data-motion]").forEach(collect);
  try {
    document.getAnimations().forEach((a) => {
      if (a.playState === "running" && a.effect && a.effect.target) collect(a.effect.target);
    });
  } catch {}
  const region = rects.length ? {
    x: Math.min(...rects.map((r) => r.x)),
    y: Math.min(...rects.map((r) => r.y)),
    width: Math.max(...rects.map((r) => r.x + r.width)) - Math.min(...rects.map((r) => r.x)),
    height: Math.max(...rects.map((r) => r.y + r.height)) - Math.min(...rects.map((r) => r.y)),
  } : null;
  // Headless autoplay: nudge muted hero videos to play so a video that
  // would move for a visitor is not judged frozen by policy alone.
  document.querySelectorAll("video").forEach((v) => {
    try { v.muted = true; const p = v.play(); if (p) p.catch(() => {}); } catch {}
  });
  return {
    video: count("video"),
    canvas: count("canvas"),
    dataMotion: count("[data-motion]"),
    cssAnimations,
    videos,
    region,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    href: location.href,
  };
})()`;

async function capturePng(cdp, clip) {
  const shot = await cdp.call("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: Boolean(clip),
    ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
  });
  const png = Buffer.from(shot.data || "", "base64");
  if (png.length < 1000 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("screenshot is not a valid PNG");
  }
  return png;
}

async function navigateAndSettle(cdp, fileUrl, settleMs) {
  const loaded = cdp.waitEvent("Page.loadEventFired");
  await cdp.call("Page.navigate", { url: fileUrl });
  await loaded;
  // Let fonts/images/reveal states settle; a screenshot taken at load
  // can show pre-reveal (opacity:0) sections as "blank design".
  await evaluate(cdp, "Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), new Promise(r => setTimeout(r, 1500))]).then(() => true)").catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, settleMs));
}

export async function captureScreenshots(pagesHtml, assets, {
  chromiumBin = process.env.CHROMIUM_BIN || "chromium",
  motionFrameGapMs = 1000,
  signal = null,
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
    "--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  // Deadline abort must actually stop Chromium, not just stop waiting:
  // otherwise timed-out captures accumulate browsers on a small host.
  const onAbort = () => { try { child.kill("SIGKILL"); } catch {} };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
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
      // Browser-boundary network block: CSP cannot stop top-level
      // navigation (location.href / meta refresh) from issuing an
      // outbound GET. Intercept every request; only file:/data:/blob:
      // (the sandboxed page itself and its embedded assets) proceed.
      const blockedNavigations = [];
      cdp.on("Fetch.requestPaused", (params) => {
        const requestUrl = params.request?.url || "";
        const allowed = /^(file:|data:|blob:|about:)/.test(requestUrl);
        if (!allowed && params.resourceType === "Document") blockedNavigations.push(requestUrl);
        const call = allowed
          ? cdp.call("Fetch.continueRequest", { requestId: params.requestId })
          : cdp.call("Fetch.failRequest", { requestId: params.requestId, errorReason: "BlockedByClient" });
        call.catch(() => {});
      });
      await cdp.call("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
      const shots = [];
      const motion = [];
      for (const page of PAGES) {
        const htmlPath = path.join(dir, `${page}.html`);
        await fsp.writeFile(htmlPath, sandboxHtml(pagesHtml[page], assets), "utf8");
        // Desktop AND mobile full-page for every page: mobile is a
        // scored rubric dimension, so every page needs the evidence.
        for (const variant of [VIEWPORTS.desktop, VIEWPORTS.mobile]) {
          await cdp.call("Emulation.setDeviceMetricsOverride", {
            width: variant.width,
            height: variant.height,
            deviceScaleFactor: variant.scale,
            mobile: variant.mobile,
          });
          await cdp.call("Emulation.setEmulatedMedia", {
            features: [{ name: "prefers-reduced-motion", value: "reduce" }],
          });
          await navigateAndSettle(cdp, `file://${htmlPath}`, 250);
          const scrollHeight = await evaluate(cdp,
            "Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)");
          if (Number(scrollHeight) > 12000) {
            throw new Error(`${page}/${variant.name} page height ${Math.ceil(scrollHeight)}px exceeds 12000px capture limit; unreviewed tail must not pass (fail closed)`);
          }
          const contentHeight = Math.max(variant.height, Math.ceil(scrollHeight || variant.height));
          const png = await capturePng(cdp, { x: 0, y: 0, width: variant.width, height: contentHeight });
          shots.push({
            route: page === "home" ? "/" : `/${page}`,
            viewport: variant.name,
            kind: "full-page",
            dataUri: `data:image/png;base64,${png.toString("base64")}`,
          });
        }
      }
      // Hero motion probe (home first viewport, desktop + mobile):
      // motion allowed, two frames ~1s apart, deterministic diff.
      // Frame A doubles as the labeled hero shot the model scores —
      // it shows the hero as a visitor with motion enabled sees it,
      // not the reduced-motion freeze.
      const probePath = path.join(dir, "home-motion.html");
      await fsp.writeFile(probePath, sandboxHtml(pagesHtml.home, assets, { motionProbe: true }), "utf8");
      for (const variant of [VIEWPORTS.desktop, VIEWPORTS.mobile]) {
        await cdp.call("Emulation.setDeviceMetricsOverride", {
          width: variant.width,
          height: variant.height,
          deviceScaleFactor: variant.scale,
          mobile: variant.mobile,
        });
        // No catch: if motion cannot be enabled, CSS hero motion
        // would silently read as not_applicable — a fail-open.
        await cdp.call("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
        });
        await navigateAndSettle(cdp, `file://${probePath}`, 600);
        const declaredBefore = await evaluate(cdp, MOTION_PROBE_EXPRESSION);
        // Three frames, two gaps (450ms + 550ms): a periodic animation
        // sampled exactly one period apart looks frozen in a two-frame
        // diff (observed with a 1.2s ease-in-out alternate). Passing on
        // either pair keeps subtle motion detectable without letting a
        // truly static hero through — both pairs must be still to fail.
        const frameA = await capturePng(cdp, null);
        await new Promise((resolve) => setTimeout(resolve, Math.round(motionFrameGapMs * 0.45)));
        const frameB = await capturePng(cdp, null);
        await new Promise((resolve) => setTimeout(resolve, Math.round(motionFrameGapMs * 0.55)));
        const frameC = await capturePng(cdp, null);
        const declaredAfter = await evaluate(cdp, MOTION_PROBE_EXPRESSION);
        if (declaredAfter?.href !== declaredBefore?.href || blockedNavigations.length) {
          throw new Error("hero motion probe page attempted external navigation; frames untrusted (fail closed)");
        }
        if (declaredBefore?.reducedMotion) {
          throw new Error("hero motion probe still in reduced-motion mode; motion unverifiable (fail closed)");
        }
        const declared = {
          video: declaredBefore?.video || 0,
          canvas: declaredBefore?.canvas || 0,
          dataMotion: declaredBefore?.dataMotion || 0,
          cssAnimations: declaredBefore?.cssAnimations || 0,
        };
        const declaredCount = Object.values(declared).reduce((a, b) => a + b, 0);
        // Declared motion with no visible region (zero-size, opacity 0,
        // off-viewport) is invisible motion: diff stays null and
        // assessMotion fails it closed.
        const cssRegion = declaredCount && declaredBefore?.region ? declaredBefore.region : null;
        let diff = null;
        let diffError = null;
        try {
          // Scale CSS region to PNG pixels (deviceScaleFactor < 1).
          const pngWidth = frameA.readUInt32BE(16);
          const scaleFactor = pngWidth / variant.width;
          // Pad the region: an animated element's trajectory leaves
          // its probe-time rect (and can exit a 390px viewport).
          const padX = Math.max(40, variant.width * 0.1);
          const padY = Math.max(40, variant.height * 0.05);
          // A sliver region (animated element mostly off-viewport at
          // probe time) cannot carry the evidence; fall back to the
          // whole first viewport for that case.
          const regionUsable = cssRegion
            && (cssRegion.width * cssRegion.height) >= variant.width * variant.height * 0.02;
          const region = regionUsable ? {
            x: (cssRegion.x - padX) * scaleFactor, y: (cssRegion.y - padY) * scaleFactor,
            width: (cssRegion.width + padX * 2) * scaleFactor,
            height: (cssRegion.height + padY * 2) * scaleFactor,
          } : null;
          const pairs = declaredCount && !cssRegion
            ? []
            : [frameDifference(frameA, frameB, { region }), frameDifference(frameA, frameC, { region })];
          if (pairs.length) {
            diff = pairs.reduce((best, pair) => (pair.changedRatio > best.changedRatio ? pair : best));
            diff.pairs = pairs.map((pair) => ({
              changedRatio: pair.changedRatio, changedPixels: pair.changedPixels,
            }));
          }
        } catch (error) {
          diffError = error.message;
        }
        const assessed = assessMotion({ declared, diff });
        motion.push({
          viewport: variant.name,
          ...assessed,
          ...(diff?.pairs ? { pairs: diff.pairs } : {}),
          ...(diffError ? { diffError } : {}),
          videos: declaredAfter?.videos || [],
        });
        shots.push({
          route: "/",
          viewport: variant.name,
          kind: "hero-first-viewport",
          dataUri: `data:image/png;base64,${frameA.toString("base64")}`,
        });
      }
      return { shots, motion };
    } finally {
      cdp.close();
    }
  } finally {
    if (signal) signal.removeEventListener("abort", onAbort);
    child.kill("SIGTERM");
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function callVisionModel(shots, env = process.env, fetchImpl = fetch, motion = null) {
  const providers = providersFromEnv(env, {
    modelVar: "VISUAL_REVIEW_MODEL",
    fallbackModelVar: "FALLBACK_VISUAL_REVIEW_MODEL",
    defaultModel: "gpt-6.3-astra",
  });
  if (!providers.length) throw new Error("visual review model is not configured");
  // Default budget: body (<=15s) + capture (<=75s) + model (<=105s)
  // = 195s, inside the console gate's 240s timeout with margin for
  // upload, failover and response writing.
  const timeoutMs = Math.min(300000, Math.max(10000, Number(env.VISUAL_REVIEW_MODEL_TIMEOUT_MS) || 105000));
  const content = [
    {
      type: "text",
      text: visualReviewPrompt({
        routes: [...new Set(shots.map((s) => s.route))],
        motion,
        shots: shots.map(({ route, viewport, kind }) => ({ route, viewport, kind })),
      }),
    },
    // Label every image: an anonymous stack of screenshots makes the
    // model guess which route/viewport a defect belongs to.
    ...shots.flatMap((shot, index) => [
      { type: "text", text: `Screenshot ${index + 1}: route=${shot.route} viewport=${shot.viewport} kind=${shot.kind || "full-page"}` },
      { type: "image_url", image_url: { url: shot.dataUri } },
    ]),
  ];
  const { value } = await callWithFallback(providers, async (provider) => {
    const response = await fetchImpl(provider.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify({
        model: provider.model,
        messages: [{ role: "user", content }],
        max_tokens: 2000,
        reasoning_effort: "high",
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new ModelHttpError(response.status);
    const body = await response.json().catch(() => null);
    const text = body?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("vision model returned no verdict text");
    return text;
  });
  return value;
}

function withDeadline(promise, ms, label) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms (fail closed)`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

export function createVisualReviewServer({
  env = process.env,
  capture = captureScreenshots,
  chat = (shots, motion) => callVisionModel(shots, env, fetch, motion),
} = {}) {
  let busy = false;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/healthz" && req.method === "GET") {
        const chromiumBin = env.CHROMIUM_BIN || "chromium";
        const chromiumPresent = chromiumBin.includes("/")
          ? fs.existsSync(chromiumBin)
          : true; // PATH lookup; spawn failure still fails /review closed
        const modelConfigured = providersFromEnv(env, {
          modelVar: "VISUAL_REVIEW_MODEL",
          fallbackModelVar: "FALLBACK_VISUAL_REVIEW_MODEL",
          defaultModel: "gpt-6.3-astra",
        }).length > 0;
        const tokenConfigured = Boolean(
          typeof env.VISUAL_REVIEW_TOKEN === "string" && env.VISUAL_REVIEW_TOKEN.trim());
        const ok = chromiumPresent && modelConfigured && tokenConfigured;
        return sendJson(res, ok ? 200 : 503, {
          ok,
          service: "siteatlas-visual-review",
          rubricVersion: VISUAL_RUBRIC_VERSION,
          chromiumPresent,
          modelConfigured,
          tokenConfigured,
          busy,
        });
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
        const requestDeadlineMs = Math.min(230000,
          Math.max(10000, Number(env.VISUAL_REVIEW_REQUEST_TIMEOUT_MS) || 210000));
        const requestStartedAt = Date.now();
        const remainingMs = () => requestDeadlineMs - (Date.now() - requestStartedAt);
        const bodyTimeoutMs = Math.min(60000,
          Math.max(5000, Number(env.VISUAL_REVIEW_BODY_TIMEOUT_MS) || 15000));
        const body = await withDeadline(readJsonBody(req), bodyTimeoutMs, "request body");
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
        const captureTimeoutMs = Math.min(180000,
          Math.max(1000, Number(env.VISUAL_REVIEW_CAPTURE_TIMEOUT_MS) || 75000));
        let captured;
        const captureAbort = new AbortController();
        const captureTimer = setTimeout(() => captureAbort.abort(),
          Math.min(captureTimeoutMs, Math.max(1000, remainingMs())));
        captureTimer.unref?.();
        try {
          captured = await withDeadline(
            capture(pagesHtml, assets, { signal: captureAbort.signal }),
            Math.min(captureTimeoutMs, Math.max(1000, remainingMs())),
            "screenshot capture");
        } catch (error) {
          captureAbort.abort();
          return sendJson(res, 502, { pass: false, message: `screenshot capture failed: ${error.message}` });
        } finally {
          clearTimeout(captureTimer);
        }
        // capture() returns {shots, motion}; tolerate a bare shots
        // array from injected test doubles, but then motion evidence
        // is absent and recorded as such — never invented.
        const shots = Array.isArray(captured) ? captured : captured?.shots;
        const motion = Array.isArray(captured) ? null : (captured?.motion ?? null);
        if (!Array.isArray(shots) || !shots.length) {
          return sendJson(res, 502, { pass: false, message: "screenshot capture produced no images" });
        }
        if (!Array.isArray(motion) || !motion.length) {
          return sendJson(res, 502, {
            pass: false,
            message: "hero motion evidence missing (fail closed)",
            rubricVersion: VISUAL_RUBRIC_VERSION,
            screenshots: shots.length,
          });
        }
        // Evidence completeness: all 5 pages x desktop+mobile full-page
        // plus both hero frames. A partial manifest must not pass on
        // the strength of the pages that happened to render.
        const manifest = new Set(shots.map((s) => `${s.route}|${s.viewport}|${s.kind || "full-page"}`));
        const expected = [];
        for (const page of PAGES) {
          const route = page === "home" ? "/" : `/${page}`;
          expected.push(`${route}|desktop|full-page`, `${route}|mobile|full-page`);
        }
        expected.push("/|desktop|hero-first-viewport", "/|mobile|hero-first-viewport");
        const missing = expected.filter((key) => !manifest.has(key));
        if (missing.length) {
          return sendJson(res, 502, {
            pass: false,
            message: `screenshot evidence incomplete, missing: ${missing.join(", ")} (fail closed)`,
            rubricVersion: VISUAL_RUBRIC_VERSION,
            screenshots: shots.length,
          });
        }
        const screenshotBytes = shots.reduce((sum, shot) => sum + (shot.dataUri?.length || 0), 0);
        if (screenshotBytes > 24 * 1024 * 1024) {
          return sendJson(res, 502, {
            pass: false,
            message: `screenshot evidence too large (${Math.round(screenshotBytes / 1048576)}MB base64); model submission would exceed service memory budget (fail closed)`,
            rubricVersion: VISUAL_RUBRIC_VERSION,
            screenshots: shots.length,
          });
        }
        if (remainingMs() <= 5000) {
          return sendJson(res, 502, {
            pass: false,
            message: "visual review request deadline exhausted before model verdict (fail closed)",
            rubricVersion: VISUAL_RUBRIC_VERSION,
            motion,
            screenshots: shots.length,
          });
        }
        const motionFailed = motion.filter((entry) => entry.pass === false);
        let verdict = null;
        try {
          verdict = parseVisualVerdict(await chat(shots, motion),
          { routes: [...new Set(shots.map((shot) => shot.route))] });
        } catch {
          verdict = null;
        }
        if (!verdict) {
          return sendJson(res, 502, {
            pass: false,
            message: "vision model verdict unavailable or unparsable (fail closed)",
            rubricVersion: VISUAL_RUBRIC_VERSION,
            motion,
            screenshots: shots.length,
          });
        }
        const pass = visualVerdictPassed(verdict) && !motionFailed.length;
        const scoreLine = Object.entries(verdict.scores)
          .map(([key, value]) => `${key} ${value}/10`).join(", ");
        const motionLine = motion.map((e) => `${e.viewport}=${e.state}`).join(", ");
        return sendJson(res, 200, {
          pass,
          message: `视觉评审 overall ${verdict.overall}/10 (${scoreLine}), deliverable=${verdict.deliverable}, hero-motion ${motionLine}${pass ? "" : "，未达发布阈值"}${motionFailed.length ? `；首屏动效证据未通过：${motionFailed.map((e) => e.message).join(" ")}` : ""}`,
          scores: verdict.scores,
          overall: verdict.overall,
          deliverable: verdict.deliverable,
          findings: [
            ...motionFailed.map((entry) => ({
              severity: "high",
              route: "/",
              message: `Hero motion (${entry.viewport}): ${entry.message}`,
            })),
            ...verdict.findings,
          ].slice(0, 12),
          screenshots: shots.length,
          shotManifest: shots.map(({ route, viewport, kind }) => ({ route, viewport, kind: kind || "full-page" })),
          motion,
          rubricVersion: VISUAL_RUBRIC_VERSION,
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
      event: "listening", service: "siteatlas-visual-review", host,
      port: server.address().port, rubricVersion: VISUAL_RUBRIC_VERSION,
    }));
  });
}
