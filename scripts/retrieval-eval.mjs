#!/usr/bin/env node
// Retrieval eval CLI: measures every lexical variant against the frozen
// fixture and prints the ablation table. --json for machine output,
// --failures <variant> to list that variant's top-3 misses.
// Regenerating docs/retrieval-eval-report.md is a deliberate, reviewed
// step (numbers + taxonomy reading), not something this script does
// silently.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { evaluateAllVariants, pairedBootstrapMrrDiff } from "../src/retrieval-eval.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fixturePath = path.join(root, "test/fixtures/retrieval-eval.json");
const raw = fs.readFileSync(fixturePath);
const fixture = JSON.parse(raw.toString("utf8"));
const fixtureSha256 = createHash("sha256").update(raw).digest("hex");

const results = evaluateAllVariants(fixture);
const baseline = results[0];

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({
    fixtureSha256,
    projects: fixture.projects.length,
    documents: fixture.projects.reduce((s, p) => s + p.documents.length, 0),
    queries: fixture.queries.length,
    variants: results.map(({ rows, ...rest }) => ({
      ...rest,
      vsBaseline: rest.variant === baseline.variant
        ? null : pairedBootstrapMrrDiff(baseline, { rows }),
    })),
  }, null, 2));
  process.exit(0);
}

const failuresFlag = process.argv.indexOf("--failures");
if (failuresFlag >= 0) {
  const wanted = process.argv[failuresFlag + 1];
  const result = results.find((r) => r.variant === wanted);
  if (!result) {
    console.error(`unknown variant ${wanted}; known: ${results.map((r) => r.variant).join(", ")}`);
    process.exit(2);
  }
  console.log(`${wanted}: ${result.failures.length} queries with no relevant hit in top 3`);
  for (const f of result.failures) {
    console.log(`- [${f.category}] ${f.id} 「${f.query}」 gold=${f.relevant.join(",")} firstRank=${f.firstRelevantRank ?? "miss@10"} top5=${f.top5.join(",")}`);
  }
  process.exit(0);
}

console.log(`fixture sha256=${fixtureSha256}`);
console.log(`projects=${fixture.projects.length} documents=${fixture.projects.reduce((s, p) => s + p.documents.length, 0)} queries=${fixture.queries.length}`);
console.log("");
const header = ["variant", "R@1", "R@3", "R@5", "hit@5", "MRR@10", "nDCG@5", "slot MRR", "question MRR", "fail>3"];
console.log(header.join("\t"));
for (const r of results) {
  console.log([
    r.variant, r.overall.recall1, r.overall.recall3, r.overall.recall5,
    r.overall.hit5, r.overall.mrr, r.overall.ndcg5,
    r.bySet["production-slot"]?.mrr, r.bySet["evidence-question"]?.mrr,
    r.failures.length,
  ].join("\t"));
}
console.log("");
for (const r of results.slice(1)) {
  const diff = pairedBootstrapMrrDiff(baseline, r);
  console.log(`${r.variant} vs ${baseline.variant}: MRR diff ${diff.meanDiff} (paired bootstrap 95% CI ${diff.ci95[0]}..${diff.ci95[1]}), wins/losses/ties ${diff.wins}/${diff.losses}/${diff.ties}`);
}
console.log("");
console.log("per-category MRR (baseline -> synonym-nolabel, production default):");
const last = results.find((r) => r.variant === "synonym-nolabel");
for (const [category, agg] of Object.entries(baseline.byCategory)) {
  console.log(`  ${category} (n=${agg.queries}): ${agg.mrr} -> ${last.byCategory[category].mrr}`);
}
