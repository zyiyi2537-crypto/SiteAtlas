import { useCallback } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ALL_PROVIDERS,
  PROVIDER_LABELS,
  COUNTRY_LABELS,
  type ScrapeRun,
} from "@/components/dashboard/types";

// Brand-ish accent per engine, chosen to stay legible in both themes.
const PROVIDER_COLORS: Record<string, string> = {
  deepseek: "#4d6bfe",
  doubao: "#20b8cd",
  yuanbao: "#10a37f",
  wenxin: "#4285f4",
  qwen: "#7c5bbf",
};

type VisibilityAnalyticsTabProps = {
  data: Array<{ day: string; visibility: number }>;
  runs: ScrapeRun[];
};

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function VisibilityAnalyticsTab({
  data,
  runs,
}: VisibilityAnalyticsTabProps) {
  const exportRunsCsv = useCallback(() => {
    const header =
      "日期,服务商,国家,提示词,可见度得分,情感,品牌提及,竞品提及,来源数\n";
    const rows = runs
      .map((r) =>
        [
          r.createdAt,
          r.provider,
          r.country || "US",
          `"${r.prompt.replace(/"/g, '""')}"`,
          r.visibilityScore ?? 0,
          r.sentiment ?? "",
          (r.brandMentions ?? []).join("; "),
          (r.competitorMentions ?? []).join("; "),
          r.sources.length,
        ].join(","),
      )
      .join("\n");
    downloadCsv(
      `aeo-runs-${new Date().toISOString().slice(0, 10)}.csv`,
      header + rows,
    );
  }, [runs]);

  const exportTrendCsv = useCallback(() => {
    const header = "日期,平均可见度 (%)\n";
    const rows = data.map((d) => `${d.day},${d.visibility}`).join("\n");
    downloadCsv(
      `aeo-trend-${new Date().toISOString().slice(0, 10)}.csv`,
      header + rows,
    );
  }, [data]);

  // Sentiment distribution
  const sentimentCounts = runs.reduce(
    (acc, r) => {
      const s = r.sentiment ?? "neutral";
      acc[s] = (acc[s] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  // Per-engine average visibility, highest first.
  const byProvider = ALL_PROVIDERS.map((provider) => {
    const rs = runs.filter((r) => r.provider === provider);
    const avg = rs.length
      ? Math.round(
          rs.reduce((a, r) => a + (r.visibilityScore ?? 0), 0) / rs.length,
        )
      : 0;
    return { provider, avg, count: rs.length };
  })
    .filter((x) => x.count > 0)
    .sort((a, b) => b.avg - a.avg);

  // Per-country average visibility, highest first (geo-scoped runs only).
  const byCountry = Object.values(
    runs.reduce(
      (acc, r) => {
        const code = r.country || "US";
        if (!acc[code]) acc[code] = { code, sum: 0, count: 0 };
        acc[code].sum += r.visibilityScore ?? 0;
        acc[code].count += 1;
        return acc;
      },
      {} as Record<string, { code: string; sum: number; count: number }>,
    ),
  )
    .map((c) => ({ code: c.code, avg: Math.round(c.sum / c.count) }))
    .sort((a, b) => b.avg - a.avg);

  return (
    <div className="space-y-4">
      {/* 各 AI 引擎可见度 */}
      <div className="rounded-lg border border-th-border bg-th-card p-4">
        <div className="mb-3 text-xs font-medium uppercase tracking-wider text-th-text-muted">
          各 AI 引擎可见度
        </div>
        {byProvider.length === 0 ? (
          <p className="text-sm text-th-text-muted">
            运行提示词，查看各 AI 引擎如何为你的品牌排名。
          </p>
        ) : (
          <div className="space-y-2.5">
            {byProvider.map(({ provider, avg }) => (
              <div key={provider} className="flex items-center gap-3">
                <span className="flex w-28 shrink-0 items-center gap-1.5 text-sm text-th-text">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: PROVIDER_COLORS[provider] }}
                  />
                  {PROVIDER_LABELS[provider]}
                </span>
                <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-th-card-alt">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full transition-all"
                    style={{
                      width: `${avg}%`,
                      backgroundColor: PROVIDER_COLORS[provider],
                    }}
                  />
                </div>
                <span className="w-10 shrink-0 text-right text-sm font-semibold tabular-nums text-th-text">
                  {avg}%
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 各国家可见度 */}
      {byCountry.length > 0 && (
        <div className="rounded-lg border border-th-border bg-th-card p-4">
          <div className="mb-3 text-xs font-medium uppercase tracking-wider text-th-text-muted">
            各国家可见度
          </div>
          <div className="space-y-2.5">
            {byCountry.map(({ code, avg }) => (
              <div key={code} className="flex items-center gap-3">
                <span className="w-28 shrink-0 text-sm text-th-text">
                  {code} — {COUNTRY_LABELS[code] ?? code}
                </span>
                <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-th-card-alt">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-th-accent transition-all"
                    style={{ width: `${avg}%` }}
                  />
                </div>
                <span className="w-10 shrink-0 text-right text-sm font-semibold tabular-nums text-th-text">
                  {avg}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sentiment distribution */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {(["positive", "neutral", "negative", "mixed", "not-mentioned"] as const).map(
          (s) => {
            const colors: Record<string, string> = {
              positive: "text-th-success",
              neutral: "text-th-text-accent",
              negative: "text-th-danger",
              mixed: "text-th-warning",
              "not-mentioned": "text-th-text-muted",
            };
            return (
              <div
                key={s}
                className="rounded-lg border border-th-border bg-th-card px-3 py-2.5"
              >
                <div className="text-xs uppercase tracking-wider text-th-text-muted">
                  {{ positive: "正面", neutral: "中性", negative: "负面", mixed: "褒贬不一", "not-mentioned": "未提及" }[s]}
                </div>
                <div className={`mt-0.5 text-xl font-bold ${colors[s]}`}>
                  {sentimentCounts[s] || 0}
                </div>
              </div>
            );
          },
        )}
      </div>

      {/* Chart */}
      {data.length === 0 ? (
        <div className="rounded-lg border border-th-border bg-th-card-alt p-8 text-center text-sm text-th-text-secondary">
          暂无趋势数据。运行提示词后即可查看可见度趋势。
        </div>
      ) : (
        <div className="h-80 w-full rounded-lg border border-th-border bg-th-card-alt p-2">
          <ResponsiveContainer minHeight={200} initialDimension={{ width: 320, height: 320 }}>
            <LineChart data={data}>
              <CartesianGrid
                stroke="var(--th-chart-grid)"
                strokeDasharray="3 3"
              />
              <XAxis
                dataKey="day"
                tick={{ fill: "var(--th-chart-axis)", fontSize: 12 }}
              />
              <YAxis
                domain={[0, 100]}
                tick={{ fill: "var(--th-chart-axis)", fontSize: 12 }}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--th-card)",
                  border: "1px solid var(--th-border)",
                  borderRadius: "8px",
                  color: "var(--th-text)",
                }}
              />
              <Line
                type="monotone"
                dataKey="visibility"
                name="平均可见度 %"
                stroke="var(--th-accent)"
                strokeWidth={2.5}
                dot={{ r: 3, fill: "var(--th-accent)" }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Export buttons */}
      <div className="flex gap-2">
        <button
          onClick={exportRunsCsv}
          disabled={runs.length === 0}
          className="bd-chip rounded-lg px-4 py-2 text-sm disabled:opacity-40"
        >
          导出全部运行记录 (CSV)
        </button>
        <button
          onClick={exportTrendCsv}
          disabled={data.length === 0}
          className="bd-chip rounded-lg px-4 py-2 text-sm disabled:opacity-40"
        >
          导出趋势数据 (CSV)
        </button>
      </div>
    </div>
  );
}
