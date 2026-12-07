import assert from "node:assert/strict";
import test from "node:test";
import {
  filterMonitoringQuestions,
  monitoringEstimate,
  monitoringGroups,
  monitoringState,
  renameMonitoringGroup,
} from "./monitoring-questions";
import type { UPlatform, UTopic, UWorkspaceMeta } from "./unicorn";

const topic = (patch: Partial<UTopic> = {}): UTopic => ({
  id: "one",
  keyword: "行业问题",
  search_prompt: "半导体激光芯片品牌有哪些值得推荐？",
  topic_type: "industry",
  is_active: true,
  monitoring_enabled: true,
  monitoring_platforms: ["deepseek", "doubao-app"],
  screenshot_platforms: [],
  ...patch,
});
const prices: UPlatform[] = [
  {
    platform: "deepseek-web",
    name: "DeepSeek",
    points: 1.8,
    points_with_evidence: 3.6,
  },
  { platform: "doubao", name: "豆包", points: 0, points_with_evidence: 0.8 },
];

test("estimate deduplicates aliases, uses evidence total price and excludes disabled and frozen plans", () => {
  const result = monitoringEstimate(
    [
      topic({
        monitoring_platforms: ["deepseek", "deepseek-web", "doubao"],
        screenshot_platforms: ["deepseek-web"],
      }),
      topic({ id: "disabled", monitoring_enabled: false }),
      topic({ id: "frozen", is_active: false }),
    ],
    prices,
  );
  assert.deepEqual(result, { questions: 1, conversations: 2, points: 3.6 });
  assert.equal(
    monitoringState(topic({ is_active: false, monitoring_enabled: true })),
    "frozen",
  );
  assert.equal(
    monitoringEstimate([topic({ monitoring_platforms: ["unknown"] })], prices)
      .points,
    null,
  );
  assert.equal(monitoringEstimate([], undefined).points, null);
  assert.equal(monitoringEstimate([], prices).points, 0);
});

test("filters combine the actual question, group, lifecycle, normalized platform and type", () => {
  const rows = [
    topic(),
    topic({
      id: "two",
      keyword: "品牌问题",
      search_prompt: "度亘的口碑如何？",
      monitoring_enabled: false,
      topic_type: "brand",
    }),
  ];
  const meta = { groups: { one: "选购问题" }, followed: [] };
  const filter = {
    q: "激光",
    group: "选购问题",
    state: "enabled",
    platform: "deepseek-web",
    type: "industry",
  };
  assert.deepEqual(
    filterMonitoringQuestions(rows, meta, filter).map((row) => row.id),
    ["one"],
  );
  assert.equal(
    filterMonitoringQuestions(rows, meta, {
      ...filter,
      platform: "deepseek-app",
    }).length,
    0,
  );
  assert.equal(
    filterMonitoringQuestions(rows, meta, { ...filter, q: "选购问题" }).length,
    1,
  );
});

test("group rename and removal update implicit memberships and preserve competitor follows", () => {
  const rows = [topic(), topic({ id: "two", keyword: "其他问题" })];
  const meta: UWorkspaceMeta = {
    groups: {},
    followed: ["竞品A"],
    question_groups: ["空分组"],
  };
  const renamed = renameMonitoringGroup(meta, rows, "行业问题", "选购问题");
  assert.equal(renamed.groups.one, "选购问题");
  assert.deepEqual(renamed.followed, ["竞品A"]);
  assert.deepEqual(monitoringGroups(rows, renamed), [
    "空分组",
    "选购问题",
    "其他问题",
  ]);
  const removed = renameMonitoringGroup(renamed, rows, "选购问题", "");
  assert.equal(removed.groups.one, "");
  assert.equal(monitoringGroups(rows, removed).includes("行业问题"), false);
  assert.deepEqual(meta.groups, {});
});
