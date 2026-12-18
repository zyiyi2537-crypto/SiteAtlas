// Component feedback loop MVP (P1, 2026-12-18).
//
// Every generation records which reviewed library components were used
// and what the visual / delivery review found, so the library improves
// from real builds instead of taste. Hard privacy rule: a feedback
// record NEVER carries customer private material — no company name,
// slug, org/project id, materials text, contact details or asset
// names. Findings are desensitized (deny-list terms + email / phone /
// URL / long-number redaction) before they are stored, and the build
// is referenced only by a truncated hash.
//
// Flow: recordBuildFeedback() -> usage stats + review queue items
// (quarantine candidates / improvement proposals) -> a human approves
// or rejects via decideFeedback() -> approved decisions are applied to
// the library metadata OVERLAY (separate from the reviewed catalog
// files, which stay immutable provenance). Generation reads the
// overlay: quarantined components are deprioritized (never hard-
// removed when they are the only reviewed option for a role).

import crypto from "node:crypto";

export const QUARANTINE_FINDING_THRESHOLD = 2; // builds with high findings
const MAX_BUILDS = 500;
const MAX_QUEUE = 200;

export function emptyFeedbackStore() {
  return { builds: [], queue: [], overlay: {} };
}

export function ensureFeedbackStore(store) {
  const s = store && typeof store === "object" ? store : emptyFeedbackStore();
  if (!Array.isArray(s.builds)) s.builds = [];
  if (!Array.isArray(s.queue)) s.queue = [];
  if (!s.overlay || typeof s.overlay !== "object" || Array.isArray(s.overlay)) s.overlay = {};
  return s;
}

const str = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Desensitize one finding message. `denyTerms` are customer-specific
// strings (company name, slug, product names, contact values…) that
// must never reach the feedback store.
export function desensitizeText(text, denyTerms = []) {
  let out = String(text ?? "");
  for (const term of denyTerms) {
    const t = String(term ?? "").trim();
    if (t.length >= 2) out = out.split(t).join("[已脱敏]");
  }
  out = out
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[邮箱已脱敏]")
    .replace(/https?:\/\/\S+/gi, "[链接已脱敏]")
    .replace(/(?:\+?\d[\d\s-]{6,}\d)/g, "[号码已脱敏]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return out;
}

function sanitizeFinding(finding, denyTerms, source) {
  if (typeof finding === "string") {
    const message = desensitizeText(finding, denyTerms);
    return message ? { source, severity: "medium", route: null, componentId: null, message } : null;
  }
  if (!finding || typeof finding !== "object") return null;
  const message = desensitizeText(finding.message || finding.detail || finding.note || "", denyTerms);
  if (!message) return null;
  const severity = ["high", "medium", "low"].includes(finding.severity) ? finding.severity : "medium";
  // Route is a page role only ("/", "/about.html"…); anything longer
  // could carry a slug, so it is dropped.
  const route = typeof finding.route === "string" && /^\/[a-z-]*(\.html)?$/.test(finding.route)
    ? finding.route : null;
  const componentId = typeof finding.componentId === "string"
    && /^[a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*$/.test(finding.componentId)
    ? finding.componentId : null;
  return { source, severity, route, componentId, message };
}

// Record one build. Input is deliberately narrow: component refs,
// gate states/scores and findings — never the project object itself,
// so customer material cannot leak in by accident.
export function recordBuildFeedback(store, input = {}) {
  const s = ensureFeedbackStore(store);
  const denyTerms = Array.isArray(input.denyTerms) ? input.denyTerms : [];
  const components = (Array.isArray(input.componentsUsed) ? input.componentsUsed : [])
    .map((c) => (typeof c === "string" ? { id: c } : c))
    .filter((c) => c && typeof c.id === "string" && c.id.includes("--"))
    .slice(0, 60)
    .map((c) => ({
      id: c.id.slice(0, 120),
      kind: str(c.kind, 60) || null,
      pages: (Array.isArray(c.pages) ? c.pages : []).filter((p) => typeof p === "string").slice(0, 8),
    }));
  const findings = [
    ...(Array.isArray(input.visualFindings) ? input.visualFindings : [])
      .map((f) => sanitizeFinding(f, denyTerms, "visual")),
    ...(Array.isArray(input.reviewFindings) ? input.reviewFindings : [])
      .map((f) => sanitizeFinding(f, denyTerms, "delivery_review")),
  ].filter(Boolean).slice(0, 24);

  const build = {
    // Truncated hash of the job id: correlatable by ops, not reversible
    // to a customer project from the feedback store alone.
    buildRef: crypto.createHash("sha256").update(String(input.jobId || crypto.randomUUID()))
      .digest("hex").slice(0, 16),
    at: input.at || new Date().toISOString(),
    libraryVersion: str(input.libraryVersion, 100) || null,
    style: str(input.style, 60) || null, // generic preset name, not customer data
    components,
    visual: {
      state: str(input.visualState, 40) || "unknown",
      overall: Number.isFinite(input.visualOverall) ? input.visualOverall : null,
      scores: input.visualScores && typeof input.visualScores === "object"
        ? Object.fromEntries(Object.entries(input.visualScores)
          .filter(([, v]) => Number.isFinite(v)).slice(0, 10)
          .map(([k, v]) => [String(k).slice(0, 40), v]))
        : null,
    },
    reviewState: str(input.reviewState, 40) || "unknown",
    qaPassed: input.qaPassed === true,
    findings,
  };
  s.builds.push(build);
  if (s.builds.length > MAX_BUILDS) s.builds.splice(0, s.builds.length - MAX_BUILDS);

  const queued = enqueueReviewItems(s, build);
  return { build, queued };
}

// Queue rules (deterministic, explainable):
// - a component named by a high-severity finding in >= threshold
//   distinct builds -> quarantine candidate (one open item per component)
// - any high-severity visual finding not attributed to a component ->
//   improvement proposal carrying the desensitized finding, so a human
//   can turn it into a library note / component fix.
function enqueueReviewItems(store, build) {
  const queued = [];
  const openFor = (type, componentId) => store.queue.some(
    (q) => q.status === "pending" && q.type === type && q.componentId === componentId,
  );
  const push = (item) => {
    store.queue.push(item);
    if (store.queue.length > MAX_QUEUE) {
      const idx = store.queue.findIndex((q) => q.status !== "pending");
      store.queue.splice(idx === -1 ? 0 : idx, 1);
    }
    queued.push(item);
  };
  const now = build.at;

  const highByComponent = new Map();
  for (const f of build.findings) {
    if (f.severity === "high" && f.componentId) {
      highByComponent.set(f.componentId, (highByComponent.get(f.componentId) || 0) + 1);
    }
  }
  for (const componentId of highByComponent.keys()) {
    const buildsWithHigh = store.builds.filter((b) => b.findings.some(
      (f) => f.severity === "high" && f.componentId === componentId,
    )).length;
    if (buildsWithHigh >= QUARANTINE_FINDING_THRESHOLD
      && !openFor("quarantine", componentId)
      && !store.overlay[componentId]?.quarantined) {
      push({
        id: `fbq_${crypto.randomBytes(8).toString("base64url")}`,
        type: "quarantine",
        componentId,
        status: "pending",
        reason: `该组件在 ${buildsWithHigh} 次构建中被高严重度评审发现点名，建议隔离（生成时降权）并复查。`,
        evidence: build.findings
          .filter((f) => f.componentId === componentId)
          .map((f) => f.message).slice(0, 3),
        createdAt: now,
        decidedAt: null, decidedBy: null, decisionNote: null,
      });
    }
  }

  const unattributedHigh = build.findings.filter((f) => f.severity === "high" && !f.componentId);
  if (unattributedHigh.length && build.components.length) {
    // Attribute to the build's component set as an improvement proposal
    // only when the same message recurs; a single sighting stays in the
    // build record (stats), it does not spam the review queue.
    for (const f of unattributedHigh) {
      const sightings = store.builds.filter(
        (b) => b.findings.some((x) => x.message === f.message),
      ).length;
      const dup = store.queue.some((q) => q.status === "pending"
        && q.type === "improvement" && q.evidence?.includes(f.message));
      if (sightings >= QUARANTINE_FINDING_THRESHOLD && !dup) {
        push({
          id: `fbq_${crypto.randomBytes(8).toString("base64url")}`,
          type: "improvement",
          componentId: null,
          componentsInBuild: build.components.map((c) => c.id),
          status: "pending",
          reason: `同一高严重度视觉问题在 ${sightings} 次构建中重复出现，建议沉淀为组件库改进（说明/参数/替代组件）。`,
          evidence: [f.message],
          createdAt: now,
          decidedAt: null, decidedBy: null, decisionNote: null,
        });
      }
    }
  }
  return queued;
}

// Human decision. Approving applies the improvement to the library
// metadata overlay:
// - quarantine approval -> overlay[component].quarantined = true
// - improvement approval -> overlay note attached to the named
//   component (or every component in the originating build when the
//   reviewer does not narrow it), plus optional quality flag.
// Rejecting records the decision and changes nothing.
export function decideFeedback(store, itemId, { approve, by, note, componentId, qualityFlag, at } = {}) {
  const s = ensureFeedbackStore(store);
  const item = s.queue.find((q) => q.id === itemId);
  if (!item) return { ok: false, error: "评审项不存在" };
  if (item.status !== "pending") return { ok: false, error: "该评审项已处理" };
  item.status = approve ? "approved" : "rejected";
  item.decidedAt = at || new Date().toISOString();
  item.decidedBy = str(by, 200) || null;
  item.decisionNote = str(note, 1000) || null;
  if (!approve) return { ok: true, item, applied: [] };

  const applied = [];
  const overlayFor = (id) => {
    if (!s.overlay[id]) s.overlay[id] = { notes: [], qualityFlags: [], quarantined: false, updatedAt: null };
    return s.overlay[id];
  };
  if (item.type === "quarantine" && item.componentId) {
    const entry = overlayFor(item.componentId);
    entry.quarantined = true;
    entry.updatedAt = item.decidedAt;
    if (item.decisionNote) entry.notes.push({ at: item.decidedAt, by: item.decidedBy, text: item.decisionNote });
    applied.push({ componentId: item.componentId, change: "quarantined" });
  } else {
    const targets = componentId ? [componentId]
      : item.componentId ? [item.componentId]
      : (item.componentsInBuild || []);
    const text = item.decisionNote || item.evidence?.[0] || item.reason;
    for (const target of targets.slice(0, 60)) {
      const entry = overlayFor(target);
      entry.notes.push({ at: item.decidedAt, by: item.decidedBy, text: str(text, 1000) });
      if (entry.notes.length > 20) entry.notes.splice(0, entry.notes.length - 20);
      const flag = str(qualityFlag, 60);
      if (flag && !entry.qualityFlags.includes(flag)) entry.qualityFlags.push(flag);
      entry.updatedAt = item.decidedAt;
      applied.push({ componentId: target, change: "note" });
    }
  }
  return { ok: true, item, applied };
}

// Lift a quarantine / clear overlay entry (ops undo path).
export function clearOverlay(store, componentId, { by, at } = {}) {
  const s = ensureFeedbackStore(store);
  if (!s.overlay[componentId]) return { ok: false, error: "该组件没有反馈覆盖记录" };
  delete s.overlay[componentId];
  return { ok: true, componentId, clearedBy: str(by, 200) || null, at: at || new Date().toISOString() };
}

// Per-component usage + finding stats for the review UI / reports.
export function componentQualitySummary(store) {
  const s = ensureFeedbackStore(store);
  const byId = new Map();
  for (const build of s.builds) {
    for (const c of build.components) {
      const row = byId.get(c.id) || {
        componentId: c.id, kind: c.kind, builds: 0, highFindings: 0,
        visualPassedBuilds: 0, visualFailedBuilds: 0, lastUsedAt: null,
      };
      row.builds += 1;
      row.lastUsedAt = build.at;
      if (build.visual.state === "passed") row.visualPassedBuilds += 1;
      if (build.visual.state === "failed") row.visualFailedBuilds += 1;
      byId.set(c.id, row);
    }
    for (const f of build.findings) {
      if (f.componentId && f.severity === "high" && byId.has(f.componentId)) {
        byId.get(f.componentId).highFindings += 1;
      }
    }
  }
  return [...byId.values()]
    .map((row) => ({
      ...row,
      quarantined: s.overlay[row.componentId]?.quarantined === true,
      notes: s.overlay[row.componentId]?.notes?.length || 0,
      qualityFlags: s.overlay[row.componentId]?.qualityFlags || [],
    }))
    .sort((a, b) => b.builds - a.builds || a.componentId.localeCompare(b.componentId));
}

// Generation-side consumption: score penalty per component from the
// overlay. Quarantined = strong deprioritization, never a hard ban
// (the picker must still succeed when it is the only reviewed option).
export function overlayScorePenalty(overlay, componentId) {
  const entry = overlay && typeof overlay === "object" ? overlay[componentId] : null;
  if (!entry) return 0;
  let penalty = 0;
  if (entry.quarantined) penalty += 1000;
  penalty += Math.min(30, (entry.qualityFlags?.length || 0) * 10);
  return penalty;
}
