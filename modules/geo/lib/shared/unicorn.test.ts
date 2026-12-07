import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateRankCell,
  filterVisibilityRankRows,
  rankCellPresentation,
  type URank,
} from "./unicorn";

test("aggregates topic-platform rank scores and best observed position", () => {
  const rows: URank[] = [
    { topic_id: "t1", keyword: "laser", date: "2026-11-26", platform: "doubao-app", brand_rank_score: 80, brand_rank: 2, brand_mentioned: true },
    { topic_id: "t1", keyword: "laser", date: "2026-11-27", platform: "doubao-app", rank_score: 60, brand_rank: 1, brand_mentioned: true },
  ];

  assert.deepEqual(aggregateRankCell(rows), {
    count: 2,
    score: 70,
    bestRank: 1,
    mentioned: true,
    mentionCount: 2,
    classifiedCount: 2,
  });
});

test("keeps unavailable rank values distinct from explicit non-mentions", () => {
  assert.deepEqual(
    aggregateRankCell([
      { topic_id: "t1", keyword: "laser", date: "2026-11-27", platform: "doubao-app", brand_mentioned: false },
    ]),
    { count: 1, score: null, bestRank: null, mentioned: false, mentionCount: 0, classifiedCount: 1 },
  );
  assert.deepEqual(aggregateRankCell([]), {
    count: 0,
    score: null,
    bestRank: null,
    mentioned: null,
    mentionCount: 0,
    classifiedCount: 0,
  });
});

test("daily visibility rows include only questions sampled on the selected day", () => {
  const rows: URank[] = [
    { topic_id: "today-a", keyword: "今日 A", date: "2026-12-02", platform: "deepseek", brand_mentioned: true },
    { topic_id: "today-b", keyword: "今日 B", date: "2026-12-02", platform: "doubao", brand_mentioned: false },
    { topic_id: "yesterday", keyword: "昨日问题", date: "2026-12-01", platform: "deepseek", brand_mentioned: true },
  ];

  const daily = filterVisibilityRankRows(rows, {
    daily: true,
    date: "2026-12-02",
  });
  assert.deepEqual(daily.map((row) => row.topic_id), ["today-a", "today-b"]);
  assert.deepEqual(
    filterVisibilityRankRows(rows, {
      daily: true,
      date: "2026-12-02",
      platforms: ["deepseek"],
    }).map((row) => row.topic_id),
    ["today-a"],
  );
  assert.deepEqual(filterVisibilityRankRows(rows, { daily: true }), []);
  assert.equal(filterVisibilityRankRows(rows).length, 3);
});

test("archived mentions and observed ranks remain visible without a provider score", () => {
  const cell = aggregateRankCell([{topic_id:"local", keyword:"VCSEL芯片推荐", date:"2026-12-01", platform:"doubao-app", brand_mentioned:true, brand_rank:3}]);
  assert.equal(cell.bestRank, 3);
  assert.equal(cell.score, null);
  assert.deepEqual(rankCellPresentation(cell), {label:"已提及", detail:"1 条记录 · 1 条提及", tone:"success"});
  const pending = aggregateRankCell([{topic_id:"local", keyword:"Q", date:"2026-12-01", platform:"qianwen-app"}]);
  assert.equal(rankCellPresentation(pending).label, "待判定");
  assert.equal(rankCellPresentation(aggregateRankCell([])).label, "未采集");
});
