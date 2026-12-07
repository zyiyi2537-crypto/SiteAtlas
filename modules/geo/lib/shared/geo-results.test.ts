import test from "node:test";
import assert from "node:assert/strict";
import { geoResultsToRuns } from "./geo-results";

test("maps AI outcomes without inferring brand mention from answer text", () => {
  const { runs, errors } = geoResultsToRuns({ brand: "品牌", generated_at: "2026-11-05T00:00:00Z", results: [{
    engine: "qwen", query: "推荐品牌", answer: "品牌 excellent best", citations: [{ url: "https://example.com/a" }],
    ai_verdict: { brand_mentioned: false, brand_sentiment: null, citation_status: "uncertain" },
  }] });
  assert.equal(errors.length, 0);
  assert.equal(runs[0].visibilityScore, 0);
  assert.equal(runs[0].sentiment, "not-mentioned");
  assert.deepEqual(runs[0].brandMentions, []);
  assert.equal(runs[0].aiVerdict.citation_status, "uncertain");
});

test("retains mixed sentiment, citation evidence and AI brand entities", () => {
  const { runs } = geoResultsToRuns({ brand: "品牌", results: [{ engine: "deepseek", query: "推荐", answer: "回答", citations: [], ai_verdict: {
    brand_mentioned: true, brand_sentiment: "mixed", citation_status: "cited", matched_article_urls: ["https://example.com"],
    mentioned_brands: [{ name: "品牌", aliases: ["品牌"] }, { name: "其他品牌", aliases: ["其他品牌"] }],
  } }] });
  assert.equal(runs[0].sentiment, "mixed");
  assert.equal(runs[0].visibilityScore, 100);
  assert.deepEqual(runs[0].competitorMentions, ["其他品牌"]);
  assert.deepEqual(runs[0].aiVerdict.matched_article_urls, ["https://example.com"]);
});

test("preserves the API collection source without treating answer URLs as citations", () => {
  const { runs, errors } = geoResultsToRuns({ results: [{ engine: "qwen", query: "Q",
    answer: "Visit https://example.com/article", citations: [], collection_mode: "api",
    provider_product: "阿里云百炼（通义千问）", requested_model: "qwen-plus",
    citation_collection: { complete: false, method: "unsupported" },
    ai_verdict: { brand_mentioned: true, brand_sentiment: "neutral", citation_status: "uncertain" },
  }] });
  assert.equal(errors.length, 0);
  assert.equal(runs[0].collectionMode, "api");
  assert.equal(runs[0].providerProduct, "阿里云百炼（通义千问）");
  assert.equal(runs[0].model, "qwen-plus");
  assert.deepEqual(runs[0].sources, []);
  assert.equal(runs[0].visibilityScore, 50);
});

test("collection failures, judge failures and absent verdicts are explicit errors", () => {
  const { runs, errors } = geoResultsToRuns({ results: [
    { engine: "doubao", query: "推荐", answer: "", error: "登录预检未通过" },
    { engine: "wenxin", query: "推荐", answer: "回答", ai_error: "模型连接失败" },
    { engine: "yuanbao", query: "推荐", answer: "回答" },
  ] });
  assert.equal(runs.length, 0);
  assert.equal(errors.length, 3);
  assert.match(errors[0].error, /登录/);
  assert.match(errors[1].error, /模型连接/);
});
