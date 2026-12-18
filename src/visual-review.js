// Screenshot-based visual acceptance gate (2026-12-16 quality
// upgrade). The structural QA profile passed a Lanfeng site the
// customer judged undeliverable: no check ever looked at the render.
// This module defines the rubric, the reviewer prompt, strict parsing
// of the model verdict, and the pass threshold. The model call itself
// is injected (chat function), so the gate is unit-testable and the
// server wires it only when a vision model is configured; when wired,
// a below-threshold verdict fails the visual check and its findings
// ride the QA report into the repair loop. It only ever ADDS a gate:
// structural visual checks still run first and are never weakened.

export const VISUAL_RUBRIC = Object.freeze([
  { id: "trust", label: "Buyer trust: would a B2B buyer believe this is a real supplier?" },
  { id: "hierarchy", label: "Visual hierarchy: hero, section rhythm, typography scale" },
  { id: "whitespace", label: "Spacing and whitespace discipline" },
  { id: "repetition", label: "No repeated copy or identical page structure (10 = fully differentiated)" },
  { id: "placeholder", label: "Missing-photo/spec states look designed and honest, never broken or fake" },
  { id: "form", label: "Inquiry form UX: alignment, consent checkbox, labels, CTA clarity" },
]);

export const VISUAL_PASS = Object.freeze({ overall: 7, trust: 6, dimensionFloor: 5 });

export function visualReviewPrompt({ routes = [] } = {}) {
  return [
    "You are an independent design reviewer for B2B supplier websites. The screenshots show every page of a generated customer site (desktop and mobile).",
    `Pages: ${routes.join(", ") || "see screenshots"}.`,
    "Score each dimension 0-10 (integers):",
    ...VISUAL_RUBRIC.map((item) => `- ${item.id}: ${item.label}`),
    "Judge only what is visible. Product imagery is acceptable as a designed 'photo to be supplied' state OR as AI-generated imagery carrying a clearly visible '虚拟产品仅供浏览' (virtual product, for browsing only) label on the image; unlabeled invented-looking imagery or broken placeholders score low. Repeated sentences across pages/sections score repetition low.",
    "Shared site chrome (header navigation, footer) repeating on every page is normal website structure, not a repetition defect; repetition scores page-body copy and structure.",
    "Context: this generator may only publish facts the customer supplied. 'Pending' labels are the honest state for material not yet supplied (history, factory details, extra specs) — the site must never invent them. Judge how well pending states are presented and whether the page still serves the buyer with the facts available; do not score down merely because a pending fact is absent, and never suggest inventing credentials, history, or specifications. Trust is judged on presentation coherence: consistent branding, clear product information, honest gaps, working inquiry path.",
    "Reply with ONLY a JSON object, no markdown fences:",
    '{"scores":{"trust":0,"hierarchy":0,"whitespace":0,"repetition":0,"placeholder":0,"form":0},"overall":0,"deliverable":false,"findings":[{"severity":"high|medium|low","route":"/","message":"specific visible defect, max 500 chars"}]}',
    "deliverable=true only if this could ship to a paying SMB customer as their basic official site. At most 12 findings, each naming the route where the defect is visible.",
  ].join("\n");
}

export function parseVisualVerdict(text) {
  const raw = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const scores = {};
  for (const { id } of VISUAL_RUBRIC) {
    const value = parsed.scores?.[id];
    if (!Number.isFinite(value) || value < 0 || value > 10) return null;
    scores[id] = Math.round(value * 10) / 10;
  }
  if (!Number.isFinite(parsed.overall) || parsed.overall < 0 || parsed.overall > 10) return null;
  const findings = [];
  for (const finding of Array.isArray(parsed.findings) ? parsed.findings.slice(0, 12) : []) {
    if (!finding || typeof finding.message !== "string" || !finding.message.trim()) continue;
    findings.push({
      severity: ["high", "medium", "low"].includes(finding.severity) ? finding.severity : "medium",
      route: typeof finding.route === "string" && finding.route.startsWith("/") ? finding.route.slice(0, 80) : null,
      message: finding.message.trim().slice(0, 500),
    });
  }
  return { scores, overall: Math.round(parsed.overall * 10) / 10, deliverable: parsed.deliverable === true, findings };
}

export function visualVerdictPassed(verdict) {
  if (!verdict) return false;
  return verdict.deliverable
    && verdict.overall >= VISUAL_PASS.overall
    && verdict.scores.trust >= VISUAL_PASS.trust
    && VISUAL_RUBRIC.every(({ id }) => verdict.scores[id] >= VISUAL_PASS.dimensionFloor);
}

// Build a QA checker for QualityAdapter's checkers seam. `chat` is an
// injected async function ({prompt, images}) => text, where images are
// {route, viewport, dataUri}. Screenshots come from QA observations;
// a verdict that cannot be obtained or parsed FAILS closed.
export function createVisualReviewChecker({ chat, readScreenshot } = {}) {
  if (typeof chat !== "function" || typeof readScreenshot !== "function") {
    throw new Error("visual review checker requires chat and readScreenshot functions");
  }
  return async ({ observations = [], routes = [] } = {}) => {
    const shots = observations.filter((item) => item.screenshot);
    if (!shots.length) return { passed: false, details: "visual-review: no screenshots captured", findings: [{ severity: "high", route: null, message: "QA captured no screenshots; visual acceptance cannot pass." }] };
    const images = [];
    for (const shot of shots) {
      const dataUri = await readScreenshot(shot.screenshot);
      if (dataUri) images.push({ route: shot.route, viewport: shot.viewport, dataUri });
    }
    if (!images.length) return { passed: false, details: "visual-review: screenshots unreadable", findings: [{ severity: "high", route: null, message: "QA screenshots could not be read for visual review." }] };
    let verdict = null;
    try {
      verdict = parseVisualVerdict(await chat({ prompt: visualReviewPrompt({ routes }), images }));
    } catch { verdict = null; }
    if (!verdict) {
      return { passed: false, details: "visual-review: model verdict unavailable or unparsable (fail closed)", findings: [{ severity: "high", route: null, message: "Screenshot visual review produced no valid verdict; acceptance fails closed." }] };
    }
    const passed = visualVerdictPassed(verdict);
    const scoreLine = VISUAL_RUBRIC.map(({ id }) => `${id} ${verdict.scores[id]}/10`).join(", ");
    return {
      passed,
      details: `visual-review: overall ${verdict.overall}/10 (${scoreLine}), deliverable=${verdict.deliverable}${passed ? "" : ` — below threshold overall>=${VISUAL_PASS.overall}, trust>=${VISUAL_PASS.trust}, every dimension>=${VISUAL_PASS.dimensionFloor}`}`,
      scores: verdict.scores,
      overall: verdict.overall,
      findings: verdict.findings,
    };
  };
}
