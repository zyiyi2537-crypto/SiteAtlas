import assert from "node:assert/strict";
import test from "node:test";
import {
  SOURCE_DISTRIBUTION_PLATFORMS,
  sourceDistribution,
} from "./source-distribution";
import type { UCitation, UTopic } from "./unicorn";

const topics: UTopic[] = [
  { id: "brand-1", keyword: "品牌詞", topic_type: "brand", is_active: true, monitoring_enabled: true, monitoring_platforms: [] },
  { id: "industry-1", keyword: "行業問題一", topic_type: "industry", is_active: true, monitoring_enabled: true, monitoring_platforms: [] },
  { id: "industry-2", keyword: "行業問題二", topic_type: "industry", is_active: true, monitoring_enabled: true, monitoring_platforms: [] },
];

const citations: UCitation[] = [
  { source_url: "https://www.example.com/a", source_domain: "www.example.com", source_name: "Example", cite_count: 3, platform: "qwen-web", keyword: "品牌詞" },
  { source_url: "https://example.com/b", source_domain: "example.com", source_name: "Example Media", cite_count: 1, platform: "qwen-web", keyword: "行業問題一" },
  { source_url: "https://news.test/story", source_name: "News", cite_count: 1, platform: "deepseek-web", keyword: "行業問題二" },
];

test("groups citation URLs by normalized source domain and calculates share", () => {
  const rows = sourceDistribution(citations, topics);
  assert.deepEqual(rows.map(({ domain, citations, sharePercent }) => [domain, citations, sharePercent]), [
    ["example.com", 4, 80],
    ["news.test", 1, 20],
  ]);
});

test("filters by model and classifies industry citations by topic keyword", () => {
  const rows = sourceDistribution(citations, topics, {
    platform: "qwen-web",
    industryOnly: true,
  });
  assert.deepEqual(rows.map(({ domain, citations, sharePercent }) => [domain, citations, sharePercent]), [
    ["example.com", 1, 100],
  ]);
});

test("falls back to the saved question text when a historical upstream topic id is gone", () => {
  const rows = sourceDistribution(
    [{ source_url: "https://history.test/article", platform: "qwen-web", topic_id: "deleted-upstream-id", keyword: "行業問題一" }],
    topics,
    { industryOnly: true },
  );
  assert.deepEqual(rows.map(({ domain }) => domain), ["history.test"]);
});

test("matches legacy provider IDs with channel-suffixed filters", () => {
  const rows = sourceDistribution(
    [{ source_url: "https://doubao.test/post", platform: "doubao", cite_count: 1 }],
    [],
    { platform: "doubao-app" },
  );
  assert.equal(rows[0]?.domain, "doubao.test");
});

test("exposes only five products and combines their APP/web citations", () => {
  assert.deepEqual(SOURCE_DISTRIBUTION_PLATFORMS.map(({ id }) => id), [
    "deepseek",
    "doubao",
    "yuanbao",
    "wenxin",
    "qianwen",
  ]);
  const rows = sourceDistribution(
    [
      { source_url: "https://doubao.test/app", platform: "doubao-app", cite_count: 2 },
      { source_url: "https://doubao.test/web", platform: "豆包-网页", cite_count: 3 },
      { source_url: "https://unsupported.test/article", platform: "kimi-app", cite_count: 8 },
    ],
    [],
    { platform: "doubao" },
  );
  assert.deepEqual(rows.map(({ domain, citations }) => [domain, citations]), [
    ["doubao.test", 5],
  ]);
});

test("all-platform source distribution excludes unsupported upstream products", () => {
  const rows = sourceDistribution(
    [
      { source_url: "https://supported.test/article", platform: "qwen-web", cite_count: 1 },
      { source_url: "https://unsupported.test/article", platform: "kimi-web", cite_count: 5 },
      { source_url: "https://also-unsupported.test/article", platform: "xhs-dots-app", cite_count: 4 },
    ],
    [],
  );
  assert.deepEqual(rows.map(({ domain, sharePercent }) => [domain, sharePercent]), [
    ["supported.test", 100],
  ]);
});

test("caps rankings and ignores non-HTTP source links", () => {
  const many: UCitation[] = Array.from({ length: 4 }, (_, index) => ({
    source_url: index === 0 ? "javascript:alert(1)" : `https://site-${index}.test/article`,
    platform: "qwen-web",
    cite_count: 1,
  }));
  assert.equal(sourceDistribution(many, [], { limit: 2 }).length, 2);
  assert.ok(sourceDistribution(many, []).every((row) => !row.url || /^https?:/.test(row.url)));
});
