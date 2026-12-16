"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useGeoRemote } from "@/lib/client/geo-upstream";
import {
  DATA_DASHBOARD_PLATFORMS,
  dashboardProductPlatformIds,
} from "@/lib/shared/data-dashboard";
import {
  buildReputationModel,
  rankReputationTopics,
  reputationColor,
  reputationPlatformLabel,
  type ReputationTopicSort,
  type Sentiment,
} from "@/lib/shared/ai-reputation";
import {
  fmt,
  shanghaiToday,
  type UBundle,
  type USentimentMentionsPage,
  type UTopic,
} from "@/lib/shared/unicorn";
import { GeoPlatformFilter } from "@/components/dashboard/geo-platform-filter";
import type { RotationState } from "@/lib/shared/question-rotation";

const card = "rounded-xl border border-th-border bg-th-card shadow-sm";
const control = "bd-input rounded-lg px-3 py-2 text-sm text-th-text";
const chip =
  "bd-chip rounded-lg px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50";
const labels: Record<Sentiment, string> = {
  positive: "正面",
  neutral: "中性",
  negative: "负面",
};
const sentimentColors = {
  positive: "#10b981",
  neutral: "#94a3b8",
  negative: "#f43f5e",
};
const chartMetrics = [
  { key: "health", title: "健康度", color: "#10b981", suffix: "分" },
  { key: "positiveRate", title: "正面占比", color: "#22c55e", suffix: "%" },
  { key: "negativeRate", title: "负面占比", color: "#f43f5e", suffix: "%" },
] as const;
type ChartMetric = (typeof chartMetrics)[number];
type Scope = {
  mode: "range" | "daily";
  days: number;
  date: string;
  platforms: string[];
  topic: string;
};
type RecordFilter = {
  sentiment: "" | Sentiment;
  q: string;
  page: number;
  topic: string;
  platform: string;
};
const emptyRecordFilter: RecordFilter = {
  sentiment: "",
  q: "",
  page: 1,
  topic: "",
  platform: "",
};

function SectionHeader({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-th-border pb-2">
      <h3 className="text-sm font-semibold text-th-text">{title}</h3>
      <div className="text-xs text-th-text-muted">{children}</div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-36 items-center justify-center px-4 py-8 text-center text-sm text-th-text-muted">
      {children}
    </div>
  );
}

function SentimentBar({
  positiveRate,
  neutralRate,
  negativeRate,
}: {
  positiveRate: number | null;
  neutralRate: number | null;
  negativeRate: number | null;
}) {
  return (
    <div
      className="flex h-2 overflow-hidden rounded-full bg-th-card-alt"
      aria-hidden="true"
    >
      {(
        [
          { key: "positive", value: positiveRate },
          { key: "neutral", value: neutralRate },
          { key: "negative", value: negativeRate },
        ] as const
      ).map(({ key, value }) => (
        <span
          key={key}
          style={{
            width: `${value || 0}%`,
            backgroundColor: sentimentColors[key],
          }}
        />
      ))}
    </div>
  );
}

function TrendPlot({
  rows,
  metric,
  expanded = false,
}: {
  rows: ReturnType<typeof buildReputationModel>["chart"];
  metric: ChartMetric;
  expanded?: boolean;
}) {
  const hasData = rows.some((row) => row[metric.key] != null);
  return (
    <div className={expanded ? "h-[420px] min-w-0" : "h-[210px] min-w-0"}>
      {hasData ? (
        <ResponsiveContainer
          width="100%"
          height="100%"
          minWidth={0}
          initialDimension={{ width: 420, height: expanded ? 420 : 210 }}
        >
          <AreaChart
            data={rows}
            margin={{ top: 12, right: 16, left: -16, bottom: 2 }}
          >
            <defs>
              <linearGradient
                id={`reputation-${metric.key}-${expanded ? "large" : "small"}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={metric.color} stopOpacity={0.2} />
                <stop
                  offset="100%"
                  stopColor={metric.color}
                  stopOpacity={0.01}
                />
              </linearGradient>
            </defs>
            <CartesianGrid
              stroke="var(--th-chart-grid)"
              strokeDasharray="3 4"
              vertical={false}
            />
            <XAxis
              dataKey="date"
              tickFormatter={(value: string) =>
                value.slice(5).replace("-", "/")
              }
              tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              minTickGap={30}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(value: number) =>
                `${value}${metric.key === "health" ? "" : "%"}`
              }
              tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={55}
            />
            <Tooltip
              labelFormatter={(value) => String(value)}
              formatter={(value) => [
                typeof value === "number"
                  ? `${value.toFixed(1)}${metric.suffix}`
                  : "—",
                metric.title,
              ]}
              contentStyle={{
                backgroundColor: "var(--th-card)",
                border: "1px solid var(--th-border)",
                borderRadius: 8,
                color: "var(--th-text)",
              }}
            />
            <Area
              type="linear"
              name={metric.title}
              dataKey={metric.key}
              stroke={metric.color}
              fill={`url(#reputation-${metric.key}-${expanded ? "large" : "small"})`}
              strokeWidth={2}
              dot={{ r: 2, fill: "var(--th-card)", strokeWidth: 1.5 }}
              activeDot={{ r: 4 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <Empty>当前范围暂无情感趋势</Empty>
      )}
    </div>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return text;
  const parts: ReactNode[] = [];
  let offset = 0;
  const lower = text.toLocaleLowerCase();
  const needle = query.toLocaleLowerCase();
  let index = lower.indexOf(needle);
  while (index >= 0) {
    parts.push(
      text.slice(offset, index),
      <mark key={index} className="rounded bg-amber-100 px-0.5 text-amber-950">
        {text.slice(index, index + query.length)}
      </mark>,
    );
    offset = index + query.length;
    index = lower.indexOf(needle, offset);
  }
  parts.push(text.slice(offset));
  return parts;
}

export function AiReputationTab({
  brandId,
  demoMode,
}: {
  brandId?: string;
  demoMode: boolean;
}) {
  const today = shanghaiToday();
  const [scope, setScope] = useState<Scope>({
    mode: "range",
    days: 7,
    date: today,
    platforms: [],
    topic: "",
  });
  const [recordFilter, setRecordFilter] =
    useState<RecordFilter>(emptyRecordFilter);
  const [searchDraft, setSearchDraft] = useState("");
  const [topicSort, setTopicSort] = useState<ReputationTopicSort>("health");
  const [revision, setRevision] = useState(0);
  const [expandedMetric, setExpandedMetric] = useState<ChartMetric | null>(null);
  const recordsAnchor = useRef<HTMLDivElement>(null);
  const chartDialog = useRef<HTMLDialogElement>(null);
  const base =
    brandId && !demoMode ? `/brands/${encodeURIComponent(brandId)}` : null;
  const scopeParams = new URLSearchParams();
  if (scope.mode === "daily") {
    scopeParams.set("from", scope.date);
    scopeParams.set("to", scope.date);
  } else scopeParams.set("days", String(scope.days));
  scopeParams.set(
    "platform",
    (scope.platforms.length
      ? scope.platforms.flatMap((platform) =>
          dashboardProductPlatformIds(platform),
        )
      : DATA_DASHBOARD_PLATFORMS.map((item) => item.id)
    ).join(","),
  );
  if (scope.topic) scopeParams.set("topic_id", scope.topic);
  const data = useGeoRemote<UBundle>(
    base ? `${base}/data?${scopeParams}&view=sentiment` : null,
    revision,
  );
  const topics = useGeoRemote<{ data: UTopic[] }>(
    base ? `${base}/topics` : null,
  );
  const rotation = useGeoRemote<{ data: RotationState }>(
    base ? `${base}/rotation` : null,
  );
  const topicOptions = useMemo(() => {
    const rows = new Map((topics.value?.data || []).map((topic) => [topic.id, topic]));
    for (const question of rotation.value?.data.questions || []) {
      if (!rows.has(question.id)) {
        rows.set(question.id, {
          id: question.id,
          keyword: question.question,
          search_prompt: question.question,
          topic_type: question.topic_type,
          is_active: question.enabled,
          monitoring_enabled: false,
          monitoring_platforms: [],
        });
      }
    }
    return [...rows.values()];
  }, [topics.value?.data, rotation.value?.data.questions]);
  const recordParams = new URLSearchParams(scopeParams);
  if (recordFilter.topic) recordParams.set("topic_id", recordFilter.topic);
  if (recordFilter.platform) {
    recordParams.set(
      "platform",
      dashboardProductPlatformIds(recordFilter.platform).join(","),
    );
  }
  if (recordFilter.sentiment)
    recordParams.set("sentiment", recordFilter.sentiment);
  if (recordFilter.q) recordParams.set("q", recordFilter.q);
  recordParams.set("page", String(recordFilter.page));
  recordParams.set("page_size", "20");
  const records = useGeoRemote<{ data: USentimentMentionsPage }>(
    base ? `${base}/sentiment-mentions?${recordParams}` : null,
    revision,
  );
  const dataError = data.error || data.value?.errors?.sentiment;
  const sentiment = dataError ? undefined : data.value?.sentiment;
  const model = buildReputationModel(sentiment, topicOptions);
  const overall = model.overall;
  const rankedTopics = rankReputationTopics(model.topics, topicSort);
  const keywords = [...(sentiment?.keyword_cloud || [])]
    .filter((item) => item.word && item.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 45);
  const maxWeight = Math.max(1, ...keywords.map((item) => item.weight));
  const mentionedTopics = model.topics.filter((item) => item.total > 0).length;
  const recordRows = records.value?.data.items || [];
  const recordTotal = records.value?.data.total;
  const prev = sentiment?.prev_compare;
  const recordTopicTitle =
    model.topics.find((item) => item.id === recordFilter.topic)?.title ||
    topicOptions.find((item) => item.id === recordFilter.topic)?.keyword;

  function updateScope(patch: Partial<Scope>) {
    setScope((value) => ({ ...value, ...patch }));
    setRecordFilter(emptyRecordFilter);
    setSearchDraft("");
  }
  function focusRecords(patch: Partial<RecordFilter>) {
    setRecordFilter((value) => ({ ...value, ...patch, page: 1 }));
    if (patch.q !== undefined) setSearchDraft(patch.q);
    recordsAnchor.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }
  function expandChart(metric: ChartMetric) {
    setExpandedMetric(metric);
    chartDialog.current?.showModal();
  }

  return (
    <div className="min-w-0 space-y-5" data-testid="ai-reputation">
      <h2 className="text-2xl font-semibold tracking-tight text-th-text">
        品牌口碑
      </h2>
      <section
        aria-label="AI口碑筛选"
        className={`${card} flex flex-wrap items-center gap-3 p-4`}
      >
        <div className="inline-flex rounded-xl bg-th-card-alt p-1">
          {(["range", "daily"] as const).map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={scope.mode === mode}
              onClick={() => updateScope({ mode })}
              className={`rounded-lg px-3 py-2 text-sm ${scope.mode === mode ? "bg-th-card font-medium text-th-text shadow-sm" : "text-th-text-muted hover:text-th-text"}`}
            >
              {mode === "range" ? "范围数据" : "每日数据"}
            </button>
          ))}
        </div>
        {scope.mode === "range" ? (
          <select
            aria-label="口碑统计周期"
            className={control}
            value={scope.days}
            onChange={(event) =>
              updateScope({ days: Number(event.target.value) })
            }
          >
            {[7, 14, 30, 90, 180].map((days) => (
              <option key={days} value={days}>
                近 {days} 天
              </option>
            ))}
          </select>
        ) : (
          <input
            aria-label="口碑统计日期"
            type="date"
            max={today}
            value={scope.date}
            className={control}
            onChange={(event) => {
              if (event.target.value && event.target.value <= today)
                updateScope({ date: event.target.value });
            }}
          />
        )}
        <GeoPlatformFilter
          selected={scope.platforms}
          onChange={(platforms) => updateScope({ platforms })}
        />
        <select
          aria-label="口碑监测问题"
          className={`${control} max-w-full sm:max-w-64`}
          value={scope.topic}
          onChange={(event) => updateScope({ topic: event.target.value })}
          disabled={topics.loading && rotation.loading || Boolean(topics.error && rotation.error)}
        >
          <option value="">全部监测问题</option>
          {topicOptions.map((topic) => (
            <option key={topic.id} value={topic.id}>
              {topic.keyword}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="刷新口碑数据"
          className={`${chip} ml-auto`}
          disabled={!base || data.loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          刷新
        </button>
      </section>
      {!base && (
        <p
          role="status"
          className="rounded-lg border border-dashed border-th-border p-4 text-sm text-th-text-muted"
        >
          {demoMode
            ? "演示模式不读取实时口碑数据。"
            : "请先在左上角工作区选择已关联的品牌，再查看 AI 口碑。"}
        </p>
      )}
      {dataError && (
        <p
          role="alert"
          className="rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger"
        >
          口碑数据读取失败：{dataError}
          <button
            type="button"
            className="ml-3 underline"
            onClick={() => setRevision((value) => value + 1)}
          >
            重试
          </button>
        </p>
      )}
      {topics.error && (
        <p role="alert" className="text-xs text-th-danger">
          监测问题读取失败：{topics.error}
        </p>
      )}
      {data.loading && (
        <p role="status" className="text-xs text-th-text-muted">
          正在读取口碑统计…
        </p>
      )}

      <div
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="口碑指标"
      >
        <section
          className={`${card} flex min-h-32 items-center justify-between gap-3 p-4`}
        >
          <div>
            <h3 className="text-xs text-th-text-secondary">口碑健康度</h3>
            <div className="mt-2 text-3xl font-semibold tabular-nums text-th-success">
              {fmt(overall.health, 1)}
            </div>
            <div className="mt-1 text-xs text-th-text-secondary">
              {overall.health == null
                ? "暂无数据"
                : sentiment?.health_label || "口碑健康度"}
            </div>
            <div className="mt-1 text-[11px] text-th-text-muted">
              {prev &&
              (prev.prev_total || 0) > 0 &&
              typeof prev.health_score_delta === "number"
                ? `较上期 ${prev.health_score_delta >= 0 ? "+" : ""}${prev.health_score_delta.toFixed(1)} 分`
                : "对比数据不足"}
            </div>
          </div>
          <svg
            aria-label="口碑健康度进度"
            width="64"
            height="64"
            viewBox="0 0 64 64"
          >
            <circle
              cx="32"
              cy="32"
              r="25"
              stroke="var(--th-border)"
              strokeWidth="5"
              fill="none"
            />
            <circle
              cx="32"
              cy="32"
              r="25"
              stroke={reputationColor(overall.health)}
              strokeWidth="5"
              fill="none"
              strokeLinecap="round"
              strokeDasharray={`${((overall.health || 0) / 100) * 157.08} 157.08`}
              transform="rotate(-90 32 32)"
            />
          </svg>
        </section>
        {(["positive", "neutral", "negative"] as const).map((key) => (
          <section key={key} className={`${card} min-h-32 p-4`}>
            <h3 className="text-xs text-th-text-secondary">
              {labels[key]}占比
            </h3>
            <div
              className={`mt-5 text-3xl font-semibold tabular-nums ${key === "neutral" ? "text-th-text" : key === "negative" && overall.negative > 0 ? "text-th-danger" : "text-th-success"}`}
            >
              {fmt(overall[`${key}Rate`], 1)}
              {overall[`${key}Rate`] != null && (
                <span className="ml-0.5 text-base font-normal text-th-text-muted">
                  %
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-th-text-muted">
              {sentiment ? `${overall[key]} 条` : "暂无数据"}
            </p>
          </section>
        ))}
      </div>

      <section aria-label="情感趋势">
        <SectionHeader title="情感趋势">
          共 {overall.total} 条提及
        </SectionHeader>
        <div className="grid gap-3 xl:grid-cols-3">
          {chartMetrics.map((metric) => (
            <section key={metric.key} className={`${card} min-w-0 p-4`}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: metric.color }}
                  />
                  <h4 className="text-sm font-semibold text-th-text">
                    {metric.title}
                  </h4>
                  <span
                    className="text-xs font-medium"
                    style={{ color: metric.color }}
                  >
                    {fmt(model.chart.at(-1)?.[metric.key], 1, metric.suffix)}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label={`放大${metric.title}趋势`}
                  title="放大图表"
                  onClick={() => expandChart(metric)}
                  className="rounded px-1.5 py-1 text-th-text-muted hover:bg-th-card-hover"
                >
                  ⤢
                </button>
              </div>
              <TrendPlot rows={model.chart} metric={metric} />
            </section>
          ))}
        </div>
      </section>

      <section aria-label="引擎与监测问题维度">
        <SectionHeader title="引擎与监测问题维度">
          {model.platforms.length} 个引擎 · {mentionedTopics} 个监测问题有数据
        </SectionHeader>
        <div className="grid gap-4 xl:grid-cols-2">
          <section className={`${card} p-4`}>
            <h4 className="mb-3 text-sm font-semibold text-th-text">
              AI 引擎情感对比
            </h4>
            <div className="grid gap-2 sm:grid-cols-2">
              {model.platforms.map((platform) => (
                <button
                  type="button"
                  key={platform.id}
                  onClick={() => focusRecords({ platform: platform.id })}
                  className="min-w-0 rounded-2xl border border-th-border p-3 text-left transition-colors hover:border-th-accent hover:bg-th-card-hover"
                >
                  <div className="mb-2 flex items-center gap-2">
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-semibold"
                      style={{
                        color: platform.color,
                        backgroundColor: `${platform.color}15`,
                      }}
                    >
                      {platform.product === "DeepSeek"
                        ? "DS"
                        : platform.product.slice(0, 1)}
                    </span>
                    <span className="truncate text-xs font-medium text-th-text">
                      {platform.product}
                    </span>
                    <span className="ml-auto shrink-0 text-[10px] text-th-text-muted">
                      {platform.total} 条
                    </span>
                    <span
                      title="情感平均分，范围0–1；健康度范围0–100"
                      className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                      style={{
                        backgroundColor:
                          platform.avgScore == null
                            ? "#94a3b8"
                            : platform.avgScore >= 0.7
                              ? "#10b981"
                              : platform.avgScore >= 0.5
                                ? "#f59e0b"
                                : "#f43f5e",
                      }}
                    >
                      {fmt(platform.avgScore, 2)}
                    </span>
                  </div>
                  <SentimentBar {...platform} />
                  <div className="mt-2 flex gap-2 text-[10px]">
                    <span className="text-th-success">
                      正 {fmt(platform.positiveRate, 0, "%")}
                    </span>
                    <span className="text-th-text-muted">
                      中 {fmt(platform.neutralRate, 0, "%")}
                    </span>
                    <span className="text-th-danger">
                      负 {fmt(platform.negativeRate, 0, "%")}
                    </span>
                  </div>
                </button>
              ))}
            </div>
            {!model.platforms.length && <Empty>当前范围暂无平台口碑数据</Empty>}
          </section>
          <section className={`${card} min-w-0 p-4`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-th-text">
                监测问题情感排名
              </h4>
              <div className="flex gap-1">
                {(
                  [
                    { key: "health", label: "按健康度" },
                    { key: "negative", label: "按负面数" },
                    { key: "total", label: "按总条数" },
                  ] as const
                ).map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    aria-pressed={topicSort === item.key}
                    className={`rounded-full border px-2 py-1 text-[10px] ${topicSort === item.key ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-th-border text-th-text-muted"}`}
                    onClick={() => setTopicSort(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {rankedTopics.map((topic, index) => (
                <button
                  type="button"
                  key={topic.id}
                  onClick={() => focusRecords({ topic: topic.id })}
                  className="flex w-full items-center gap-2 rounded-lg px-1 py-2 text-left hover:bg-th-card-hover"
                >
                  <span className="w-5 shrink-0 text-center text-xs text-th-text-muted">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-th-text">
                      {topic.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-th-text-muted">
                      {topic.prompt ||
                        (topic.total
                          ? `${topic.total} 条品牌评价`
                          : "当前范围未提及品牌")}
                    </span>
                  </span>
                  <span className="shrink-0 text-[10px] tabular-nums">
                    <span className="text-th-success">{topic.positive}</span> /{" "}
                    <span className="text-th-text-muted">{topic.neutral}</span>{" "}
                    / <span className="text-th-danger">{topic.negative}</span>
                  </span>
                  <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-th-card-alt sm:block">
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: `${topic.health || 0}%`,
                        backgroundColor: reputationColor(topic.health),
                      }}
                    />
                  </span>
                  <span
                    title="口碑健康度，范围0–100"
                    className="w-10 shrink-0 text-right text-xs font-semibold tabular-nums text-th-text"
                  >
                    {fmt(topic.health, 1)}
                  </span>
                </button>
              ))}
            </div>
            {!rankedTopics.length && <Empty>暂无监测问题口碑数据</Empty>}
          </section>
        </div>
      </section>

      <section aria-label="口碑热力图">
        <SectionHeader title="监测问题 × 引擎口碑热力">
          范围内均值
        </SectionHeader>
        <div className={`${card} p-4`}>
          <p className="mb-3 text-xs text-th-text-muted">
            每个单元格代表该监测问题在该引擎下的健康度，点击可筛选下方原始记录。
          </p>
          {model.topics.length && model.platforms.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border-separate border-spacing-1 text-center text-xs">
                <thead>
                  <tr>
                    <th className="w-52 text-left text-[10px] font-normal text-th-text-muted">
                      监测问题
                    </th>
                    {model.platforms.map((platform) => (
                      <th
                        key={platform.id}
                        className="min-w-24 font-normal text-th-text-muted"
                      >
                        {platform.product}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {model.topics.map((topic) => (
                    <tr key={topic.id}>
                      <th className="py-1 pr-3 text-left font-normal">
                        <span className="block text-xs text-th-text">
                          {topic.title}
                        </span>
                        <span className="mt-1 line-clamp-2 text-[10px] text-th-text-muted">
                          {topic.prompt}
                        </span>
                      </th>
                      {model.platforms.map((platform) => {
                        const cell = model.cells.get(
                          `${topic.id}:${platform.id}`,
                        );
                        const value = cell?.health ?? null;
                        return (
                          <td key={platform.id}>
                            <button
                              type="button"
                              aria-label={`${topic.title}，${platform.product}，${value == null ? "无数据" : `健康度${value.toFixed(1)}`}`}
                              disabled={value == null}
                              onClick={() =>
                                focusRecords({
                                  topic: topic.id,
                                  platform: platform.id,
                                })
                              }
                              className={`h-11 w-full rounded-xl text-xs font-semibold transition-opacity hover:opacity-80 disabled:cursor-default ${value == null ? "text-slate-400" : value >= 65 || value < 35 ? "text-white" : "text-slate-900"}`}
                              style={{
                                backgroundColor: reputationColor(value),
                              }}
                            >
                              {value == null ? "—" : Math.round(value)}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>当前范围暂无可用热力数据</Empty>
          )}
          <div className="mt-3 flex flex-wrap justify-end gap-2 text-[10px] text-th-text-muted">
            <span>健康度色阶</span>
            {[
              { label: "≥80", score: 80 },
              { label: "65–79", score: 65 },
              { label: "50–64", score: 50 },
              { label: "35–49", score: 35 },
              { label: "<35", score: 0 },
              { label: "无数据", score: null },
            ].map((item) => (
              <span key={item.label} className="inline-flex items-center gap-1">
                <i
                  className="h-2.5 w-2.5 rounded"
                  style={{ backgroundColor: reputationColor(item.score) }}
                />
                {item.label}
              </span>
            ))}
          </div>
        </div>
      </section>

      <section aria-label="高频印象词">
        <SectionHeader title="高频印象词" />
        <div className={`${card} p-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-th-text-muted">
            <p>点击印象词，筛选包含该词的原始提及。</p>
            <div className="flex gap-3">
              {(["positive", "neutral", "negative"] as const).map((key) => (
                <span key={key} className="inline-flex items-center gap-1">
                  <i
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: sentimentColors[key] }}
                  />
                  {labels[key]}
                </span>
              ))}
            </div>
          </div>
          {keywords.length ? (
            <div className="flex min-h-64 flex-wrap content-center items-center justify-center gap-x-5 gap-y-2 px-2 py-5 sm:px-6">
              {keywords.map((item) => (
                <button
                  type="button"
                  key={`${item.word}:${item.sentiment}`}
                  title={`${item.word} · 权重 ${item.weight}`}
                  aria-pressed={recordFilter.q === item.word}
                  onClick={() =>
                    focusRecords({
                      q: recordFilter.q === item.word ? "" : item.word,
                    })
                  }
                  className={`max-w-full break-words rounded-lg px-1.5 py-1 font-semibold leading-tight transition-opacity hover:opacity-70 ${recordFilter.q === item.word ? "ring-2 ring-th-accent" : ""}`}
                  style={{
                    fontSize: `${16 + Math.sqrt(item.weight / maxWeight) * 26}px`,
                    color:
                      sentimentColors[item.sentiment as Sentiment] ||
                      "var(--th-text-secondary)",
                  }}
                >
                  {item.word}
                </button>
              ))}
            </div>
          ) : (
            <Empty>当前范围暂无印象词</Empty>
          )}
        </div>
      </section>

      <section
        aria-label="原始记录节选"
        ref={recordsAnchor}
        className="scroll-mt-4"
      >
        <SectionHeader title="原始记录节选" />
        <div className={`${card} p-4`}>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs text-th-text-secondary">
                AI 回答中提到品牌的真实上下文
              </p>
              <p className="mt-1 text-[11px] text-th-text-muted">
                共 {recordTotal == null ? "—" : recordTotal} 条结果 ·
                点击上方问题、热力格或印象词可筛选定位。
              </p>
            </div>
            <div className="inline-flex rounded-full bg-th-card-alt p-1">
              {(["", "positive", "neutral", "negative"] as const).map(
                (value) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={recordFilter.sentiment === value}
                    className={`rounded-full px-3 py-1 text-xs ${recordFilter.sentiment === value ? "bg-th-accent text-white" : "text-th-text-muted hover:text-th-text"}`}
                    onClick={() =>
                      setRecordFilter((filter) => ({
                        ...filter,
                        sentiment: value,
                        page: 1,
                      }))
                    }
                  >
                    {value ? labels[value] : "全部"}
                  </button>
                ),
              )}
            </div>
          </div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {recordFilter.topic && (
                <button
                  type="button"
                  className={chip}
                  onClick={() =>
                    setRecordFilter((filter) => ({
                      ...filter,
                      topic: "",
                      page: 1,
                    }))
                  }
                >
                  {recordTopicTitle || "监测问题"} ×
                </button>
              )}
              {recordFilter.platform && (
                <button
                  type="button"
                  className={chip}
                  onClick={() =>
                    setRecordFilter((filter) => ({
                      ...filter,
                      platform: "",
                      page: 1,
                    }))
                  }
                >
                  {reputationPlatformLabel(recordFilter.platform)} ×
                </button>
              )}
              {recordFilter.q && (
                <button
                  type="button"
                  className={chip}
                  onClick={() => {
                    setRecordFilter((filter) => ({
                      ...filter,
                      q: "",
                      page: 1,
                    }));
                    setSearchDraft("");
                  }}
                >
                  关键词：{recordFilter.q} ×
                </button>
              )}
              {(recordFilter.topic ||
                recordFilter.platform ||
                recordFilter.q ||
                recordFilter.sentiment) && (
                <button
                  type="button"
                  className="text-xs text-th-text-accent hover:underline"
                  onClick={() => {
                    setRecordFilter(emptyRecordFilter);
                    setSearchDraft("");
                  }}
                >
                  清除记录筛选
                </button>
              )}
            </div>
            <form
              className="flex max-w-full items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setRecordFilter((value) => ({
                  ...value,
                  q: searchDraft.trim(),
                  page: 1,
                }));
              }}
            >
              <input
                aria-label="搜索口碑原始记录"
                maxLength={200}
                className={`${control} min-w-0 flex-1 !py-1.5 sm:w-52`}
                placeholder="搜索评价内容"
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
              />
              <button type="submit" className={chip}>
                搜索
              </button>
            </form>
          </div>
          {records.error && (
            <p
              role="alert"
              className="rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger"
            >
              原始记录读取失败：{records.error}
              <button
                type="button"
                className="ml-2 underline"
                onClick={() => setRevision((value) => value + 1)}
              >
                重试记录
              </button>
            </p>
          )}
          {records.loading ? (
            <Empty>正在读取原始记录…</Empty>
          ) : (
            <div className="space-y-3" data-testid="reputation-records">
              {recordRows.map((item, index) => {
                const known = item.sentiment in labels;
                const tone = known ? (item.sentiment as Sentiment) : null;
                const topic = topicOptions.find(
                  (row) => row.id === item.topic_id,
                );
                return (
                  <article
                    key={`${item.topic_id}:${item.platform}:${item.snapshot_date}:${index}`}
                    className={`rounded-2xl border px-3 py-3 ${tone === "positive" ? "border-th-success/30" : tone === "negative" ? "border-th-danger/30" : "border-th-border"}`}
                  >
                    <div className="mb-3 flex flex-wrap items-start gap-2 text-[11px]">
                      <span
                        className="mt-0.5 rounded-full bg-th-card-alt px-2 py-0.5"
                        style={{
                          color: tone
                            ? sentimentColors[tone]
                            : "var(--th-text-muted)",
                        }}
                      >
                        ● {tone ? labels[tone] : "未标注"}
                      </span>
                      <span className="mt-1 text-th-text-secondary">
                        {reputationPlatformLabel(item.platform)}
                      </span>
                      <div className="min-w-32 flex-1">
                        <h4 className="text-xs font-medium text-th-text">
                          {item.topic_keyword || topic?.keyword || "监测问题"}
                        </h4>
                        {topic?.search_prompt && (
                          <p className="mt-0.5 text-[10px] text-th-text-muted">
                            {topic.search_prompt}
                          </p>
                        )}
                      </div>
                      <time className="ml-auto shrink-0 text-[10px] text-th-text-muted">
                        {item.snapshot_date.replaceAll("-", "/")}
                      </time>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-xs leading-6 text-th-text-secondary">
                      <Highlight
                        text={
                          item.context_snippet || "该记录没有返回上下文片段。"
                        }
                        query={recordFilter.q}
                      />
                    </p>
                  </article>
                );
              })}
            </div>
          )}
          {!records.loading && !records.error && !recordRows.length && (
            <Empty>当前筛选条件下暂无原始评价记录</Empty>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-th-border pt-3 text-xs text-th-text-muted">
            <span>
              每页 20 条 · 第 {recordFilter.page} /{" "}
              {Math.max(1, Math.ceil((recordTotal || 0) / 20))} 页
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                className={chip}
                disabled={records.loading || recordFilter.page <= 1}
                onClick={() =>
                  setRecordFilter((value) => ({
                    ...value,
                    page: value.page - 1,
                  }))
                }
              >
                上一页
              </button>
              <button
                type="button"
                className={chip}
                disabled={
                  records.loading ||
                  recordTotal == null ||
                  recordFilter.page * 20 >= recordTotal
                }
                onClick={() =>
                  setRecordFilter((value) => ({
                    ...value,
                    page: value.page + 1,
                  }))
                }
              >
                下一页
              </button>
            </div>
          </div>
        </div>
      </section>
      <dialog
        ref={chartDialog}
        aria-label={`${expandedMetric?.title || "口碑"}趋势大图`}
        onClose={() => setExpandedMetric(null)}
        className="m-auto w-[min(1000px,calc(100vw-2rem))] rounded-2xl border border-th-border bg-th-card p-5 text-th-text shadow-xl backdrop:bg-black/40"
      >
        <div className="mb-5 flex items-center justify-between">
          <h3 className="font-semibold">{expandedMetric?.title}趋势</h3>
          <button
            type="button"
            aria-label="关闭趋势大图"
            className={chip}
            onClick={() => chartDialog.current?.close()}
          >
            关闭
          </button>
        </div>
        {expandedMetric && (
          <TrendPlot rows={model.chart} metric={expandedMetric} expanded />
        )}
      </dialog>
    </div>
  );
}
