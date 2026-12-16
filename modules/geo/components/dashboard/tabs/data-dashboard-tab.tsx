"use client";

import { useMemo, useState } from "react";
import { useGeoRemote } from '@/lib/client/geo-upstream';
import {
  CartesianGrid,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  buildDataDashboard,
  DATA_DASHBOARD_PLATFORMS,
  DATA_DASHBOARD_PRODUCTS,
  type DashboardPlatformStats,
} from "@/lib/shared/data-dashboard";
import type { UBundle } from "@/lib/shared/unicorn";


const panelClass = "rounded-lg border border-th-border bg-th-card";
const trendColors = {
  mention: "#2563eb",
  top3: "#0d9488",
  first: "#ea580c",
  health: "#0f766e",
  positive: "#16a34a",
  negative: "#e11d48",
};

function periodLabel(days: number) {
  return `近 ${days} 天`;
}

function metric(value: number | null, suffix = "") {
  return value == null || !Number.isFinite(value)
    ? "—"
    : `${value.toFixed(suffix === "%" ? 2 : 1)}${suffix}`;
}


function PeriodSelect({
  days,
  onChange,
}: {
  days: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-th-text-muted">
      <span>统计周期</span>
      <select
        aria-label="数据大盘统计周期"
        className="bd-input rounded-lg px-2.5 py-2 text-sm text-th-text"
        value={days}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        <option value={7}>近 7 天</option>
        <option value={30}>近 30 天</option>
        <option value={90}>近 90 天</option>
      </select>
    </label>
  );
}

function OverviewMetric({
  label,
  value,
  hint,
  color,
}: {
  label: string;
  value: string;
  hint: string;
  color: string;
}) {
  return (
    <div className="min-w-0 border-b border-th-border px-3 py-3 sm:border-b-0 sm:border-r sm:last:border-r-0">
      <div className="flex min-h-8 items-start gap-2 text-xs leading-4 text-th-text-muted">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        <span className="min-w-0 break-words">{label}</span>
      </div>
      <div className="mt-2 truncate text-xl font-semibold tabular-nums text-th-text">{value}</div>
      <div className="mt-1 min-h-8 break-words text-[10px] leading-4 text-th-text-muted">{hint}</div>
    </div>
  );
}

function DashboardTrendChart({
  title,
  description,
  rows,
  series,
  onOpenDetails,
}: {
  title: string;
  description: string;
  rows: Array<Record<string, string | number | null>>;
  series: Array<{ key: string; name: string; color: string }>;
  onOpenDetails?: () => void;
}) {
  const hasSeriesData = rows.some((row) =>
    series.some((item) => typeof row[item.key] === "number"),
  );
  return (
    <section className={`${panelClass} min-w-0 overflow-hidden`}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-th-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-th-text">{title}</h2>
          <p className="mt-1 text-xs text-th-text-muted">{description}</p>
        </div>
        {onOpenDetails && (
          <button
            type="button"
            className="text-xs font-medium text-th-text-accent hover:underline"
            onClick={onOpenDetails}
          >
            查看详细数据 <span aria-hidden="true">→</span>
          </button>
        )}
      </header>
      <div className="h-[270px] px-2 py-3 sm:h-[300px] sm:px-4">
        {hasSeriesData ? (
          <ResponsiveContainer
            width="100%"
            height="100%"
            minHeight={240}
            initialDimension={{ width: 520, height: 270 }}
          >
            <LineChart data={rows} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
              <CartesianGrid stroke="var(--th-chart-grid)" strokeDasharray="3 3" />
              <XAxis
                dataKey="date"
                tickFormatter={(value: string) => value.slice(5)}
                tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }}
                minTickGap={24}
              />
              <YAxis
                domain={[0, 100]}
                tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }}
                tickFormatter={(value: number) => `${value}%`}
              />
              <Tooltip
                labelFormatter={(value) => String(value)}
                formatter={(value, name) => [
                  typeof value === "number" ? `${value.toFixed(1)}%` : "—",
                  name,
                ]}
                contentStyle={{
                  backgroundColor: "var(--th-card)",
                  border: "1px solid var(--th-border)",
                  borderRadius: "8px",
                  color: "var(--th-text)",
                }}
              />
              {series.map((item) => (
                <Line
                  key={item.key}
                  type="monotone"
                  dataKey={item.key}
                  name={item.name}
                  stroke={item.color}
                  strokeWidth={2}
                  dot={rows.length <= 14 ? { r: 2.5 } : false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-th-text-muted">
            当前统计周期暂无趋势数据
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-th-border px-4 py-2.5">
        {series.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-2 text-xs text-th-text-secondary">
            <span className="h-0.5 w-3 rounded" style={{ backgroundColor: item.color }} />
            {item.name}
          </span>
        ))}
      </div>
    </section>
  );
}

function PlatformMetricCard({
  platform,
  stats,
  onOpenDetails,
}: {
  platform: (typeof DATA_DASHBOARD_PRODUCTS)[number];
  stats: DashboardPlatformStats;
  onOpenDetails: () => void;
}) {
  const radarData = [
    { metric: "声量", value: stats.voiceShare },
    { metric: "提及率", value: stats.mentionRate },
    { metric: "首位", value: stats.firstRate },
    { metric: "前 3", value: stats.top3Rate },
    { metric: "口碑", value: stats.sentimentScore },
  ];
  const metricRows = [
    { label: "声量份额", value: metric(stats.voiceShare, "%") },
    { label: "提及率", value: metric(stats.mentionRate, "%") },
    { label: "首位提及率", value: metric(stats.firstRate, "%") },
    { label: "前 3 提及率", value: metric(stats.top3Rate, "%") },
    { label: "口碑分", value: metric(stats.sentimentScore) },
  ];

  return (
    <article className={`${panelClass} min-w-0 overflow-hidden`}>
      <header className="flex min-h-12 items-center justify-between gap-3 border-b border-th-border px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-th-border bg-th-card-alt text-[10px] font-bold text-th-text"
            aria-hidden="true"
          >
            {platform.product === "DeepSeek" ? "DS" : platform.product.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-th-text">
              {platform.product}
            </h3>
            <p className="text-[11px] text-th-text-muted">
              {stats.hasData ? `${stats.snapshotCount} 次对话` : "暂无采集数据"}
            </p>
          </div>
        </div>
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: platform.color }} />
      </header>

      <div className="grid grid-cols-1 items-center gap-1 px-3 pt-2 sm:grid-cols-[minmax(110px,0.85fr)_minmax(0,1.15fr)]">
        <div className="h-[130px] min-w-0 sm:h-[170px]">
          {stats.hasData ? (
            <ResponsiveContainer
              width="100%"
              height="100%"
              minHeight={160}
              initialDimension={{ width: 300, height: 150 }}
            >
              <RadarChart data={radarData} outerRadius="66%">
                <PolarGrid stroke="var(--th-chart-grid)" />
                <PolarAngleAxis
                  dataKey="metric"
                  tick={{ fill: "var(--th-chart-axis)", fontSize: 9 }}
                />
                <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                <Radar
                  dataKey="value"
                  name="指标"
                  stroke={platform.color}
                  fill={platform.color}
                  fillOpacity={0.18}
                  strokeWidth={2}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Tooltip
                  formatter={(value) => [typeof value === "number" ? `${value.toFixed(1)}%` : "—", "得分"]}
                  contentStyle={{
                    backgroundColor: "var(--th-card)",
                    border: "1px solid var(--th-border)",
                    borderRadius: "8px",
                    color: "var(--th-text)",
                  }}
                />
              </RadarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-th-text-muted">
              暂无数据
            </div>
          )}
        </div>
        <dl className="grid grid-cols-3 gap-x-2 gap-y-2 py-2 sm:grid-cols-2 sm:gap-x-3">
          {metricRows.map((row) => (
            <div key={row.label} className="min-w-0 border-b border-th-border pb-1.5">
              <dt className="truncate text-[10px] text-th-text-muted">{row.label}</dt>
              <dd className="mt-0.5 truncate text-xs font-semibold tabular-nums text-th-text">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-th-border px-3 py-2.5 text-[11px] text-th-text-muted">
        <span title="按上游返回的我方品牌和竞品分平台提及量计算。">声量份额按提及量统计</span>
        <button
          type="button"
          className="shrink-0 font-medium text-th-text-accent hover:underline"
          onClick={onOpenDetails}
        >
          可见度分析 <span aria-hidden="true">→</span>
        </button>
      </div>
    </article>
  );
}

export function DataDashboardTab({
  brandId,
  brandName,
  demoMode,
  onOpenVisibility,
  onOpenWorkspace,
}: {
  brandId?: string;
  brandName: string;
  demoMode: boolean;
  onOpenVisibility: () => void;
  onOpenWorkspace: () => void;
}) {
  const [days, setDays] = useState(7);
  const [refreshToken, setRefreshToken] = useState(0);
  const platformQuery=encodeURIComponent(DATA_DASHBOARD_PLATFORMS.map(({id})=>id).join(','));
  const path=(view:string)=>brandId&&!demoMode?`/brands/${encodeURIComponent(brandId)}/data?days=${days}&platform=${platformQuery}&view=${view}`:null;
  const visibilityData=useGeoRemote<UBundle>(path('visibility'),refreshToken);
  const sentimentData=useGeoRemote<UBundle>(path('sentiment'),refreshToken);
  const competitorData=useGeoRemote<UBundle>(path('competitors'),refreshToken);
  const remote={visibility:visibilityData.value,sentiment:sentimentData.value,competitors:competitorData.value};
  const loading=visibilityData.loading||sentimentData.loading||competitorData.loading;
  const dashboard = useMemo(
    () =>
      buildDataDashboard(
        remote.visibility,
        remote.sentiment,
        remote.competitors?.competitors,
        "product",
      ),
    [remote.competitors, remote.sentiment, remote.visibility],
  );
  const errors=[...new Set([visibilityData,sentimentData,competitorData].flatMap(r=>[r.error,...Object.values(r.value?.errors||{})]).filter((v):v is string=>Boolean(v)))];
  const hasAnyResponse = Boolean(
    remote.visibility || remote.sentiment || remote.competitors,
  );
  const visiblePlatforms = DATA_DASHBOARD_PRODUCTS.flatMap((platform) => {
    const stats = dashboard.platforms.find((item) => item.id === platform.id);
    return stats?.hasData ? [{ platform, stats }] : [];
  });

  if (!brandId || demoMode) {
    return (
      <section className={`${panelClass} px-5 py-10 text-center`}>
        <h2 className="text-base font-semibold text-th-text">
          {demoMode ? "当前工作区未连接实时数据" : "请选择品牌工作区"}
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-th-text-muted">
          {demoMode
            ? "配置数据接口并新增品牌后，数据大盘会展示所选统计周期内的真实监测数据。"
            : "在左上角选择已有品牌，或新增品牌并创建独立工作区后，即可查看平台表现。"}
        </p>
        <button type="button" className="bd-btn-primary mt-4 rounded-lg px-3 py-2 text-sm" onClick={onOpenWorkspace}>
          选择或新增品牌
        </button>
      </section>
    );
  }

  const overview = dashboard.overview;
  const overviewMetrics = [
    {
      label: "品牌 AI 健康度",
      value: metric(overview.sentimentScore),
      hint: overview.sentimentLabel,
      color: "#2563eb",
    },
    {
      label: "对话次数",
      value: loading
        ? "…"
        : remote.visibility
          ? overview.snapshotCount.toLocaleString("zh-CN")
          : "—",
      hint: remote.visibility?.metrics?.qualified_round_count != null && remote.visibility.metrics.data_source !== 'aggregate'
        ? `${periodLabel(days)}内有效采集 · 已归档 ${remote.visibility.metrics.qualified_round_count} 轮达标`
        : `${periodLabel(days)}内有效采集`,
      color: "#7c3aed",
    },
    {
      label: "提及率",
      value: metric(overview.mentionRate, "%"),
      hint: remote.visibility?.metrics?.classified_count != null
        ? `${remote.visibility.metrics.mentioned_count ?? '—'} 条提及 / ${remote.visibility.metrics.classified_count} 条已判定 · ${remote.visibility.metrics.pending_count ?? '未知'} 条待判定`
        : "已判定样本数未知",
      color: "#059669",
    },
    {
      label: "首位提及率",
      value: metric(overview.firstRate, "%"),
      hint: "品牌排在首位的对话占比",
      color: "#ea580c",
    },
    {
      label: "前 3 提及率",
      value: metric(overview.top3Rate, "%"),
      hint: "品牌进入前三的对话占比",
      color: "#0891b2",
    },
    {
      label: "口碑样本",
      value: loading
        ? "…"
        : remote.sentiment?.sentiment
          ? overview.sentimentTotal.toLocaleString("zh-CN")
          : "—",
      hint: "纳入口碑统计的品牌提及",
      color: "#e11d48",
    },
  ];

  const visibilityChartRows = dashboard.trend.map((row) => ({
    date: row.date,
    mentionRate: row.mentionRate,
    top3Rate: row.top3Rate,
    firstRate: row.firstRate,
  }));
  const sentimentChartRows = dashboard.sentimentTrend.map((row) => ({
    date: row.date,
    healthScore: row.healthScore,
    positiveRate: row.positiveRate,
    negativeRate: row.negativeRate,
  }));
  const syncTimes = ([
        remote.visibility?.synced_at,
        remote.sentiment?.synced_at,
        remote.competitors?.synced_at,
      ]
  ).filter((value): value is string => Boolean(value));
  const syncedAt = syncTimes.length
    ? new Date([...syncTimes].sort().at(-1)!).toLocaleString("zh-CN", { hour12: false })
    : "尚无同步记录";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-th-text">{brandName || "品牌"} · 数据大盘</h2>
          <p className="mt-1 text-xs text-th-text-muted">
            {periodLabel(days)} · 仅统计 DeepSeek、豆包、元宝、文心一言、千问 · {syncedAt}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodSelect days={days} onChange={setDays} />
          <button
            type="button"
            className="bd-chip inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm disabled:opacity-50"
            onClick={() => setRefreshToken((value) => value + 1)}
            disabled={loading}
            aria-label="刷新数据大盘"
          >
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 7v5h-5M4 17v-5h5" />
              <path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3" />
            </svg>
            刷新
          </button>
        </div>
      </div>

      {loading && (
        <div className="rounded-lg border border-th-border bg-th-card px-4 py-3 text-sm text-th-text-muted" role="status">
          正在读取所选周期的数据…
        </div>
      )}
      {errors.length > 0 && (
        <div className="rounded-lg border border-th-warning/40 bg-th-warning-soft px-4 py-3 text-sm text-th-text-secondary" role="status">
          部分统计暂不可用，其它已返回的数据仍会展示。{errors.slice(0, 2).join("；")}
        </div>
      )}

      <section className={`${panelClass} overflow-hidden`}>
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-th-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-th-text">可见度数据概览</h2>
            <p className="mt-1 text-xs text-th-text-muted">{periodLabel(days)} · {overview.snapshotCount} 次有效对话</p>
          </div>
          <button type="button" className="text-xs font-medium text-th-text-accent hover:underline" onClick={onOpenVisibility}>
            查看完整可见度数据 <span aria-hidden="true">→</span>
          </button>
        </header>
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
          {overviewMetrics.map((item) => (
            <OverviewMetric key={item.label} {...item} />
          ))}
        </div>
      </section>

      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
        <DashboardTrendChart
          title="品牌可见性趋势"
          description={`${periodLabel(days)} · 提及率按已判定回答汇总，首位率和前三率按有效排名样本汇总`}
          rows={visibilityChartRows}
          series={[
            { key: "mentionRate", name: "提及率", color: trendColors.mention },
            { key: "top3Rate", name: "前 3 提及率", color: trendColors.top3 },
            { key: "firstRate", name: "首位提及率", color: trendColors.first },
          ]}
          onOpenDetails={onOpenVisibility}
        />
        <DashboardTrendChart
          title="品牌口碑趋势"
          description={`${periodLabel(days)} · 按正面、中性、负面评价计算`}
          rows={sentimentChartRows}
          series={[
            { key: "healthScore", name: "口碑健康度", color: trendColors.health },
            { key: "positiveRate", name: "正面占比", color: trendColors.positive },
            { key: "negativeRate", name: "负面占比", color: trendColors.negative },
          ]}
        />
      </div>

      <section className="space-y-3">
        <header className="flex flex-wrap items-end justify-between gap-2 border-b border-th-border pb-2">
          <div>
            <h2 className="text-sm font-semibold text-th-text">各平台 AI 表现</h2>
            <p className="mt-1 text-xs text-th-text-muted">
              仅展示所选统计周期内有数据的平台。
            </p>
          </div>
          <span className="text-xs text-th-text-muted">{visiblePlatforms.length} 个平台</span>
        </header>
        {!loading && !hasAnyResponse && errors.length > 0 && (
          <div className={`${panelClass} px-4 py-8 text-center text-sm text-th-text-muted`}>
            当前无法读取数据，请检查上游连接后刷新。
          </div>
        )}
        {!loading && visiblePlatforms.length === 0 && (hasAnyResponse || errors.length === 0) && (
          <div className={`${panelClass} px-4 py-8 text-center text-sm text-th-text-muted`}>
            当前统计周期暂无平台数据。
          </div>
        )}
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {visiblePlatforms.map(({ platform, stats }) => (
              <PlatformMetricCard
                key={platform.id}
                platform={platform}
                stats={stats}
                onOpenDetails={onOpenVisibility}
              />
          ))}
        </div>
      </section>
    </div>
  );
}
