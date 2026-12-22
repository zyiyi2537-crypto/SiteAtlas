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
//
// 2026-12-23 payload fix (burn10/visual-payload, external blind
// round 5): with complete materials the model still returned
// all-5 scores and one finding — "The screenshot images were not
// available to inspect" — while small images and 12x1MB noise PNGs
// were verifiably visible through the same relay. The suspect is
// the payload shape: 12 full-height PNGs (mobile ~292px wide but
// several thousand px tall) get dropped/downscaled model-side.
// Model-bound shots are now JPEG (q72) with capped output size
// (<=1024 wide, <=2400 tall, mobile width floor 240px), under a
// 6MiB base64 budget enforced by re-capturing at lower
// scale/quality tiers instead of failing. Motion frame-diff still
// uses internal PNG frames that never reach the model. A verdict
// that admits the images were unseen retries once on a reduced
// set, then fails closed as a review-infrastructure failure —
// default scores are never reported as a quality conclusion.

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
  visualVerdictImagesUnseen,
  visualTextImagesUnseen,
} from "../src/visual-review.js";
import { providersFromEnv, callWithFallback, ModelHttpError, modelEndpoint } from "../src/model-fallback.js";
import { assessHeroFrames, MOTION_PROBE_EXPRESSION } from "../src/hero-motion.js";
export { modelEndpoint };

const PAGES = ["home", "about", "products", "factory-quality", "contact"];
const MAX_BODY_BYTES = 20 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const VIEWPORTS = Object.freeze({
  desktop: { name: "desktop", width: 1440, height: 1000, scale: 0.5, mobile: false },
  mobile: { name: "mobile", width: 390, height: 844, scale: 0.75, mobile: true },
});

// Model-bound screenshot payload budget (burn10). Output caps keep
// every image inside dimensions vision models actually ingest;
// the mobile width floor keeps 390px layouts readable even when a
// very tall page would otherwise shrink to a sliver (height may
// then exceed the 2400 cap, bounded by the absolute ceiling).
// Total base64 budget is enforced by capture tiers: over budget
// re-captures at lower scale/quality instead of failing; only a
// payload still above the hard cap at the lowest tier (or from an
// injected capture) fails closed as a true anomaly.
export const MODEL_IMAGE_MAX_WIDTH = 1024;
export const MODEL_IMAGE_MAX_HEIGHT = 2400;
export const MODEL_IMAGE_MOBILE_MIN_WIDTH = 240;
export const MODEL_IMAGE_ABSOLUTE_MAX_HEIGHT = 4096;
export const MODEL_PAYLOAD_BUDGET_BYTES = 6 * 1024 * 1024;
export const MODEL_PAYLOAD_HARD_CAP_BYTES = 12 * 1024 * 1024;
const HERO_PAYLOAD_RESERVE_BYTES = 1024 * 1024;
export const CAPTURE_TIERS = Object.freeze([
  Object.freeze({ scaleMul: 1, quality: 72 }),
  Object.freeze({ scaleMul: 0.75, quality: 64 }),
  Object.freeze({ scaleMul: 0.55, quality: 56 }),
  Object.freeze({ scaleMul: 0.4, quality: 48 }),
]);

// Output scale relative to CSS pixels for one model-bound shot.
// Never upscales past 1:1 CSS; tier degradation multiplies down
// (and may go below the mobile floor — budget wins at that point).
export function modelImageOutputScale({ width, height, viewport = "desktop", tier = CAPTURE_TIERS[0] } = {}) {
  let scale = Math.min(1, MODEL_IMAGE_MAX_WIDTH / width, MODEL_IMAGE_MAX_HEIGHT / height);
  if (viewport === "mobile") {
    scale = Math.max(scale, Math.min(
      MODEL_IMAGE_MOBILE_MIN_WIDTH / width,
      MODEL_IMAGE_ABSOLUTE_MAX_HEIGHT / height,
    ));
  }
  return scale * tier.scaleMul;
}

// CDP Page.captureScreenshot params for a model-bound JPEG. Clip
// scale composes with the emulated deviceScaleFactor, so divide
// the desired CSS-relative output scale by it.
export function modelScreenshotParams({ width, height, viewport = "desktop", deviceScaleFactor = 1, tier = CAPTURE_TIERS[0] } = {}) {
  const outputScale = modelImageOutputScale({ width, height, viewport, tier });
  return {
    format: "jpeg",
    quality: tier.quality,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: outputScale / deviceScaleFactor },
    outputWidth: Math.max(1, Math.round(width * outputScale)),
    outputHeight: Math.max(1, Math.round(height * outputScale)),
    outputScale,
  };
}

export function shotsBase64Bytes(shots) {
  return (shots || []).reduce((sum, shot) => sum + (shot.dataUri?.length || 0), 0);
}

// Non-sensitive payload diagnostics: sizes and counts only, never
// image content or credentials.
export function payloadDiagnostics(shots, { tierIndex = null, retries = 0 } = {}) {
  const totalBase64Bytes = shotsBase64Bytes(shots);
  return {
    totalBase64Bytes,
    budgetBytes: MODEL_PAYLOAD_BUDGET_BYTES,
    overBudget: totalBase64Bytes > MODEL_PAYLOAD_BUDGET_BYTES,
    ...(tierIndex === null ? {} : { captureTier: tierIndex }),
    retries,
    shots: (shots || []).map((shot) => ({
      route: shot.route,
      viewport: shot.viewport,
      kind: shot.kind || "full-page",
      bytes: shot.bytes ?? null,
      base64Bytes: shot.dataUri?.length || 0,
      width: shot.width ?? null,
      height: shot.height ?? null,
      format: shot.format ?? null,
    })),
  };
}

// Capture full-page shots under the payload budget: if a tier's
// shots exceed the budget, re-capture at the next lower
// scale/quality tier rather than failing the review. Returns the
// lowest tier's shots even if still over (the handler's hard cap
// decides true anomalies); captureTier is injected for tests.
export async function captureWithPayloadBudget({
  captureTier,
  budgetBytes = MODEL_PAYLOAD_BUDGET_BYTES - HERO_PAYLOAD_RESERVE_BYTES,
  tiers = CAPTURE_TIERS,
} = {}) {
  for (let tierIndex = 0; tierIndex < tiers.length; tierIndex += 1) {
    const shots = await captureTier(tiers[tierIndex], tierIndex);
    const totalBase64Bytes = shotsBase64Bytes(shots);
    if (totalBase64Bytes <= budgetBytes || tierIndex === tiers.length - 1) {
      return { shots, tier: tiers[tierIndex], tierIndex, totalBase64Bytes, attempts: tierIndex + 1 };
    }
  }
  throw new Error("capture tiers exhausted"); // unreachable: loop always returns
}

// Reduced evidence set for the images-unseen retry: home first
// viewport + full page on both viewports, other pages desktop
// full-page only (8 of 12 images, no tall mobile pages but home).
export function reducedShotSet(shots) {
  return (shots || []).filter((shot) => {
    const kind = shot.kind || "full-page";
    if (kind === "hero-first-viewport") return true;
    if (shot.route === "/") return true;
    return shot.viewport === "desktop";
  });
}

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

// Actual pixel dimensions from the JPEG SOF segment, so
// diagnostics report measured size, not the requested size.
export function jpegDimensions(buffer) {
  if (!buffer || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    if (marker === 0xd9 || marker === 0xda) return null; // EOI / SOS before SOF
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > buffer.length) return null;
    // SOF0/1/2 carry dimensions; exclude DHT(C4)/JPG(C8)/DAC(CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 7) return null;
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

// One model-bound JPEG shot (full-page or hero first viewport).
// Motion frame-diff frames stay PNG via capturePng and never reach
// the model; only this compressed copy is sent. If Chromium's
// clip-scale/deviceScaleFactor composition yields dimensions off
// the requested output, re-capture once with a corrected clip
// scale so the caps hold on measured pixels, not assumptions.
export async function captureModelImage(cdp, { width, height, viewport, deviceScaleFactor, tier }) {
  const params = modelScreenshotParams({ width, height, viewport, deviceScaleFactor, tier });
  let clipScale = params.clip.scale;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const shot = await cdp.call("Page.captureScreenshot", {
      format: params.format,
      quality: params.quality,
      captureBeyondViewport: params.captureBeyondViewport,
      clip: { ...params.clip, scale: clipScale },
    });
    const jpeg = Buffer.from(shot.data || "", "base64");
    const dims = jpegDimensions(jpeg);
    if (jpeg.length < 256 || !dims) {
      throw new Error("screenshot is not a valid JPEG");
    }
    const offBy = Math.max(
      Math.abs(dims.width - params.outputWidth) / params.outputWidth,
      Math.abs(dims.height - params.outputHeight) / params.outputHeight,
    );
    if (offBy > 0.02 && attempt === 1) {
      throw new Error(
        `screenshot dimensions ${dims.width}x${dims.height} do not match requested ${params.outputWidth}x${params.outputHeight} after scale correction (fail closed)`);
    }
    if (offBy <= 0.02) {
      return {
        buffer: jpeg,
        bytes: jpeg.length,
        width: dims.width,
        height: dims.height,
        format: "jpeg",
        quality: params.quality,
        scale: params.outputScale,
      };
    }
    clipScale *= params.outputWidth / dims.width;
  }
  throw new Error("screenshot capture failed"); // unreachable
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
      const motion = [];
      const htmlPaths = {};
      for (const page of PAGES) {
        htmlPaths[page] = path.join(dir, `${page}.html`);
        await fsp.writeFile(htmlPaths[page], sandboxHtml(pagesHtml[page], assets), "utf8");
      }
      // Desktop AND mobile full-page for every page: mobile is a
      // scored rubric dimension, so every page needs the evidence.
      // Model-bound shots are capped JPEGs under a base64 budget;
      // over budget re-captures at a lower scale/quality tier.
      const captureFullPageTier = async (tier) => {
        const tierShots = [];
        for (const page of PAGES) {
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
            await navigateAndSettle(cdp, `file://${htmlPaths[page]}`, 250);
            const scrollHeight = await evaluate(cdp,
              "Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)");
            if (Number(scrollHeight) > 12000) {
              throw new Error(`${page}/${variant.name} page height ${Math.ceil(scrollHeight)}px exceeds 12000px capture limit; unreviewed tail must not pass (fail closed)`);
            }
            const contentHeight = Math.max(variant.height, Math.ceil(scrollHeight || variant.height));
            const image = await captureModelImage(cdp, {
              width: variant.width,
              height: contentHeight,
              viewport: variant.name,
              deviceScaleFactor: variant.scale,
              tier,
            });
            tierShots.push({
              route: page === "home" ? "/" : `/${page}`,
              viewport: variant.name,
              kind: "full-page",
              dataUri: `data:image/jpeg;base64,${image.buffer.toString("base64")}`,
              bytes: image.bytes,
              width: image.width,
              height: image.height,
              format: image.format,
              quality: image.quality,
              scale: image.scale,
            });
          }
        }
        return tierShots;
      };
      const heroShots = [];
      // Hero motion probe (home first viewport, desktop + mobile):
      // motion allowed, two frames ~1s apart, deterministic diff on
      // internal PNG frames. The labeled hero shot the model scores
      // is a capped JPEG captured after the PNG frames — same
      // motion-enabled first viewport a visitor sees, compressed
      // like every other model-bound image.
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
        // Model-bound hero JPEG after the PNG frames, so its
        // capture cannot perturb the A/B/C frame-diff timing.
        const heroImage = await captureModelImage(cdp, {
          width: variant.width,
          height: variant.height,
          viewport: variant.name,
          deviceScaleFactor: variant.scale,
          tier: CAPTURE_TIERS[0],
        });
        const declaredAfter = await evaluate(cdp, MOTION_PROBE_EXPRESSION);
        if (declaredAfter?.href !== declaredBefore?.href || blockedNavigations.length) {
          throw new Error("hero motion probe page attempted external navigation; frames untrusted (fail closed)");
        }
        if (declaredBefore?.reducedMotion) {
          throw new Error("hero motion probe still in reduced-motion mode; motion unverifiable (fail closed)");
        }
        const entry = assessHeroFrames({
          viewport: variant.name,
          declared: declaredBefore,
          region: declaredBefore?.region || null,
          frames: [frameA, frameB, frameC],
          viewportWidth: variant.width,
          viewportHeight: variant.height,
        });
        motion.push({ ...entry, videos: declaredAfter?.videos || [] });
        heroShots.push({
          route: "/",
          viewport: variant.name,
          kind: "hero-first-viewport",
          dataUri: `data:image/jpeg;base64,${heroImage.buffer.toString("base64")}`,
          bytes: heroImage.bytes,
          width: heroImage.width,
          height: heroImage.height,
          format: heroImage.format,
          quality: heroImage.quality,
          scale: heroImage.scale,
        });
      }
      // Full-page budget is exact, not estimated: hero bytes are
      // already known, so the tier degradation targets the real
      // remaining budget and the total stays within 6MiB unless
      // even the lowest tier cannot fit (handler hard cap then
      // decides). Hero shots stay at top quality — they are the
      // most-scored frames and small by construction.
      const budgeted = await captureWithPayloadBudget({
        captureTier: captureFullPageTier,
        budgetBytes: Math.max(0, MODEL_PAYLOAD_BUDGET_BYTES - shotsBase64Bytes(heroShots)),
      });
      const shots = [...budgeted.shots, ...heroShots];
      return {
        shots,
        motion,
        payload: payloadDiagnostics(shots, { tierIndex: budgeted.tierIndex }),
      };
    } finally {
      cdp.close();
    }
  } finally {
    if (signal) signal.removeEventListener("abort", onAbort);
    child.kill("SIGTERM");
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function callVisionModel(shots, env = process.env, fetchImpl = fetch, motion = null, { timeoutMs: timeoutOverrideMs = null } = {}) {
  const providers = providersFromEnv(env, {
    modelVar: "VISUAL_REVIEW_MODEL",
    fallbackModelVar: "FALLBACK_VISUAL_REVIEW_MODEL",
    defaultModel: "gpt-6.3-astra",
  });
  if (!providers.length) throw new Error("visual review model is not configured");
  // Default budget: body (<=15s) + capture (<=75s) + model (<=105s)
  // = 195s, inside the console gate's 240s timeout with margin for
  // upload, failover and response writing.
  // timeoutOverrideMs lets the images-unseen retry fit inside the
  // request deadline left after the first attempt.
  const timeoutMs = timeoutOverrideMs
    ? Math.min(300000, Math.max(5000, timeoutOverrideMs))
    : Math.min(300000, Math.max(10000, Number(env.VISUAL_REVIEW_MODEL_TIMEOUT_MS) || 105000));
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
  chat = (shots, motion, options) => callVisionModel(shots, env, fetch, motion, options),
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
        // Payload budget is enforced during capture by tier
        // degradation; the hard cap here only catches a payload
        // still enormous at the lowest tier (true anomaly).
        const captureTierIndex = Number.isInteger(captured?.payload?.captureTier)
          ? captured.payload.captureTier : null;
        let diagnostics = payloadDiagnostics(shots, { tierIndex: captureTierIndex, retries: 0 });
        console.log(JSON.stringify({
          event: "visual_review_payload",
          totalBase64Bytes: diagnostics.totalBase64Bytes,
          budgetBytes: diagnostics.budgetBytes,
          overBudget: diagnostics.overBudget,
          captureTier: captureTierIndex,
          shots: diagnostics.shots,
        }));
        if (diagnostics.totalBase64Bytes > MODEL_PAYLOAD_HARD_CAP_BYTES) {
          return sendJson(res, 502, {
            pass: false,
            message: `screenshot payload ${Math.round(diagnostics.totalBase64Bytes / 1048576)}MB base64 exceeds hard cap even after scale degradation (fail closed)`,
            rubricVersion: VISUAL_RUBRIC_VERSION,
            screenshots: shots.length,
            diagnostics,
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
        const reviewRoutes = [...new Set(shots.map((shot) => shot.route))];
        // Both attempts share the request deadline: neither may
        // run past the configured model budget or the time left.
        const modelBudgetMs = Math.min(300000,
          Math.max(10000, Number(env.VISUAL_REVIEW_MODEL_TIMEOUT_MS) || 105000));
        const attemptTimeoutMs = () => Math.max(5000,
          Math.min(modelBudgetMs, remainingMs() - 5000));
        let verdict = null;
        let firstText = null;
        try {
          firstText = await chat(shots, motion, { timeoutMs: attemptTimeoutMs() });
          verdict = parseVisualVerdict(firstText, { routes: reviewRoutes });
        } catch {
          verdict = null;
        }
        // Images-unseen sanity: the model admitted it could not
        // inspect the screenshots (parsed verdict, or raw text
        // that never became JSON), or returned a default uniform
        // scorecard. Retry once on the reduced set within the
        // remaining deadline; still unseen is an infrastructure
        // failure, never a quality conclusion from default scores.
        // The reduced set can produce quality findings, but it
        // cannot PASS the gate: four mobile pages were not judged,
        // and a partial manifest must not publish (evidence
        // completeness, same rule as the capture manifest check).
        let retries = 0;
        let reducedEvidence = false;
        let submittedShots = shots;
        const firstUnseen = verdict
          ? visualVerdictImagesUnseen(verdict)
          : visualTextImagesUnseen(firstText);
        if (!verdict && !firstUnseen) {
          return sendJson(res, 502, {
            pass: false,
            message: "vision model verdict unavailable or unparsable (fail closed)",
            rubricVersion: VISUAL_RUBRIC_VERSION,
            motion,
            screenshots: shots.length,
            diagnostics,
          });
        }
        if (firstUnseen) {
          const retryShots = reducedShotSet(shots);
          let retryVerdict = null;
          let retryOutcome = "not_attempted_deadline";
          if (remainingMs() > 20000 && retryShots.length && retryShots.length < shots.length) {
            retries = 1;
            try {
              const retryText = await chat(retryShots, motion, { timeoutMs: attemptTimeoutMs() });
              retryVerdict = parseVisualVerdict(retryText, { routes: reviewRoutes });
              retryOutcome = !retryVerdict
                ? (visualTextImagesUnseen(retryText) ? "still_unseen" : "unparsable")
                : (visualVerdictImagesUnseen(retryVerdict) ? "still_unseen" : "usable");
            } catch {
              retryVerdict = null;
              retryOutcome = "call_failed";
            }
          }
          diagnostics = {
            ...payloadDiagnostics(shots, { tierIndex: captureTierIndex, retries }),
            retryShots: retryShots.length,
            retryBase64Bytes: shotsBase64Bytes(retryShots),
            retryOutcome,
          };
          console.log(JSON.stringify({
            event: "visual_review_images_unseen",
            retries,
            retryShots: retryShots.length,
            retryBase64Bytes: diagnostics.retryBase64Bytes,
            retryOutcome,
          }));
          if (!retryVerdict || visualVerdictImagesUnseen(retryVerdict)) {
            const outcomeText = {
              not_attempted_deadline: "剩余时限不足，未能重试",
              still_unseen: "精简集重试后仍不可见",
              unparsable: "精简集重试回复无法解析",
              call_failed: "精简集重试调用失败",
            }[retryOutcome];
            return sendJson(res, 502, {
              pass: false,
              message: `视觉评审基础设施问题：模型未能查看截图图片（${outcomeText}），本次不作质量结论（fail closed）`,
              findings: [{
                severity: "high",
                route: "/",
                message: `Visual review infrastructure failure (${retryOutcome}): model could not inspect the screenshot images; no quality verdict was produced.`,
              }],
              rubricVersion: VISUAL_RUBRIC_VERSION,
              motion,
              screenshots: shots.length,
              diagnostics,
            });
          }
          verdict = retryVerdict;
          reducedEvidence = true;
          submittedShots = retryShots;
        }
        const verdictPassed = visualVerdictPassed(verdict) && !motionFailed.length;
        const pass = verdictPassed && !reducedEvidence;
        const scoreLine = Object.entries(verdict.scores)
          .map(([key, value]) => `${key} ${value}/10`).join(", ");
        const motionLine = motion.map((e) => `${e.viewport}=${e.state}`).join(", ");
        return sendJson(res, 200, {
          pass,
          message: `视觉评审 overall ${verdict.overall}/10 (${scoreLine}), deliverable=${verdict.deliverable}, hero-motion ${motionLine}${pass ? "" : "，未达发布阈值"}${motionFailed.length ? `；首屏动效证据未通过：${motionFailed.map((e) => e.message).join(" ")}` : ""}${reducedEvidence ? (verdictPassed ? "（首轮图片不可见，精简集重试达标但证据不完整，不放行；需完整集复评）" : "（首轮图片不可见，精简集重试评审）") : ""}`,
          scores: verdict.scores,
          overall: verdict.overall,
          deliverable: verdict.deliverable,
          findings: [
            ...(reducedEvidence && verdictPassed ? [{
              severity: "high",
              route: "/",
              message: "Reduced-evidence retry (8 of 12 screenshots) scored above threshold, but four mobile pages were not judged; publish requires a full-set review.",
            }] : []),
            ...motionFailed.map((entry) => ({
              severity: "high",
              route: "/",
              message: `Hero motion (${entry.viewport}): ${entry.message}`,
            })),
            ...verdict.findings,
          ].slice(0, 12),
          screenshots: shots.length,
          shotManifest: shots.map(({ route, viewport, kind }) => ({ route, viewport, kind: kind || "full-page" })),
          submittedShotManifest: submittedShots.map(({ route, viewport, kind }) => ({ route, viewport, kind: kind || "full-page" })),
          motion,
          rubricVersion: VISUAL_RUBRIC_VERSION,
          diagnostics: { ...diagnostics, retries, reducedEvidence },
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
