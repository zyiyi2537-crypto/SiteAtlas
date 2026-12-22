import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";

import {
  buildLexicalIndex,
  resolveEmbeddingProvider,
  tokenizeLexical,
  DEFAULT_RETRIEVAL_VARIANT,
} from "../src/lexical-retrieval.js";
import { evaluateVariant, pairedBootstrapMrrDiff } from "../src/retrieval-eval.js";
import { buildEvidenceIndex } from "../src/delivery-service.js";

// Frozen fixture: any change to documents/queries/gold labels must bump
// the fixture version, update this hash, and re-run the eval report.
const FIXTURE_SHA256 = "47389599577031217c6494a751a427def6c0060da15af47f616d6107118b27eb";
const fixtureRaw = fs.readFileSync(new URL("./fixtures/retrieval-eval.json", import.meta.url));
const fixture = JSON.parse(fixtureRaw.toString("utf8"));

test("retrieval fixture is frozen and internally consistent", () => {
  assert.equal(createHash("sha256").update(fixtureRaw).digest("hex"), FIXTURE_SHA256);
  assert.equal(fixture.projects.length, 4);
  const docIds = new Set();
  for (const project of fixture.projects) {
    for (const doc of project.documents) {
      assert.ok(!docIds.has(doc.id), `duplicate doc ${doc.id}`);
      docIds.add(doc.id);
      assert.ok(doc.source && doc.role && doc.text, `doc ${doc.id} missing fields`);
    }
  }
  const projectDocs = new Map(fixture.projects.map((p) => [
    p.id, new Set(p.documents.map((d) => d.id)),
  ]));
  for (const query of fixture.queries) {
    assert.ok(projectDocs.has(query.project), `query ${query.id} unknown project`);
    for (const id of Object.keys(query.relevant)) {
      assert.ok(projectDocs.get(query.project).has(id),
        `query ${query.id} gold ${id} not in its project (per-customer isolation)`);
    }
  }
  assert.equal(fixture.queries.filter((q) => q.set === "no-answer").length, 4);
});

test("baseline variant replicates the 47f81ec scoring formula", () => {
  // Hand-computed from the original buildEvidenceIndex: tokens are
  // latin + CJK unigrams + cross-boundary bigrams over source+text,
  // score = sum tf * (1 + log((N+1)/(df+1))).
  const evidence = [
    { id: "d1", source: "s", role: "intro", text: "公司产品" },
    { id: "d2", source: "s", role: "intro", text: "公司服务" },
  ];
  const hits = buildLexicalIndex(evidence, { variant: "baseline-47f81ec" })
    .retrieve("产品", { limit: 5 });
  // Query tokens: 产, 品, 产品. d1 matches all three once; df=1, N=2.
  const expected = Math.round(3 * (1 + Math.log(3 / 2)) * 1000) / 1000;
  assert.equal(hits[0].evidence.id, "d1");
  assert.equal(hits[0].score, expected);
});

test("segmented tokenizer does not fabricate bigrams across punctuation", () => {
  const tokens = tokenizeLexical("公司。产品，服务");
  assert.ok(!tokens.includes("司产"), "cross-segment bigram 司产 must not exist");
  assert.ok(!tokens.includes("品服"), "cross-segment bigram 品服 must not exist");
  assert.ok(tokens.includes("公司") === false, "公司 is a stop-bigram");
  assert.ok(tokens.includes("产品"));
});

test("measured ablation: default variant beats baseline on the frozen fixture", () => {
  const baseline = evaluateVariant(fixture, "baseline-47f81ec");
  const current = evaluateVariant(fixture, DEFAULT_RETRIEVAL_VARIANT);
  // Thresholds sit slightly below the measured values in
  // docs/retrieval-eval-report.md so the test catches regressions, not
  // rounding. They are fixture numbers, not production claims.
  assert.ok(current.overall.mrr >= 0.90, `MRR ${current.overall.mrr}`);
  assert.ok(current.overall.recall5 >= 0.89, `R@5 ${current.overall.recall5}`);
  assert.ok(current.overall.ndcg5 >= 0.86, `nDCG@5 ${current.overall.ndcg5}`);
  assert.ok(current.overall.mrr > baseline.overall.mrr);
  assert.ok(current.overall.recall5 > baseline.overall.recall5);
  assert.equal(current.bySet["production-slot"].mrr, 1);
  assert.equal(current.failures.length, 4);
  assert.ok(current.failures.every((f) => f.category === "paraphrase-hard"),
    "remaining top-3 failures are the near-zero-overlap paraphrases");
  const diff = pairedBootstrapMrrDiff(baseline, current);
  assert.ok(diff.meanDiff > 0.04);
  // The query-level bootstrap CI barely excludes zero; queries cluster
  // in 4 projects, so the report treats this as directional, not proof.
  assert.ok(diff.ci95[0] > 0 && diff.ci95[1] > diff.ci95[0]);
});

test("synonym expansion finds 质检 evidence that never says 质检", () => {
  const evidence = [
    { id: "qc", source: "materials.factory.qualityChecks[0]", role: "qualityCheck", text: "出厂检验 · 每批抽检尺寸，不合格隔离" },
    { id: "intro", source: "materials.company.intro", role: "intro", text: "公司专注产品生产与客户服务，质量稳定可靠，深受客户好评。" },
  ];
  const hits = buildEvidenceIndex(evidence).retrieve("质检怎么做", { limit: 5 });
  assert.equal(hits[0].evidence.id, "qc");
  assert.ok(hits[0].coverage > 0 && hits[0].coverage <= 1);
});

test("role filter and empty-query behaviour are preserved", () => {
  const evidence = [
    { id: "a", source: "s", role: "intro", text: "公司简介产品服务" },
    { id: "b", source: "s", role: "audience", text: "服务对象目标客户" },
  ];
  const index = buildEvidenceIndex(evidence);
  assert.deepEqual(
    index.retrieve("服务", { roles: ["intro"] }).map((h) => h.evidence.id), ["a"]);
  assert.deepEqual(index.retrieve("", { limit: 5 }), []);
  assert.deepEqual(index.retrieve("zzzznotpresent", { limit: 5 }), []);
});

test("no-answer topics still return hits: lexical retrieval has no abstention", () => {
  // Documented limitation, asserted so nobody mistakes a scored hit for
  // evidence the topic exists. Callers must not cite on score alone.
  const current = evaluateVariant(fixture, DEFAULT_RETRIEVAL_VARIANT);
  assert.equal(current.noAnswer.queries, 4);
  assert.ok(current.noAnswer.meanReturned > 0);
  assert.ok(current.noAnswer.meanTopScore > 0);
});

test("embedding provider is env-only reservation, never semantic, never echoes secrets", () => {
  assert.deepEqual(resolveEmbeddingProvider({}).mode, "lexical");
  assert.equal(resolveEmbeddingProvider({}).status, "not-configured");
  const partial = resolveEmbeddingProvider({ SITEATLAS_EMBEDDING_PROVIDER: "x" });
  assert.equal(partial.status, "incomplete-env");
  assert.equal(partial.mode, "lexical");
  assert.ok(partial.missing.includes("SITEATLAS_EMBEDDING_API_KEY"));
  const full = resolveEmbeddingProvider({
    SITEATLAS_EMBEDDING_PROVIDER: "example",
    SITEATLAS_EMBEDDING_BASE_URL: "https://example.invalid/v1",
    SITEATLAS_EMBEDDING_MODEL: "example-model",
    SITEATLAS_EMBEDDING_API_KEY: "secret-value-must-not-echo",
  });
  assert.equal(full.mode, "lexical");
  assert.equal(full.status, "reserved-not-implemented");
  assert.ok(!JSON.stringify(full).includes("secret-value-must-not-echo"));
  assert.ok(!JSON.stringify(full).includes("example.invalid"));
});
