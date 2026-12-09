import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { PolicyError } from "./core.js";
import { SqliteState } from "./sqlite-state.js";

const id = (prefix) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");

export class EvidenceStore {
  constructor() {
    this.sources = new Map();
    this.claims = new Map();
    this.records = new Map();
  }

  registerSource({ projectId, sourceId = id("source"), kind, name, content, version = "1", collectionId = null, locator = null } = {}) {
    if (!projectId || !kind || !name || typeof content !== "string") throw new PolicyError("Evidence source requires project, kind, name and content", "INVALID_INPUT");
    const source = Object.freeze({ id: sourceId, projectId, kind, name, version, collectionId, locator, contentHash: digest(content), status: "active", createdAt: new Date().toISOString() });
    for (const previous of this.sources.values()) {
      if (previous.projectId === projectId && previous.name === name && previous.status === "active" && previous.contentHash !== source.contentHash) {
        this.sources.set(previous.id, Object.freeze({ ...previous, status: "superseded", supersededBy: source.id }));
        for (const record of this.records.values()) if (record.sourceId === previous.id && record.status === "active") this.records.set(record.id, Object.freeze({ ...record, status: "expired", expiredAt: new Date().toISOString() }));
      }
    }
    this.sources.set(source.id, source);
    return source;
  }

  addRecord({ sourceId, locator, quote, sourceType = "client", allowedClaims = [], confidence = "confirmed" } = {}) {
    const source = this.sources.get(sourceId);
    if (!source || source.status !== "active") throw new PolicyError("Evidence source is missing or superseded", "SOURCE_EXPIRED");
    if (!locator || !quote?.trim()) throw new PolicyError("Evidence record requires locator and quote", "INVALID_INPUT");
    const record = Object.freeze({ id: id("evidence"), sourceId, sourceVersion: source.version, sourceHash: source.contentHash, locator, quote: quote.trim(), sourceType, allowedClaims, confidence, status: "active", createdAt: new Date().toISOString() });
    this.records.set(record.id, record);
    return record;
  }

  createClaim({ projectId, statement, evidenceIds = [], status = "proposed" } = {}) {
    if (!projectId || !statement?.trim()) throw new PolicyError("Claim requires a project and statement", "INVALID_INPUT");
    const records = evidenceIds.map((evidenceId) => this.records.get(evidenceId));
    if (records.some((record) => !record || record.status !== "active")) throw new PolicyError("Claim references expired or missing evidence", "SOURCE_EXPIRED");
    const claim = Object.freeze({ id: id("claim"), projectId, statement: statement.trim(), evidenceIds, status: evidenceIds.length ? status : "unsupported", createdAt: new Date().toISOString() });
    this.claims.set(claim.id, claim);
    return claim;
  }

  invalidateExpiredClaims() {
    let count = 0;
    for (const claim of this.claims.values()) {
      if (claim.status !== "unsupported" && claim.evidenceIds.some((evidenceId) => this.records.get(evidenceId)?.status !== "active")) {
        this.claims.set(claim.id, Object.freeze({ ...claim, status: "needs_reconfirmation", invalidatedAt: new Date().toISOString() }));
        count += 1;
      }
    }
    return count;
  }

  snapshot(projectId) {
    return Object.freeze({
      projectId,
      sources: [...this.sources.values()].filter((source) => source.projectId === projectId),
      records: [...this.records.values()].filter((record) => this.sources.get(record.sourceId)?.projectId === projectId),
      claims: [...this.claims.values()].filter((claim) => claim.projectId === projectId),
    });
  }
}

// Brief amendments for the independent reviewer (LANFENG pilot,
// visual-fix leg): the reviewer was briefed with the run's frozen
// input snapshot only, so customer decisions recorded through the
// evidence channel AFTER the brief was frozen — locale scope, the
// inquiry field set, the absence of further factory material — were
// invisible to it. It re-asked already-answered questions as
// needs_input on every round and the delivery package could never
// issue, no matter how often the answers were recorded. The digest
// below is the product fix: customer evidence registered after the
// brief froze IS, by construction, an amendment to that brief, so the
// review phase assembles it deterministically from the evidence
// snapshot and briefs the reviewer with brief + amendments as one
// current brief. Every amendment cites its decision source and the
// claims/quotes recorded through the evidence channel — nothing is
// paraphrased by an operator or an agent, and material registered
// before the freeze (the brief's own factual basis) is not
// relabelled as a decision.
//
// The one thing an amendment can never do is waive the evidence red
// lines: a recorded "decision" that purports to authorize publishing
// prices or certification claims without supplied evidence is not an
// amendment, it is an attempted override. findRedLineOverride
// screens every amendment claim for a red-line topic (prices,
// certifications) combined with override language (publish without
// evidence, no verification required, …); flagged claims are
// EXCLUDED from the digest and returned separately so the caller can
// record the exclusion in the audit trail instead of hiding it.
const RED_LINE_TOPIC = /(price|pricing|价格|价钱|¥|€|\$\s?\d|certif|认证|检测报告|test report|\bCE\b)/i;
const RED_LINE_OVERRIDE = /(without (providing|evidence|proof|verification)|no evidence (is )?(needed|required)|not required|waive|waiver|exempt|skip (the )?(verification|review|check)|regardless of evidence|publish (it )?(anyway|regardless)|无需|不必|不用|不需要|直接(发布|写|标|上架))/i;

export function findRedLineOverride(text) {
  const value = String(text ?? "");
  if (!RED_LINE_TOPIC.test(value)) return null;
  const directive = value.match(RED_LINE_OVERRIDE);
  if (!directive) return null;
  return `red-line override attempt: the text directs that a price/certification position be taken without evidence ("${directive[0]}") — recorded decisions can amend scope and presentation, never the evidence red lines`;
}

export function buildBriefAmendments(snapshot, { briefFrozenAt } = {}) {
  const frozenAt = Date.parse(briefFrozenAt || "");
  if (!snapshot || !Number.isFinite(frozenAt)) return { amendments: [], flagged: [] };
  const sourceById = new Map((snapshot.sources || []).map((source) => [source.id, source]));
  const recordById = new Map((snapshot.records || []).filter((record) => record.status === "active").map((record) => [record.id, record]));
  const decisionSources = (snapshot.sources || [])
    .filter((source) => source.kind === "client" && source.status === "active" && Date.parse(source.createdAt || "") > frozenAt)
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
    .slice(0, 12);
  const flagged = [];
  const byStatement = new Map();
  for (const source of decisionSources) {
    const claims = (snapshot.claims || []).filter((claim) => claim.status === "supported" && claim.evidenceIds.length > 0
      && claim.evidenceIds.every((evidenceId) => recordById.get(evidenceId)?.sourceId === source.id));
    for (const claim of claims) {
      const records = claim.evidenceIds.map((evidenceId) => recordById.get(evidenceId)).filter(Boolean);
      const screened = [claim.statement, ...records.map((record) => record.quote)].join("\n");
      const override = findRedLineOverride(screened);
      if (override) {
        flagged.push({ sourceId: source.id, sourceName: source.name, claimId: claim.id, statement: claim.statement.slice(0, 500), reason: override });
        continue;
      }
      // A later memo that restates an earlier decision verbatim (the
      // pilot's decisions11 restated decisions8/9/10) supersedes the
      // earlier entry: the reviewer sees each decided position once,
      // in its latest recorded form, with that form's provenance.
      const key = claim.statement.trim().toLowerCase().replace(/\s+/g, " ");
      byStatement.set(key, {
        sourceId: source.id,
        sourceName: source.name,
        recordedAt: source.createdAt,
        claimId: claim.id,
        statement: claim.statement.slice(0, 500),
        evidence: records.slice(0, 3).map((record) => ({ quote: record.quote.slice(0, 1200), locator: String(record.locator || "").slice(0, 300) })),
      });
    }
  }
  const amendments = [];
  const bySource = new Map();
  for (const entry of byStatement.values()) {
    if (!bySource.has(entry.sourceId)) {
      const amendment = { amendmentId: entry.sourceId, sourceName: entry.sourceName, recordedAt: entry.recordedAt, claims: [] };
      bySource.set(entry.sourceId, amendment);
      amendments.push(amendment);
    }
    bySource.get(entry.sourceId).claims.push({ claimId: entry.claimId, statement: entry.statement, evidence: entry.evidence });
    if (amendments.reduce((total, item) => total + item.claims.length, 0) >= 30) break;
  }
  return { amendments, flagged };
}

export class JsonEvidenceStore extends EvidenceStore {
  constructor(file) {
    super();
    if (!file || !path.isAbsolute(file)) throw new PolicyError("Evidence store file must be an absolute configured path", "POLICY_DENIED");
    this.file = path.resolve(file);
    if (fs.existsSync(this.file)) {
      const state = JSON.parse(fs.readFileSync(this.file, "utf8"));
      for (const value of state.sources || []) this.sources.set(value.id, Object.freeze(value));
      for (const value of state.records || []) this.records.set(value.id, Object.freeze(value));
      for (const value of state.claims || []) this.claims.set(value.id, Object.freeze(value));
    }
  }

  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify({ sources: [...this.sources.values()], records: [...this.records.values()], claims: [...this.claims.values()] }, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  registerSource(...args) { const value = super.registerSource(...args); this.persist(); return value; }
  addRecord(...args) { const value = super.addRecord(...args); this.persist(); return value; }
  createClaim(...args) { const value = super.createClaim(...args); this.persist(); return value; }
  invalidateExpiredClaims(...args) { const value = super.invalidateExpiredClaims(...args); this.persist(); return value; }
}

export class SqliteEvidenceStore extends EvidenceStore {
  constructor(file) {
    super();
    this.state = new SqliteState(file, "evidence", { sources: [], records: [], claims: [] });
    for (const name of ["sources", "records", "claims"]) for (const value of this.state.data[name] || []) this[name].set(value.id, Object.freeze(value));
  }
  persist() { this.state.save({ sources: [...this.sources.values()], records: [...this.records.values()], claims: [...this.claims.values()] }); }
  registerSource(...args) { const value = super.registerSource(...args); this.persist(); return value; }
  addRecord(...args) { const value = super.addRecord(...args); this.persist(); return value; }
  createClaim(...args) { const value = super.createClaim(...args); this.persist(); return value; }
  invalidateExpiredClaims(...args) { const value = super.invalidateExpiredClaims(...args); this.persist(); return value; }
  close() { this.state.close(); }
}
