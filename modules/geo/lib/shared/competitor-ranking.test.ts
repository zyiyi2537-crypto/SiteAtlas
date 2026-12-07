import assert from "node:assert/strict";
import test from "node:test";
import {
  competitorPeriod,
  competitorTrend,
  isFollowedCompetitor,
  rankCompetitors,
} from "./competitor-ranking";
import type { UCompetitor } from "./unicorn";

const rows: UCompetitor[] = [
  {
    entity_name: "度亘",
    mention_count: 21,
    is_our_brand: true,
    mention_rate_pct: 58,
    first_position_rate: 0,
  },
  { entity_name: "Missing", mention_count: 90 },
  {
    entity_name: "长光华芯",
    mention_count: 52,
    mention_rate_pct: 92,
    first_position_rate: 42,
  },
  {
    entity_name: "Lumentum",
    mention_count: 28,
    mention_rate_pct: 75,
    first_position_rate: 33,
  },
];

test("ranks numeric metrics, keeps unavailable values last, and preserves the source", () => {
  for (const direction of ["asc", "desc"] as const) {
    const ranked = rankCompetitors(rows, {
      sort: "first_position_rate",
      direction,
    });
    assert.equal(ranked.at(-1)?.entity_name, "Missing");
    assert.equal(
      ranked[0].entity_name,
      direction === "asc" ? "度亘" : "长光华芯",
    );
  }
  assert.equal(rows[0].entity_name, "度亘");
  assert.equal(
    rankCompetitors(rows, { sort: "mention_count", direction: "desc" })[0]
      .entity_name,
    "Missing",
  );
});

test("follow filtering normalizes names and combines with name search", () => {
  assert.equal(isFollowedCompetitor(" LUMENTUM ", ["Lumentum"]), true);
  assert.equal(isFollowedCompetitor("Lumentum", []), false);
  assert.deepEqual(
    rankCompetitors(rows, {
      sort: "mention_count",
      direction: "desc",
      onlyFollowed: true,
      followed: [" LUMENTUM ", "长光华芯"],
      search: "lume",
    }).map((row) => row.entity_name),
    ["Lumentum"],
  );
  assert.deepEqual(
    rankCompetitors(rows, {
      sort: "mention_count",
      direction: "desc",
      onlyFollowed: true,
    }),
    [],
  );
});

test("periods include the selected day and handle month/year boundaries", () => {
  assert.deepEqual(competitorPeriod(7, "2026-11-27"), {
    from: "2026-11-21",
    to: "2026-11-27",
  });
  assert.deepEqual(competitorPeriod(7, "2026-01-03"), {
    from: "2025-12-28",
    to: "2026-01-03",
  });
});

test("trend filtering preserves gaps and missing metrics without making up observations", () => {
  const points = [
    { date: "2026-11-27", count: 3 },
    { date: "2026-11-01", count: 2 },
    { date: "2026-11-21", count: 0, rank_score: 0 },
  ];
  assert.deepEqual(competitorTrend(points, "2026-11-21", "2026-11-27"), [
    points[2],
    points[0],
  ]);
  assert.equal(points[0].date, "2026-11-27");
  assert.equal(competitorTrend(points, "2026-11-22", "2026-11-26").length, 0);
});
