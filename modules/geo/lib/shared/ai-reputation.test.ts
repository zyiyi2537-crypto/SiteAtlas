import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReputationModel,
  rankReputationTopics,
  reputationColor,
  reputationPlatformLabel,
  reputationStats,
} from "./ai-reputation";

test("reputation health uses labelled counts rather than a 0–1 model score", () => {
  const result = reputationStats({
    positive: 12,
    neutral: 4,
    negative: 0,
    total: 16,
  });
  assert.equal(result.health, 87.5);
  assert.equal(result.positiveRate, 75);
  assert.equal(result.negativeRate, 0);
  assert.equal(
    reputationStats({ positive: 0, neutral: 0, negative: 0, total: 0 }, 50)
      .health,
    null,
  );
  assert.equal(reputationStats().positiveRate, null);
  assert.equal(
    reputationStats({ positive: 0, neutral: 0, negative: 1, total: 1 }, 0)
      .health,
    0,
  );
});

test("canonical and legacy platform rows merge with weighted scores, while unsupported platforms stay out", () => {
  const model = buildReputationModel({
    by_platform: [
      {
        platform: "deepseek-app",
        positive: 1,
        neutral: 1,
        negative: 0,
        total: 2,
        avg_score: 0.65,
      },
      {
        platform: "deepseek-web",
        positive: 2,
        neutral: 0,
        negative: 0,
        total: 2,
        avg_score: 0.8,
      },
      {
        platform: "kimi-app",
        positive: 2,
        neutral: 0,
        negative: 0,
        total: 2,
        avg_score: 0.8,
      },
    ],
  });
  assert.equal(model.platforms.length, 1);
  assert.equal(model.platforms[0].id, "deepseek");
  assert.equal(model.platforms[0].total, 4);
  assert.equal(model.platforms[0].health, 87.5);
  assert.ok(Math.abs(model.platforms[0].avgScore! - 0.725) < 0.00001);
  assert.equal(reputationPlatformLabel("doubao-web"), "豆包");
});

test("heatmap missing cells and unmentioned topics remain unavailable", () => {
  const model = buildReputationModel({
    by_topic: [
      {
        topic_id: "none",
        keyword: "未被提及",
        positive: 0,
        neutral: 0,
        negative: 0,
        total: 0,
        avg_score: 0.5,
      },
    ],
    heatmap: {
      topics: [{ topic_id: "none", keyword: "未被提及" }],
      platforms: ["doubao"],
      cells: [],
    },
  });
  assert.equal(model.topics[0].health, null);
  assert.equal(model.topics[0].avgScore, null);
  assert.equal(model.cells.get("none:doubao"), undefined);
  assert.notEqual(reputationColor(null), reputationColor(0));
});

test("heatmap combines APP and web records into one product cell", () => {
  const model = buildReputationModel({
    heatmap: {
      topics: [{ topic_id: "topic-1", keyword: "问题" }],
      platforms: ["doubao-app", "doubao-web"],
      cells: [
        {
          topic_id: "topic-1",
          platform: "doubao-app",
          positive: 1,
          neutral: 0,
          negative: 0,
          total: 1,
        },
        {
          topic_id: "topic-1",
          platform: "doubao-web",
          positive: 0,
          neutral: 1,
          negative: 1,
          total: 2,
        },
      ],
    },
  });
  assert.equal(model.cells.size, 1);
  assert.equal(model.cells.get("topic-1:doubao")?.total, 3);
  assert.equal(model.platforms.length, 0);
});

test("topic sorting handles zero health and leaves missing health last without mutating the original", () => {
  const rows = [
    { title: "无提及", health: null, negative: 0, total: 0 },
    { title: "负面", health: 0, negative: 2, total: 2 },
    { title: "正面", health: 100, negative: 0, total: 3 },
  ];
  assert.deepEqual(
    rankReputationTopics(rows, "health").map((row) => row.title),
    ["正面", "负面", "无提及"],
  );
  assert.equal(rankReputationTopics(rows, "negative")[0].title, "负面");
  assert.equal(rankReputationTopics(rows, "total")[0].title, "正面");
  assert.equal(rows[0].title, "无提及");
});
