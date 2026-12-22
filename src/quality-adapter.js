import crypto from "node:crypto";

import { PolicyError } from "./core.js";

const PROFILES = Object.freeze({
  // The website profile carries the visual gate (LANFENG pilot review
  // #2): structural checks alone passed an unstyled, chrome-less
  // render. Industrial/saas profiles are unchanged.
  website: ["links", "locale", "responsive", "form", "seo", "visual"],
  industrial: ["links", "locale", "responsive", "product-fields", "form", "seo"],
  saas: ["links", "locale", "responsive", "pricing-evidence", "form", "seo"],
});

export class QualityAdapter {
  constructor({ preview, checkers = {} } = {}) {
    if (!preview || typeof preview.inspect !== "function") throw new PolicyError("QA preview adapter is required", "CONFIG_REQUIRED");
    this.preview = preview;
    this.checkers = new Map(Object.entries(checkers));
  }

  async run({ candidateId, candidateHash, qaPreviewId, routes = ["/"], locales = ["en"], viewports = [{ width: 1280, height: 800 }, { width: 390, height: 844 }], checkProfile = "website", testMode = "read-only" } = {}) {
    if (!candidateId || !candidateHash || !qaPreviewId) throw new PolicyError("candidate_id, candidate_hash and qa_preview_id are required", "INVALID_INPUT");
    if (testMode !== "read-only" && testMode !== "sandbox-write") throw new PolicyError("Unsupported QA test mode", "POLICY_DENIED");
    const checks = PROFILES[checkProfile];
    if (!checks) throw new PolicyError(`Unknown QA profile: ${checkProfile}`, "INVALID_INPUT");
    const observations = await this.preview.inspect({ qaPreviewId, candidateHash, routes, locales, viewports, checks, testMode });
    const results = [];
    for (const check of checks) {
      const checker = this.checkers.get(check);
      const structural = observations?.checks?.[check];
      // An injected checker (e.g. screenshot visual review) ADDS to
      // the structural check; it never replaces or weakens it. Both
      // must pass, and findings/scores ride the report (hash-bound)
      // into the repair loop.
      let result = structural;
      if (checker) {
        // Per-run evidence from this candidate's inspect(): hero motion
        // entries + labeled hero shots ride to the checker here, not
        // via a checker constructed once at server start (which cannot
        // know a future candidate's motion and previously supplied
        // none, failing every configured visual review closed).
        // A throwing checker is a failed check, not a crashed QA run.
        let judged = null;
        try {
          judged = await checker({
            observations: observations?.observations || [],
            routes, locales, viewports,
            motion: observations?.motion ?? null,
            heroShots: observations?.heroShots || [],
          });
        } catch {
          judged = { passed: false, details: "checker failed (fail closed)", findings: [{ severity: "high", route: null, message: "Injected QA checker threw; acceptance fails closed." }] };
        }
        if (!judged || typeof judged.passed !== "boolean") {
          result = { passed: false, details: "check produced no signed result" };
        } else if (structural && typeof structural.passed === "boolean") {
          result = {
            passed: Boolean(structural.passed && judged.passed),
            details: [structural.details, judged.details].filter(Boolean).join(" | "),
            ...(judged.scores ? { scores: judged.scores } : {}),
            ...(Number.isFinite(judged.overall) ? { overall: judged.overall } : {}),
            ...(Array.isArray(judged.findings) ? { findings: judged.findings } : {}),
            ...(Array.isArray(judged.motion) ? { motion: judged.motion } : {}),
            ...(judged.rubricVersion ? { rubricVersion: judged.rubricVersion } : {}),
            ...(Array.isArray(judged.screenshots) ? { screenshots: judged.screenshots } : {}),
          };
        } else {
          result = judged;
        }
      }
      if (!result || typeof result.passed !== "boolean") {
        results.push({ check, passed: false, details: "check produced no signed result" });
        continue;
      }
      results.push({
        check,
        passed: Boolean(result.passed),
        details: result.details || "",
        ...(result.scores ? { scores: result.scores } : {}),
        ...(Number.isFinite(result.overall) ? { overall: result.overall } : {}),
        ...(Array.isArray(result.findings) && result.findings.length ? { findings: result.findings } : {}),
        // Motion evidence + rubric version are part of the signed
        // report (reportHash covers results), so a pass cannot later
        // be detached from the frames that justified it.
        ...(Array.isArray(result.motion) ? { motion: result.motion } : {}),
        ...(result.rubricVersion ? { rubricVersion: result.rubricVersion } : {}),
        ...(Array.isArray(result.screenshots) ? { screenshots: result.screenshots } : {}),
      });
    }
    const passed = results.every((result) => result.passed);
    const reportHash = crypto.createHash("sha256").update(JSON.stringify({ candidateId, candidateHash, qaPreviewId, results })).digest("hex");
    return { candidateId, candidateHash, qaPreviewId, results, passed, reportHash, deliveryPreviewMoved: false, testMode };
  }
}
