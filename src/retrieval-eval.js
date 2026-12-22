// Retrieval evaluation harness over the frozen fixture
// (test/fixtures/retrieval-eval.json). Pure measurement: builds one
// index per fictional project (mirroring production, where the index
// holds one customer's materials only) and scores ranked results
// against graded gold labels. No model calls, no network.

import { buildLexicalIndex, RETRIEVAL_VARIANTS } from "./lexical-retrieval.js";

export const EVAL_LIMIT = 10;

function queryMetrics(rankedIds, relevant) {
  const grades = rankedIds.map((id) => relevant[id] || 0);
  const totalRelevant = Object.keys(relevant).length;
  const recallAt = (k) => (totalRelevant === 0 ? 0
    : grades.slice(0, k).filter((g) => g > 0).length / totalRelevant);
  const firstRelevant = grades.findIndex((g) => g > 0);
  const dcg = grades.slice(0, 5)
    .reduce((sum, g, i) => sum + (g > 0 ? (2 ** g - 1) / Math.log2(i + 2) : 0), 0);
  const ideal = Object.values(relevant).sort((a, b) => b - a).slice(0, 5)
    .reduce((sum, g, i) => sum + (2 ** g - 1) / Math.log2(i + 2), 0);
  return {
    recall1: recallAt(1),
    recall3: recallAt(3),
    recall5: recallAt(5),
    hit5: grades.slice(0, 5).some((g) => g > 0) ? 1 : 0,
    // MRR@10: reciprocal rank of the first relevant hit inside the
    // evaluated window; a relevant doc below rank 10 counts as a miss.
    mrr: firstRelevant >= 0 ? 1 / (firstRelevant + 1) : 0,
    ndcg5: ideal > 0 ? dcg / ideal : 0,
    firstRelevantRank: firstRelevant >= 0 ? firstRelevant + 1 : null,
  };
}

const METRIC_KEYS = ["recall1", "recall3", "recall5", "hit5", "mrr", "ndcg5"];

function aggregate(rows) {
  const out = { queries: rows.length };
  for (const key of METRIC_KEYS) {
    out[key] = rows.length
      ? Math.round((rows.reduce((sum, r) => sum + r.metrics[key], 0) / rows.length) * 10000) / 10000
      : 0;
  }
  return out;
}

export function evaluateVariant(fixture, variant) {
  const indexes = new Map(fixture.projects.map((project) => [
    project.id,
    buildLexicalIndex(project.documents, { variant }),
  ]));
  const rows = fixture.queries.map((query) => {
    const hits = indexes.get(query.project)
      .retrieve(query.query, { limit: EVAL_LIMIT, roles: query.roles || null });
    const rankedIds = hits.map((hit) => hit.evidence.id);
    return {
      id: query.id, project: query.project, set: query.set,
      category: query.category, query: query.query,
      relevant: query.relevant, rankedIds,
      topScore: hits[0]?.score ?? 0,
      returned: hits.length,
      metrics: queryMetrics(rankedIds, query.relevant),
    };
  });
  // No-answer queries (topic absent from the materials) have no gold
  // doc; recall/MRR are undefined for them. They are measured as
  // abstention behaviour instead: lexical retrieval has no threshold,
  // so how strong a hit it fabricates is the honest number.
  const noAnswerRows = rows.filter((row) => Object.keys(row.relevant).length === 0);
  const scoredRows = rows.filter((row) => Object.keys(row.relevant).length > 0);
  const bySet = {};
  const byCategory = {};
  for (const row of scoredRows) {
    (bySet[row.set] ||= []).push(row);
    (byCategory[row.category] ||= []).push(row);
  }
  return {
    variant,
    overall: aggregate(scoredRows),
    noAnswer: {
      queries: noAnswerRows.length,
      meanTopScore: noAnswerRows.length ? Math.round(noAnswerRows.reduce((s2, r) => s2 + r.topScore, 0) / noAnswerRows.length * 1000) / 1000 : 0,
      meanReturned: noAnswerRows.length ? Math.round(noAnswerRows.reduce((s2, r) => s2 + r.returned, 0) / noAnswerRows.length * 100) / 100 : 0,
      rows: noAnswerRows.map((r) => ({ id: r.id, query: r.query, topScore: r.topScore, returned: r.returned, top3: r.rankedIds.slice(0, 3) })),
    },
    bySet: Object.fromEntries(Object.entries(bySet).map(([k, v]) => [k, aggregate(v)])),
    byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, aggregate(v)])),
    // Failure = no relevant hit in the top 3, the window a copy slot
    // would realistically cite from. Taxonomy is the query category;
    // the report adds the human reading.
    failures: scoredRows
      .filter((row) => row.metrics.firstRelevantRank === null || row.metrics.firstRelevantRank > 3)
      .map((row) => ({
        id: row.id, category: row.category, set: row.set, query: row.query,
        relevant: Object.keys(row.relevant),
        firstRelevantRank: row.metrics.firstRelevantRank,
        top5: row.rankedIds.slice(0, 5),
      })),
    rows: scoredRows,
  };
}

export function evaluateAllVariants(fixture) {
  return Object.keys(RETRIEVAL_VARIANTS).map((variant) => evaluateVariant(fixture, variant));
}

// Paired bootstrap over queries for the MRR difference vs a baseline
// variant. Deterministic seed so the committed report is reproducible;
// with ~54 queries the interval is wide and is reported, not hidden.
export function pairedBootstrapMrrDiff(baseline, candidate, { iterations = 2000, seed = 20261222 } = {}) {
  const diffs = candidate.rows.map((row, i) => row.metrics.mrr - baseline.rows[i].metrics.mrr);
  let state = seed >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const means = [];
  for (let iter = 0; iter < iterations; iter += 1) {
    let sum = 0;
    for (let i = 0; i < diffs.length; i += 1) {
      sum += diffs[Math.floor(rand() * diffs.length)];
    }
    means.push(sum / diffs.length);
  }
  means.sort((a, b) => a - b);
  const mean = diffs.reduce((s, d) => s + d, 0) / diffs.length;
  return {
    meanDiff: Math.round(mean * 10000) / 10000,
    ci95: [
      Math.round(means[Math.floor(iterations * 0.025)] * 10000) / 10000,
      Math.round(means[Math.floor(iterations * 0.975)] * 10000) / 10000,
    ],
    wins: diffs.filter((d) => d > 0).length,
    losses: diffs.filter((d) => d < 0).length,
    ties: diffs.filter((d) => d === 0).length,
  };
}
