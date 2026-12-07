import type { UCompetitor } from "./unicorn";

export type CompetitorSort =
  | "mention_count"
  | "mention_rate_pct"
  | "first_position_rate"
  | "avg_rank_score";
export type CompetitorSortDirection = "asc" | "desc";

export function competitorKey(name: string) {
  return name.trim().normalize("NFKC").toLocaleLowerCase("zh-CN");
}

export function isFollowedCompetitor(name: string, followed: string[]) {
  return followed.some((item) => competitorKey(item) === competitorKey(name));
}

/** Sort missing metrics last in both directions. Never mutate the API response. */
export function rankCompetitors(
  rows: UCompetitor[],
  options: {
    sort: CompetitorSort;
    direction: CompetitorSortDirection;
    followed?: string[];
    onlyFollowed?: boolean;
    search?: string;
  },
) {
  const search = competitorKey(options.search || "");
  return rows
    .filter(
      (row) =>
        (!options.onlyFollowed ||
          isFollowedCompetitor(row.entity_name, options.followed || [])) &&
        (!search || competitorKey(row.entity_name).includes(search)),
    )
    .sort((a, b) => {
      const left = a[options.sort];
      const right = b[options.sort];
      const aValid = typeof left === "number" && Number.isFinite(left);
      const bValid = typeof right === "number" && Number.isFinite(right);
      if (aValid !== bValid) return aValid ? -1 : 1;
      const delta = aValid && bValid ? left - right : 0;
      return (
        (options.direction === "asc" ? delta : -delta) ||
        b.mention_count - a.mention_count ||
        a.entity_name.localeCompare(b.entity_name, "zh-CN")
      );
    });
}

export function competitorPeriod(days: number, today: string) {
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { from: start.toISOString().slice(0, 10), to: today };
}

/** Keep the real dates and gaps; an unavailable observation is not a zero. */
export function competitorTrend(
  rows: NonNullable<UCompetitor["daily_trend"]>,
  from: string,
  to: string,
) {
  return rows
    .filter((row) => row.date >= from && row.date <= to)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
}
