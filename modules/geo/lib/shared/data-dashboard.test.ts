import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDataDashboard,
  DATA_DASHBOARD_PLATFORMS,
  normalizeDashboardPlatform,
  dashboardPlatformLabel,
  dashboardProductPlatformIds,
  productVisibilityRows,
} from "./data-dashboard";
import {visibility} from './unicorn';

test('visibility groups APP and web into one named product without changing sample weights',()=>{
  const row={date:'2026-12-01',snapshot_count:1,mention_rate_pct:100,first_place_rate_pct:0};
  const input={trend:[{...row,platform:'doubao-app'},{...row,platform:'doubao-web',snapshot_count:3,mention_rate_pct:0},{...row,platform:'kimi'},{...row,platform:'antafu-web'}],
    ranks:[{date:row.date,topic_id:'q',keyword:'原始问题',platform:'doubao-app',brand_mentioned:true},{date:row.date,topic_id:'q',keyword:'原始问题',platform:'doubao-web',brand_mentioned:false},{date:row.date,topic_id:'q',keyword:'原始问题',platform:'kimi',brand_mentioned:true}]};
  const result=productVisibilityRows(input);
  assert.equal(result.trend.length,2);
  assert.deepEqual([...new Set(result.trend.map(r=>r.platform))],['doubao']);
  assert.equal(visibility(result.trend).mention,25);
  assert.equal(visibility(result.trend).count,4);
  assert.equal(result.ranks.length,2);
  assert.equal(dashboardPlatformLabel('qianwen-app'),'千问');
  assert.equal(dashboardPlatformLabel('doubao-web'),'豆包');
  assert.equal(input.trend.length,4);
});

test('archived unknown mention and rank flags are excluded from metric denominators',()=>{
  const rows=[{date:'2026-12-01',platform:'doubao-app',snapshot_count:10,mention_sample_count:1,position_sample_count:1,rank_sample_count:0,mention_rate_pct:100,first_place_rate_pct:100},
    {date:'2026-11-30',platform:'doubao-app',snapshot_count:10,mention_sample_count:10,position_sample_count:10,rank_sample_count:0,mention_rate_pct:0,first_place_rate_pct:0}];
  const stats=buildDataDashboard({trend:rows},undefined,[]);
  assert.equal(stats.overview.snapshotCount,20);
  assert.equal(stats.overview.mentionRate,100/11);
  assert.equal(stats.overview.firstRate,100/11);
  assert.equal(visibility(rows).mention,100/11);
  assert.equal(visibility(rows).rank,null);
});

test("dashboard scope contains only the five products' APP and web channels", () => {
  assert.equal(DATA_DASHBOARD_PLATFORMS.length, 10);
  assert.equal(normalizeDashboardPlatform("deepseek"), "deepseek-web");
  assert.equal(normalizeDashboardPlatform("yuanbao-app"), "yuanbao-app");
  assert.equal(normalizeDashboardPlatform("kimi-app"), null);
  assert.equal(normalizeDashboardPlatform("xhs-dots-app"), null);
  assert.deepEqual(dashboardProductPlatformIds("deepseek"), [
    "deepseek-app",
    "deepseek-web",
  ]);
  assert.deepEqual(dashboardProductPlatformIds("doubao-web"), [
    "doubao-app",
    "doubao-web",
  ]);
});

test("dashboard aggregates only scoped platforms and keeps missing channels empty", () => {
  const result = buildDataDashboard(
    {
      trend: [
        {
          date: "2026-11-26",
          platform: "deepseek",
          snapshot_count: 2,
          mention_rate_pct: 50,
          first_place_rate_pct: 0,
          top3_rate_pct: 50,
          avg_rank_score: 60,
        },
        {
          date: "2026-11-26",
          platform: "deepseek-web",
          snapshot_count: 2,
          mention_rate_pct: 100,
          first_place_rate_pct: 50,
          top3_rate_pct: 100,
          avg_rank_score: 80,
        },
        {
          date: "2026-11-26",
          platform: "kimi-app",
          snapshot_count: 5,
          mention_rate_pct: 100,
          first_place_rate_pct: 100,
          top3_rate_pct: 100,
          avg_rank_score: 100,
        },
      ],
    },
    {
      sentiment: {
        total: { positive: 3, neutral: 1, negative: 0, total: 4 },
        health_label: "口碑健康",
        by_platform: [
          { platform: "deepseek-web", positive: 3, neutral: 1, negative: 0, total: 4 },
        ],
      },
    },
    [
      {
        entity_name: "品牌",
        mention_count: 3,
        is_our_brand: true,
        platform_mentions: { deepseek: 3, "kimi-app": 9 },
      },
      {
        entity_name: "竞品",
        mention_count: 1,
        is_our_brand: false,
        platform_mentions: { "deepseek-web": 1, "kimi-app": 8 },
      },
    ],
  );

  const deepseek = result.platforms.find((row) => row.id === "deepseek-web");
  assert.equal(deepseek?.snapshotCount, 4);
  assert.equal(deepseek?.mentionRate, 75);
  assert.equal(deepseek?.sentimentScore, 87.5);
  assert.equal(deepseek?.voiceShare, 75);
  assert.equal(result.overview.snapshotCount, 4);
  assert.equal(result.overview.rankScore, 70);
  assert.equal(result.platforms.find((row) => row.id === "doubao-app")?.hasData, false);
  assert.equal(result.platforms.find((row) => row.id === "doubao-app")?.mentionRate, null);
});

test("does not report voice share when the upstream has not returned the brand row", () => {
  const result = buildDataDashboard(undefined, undefined, [
    {
      entity_name: "竞品",
      mention_count: 3,
      is_our_brand: false,
      platform_mentions: { "deepseek-web": 3 },
    },
  ]);
  const deepseek = result.platforms.find((row) => row.id === "deepseek-web");
  assert.equal(deepseek?.voiceShare, null);
  assert.equal(deepseek?.hasData, false);
});

test('product dashboard preserves channel weights and independent first and top-three bases', () => {
  const rows = [
    {date:'2026-12-01',platform:'doubao-app',snapshot_count:10,mention_sample_count:1,mention_rate_pct:100,
      first_sample_count:1,first_place_rate_pct:100,top3_sample_count:1,top3_rate_pct:100},
    {date:'2026-12-01',platform:'doubao-web',snapshot_count:10,mention_sample_count:10,mention_rate_pct:0,
      first_sample_count:3,first_place_rate_pct:0,top3_sample_count:1,top3_rate_pct:0},
  ];
  const data = buildDataDashboard({trend:rows},undefined,[],'product');
  assert.equal(data.platforms.length,5);
  const doubao = data.platforms.find(p => p.id === 'doubao')!;
  for (const stats of [data.overview, doubao]) {
    assert.equal(stats.snapshotCount,20);
    assert.equal(stats.mentionRate,100/11);
    assert.equal(stats.firstRate,25);
    assert.equal(stats.top3Rate,50);
  }
  const unknown = [rows[0],{...rows[1],mention_sample_count:null,top3_sample_count:null,position_sample_count:10}];
  const stats = buildDataDashboard({trend:unknown},undefined,[],'product').overview;
  assert.equal(stats.mentionRate,null);
  assert.equal(stats.top3Rate,null);
  assert.equal(visibility(unknown).first,25);
  assert.equal(visibility(unknown).mention,null);
});
