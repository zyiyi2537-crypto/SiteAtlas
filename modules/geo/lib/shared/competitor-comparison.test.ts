import assert from "node:assert/strict";
import test from "node:test";
import { geoResultsToRuns } from "./geo-results";
import { articleEvidence, comparison, qualifiedQuestions } from "./competitor-comparison";
import { comparisonCsv, renderComparisonHtml } from "./competitor-report";
import { DEMO_STATE } from "../demo-data";

const article = "https://blog.example/2026/a";
const brand = { ...DEMO_STATE.brand, brandName: "甲", officialWebsite: "https://brand.example" };
const rival = { name: "乙", aliases: ["BBB"], websites: ["https://b.example"] };
function run(job: string, engine: string, mentioned: boolean, matched: string[], entities?: string[]) {
  const { runs } = geoResultsToRuns({ brand: "甲", config: { articles: [{ url: article }] }, results: [{ engine, query: "同题", answer: "<script>alert(1)</script>", citations: matched.map(url => ({ url })), ai_verdict: {
    brand_mentioned: mentioned, brand_sentiment: mentioned ? "neutral" : null, citation_status: matched.length ? "cited" : "uncertain",
    matched_article_urls: matched, matched_citations: matched.map(url => ({ article_url: url, citation_url: url })), mentioned_brands: entities?.map(name => ({ name })),
  } }] }, job);
  return runs[0];
}
test("admit same job+prompt only when one answer mentions AND cites a registered article", () => {
  const samples = [run("A", "qwen", true, []), run("A", "deepseek", false, [article]), run("B", "qwen", true, [article]), run("B", "wenxin", false, []), run("C", "doubao", true, ["https://blog.example/someone-else"])];
  assert.deepEqual(qualifiedQuestions(samples).flat().map(r => [r.jobId, r.provider]), [["B", "qwen"], ["B", "wenxin"]]);
  assert.deepEqual(articleEvidence(samples[4]), []);
});
test("unknown entity list excluded, share and evidence exports use matching workspace targets", () => {
  const model = comparison(brand, [rival], [run("B", "qwen", true, [article], ["BBB"]), run("B", "doubao", false, [article])], [{ name: "已移除", kind: "competitor", url: "https://obsolete.example", checkedAt: "x", report: null }]);
  assert.deepEqual([model.hits, model.cited, model.comparable, model.visibility[1].total, model.visibility[1].share], [1, 2, 1, 1, .5]);
  const html = renderComparisonHtml(model, "today");
  assert.ok(html.includes("&lt;script&gt;"));assert.ok(!html.includes("<script>"));assert.ok(html.includes(article));
  assert.ok(!comparisonCsv(model).includes("已移除"));assert.ok(html.includes("无有效样本"));
});

test("article summary alone or an unobserved citation cannot qualify a task", () => {
  const { runs } = geoResultsToRuns({results: [{ engine: "qwen", query: "Q", answer: "answer", citations: [], ai_verdict: {
    brand_mentioned: true, brand_sentiment: "neutral", citation_status: "cited", matched_article_urls: [article],
    matched_citations: [{article_url: article, citation_url: article}],
  }}]}, "job", [article]);
  assert.equal(qualifiedQuestions(runs).length, 0);
});
