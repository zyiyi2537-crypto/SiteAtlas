// Shared hero-motion evidence producer (2026-12-22, burn2/qa-motion).
//
// Round 1 made desktop+mobile motion evidence a hard requirement of
// createVisualReviewChecker, but only the visual-review service
// produced it; the env-gated QA path (QualityAdapter +
// PlaywrightPreviewAdapter) supplied none, so a configured checker
// there always failed closed. This module is the one implementation
// both paths share: the in-page declared-motion probe and the
// frame-pair assessment (region padding/scaling, periodic-animation
// pairs, fail-closed shapes). Capture mechanics stay with each host
// (CDP in the service, Playwright in QA); evidence semantics do not
// fork.

import crypto from "node:crypto";

import { assessMotion, frameDifference } from "./frame-diff.js";

export const MOTION_VIEWPORT_CLASSES = Object.freeze(["desktop", "mobile"]);

// Canonical probe viewports, used when the caller's QA viewports do
// not cover a class: the rubric requires desktop AND mobile evidence
// regardless of which viewports structural QA happened to request.
export const CANONICAL_MOTION_VIEWPORTS = Object.freeze({
  desktop: Object.freeze({ width: 1280, height: 800 }),
  mobile: Object.freeze({ width: 390, height: 844 }),
});

export function viewportClassForWidth(width) {
  return Number(width) <= 600 ? "mobile" : "desktop";
}

// Probe viewports are canonical, not caller-derived: evidence must be
// comparable across runs/candidates (and with the visual-review
// service classes), and a caller asking only for e.g. 1440px or only
// mobile must still yield desktop+mobile evidence at known sizes.
// Caller viewports still control the ordinary screenshot set.
export function selectMotionViewports() {
  return {
    desktop: { ...CANONICAL_MOTION_VIEWPORTS.desktop },
    mobile: { ...CANONICAL_MOTION_VIEWPORTS.mobile },
  };
}

// What motion does the first viewport declare? Counted in-page so a
// hero below the fold or a footer marquee does not force the gate.
// Self-contained (no closures) so hosts can serialize it into the
// page: Playwright page.evaluate(probeDeclaredMotion), CDP via
// MOTION_PROBE_EXPRESSION.
export function probeDeclaredMotion() {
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
  } catch { /* getAnimations unavailable: video/canvas counts still apply */ }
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
  } catch { /* as above */ }
  const region = rects.length ? {
    x: Math.min(...rects.map((r) => r.x)),
    y: Math.min(...rects.map((r) => r.y)),
    width: Math.max(...rects.map((r) => r.x + r.width)) - Math.min(...rects.map((r) => r.x)),
    height: Math.max(...rects.map((r) => r.y + r.height)) - Math.min(...rects.map((r) => r.y)),
  } : null;
  // Headless autoplay: nudge muted hero videos to play so a video that
  // would move for a visitor is not judged frozen by policy alone.
  document.querySelectorAll("video").forEach((v) => {
    try { v.muted = true; const p = v.play(); if (p) p.catch(() => {}); } catch { /* assessed from frames */ }
  });
  // Shadow hero-scope telemetry (design: docs/hero-motion-scoping.md):
  // recorded for migration comparison, NOT yet enforced — the gate
  // still uses first-viewport declarations above. Scoped counts show
  // whether declared motion actually lives in the hero or merely in
  // the first viewport (header/widget), which is the known false-pass
  // surface of the current union-region policy.
  const scopeEl = document.querySelector("[data-hero], .sp-hero")
    || document.querySelector("main section, main > div, section");
  const inScope = (el) => Boolean(scopeEl) && (el === scopeEl || scopeEl.contains(el));
  const scopedCount = (selector) => [...document.querySelectorAll(selector)]
    .filter((el) => inScope(el) && displayed(el) && el.getBoundingClientRect().top < vh).length;
  let scopedCssAnimations = 0;
  try {
    scopedCssAnimations = document.getAnimations().filter((a) =>
      a.playState === "running" && a.effect?.target && inScope(a.effect.target)
      && inFirstViewport(a.effect.target)).length;
  } catch { /* telemetry only */ }
  return {
    scope: {
      kind: document.querySelector("[data-hero]") ? "data-hero"
        : document.querySelector(".sp-hero") ? "sp-hero"
        : scopeEl ? "first-section" : "none",
      declared: {
        video: scopedCount("video"),
        canvas: scopedCount("canvas"),
        dataMotion: scopedCount("[data-motion]"),
        cssAnimations: scopedCssAnimations,
      },
    },
    video: count("video"),
    canvas: count("canvas"),
    dataMotion: count("[data-motion]"),
    cssAnimations,
    videos: [...document.querySelectorAll("video")]
      .filter((el) => displayed(el) && el.getBoundingClientRect().top < vh)
      .map((v) => ({ paused: v.paused, readyState: v.readyState, currentTime: v.currentTime })),
    region,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    href: location.href,
  };
}

export const MOTION_PROBE_EXPRESSION = `(${probeDeclaredMotion.toString()})()`;

export function declaredCounts(probe) {
  return {
    video: probe?.video || 0,
    canvas: probe?.canvas || 0,
    dataMotion: probe?.dataMotion || 0,
    cssAnimations: probe?.cssAnimations || 0,
  };
}

// Assess captured hero frames into one evidence entry. frames are PNG
// buffers in capture order (hosts capture three: A, +45% gap, +100%
// gap — a periodic animation sampled exactly one period apart looks
// frozen in a two-frame diff; passing on either pair keeps subtle
// motion detectable, both pairs still to fail). Never throws: any
// decode/region failure is an unverified entry that fails closed,
// because a probe that cannot measure must not read as static.
export function assessHeroFrames({ viewport, declared = null, region = null, frames = [], viewportWidth, viewportHeight } = {}) {
  // A malformed/absent declaration probe is unverified, never static:
  // "could not measure" must not read as "no motion declared". The
  // legitimate static case is a valid probe with all counts zero.
  const countKeys = ["video", "canvas", "cssAnimations", "dataMotion"];
  const declaredValid = declared && typeof declared === "object"
    && countKeys.every((key) => Number.isInteger(declared[key]) && declared[key] >= 0);
  if (!declaredValid) {
    return {
      ...unverifiedMotion(viewport, "Hero motion declaration probe missing or malformed; fail closed."),
      viewportSize: viewportWidth && viewportHeight ? { width: viewportWidth, height: viewportHeight } : null,
      frameHashes: (Array.isArray(frames) ? frames : [])
        .map((frame) => crypto.createHash("sha256").update(frame).digest("hex")),
    };
  }
  const counts = declaredCounts(declared);
  const declaredCount = Object.values(counts).reduce((a, b) => a + b, 0);
  let diff = null;
  let diffError = null;
  try {
    if (!Array.isArray(frames) || frames.length < 2) throw new Error("hero frames missing");
    // Declared motion with no visible region (zero-size, opacity 0,
    // off-viewport) is invisible motion: diff stays null and
    // assessMotion fails it closed.
    const cssRegion = declaredCount && region ? region : null;
    if (!(declaredCount && !cssRegion)) {
      // Scale CSS region to PNG pixels (deviceScaleFactor may be < 1).
      const pngWidth = frames[0].readUInt32BE(16);
      const scaleFactor = viewportWidth ? pngWidth / viewportWidth : 1;
      // Pad the region: an animated element's trajectory leaves its
      // probe-time rect (and can exit a 390px viewport).
      const padX = Math.max(40, (viewportWidth || pngWidth) * 0.1);
      const padY = Math.max(40, (viewportHeight || 800) * 0.05);
      // A sliver region (animated element mostly off-viewport at probe
      // time) cannot carry the evidence; fall back to the whole first
      // viewport for that case.
      const regionUsable = cssRegion && viewportWidth && viewportHeight
        && (cssRegion.width * cssRegion.height) >= viewportWidth * viewportHeight * 0.02;
      const scaled = regionUsable ? {
        x: (cssRegion.x - padX) * scaleFactor,
        y: (cssRegion.y - padY) * scaleFactor,
        width: (cssRegion.width + padX * 2) * scaleFactor,
        height: (cssRegion.height + padY * 2) * scaleFactor,
      } : null;
      // All pairs (A-B, A-C, B-C): motion visible only in the last
      // interval must not be discarded.
      const pairs = [];
      for (let i = 0; i < frames.length; i += 1) {
        for (let j = i + 1; j < frames.length; j += 1) {
          pairs.push(frameDifference(frames[i], frames[j], { region: scaled }));
        }
      }
      diff = pairs.reduce((best, pair) => (pair.changedRatio > best.changedRatio ? pair : best));
      diff.pairs = pairs.map((pair) => ({
        changedRatio: pair.changedRatio, changedPixels: pair.changedPixels,
      }));
    }
  } catch (error) {
    diff = null;
    diffError = error.message;
  }
  // A capture/decode failure is unverified even when nothing declared
  // motion: without frames we cannot know the hero was static, and
  // not_applicable must be an observed result, not a default.
  const assessed = diffError
    ? {
      state: "unverified", required: true, pass: false, declared: counts,
      message: `首屏帧证据不可用（${diffError}），fail closed。`,
    }
    : assessMotion({ declared: counts, diff });
  return {
    viewport,
    viewportSize: viewportWidth && viewportHeight ? { width: viewportWidth, height: viewportHeight } : null,
    // Frame hashes bind the report to the exact pixels assessed;
    // frame A is also the hero shot shown to the model.
    frameHashes: (Array.isArray(frames) ? frames : [])
      .map((frame) => crypto.createHash("sha256").update(frame).digest("hex")),
    ...(declared.scope ? { scope: declared.scope } : {}),
    ...assessed,
    ...(diff?.pairs ? { pairs: diff.pairs } : {}),
    ...(diffError ? { diffError } : {}),
  };
}

// Explicit fail-closed entry for a probe that could not run at all
// (navigation failure, no home route, reduced-motion stuck on).
// Absence of evidence is what round 1 banned; this is evidence of
// absence, and it does not pass.
export function unverifiedMotion(viewport, message) {
  return {
    viewport,
    state: "unverified",
    required: true,
    pass: false,
    declared: { video: 0, canvas: 0, dataMotion: 0, cssAnimations: 0 },
    message,
  };
}

export function motionEvidenceComplete(motion) {
  const entries = Array.isArray(motion) ? motion : [];
  const viewports = new Set(entries.map((entry) => entry?.viewport));
  return MOTION_VIEWPORT_CLASSES.every((v) => viewports.has(v))
    && entries.every((entry) => entry && typeof entry.pass === "boolean");
}
