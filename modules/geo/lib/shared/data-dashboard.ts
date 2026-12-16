import type { UBundle, UCompetitor, UTrend } from "./unicorn";
import { weightedAverage } from './unicorn';

export const DATA_DASHBOARD_PLATFORMS = [
  { id: "deepseek-app", product: "DeepSeek", channel: "APP", color: "#2563eb" },
  { id: "deepseek-web", product: "DeepSeek", channel: "网页", color: "#0891b2" },
  { id: "doubao-app", product: "豆包", channel: "APP", color: "#ea580c" },
  { id: "doubao-web", product: "豆包", channel: "网页", color: "#ca8a04" },
  { id: "yuanbao-app", product: "元宝", channel: "APP", color: "#059669" },
  { id: "yuanbao-web", product: "元宝", channel: "网页", color: "#0d9488" },
  { id: "wenxin-app", product: "文心一言", channel: "APP", color: "#db2777" },
  { id: "wenxin-web", product: "文心一言", channel: "网页", color: "#e11d48" },
  { id: "qianwen-app", product: "千问", channel: "APP", color: "#7c3aed" },
  { id: "qianwen-web", product: "千问", channel: "网页", color: "#4f46e5" },
] as const;

export const DATA_DASHBOARD_PRODUCTS = [
  { id: "deepseek", product: "DeepSeek", color: "#2563eb" },
  { id: "doubao", product: "豆包", color: "#ea580c" },
  { id: "yuanbao", product: "元宝", color: "#059669" },
  { id: "wenxin", product: "文心一言", color: "#db2777" },
  { id: "qianwen", product: "千问", color: "#7c3aed" },
] as const;

export type DashboardPlatformId =
  (typeof DATA_DASHBOARD_PLATFORMS)[number]["id"];
export type DashboardProductId =
  (typeof DATA_DASHBOARD_PRODUCTS)[number]["id"];

const PLATFORM_ID_SET = new Set<string>(
  DATA_DASHBOARD_PLATFORMS.map(({ id }) => id),
);
const PRODUCT_ID_SET = new Set<string>(
  DATA_DASHBOARD_PRODUCTS.map(({ id }) => id),
);

const LEGACY_PLATFORM_IDS: Record<string, DashboardPlatformId> = {
  deepseek: "deepseek-web",
  doubao: "doubao-app",
  yuanbao: "yuanbao-app",
  wenxin: "wenxin-web",
  qianwen: "qianwen-web",
  qwen: "qianwen-web",
  "qwen-app": "qianwen-app",
  "qwen-web": "qianwen-web",
};

export function normalizeDashboardPlatform(
  value?: string,
): DashboardPlatformId | null {
  const normalized = value?.trim().toLowerCase() || "";
  const id = LEGACY_PLATFORM_IDS[normalized] || normalized;
  return PLATFORM_ID_SET.has(id) ? (id as DashboardPlatformId) : null;
}

export function dashboardProduct(value?: string) {
  const id = normalizeDashboardPlatform(value);
  return id ? id.replace(/-(app|web)$/, "") : null;
}

export function dashboardProductPlatformIds(
  value?: string,
): DashboardPlatformId[] {
  const normalized = value?.trim().toLowerCase() || "";
  const product = PRODUCT_ID_SET.has(normalized)
    ? normalized
    : dashboardProduct(value);
  return product
    ? DATA_DASHBOARD_PLATFORMS.filter((platform) =>
        platform.id.startsWith(`${product}-`),
      ).map((platform) => platform.id)
    : [];
}

export function dashboardPlatformLabel(value: string) {
  const id = normalizeDashboardPlatform(value);
  return DATA_DASHBOARD_PLATFORMS.find(platform => platform.id === id)?.product || value;
}

/** Group display records by product; keep each observation and its sample weight. */
export function productVisibilityRows(bundle?: Pick<UBundle, "trend" | "ranks">) {
  return {
    trend: (bundle?.trend || []).flatMap(row => {
      const platform = dashboardProduct(row.platform);
      return platform ? [{...row, platform}] : [];
    }),
    ranks: (bundle?.ranks || []).flatMap(row => {
      const platform = dashboardProduct(row.platform);
      return platform ? [{...row, platform}] : [];
    }),
  };
}

export type DashboardPlatformStats = {
  id: DashboardPlatformId | DashboardProductId;
  snapshotCount: number;
  mentionRate: number | null;
  firstRate: number | null;
  top3Rate: number | null;
  rankScore: number | null;
  sentimentScore: number | null;
  voiceShare: number | null;
  hasData: boolean;
};

export type DashboardTrendPoint = {
  date: string;
  mentionRate: number | null;
  firstRate: number | null;
  top3Rate: number | null;
};

export type DashboardSentimentPoint = {
  date: string;
  healthScore: number | null;
  positiveRate: number | null;
  negativeRate: number | null;
};

export type DashboardOverview = {
  snapshotCount: number;
  mentionRate: number | null;
  firstRate: number | null;
  top3Rate: number | null;
  rankScore: number | null;
  sentimentScore: number | null;
  sentimentLabel: string;
  sentimentTotal: number;
};

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sentimentScore(row?: {
  positive: number;
  neutral: number;
  negative: number;
  total: number;
}) {
  if (!row || !finite(row.total) || row.total <= 0) return null;
  return (row.positive * 100 + row.neutral * 50) / row.total;
}

function normalizedTrend(rows: UTrend[]) {
  return rows.flatMap((row) => {
    const platform = normalizeDashboardPlatform(row.platform);
    return platform ? [{ ...row, platform }] : [];
  });
}

export function buildDataDashboard(
  visibilityBundle?: Pick<UBundle, "trend" | "metrics">,
  sentimentBundle?: Pick<UBundle, "sentiment">,
  competitorRows: UCompetitor[] = [],
  groupBy: 'channel' | 'product' = 'channel',
) {
  const summary = visibilityBundle?.metrics;
  const group = groupBy === 'product' ? dashboardProduct : normalizeDashboardPlatform;
  const trends = normalizedTrend(visibilityBundle?.trend || []);
  const sentiment = sentimentBundle?.sentiment;
  const sentimentRows = new Map<string, {
    positive: number;
    neutral: number;
    negative: number;
    total: number;
  }>();

  for (const row of sentiment?.by_platform || []) {
    const platform = group(row.platform);
    if (!platform) continue;
    const current = sentimentRows.get(platform) || {
      positive: 0,
      neutral: 0,
      negative: 0,
      total: 0,
    };
    current.positive += Number(row.positive) || 0;
    current.neutral += Number(row.neutral) || 0;
    current.negative += Number(row.negative) || 0;
    current.total += Number(row.total) || 0;
    sentimentRows.set(platform, current);
  }

  const brandMentions = new Map<string, number>();
  const totalMentions = new Map<string, number>();
  for (const competitor of competitorRows) {
    for (const [rawPlatform, rawCount] of Object.entries(
      competitor.platform_mentions || {},
    )) {
      const platform = group(rawPlatform);
      const count = Number(rawCount);
      if (!platform || !finite(count) || count < 0) continue;
      totalMentions.set(platform, (totalMentions.get(platform) || 0) + count);
      if (competitor.is_our_brand) {
        brandMentions.set(platform, (brandMentions.get(platform) || 0) + count);
      }
    }
  }

  const catalog = groupBy === 'product' ? DATA_DASHBOARD_PRODUCTS : DATA_DASHBOARD_PLATFORMS;
  const platforms: DashboardPlatformStats[] = catalog.map(
    ({ id }) => {
      const rows = trends.filter((row) => group(row.platform) === id);
      const metrics = summary?.platform_metrics?.find(p => p.platform === id);
      const snapshotCount = metrics?.snapshot_count ?? rows.reduce(
        (sum, row) => sum + (finite(row.snapshot_count) ? row.snapshot_count : 0),
        0,
      );
      const platformSentiment = sentimentRows.get(id);
      const mentions = totalMentions.get(id) || 0;
      const ownMentions = brandMentions.get(id);
      const voiceShare = mentions > 0 && ownMentions !== undefined
        ? (ownMentions / mentions) * 100
        : null;
      const mentionRate = metrics ? metrics.mention_rate : weightedAverage(rows, "mention_rate_pct");
      const firstRate = metrics ? metrics.first_rate : weightedAverage(rows, "first_place_rate_pct");
      const top3Rate = metrics ? metrics.top3_rate : weightedAverage(rows, "top3_rate_pct");
      const rankScore = weightedAverage(rows, "avg_rank_score");
      const sentiment = sentimentScore(platformSentiment);

      return {
        id,
        snapshotCount,
        mentionRate,
        firstRate,
        top3Rate,
        rankScore,
        sentimentScore: sentiment,
        voiceShare,
        hasData:
          snapshotCount > 0 ||
          (platformSentiment?.total || 0) > 0 ||
          ownMentions !== undefined,
      };
    },
  );

  const total = sentiment?.total;
  const overallSentimentScore = sentimentScore(total);
  const totalSentiment = finite(total?.total) ? total.total : 0;
  const sentimentLabel = sentiment?.health_label || (
    overallSentimentScore === null
      ? "暂无数据"
      : overallSentimentScore >= 80
        ? "口碑健康"
        : overallSentimentScore >= 60
          ? "口碑良好"
          : overallSentimentScore >= 40
            ? "口碑一般"
            : "需要关注"
  );

  const dates = new Map<string, UTrend[]>();
  for (const row of trends) {
    dates.set(row.date, [...(dates.get(row.date) || []), row]);
  }
  const trend: DashboardTrendPoint[] = [...dates]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, rows]) => ({
      date,
      mentionRate: weightedAverage(rows, "mention_rate_pct"),
      firstRate: weightedAverage(rows, "first_place_rate_pct"),
      top3Rate: weightedAverage(rows, "top3_rate_pct"),
    }));

  const sentimentTrend: DashboardSentimentPoint[] =
    (sentiment?.trend || []).map((row) => {
      const rowTotal = Number(row.total) || 0;
      const positive = Number(row.positive) || 0;
      const neutral = Number(row.neutral) || 0;
      const negative = Number(row.negative) || 0;
      return {
        date: row.date,
        healthScore: sentimentScore({
          positive,
          neutral,
          negative,
          total: rowTotal,
        }),
        positiveRate: rowTotal > 0 ? (positive / rowTotal) * 100 : null,
        negativeRate: rowTotal > 0 ? (negative / rowTotal) * 100 : null,
      };
    });

  const snapshotCount = trends.reduce(
    (sum, row) => sum + (finite(row.snapshot_count) ? row.snapshot_count : 0),
    0,
  );
  const overview: DashboardOverview = {
    snapshotCount: summary?.snapshot_count ?? snapshotCount,
    mentionRate: summary ? summary.mention_rate : weightedAverage(trends, "mention_rate_pct"),
    firstRate: summary ? summary.first_rate : weightedAverage(trends, "first_place_rate_pct"),
    top3Rate: summary ? summary.top3_rate : weightedAverage(trends, "top3_rate_pct"),
    rankScore: weightedAverage(trends, "avg_rank_score"),
    sentimentScore: overallSentimentScore,
    sentimentLabel,
    sentimentTotal: totalSentiment,
  };

  return { overview, platforms, trend, sentimentTrend };
}
