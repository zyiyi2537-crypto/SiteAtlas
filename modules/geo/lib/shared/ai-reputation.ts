import {
  DATA_DASHBOARD_PRODUCTS,
  dashboardProduct,
} from "./data-dashboard";
import type { USentiment, USentimentRow, UTopic } from "./unicorn";

export type Sentiment = "positive" | "neutral" | "negative";
export type ReputationTopicSort = "health" | "negative" | "total";

export function reputationStats(
  row?: Partial<USentimentRow>,
  score?: number | null,
) {
  const total =
    typeof row?.total === "number" && Number.isFinite(row.total)
      ? Math.max(0, row.total)
      : 0;
  const count = (key: Sentiment) =>
    typeof row?.[key] === "number" && Number.isFinite(row[key])
      ? Math.max(0, row[key])
      : 0;
  const positive = count("positive"),
    neutral = count("neutral"),
    negative = count("negative");
  return {
    positive,
    neutral,
    negative,
    total,
    health: total
      ? typeof score === "number" && Number.isFinite(score)
        ? score
        : (positive * 100 + neutral * 50) / total
      : null,
    positiveRate: total ? (positive / total) * 100 : null,
    neutralRate: total ? (neutral / total) * 100 : null,
    negativeRate: total ? (negative / total) * 100 : null,
  };
}

export function reputationColor(score: number | null) {
  return score == null
    ? "#f1f5f9"
    : score >= 80
      ? "#10b981"
      : score >= 65
        ? "#34d399"
        : score >= 50
          ? "#fef08a"
          : score >= 35
            ? "#fdba74"
            : "#fb7185";
}

export function reputationPlatformLabel(platform: string) {
  const product = dashboardProduct(platform);
  const match = DATA_DASHBOARD_PRODUCTS.find((item) => item.id === product);
  return match?.product || platform;
}

function mergeRows<T extends USentimentRow>(rows: T[]) {
  const totals = rows.reduce(
    (sum, row) => ({
      positive: sum.positive + row.positive,
      neutral: sum.neutral + row.neutral,
      negative: sum.negative + row.negative,
      total: sum.total + row.total,
    }),
    { positive: 0, neutral: 0, negative: 0, total: 0 },
  );
  const samples = rows.filter(
    (row) =>
      row.total > 0 &&
      typeof row.avg_score === "number" &&
      Number.isFinite(row.avg_score),
  );
  const weight = samples.reduce((sum, row) => sum + row.total, 0);
  return {
    ...totals,
    avgScore: weight
      ? samples.reduce((sum, row) => sum + row.avg_score! * row.total, 0) /
        weight
      : null,
    ...reputationStats(totals),
  };
}

export function buildReputationModel(
  sentiment: USentiment | undefined,
  topics: UTopic[] = [],
) {
  const platformGroups = new Map<string, USentimentRow[]>();
  for (const row of sentiment?.by_platform || []) {
    const product = dashboardProduct(row.platform);
    if (product)
      platformGroups.set(product, [
        ...(platformGroups.get(product) || []),
        row,
      ]);
  }
  const platforms = DATA_DASHBOARD_PRODUCTS.flatMap((platform) => {
    const rows = platformGroups.get(platform.id);
    return rows?.length ? [{ ...platform, ...mergeRows(rows) }] : [];
  });
  const topicMap = new Map<
    string,
    {
      id: string;
      title: string;
      prompt: string;
      total: number;
      positive: number;
      neutral: number;
      negative: number;
      health: number | null;
      avgScore: number | null;
    }
  >();
  for (const row of [
    ...(sentiment?.heatmap?.topics || []),
    ...(sentiment?.by_topic || []),
  ]) {
    if (!row.topic_id) continue;
    const configured = topics.find((item) => item.id === row.topic_id);
    const stat = reputationStats("total" in row ? row : undefined);
    const previous = topicMap.get(row.topic_id);
    topicMap.set(row.topic_id, {
      id: row.topic_id,
      title: configured?.keyword || row.keyword || row.topic_id,
      prompt: configured?.search_prompt || "",
      ...stat,
      avgScore:
        "avg_score" in row && row.total > 0 && typeof row.avg_score === "number"
          ? row.avg_score
          : (previous?.avgScore ?? null),
    });
  }
  const cellGroups = new Map<string, USentimentRow[]>();
  for (const row of sentiment?.heatmap?.cells || []) {
    const product = dashboardProduct(row.platform);
    if (!product) continue;
    const key = `${row.topic_id}:${product}`;
    cellGroups.set(key, [...(cellGroups.get(key) || []), row]);
  }
  const cells = new Map(
    [...cellGroups].map(([key, rows]) => [key, mergeRows(rows)]),
  );
  const chart = [...(sentiment?.trend || [])]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((row) => ({
      date: row.date,
      ...reputationStats(row, row.health_score),
    }));
  return {
    overall: reputationStats(sentiment?.total, sentiment?.health_score),
    platforms,
    topics: [...topicMap.values()],
    cells,
    chart,
  };
}

export function rankReputationTopics<
  T extends {
    title: string;
    total: number;
    negative: number;
    health: number | null;
  },
>(topics: T[], sort: ReputationTopicSort) {
  return [...topics].sort((a, b) => {
    if (sort === "health") {
      if (a.health == null || b.health == null)
        return a.health == null
          ? b.health == null
            ? a.title.localeCompare(b.title, "zh-CN")
            : 1
          : -1;
      return (
        b.health - a.health ||
        b.total - a.total ||
        a.title.localeCompare(b.title, "zh-CN")
      );
    }
    return (
      b[sort] - a[sort] ||
      b.total - a.total ||
      a.title.localeCompare(b.title, "zh-CN")
    );
  });
}
