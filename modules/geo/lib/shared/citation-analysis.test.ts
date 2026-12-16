import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateCitationArticles,
  aggregateCitationPlatforms,
  aggregateCitationSources,
  citationTrendSeries,
  sortCitationArticles,
  sortCitationSources,
} from "./citation-analysis";
import type { UCitation } from "./unicorn";

const citations: UCitation[] = [
  {
    source_url: "https://example.com/article?utm_source=feed",
    source_title: "引用文章 A",
    source_name: "媒体甲",
    source_domain: "example.com",
    cite_count: 3,
    platform: "qwen-web",
    keyword: "问题一",
  },
  {
    source_url: "https://example.com/article",
    source_title: "引用文章 A",
    source_name: "媒体甲",
    source_domain: "example.com",
    cite_count: 2,
    platform: "deepseek-web",
    keyword: "问题二",
    is_my_source: true,
  },
  {
    source_url: "https://news.test/story",
    source_title: "引用文章 B",
    source_name: "媒体乙",
    cite_count: 1,
    platform: "qwen-web",
    keyword: "问题一",
  },
];

test("aggregates and sorts sources by citation count or name", () => {
  const rows = aggregateCitationSources(citations);
  assert.deepEqual(
    sortCitationSources(rows, "citations-desc").map((row) => [row.name, row.citations]),
    [["媒体甲", 5], ["媒体乙", 1]],
  );
  assert.deepEqual(
    sortCitationSources(rows, "name-asc").map((row) => row.name),
    ["媒体甲", "媒体乙"],
  );
});

test("aggregates article URLs across platforms and marks exact owned sources", () => {
  const unconfirmed = aggregateCitationArticles(citations, new Set());
  assert.equal(unconfirmed.find(row => row.title === "引用文章 A")?.own, false);
  const rows = aggregateCitationArticles(citations, new Set(["https://example.com/article"]));
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.title === "引用文章 A")?.citations, 5);
  assert.equal(rows.find((row) => row.title === "引用文章 A")?.platforms.length, 2);
  assert.equal(rows.find((row) => row.title === "引用文章 A")?.keywords.length, 2);
  assert.equal(rows.find((row) => row.title === "引用文章 A")?.own, true);
  assert.deepEqual(
    sortCitationArticles(rows, "citations-desc").map((row) => row.title),
    ["引用文章 A", "引用文章 B"],
  );
});

test("owned articles stay ahead of public sources for every article sort mode", () => {
  const rows = aggregateCitationArticles(citations, new Set());
  const publicFirst = rows.map((row) => ({ ...row, own: false }));
  const ownLast = { ...publicFirst[0], key: "owned", title: "自有文章", own: true, citations: 1 };
  const unsorted = [...publicFirst, ownLast];

  for (const sort of ["citations-desc", "citations-asc", "title-asc"] as const) {
    assert.equal(sortCitationArticles(unsorted, sort)[0].key, "owned");
  }
});

test("calculates AI platform shares from citation counts", () => {
  assert.deepEqual(
    aggregateCitationPlatforms(citations).sort((a, b) => a.platform.localeCompare(b.platform)),
    [
      { platform: "deepseek-web", citations: 2 },
      { platform: "qwen-web", citations: 4 },
    ],
  );
});

test("fills daily trend gaps with zero for each selected source", () => {
  assert.deepEqual(
    citationTrendSeries(
      [
        { date: "2026-11-26", source_name: "媒体甲", count: 2 },
        { date: "2026-11-27", source_name: "媒体乙", count: 1 },
      ],
      ["媒体甲", "媒体乙"],
    ),
    [
      { date: "2026-11-26", "媒体甲": 2, "媒体乙": 0 },
      { date: "2026-11-27", "媒体甲": 0, "媒体乙": 1 },
    ],
  );
});
