"use client";

import { useRef, useState, type ReactNode } from "react";
import { requestGeoUpstream, useGeoRemote } from "@/lib/client/geo-upstream";
import { DATA_DASHBOARD_PLATFORMS } from "@/lib/shared/data-dashboard";
import {
  competitorPeriod,
  competitorTrend,
  isFollowedCompetitor,
  rankCompetitors,
  type CompetitorSort,
  type CompetitorSortDirection,
} from "@/lib/shared/competitor-ranking";
import {
  fmt,
  shanghaiToday,
  type UBundle,
  type UCompetitor,
  type UTopic,
  type UWorkspaceMeta,
} from "@/lib/shared/unicorn";

const cardClass = "rounded-xl border border-th-border bg-th-card shadow-sm";
const controlClass = "bd-input rounded-lg px-3 py-2 text-sm text-th-text";
const buttonClass =
  "bd-chip inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const columns: { key: CompetitorSort; label: string; hint: string }[] = [
  {
    key: "mention_count",
    label: "提及次数",
    hint: "统计周期内被 AI 回答提及的次数",
  },
  {
    key: "mention_rate_pct",
    label: "提及率",
    hint: "占有效非品牌话题快照的比例",
  },
  { key: "first_position_rate", label: "首位率", hint: "排名第一的快照占比" },
  {
    key: "avg_rank_score",
    label: "排名分",
    hint: "统计周期内的加权排名分，范围 0–100",
  },
];

function SmallIcon({
  children,
  className = "h-4 w-4",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {children}
    </svg>
  );
}

function Star({ filled = false }: { filled?: boolean }) {
  return (
    <SmallIcon>
      <path
        fill={filled ? "currentColor" : "none"}
        d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"
      />
    </SmallIcon>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type TrendRow = NonNullable<UCompetitor["daily_trend"]>[number];

function trendSeries(
  rows: TrendRow[],
  from: string,
  to: string,
  width: number,
  height: number,
) {
  const start = Date.parse(from);
  const span = Math.max(86_400_000, Date.parse(to) - start);
  const peak = Math.max(1, ...rows.map((row) => row.count));
  return (
    [
      { key: "count", color: "#3b82f6", max: peak },
      { key: "first_position_rate", color: "#10b981", max: 100 },
      { key: "rank_score", color: "#f97316", max: 100 },
    ] as const
  ).map((series) => ({
    ...series,
    points: rows.map((row) => {
      const value = row[series.key];
      return typeof value === "number" && Number.isFinite(value)
        ? {
            x: 2 + ((Date.parse(row.date) - start) / span) * (width - 4),
            y:
              height -
              2 -
              Math.min(1, Math.max(0, value / series.max)) * (height - 4),
          }
        : null;
    }),
  }));
}

function MiniTrend({
  item,
  from,
  to,
}: {
  item: UCompetitor;
  from: string;
  to: string;
}) {
  const rows = competitorTrend(item.daily_trend || [], from, to);
  if (!rows.length)
    return <span className="text-xs text-th-text-muted">暂无趋势</span>;
  const title = rows
    .map(
      (row) =>
        `${row.date}：提及 ${row.count} 次，首位率 ${fmt(row.first_position_rate, 1, "%")}，排名分 ${fmt(row.rank_score)}`,
    )
    .join("\n");
  return (
    <svg
      width="104"
      height="32"
      viewBox="0 0 104 32"
      role="img"
      aria-label={`${item.entity_name}的趋势`}
    >
      <title>
        {title +
          "\n蓝线：提及次数（独立刻度）；绿线：首位率；橙线：排名分。趋势最多覆盖近14天。"}
      </title>
      {trendSeries(rows, rows[0].date, rows.at(-1)!.date, 104, 32).map(
        ({ key, color, points }) => {
          let connected = false;
          const path = points
            .map((point) => {
              if (!point) {
                connected = false;
                return "";
              }
              const command = `${connected ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`;
              connected = true;
              return command;
            })
            .join(" ");
          return (
            <g key={key}>
              <path d={path} fill="none" stroke={color} strokeWidth="1.5" />
              {points.filter((point) => point !== null).length === 1 &&
                points.map(
                  (point, index) =>
                    point && (
                      <circle
                        key={index}
                        cx={point.x}
                        cy={point.y}
                        r="2"
                        fill={color}
                      />
                    ),
                )}
            </g>
          );
        },
      )}
    </svg>
  );
}

async function exportRankingImage({
  rows,
  brandName,
  period,
  subtitle,
  total,
  mentions,
  totalLabel,
  mentionsLabel,
}: {
  rows: UCompetitor[];
  brandName: string;
  period: { from: string; to: string };
  subtitle: string;
  total: string;
  mentions: string;
  totalLabel: string;
  mentionsLabel: string;
}) {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1400;
  canvas.height = 330 + rows.length * 56;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法导出图片。");
  const font = (size: number, bold = false) =>
    `${bold ? "600 " : ""}${size}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  context.fillStyle = "#f5f7fb";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#14243c";
  context.font = font(30, true);
  context.fillText(`${brandName || "品牌"} · AI 竞品情报`, 40, 55);
  context.font = font(15);
  context.fillStyle = "#64748b";
  context.fillText(`${period.from} ~ ${period.to} · ${subtitle}`, 40, 90);
  context.fillStyle = "#ffffff";
  context.fillRect(40, 112, 1320, 90);
  context.fillStyle = "#64748b";
  context.fillText(totalLabel, 60, 140);
  context.fillText(mentionsLabel, 720, 140);
  context.fillStyle = "#14243c";
  context.font = font(28, true);
  context.fillText(total, 60, 180);
  context.fillText(mentions, 720, 180);
  const x = [65, 125, 660, 800, 940, 1080, 1200];
  context.font = font(14);
  context.fillStyle = "#64748b";
  ["#", "名称", "提及次数", "提及率", "首位率", "排名分", "趋势"].forEach(
    (label, i) => context.fillText(label, x[i], 238),
  );
  rows.forEach((row, index) => {
    const top = 252 + index * 56;
    context.fillStyle = row.is_our_brand
      ? "#eff6ff"
      : index % 2
        ? "#fafbfd"
        : "#ffffff";
    context.fillRect(40, top, 1320, 56);
    context.font = font(16, Boolean(row.is_our_brand));
    context.fillStyle = row.is_our_brand ? "#2563eb" : "#14243c";
    context.fillText(String(index + 1), x[0], top + 34);
    let name = row.entity_name + (row.is_our_brand ? "（我的品牌）" : "");
    while (context.measureText(name).width > 480)
      name = name.slice(0, -2) + "…";
    context.fillText(name, x[1], top + 34);
    [
      String(row.mention_count),
      fmt(row.mention_rate_pct, 1, "%"),
      fmt(row.first_position_rate, 1, "%"),
      fmt(row.avg_rank_score),
    ].forEach((value, i) => context.fillText(value, x[i + 2], top + 34));
    const trend = competitorTrend(
      row.daily_trend || [],
      period.from,
      period.to,
    );
    for (const series of trendSeries(
      trend,
      trend[0]?.date || period.from,
      trend.at(-1)?.date || period.to,
      110,
      32,
    )) {
      context.strokeStyle = series.color;
      context.lineWidth = 1.6;
      context.beginPath();
      let connected = false;
      for (const point of series.points) {
        if (!point) {
          connected = false;
          continue;
        }
        if (connected) context.lineTo(x[6] + point.x, top + 12 + point.y);
        else context.moveTo(x[6] + point.x, top + 12 + point.y);
        connected = true;
      }
      context.stroke();
    }
  });
  context.font = font(12);
  context.fillStyle = "#64748b";
  context.fillText(
    `展示当前排序的前 ${rows.length} 项。汇总不含本品牌；未提供的指标显示为“—”。`,
    40,
    canvas.height - 45,
  );
  context.fillText(
    "趋势最多覆盖近14天：蓝色为提及次数（独立刻度），绿色为首位率，橙色为排名分。",
    40,
    canvas.height - 22,
  );
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error("导出图片失败。"))),
      "image/png",
    ),
  );
  downloadBlob(
    blob,
    `${brandName || "品牌"}-竞品排行榜-${period.from}-${period.to}.png`,
  );
}

export function CompetitorAnalysisTab({
  brandId,
  brandName,
  demoMode,
  legacyAnalysis,
}: {
  brandId?: string;
  brandName: string;
  demoMode: boolean;
  legacyAnalysis?: ReactNode;
}) {
  const today = shanghaiToday();
  const [days, setDays] = useState(7);
  const [mode, setMode] = useState<"range" | "daily">("range");
  const [date, setDate] = useState(today);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [topic, setTopic] = useState("");
  const [onlyFollowed, setOnlyFollowed] = useState(false);
  const [search, setSearch] = useState("");
  const [managerSearch, setManagerSearch] = useState("");
  const [sort, setSort] = useState<CompetitorSort>("mention_count");
  const [direction, setDirection] = useState<CompetitorSortDirection>("desc");
  const [limit, setLimit] = useState(20);
  const [revision, setRevision] = useState(0);
  const [metadataRevision, setMetadataRevision] = useState(0);
  const [savedMeta, setSavedMeta] = useState<UWorkspaceMeta>();
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const period =
    mode === "daily" ? { from: date, to: date } : competitorPeriod(days, today);
  const base =
    brandId && !demoMode ? `/brands/${encodeURIComponent(brandId)}` : null;
  const platformIds = selectedPlatforms.length
    ? selectedPlatforms
    : DATA_DASHBOARD_PLATFORMS.map((item) => item.id);
  const params = new URLSearchParams({
    view: "competitors",
    platform: platformIds.join(","),
  });
  if (mode === "daily") {
    params.set("from", date);
    params.set("to", date);
  } else params.set("days", String(days));
  if (topic) params.set("topic_id", topic);
  const data = useGeoRemote<UBundle>(
    base ? `${base}/data?${params}` : null,
    revision,
  );
  const topics = useGeoRemote<{ data: UTopic[] }>(
    base ? `${base}/topics` : null,
  );
  const metadata = useGeoRemote<{ data: UWorkspaceMeta }>(
    base ? `${base}/meta` : null,
    metadataRevision,
  );
  const meta = savedMeta || metadata.value?.data;
  const followed = meta?.followed || [];
  const competitors = data.value?.errors?.competitors
    ? []
    : data.value?.competitors || [];
  const summary = data.value?.errors?.competitor_summary
    ? undefined
    : data.value?.competitor_summary;
  const ranked = rankCompetitors(competitors, {
    sort,
    direction,
    followed,
    onlyFollowed,
    search,
  });
  const visible = ranked.slice(0, limit);
  const followedRows = competitors.filter(
    (row) =>
      !row.is_our_brand && isFollowedCompetitor(row.entity_name, followed),
  );
  const hasData = Boolean(data.value) && !data.value?.errors?.competitors;
  const total = !hasData
    ? "—"
    : String(
        onlyFollowed
          ? followedRows.length
          : (summary?.total_competitors ??
              competitors.filter((row) => !row.is_our_brand).length),
      );
  const mentionTotal = !hasData
    ? "—"
    : String(
        onlyFollowed
          ? followedRows.reduce((sum, row) => sum + row.mention_count, 0)
          : (summary?.total_mentions ??
              competitors
                .filter((row) => !row.is_our_brand)
                .reduce((sum, row) => sum + row.mention_count, 0)),
      );
  const totalLabel = onlyFollowed
    ? "当前范围已关注竞品数"
    : summary
      ? "发现竞品数"
      : "已载入竞品数";
  const mentionsLabel = onlyFollowed
    ? "关注竞品提及次数"
    : summary
      ? "总计提及次数"
      : "已载入竞品提及次数";
  const selectedProductCount = new Set(
    DATA_DASHBOARD_PLATFORMS.filter((platform) => selectedPlatforms.includes(platform.id)).map((platform) => platform.product),
  ).size;
  const platformLabel = !selectedPlatforms.length
    ? "全部平台"
    : `${selectedProductCount} 个平台`;
  const topicLabel =
    topics.value?.data.find((item) => item.id === topic)?.keyword ||
    "全部行业问题";
  const subtitle = `${platformLabel} · ${topicLabel} · ${onlyFollowed ? "只看关注" : "全部发现"}`;
  const errors = [
    data.error,
    ...Object.values(data.value?.errors || {}),
  ].filter(Boolean);

  async function toggleFollow(name: string) {
    if (!base || !meta || saving) return;
    const exists = isFollowedCompetitor(name, followed);
    if (!exists && followed.length >= 200) {
      setNotice("最多关注 200 个竞品，请先取消部分关注。");
      return;
    }
    setSaving(true);
    setNotice("");
    try {
      const next = {
        ...meta,
        followed: exists
          ? followed.filter((item) => !isFollowedCompetitor(name, [item]))
          : [...followed, name],
      };
      const result = await requestGeoUpstream<{ data: UWorkspaceMeta }>(
        `${base}/meta`,
        { method: "PUT", body: JSON.stringify(next) },
      );
      setSavedMeta(result.data);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "保存关注失败，请重试。",
      );
    } finally {
      setSaving(false);
    }
  }

  function changeSort(key: CompetitorSort) {
    setDirection(sort === key && direction === "desc" ? "asc" : "desc");
    setSort(key);
  }

  async function exportImage() {
    setExporting(true);
    setNotice("");
    try {
      await exportRankingImage({
        rows: visible,
        brandName,
        period,
        subtitle,
        total,
        mentions: mentionTotal,
        totalLabel,
        mentionsLabel,
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导出失败。");
    } finally {
      setExporting(false);
    }
  }

  function togglePlatformProduct(product: string) {
    const productIds: string[] = DATA_DASHBOARD_PLATFORMS.filter(
      (platform) => platform.product === product,
    ).map((platform) => platform.id);
    const allIds = DATA_DASHBOARD_PLATFORMS.map((platform) => platform.id);
    setSelectedPlatforms((current) => {
      if (current.length === 0) return allIds.filter((id) => !productIds.includes(id));
      const isSelected = productIds.every((id) => current.includes(id));
      if (isSelected) {
        const next = current.filter((id) => !productIds.includes(id));
        return next.length === 0 ? [] : next;
      }
      const next = [...new Set([...current, ...productIds])];
      return next.length === allIds.length ? [] : next;
    });
  }

  return (
    <div className="min-w-0 space-y-4" data-testid="competitor-analysis">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-tight text-th-text">
          AI 竞品情报
        </h2>
        <button
          type="button"
          className={buttonClass}
          onClick={() => dialog.current?.showModal()}
        >
          <Star />
          竞品关注
          {followed.length > 0 && (
            <span className="rounded-full bg-th-accent-soft px-1.5 text-xs text-th-text-accent">
              {followed.length}
            </span>
          )}
        </button>
      </div>

      <section aria-label="竞品筛选" className={`${cardClass} space-y-3 p-4`}>
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex rounded-xl bg-th-card-alt p-1"
            aria-label="统计方式"
          >
            {(["range", "daily"] as const).map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className={`rounded-lg px-3 py-2 text-sm transition-colors ${mode === value ? "bg-th-card text-th-text shadow-sm font-medium" : "text-th-text-muted hover:text-th-text"}`}
              >
                {value === "range" ? "范围数据" : "每日数据"}
              </button>
            ))}
          </div>
          {mode === "range" ? (
            <select
              aria-label="竞品统计周期"
              className={controlClass}
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
            >
              {[7, 14, 30, 90, 180].map((value) => (
                <option key={value} value={value}>
                  近 {value} 天
                </option>
              ))}
            </select>
          ) : (
            <input
              aria-label="竞品统计日期"
              type="date"
              className={controlClass}
              max={today}
              value={date}
              onChange={(event) => {
                if (event.target.value && event.target.value <= today)
                  setDate(event.target.value);
              }}
            />
          )}
          <div
            className="flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-th-border px-2 py-1.5"
            aria-label="AI平台筛选"
          >
            {DATA_DASHBOARD_PLATFORMS.filter(
              (platform, index, all) =>
                all.findIndex((item) => item.product === platform.product) === index,
            ).map((platform) => {
              const productIds = DATA_DASHBOARD_PLATFORMS.filter(
                (item) => item.product === platform.product,
              ).map((item) => item.id);
              const selected =
                selectedPlatforms.length === 0 ||
                productIds.every((id) => selectedPlatforms.includes(id));
              return (
                <button
                  type="button"
                  key={platform.product}
                  aria-label={platform.product}
                  title={platform.product}
                  aria-pressed={selected}
                  onClick={() => togglePlatformProduct(platform.product)}
                  className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${selected ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-transparent text-th-text-muted hover:bg-th-card-hover"}`}
                >
                  {platform.product}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={selectedPlatforms.length === 0}
              className="rounded-md px-2 py-1 text-xs text-th-text-accent hover:bg-th-accent-soft"
              onClick={() => setSelectedPlatforms([])}
            >
              {platformLabel}
              {selectedPlatforms.length > 0 && " · 重置"}
            </button>
          </div>
          <select
            aria-label="竞品行业问题"
            className={`${controlClass} max-w-full sm:max-w-64`}
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            disabled={topics.loading || Boolean(topics.error)}
          >
            <option value="">全部行业问题</option>
            {(topics.value?.data || [])
              .filter((item) => item.topic_type === "industry")
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.keyword}
                </option>
              ))}
          </select>
          <button
            type="button"
            aria-label="刷新竞品数据"
            title="刷新竞品数据"
            className={`${buttonClass} ml-auto`}
            disabled={data.loading || !base}
            onClick={() => setRevision((value) => value + 1)}
          >
            <SmallIcon>
              <path d="M20 7v5h-5M4 17v-5h5M6.1 6a8 8 0 0 1 13.4 3M4.5 15A8 8 0 0 0 18 18" />
            </SmallIcon>
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-th-card-alt p-1">
            {[false, true].map((value) => (
              <button
                type="button"
                key={String(value)}
                aria-pressed={onlyFollowed === value}
                onClick={() => setOnlyFollowed(value)}
                className={`rounded-lg px-3 py-1.5 text-xs transition-colors ${onlyFollowed === value ? "bg-th-card text-th-text shadow-sm font-medium" : "text-th-text-muted hover:text-th-text"}`}
              >
                {value ? `只看关注 · ${followed.length}` : "全部发现"}
              </button>
            ))}
          </div>
          <input
            aria-label="搜索竞品"
            placeholder="搜索竞品名称"
            className={`${controlClass} w-full sm:w-52`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {topics.error && (
          <p role="alert" className="text-xs text-th-danger">
            行业问题读取失败：{topics.error}
          </p>
        )}
      </section>

      {!base && (
        <p
          role="status"
          className="rounded-lg border border-dashed border-th-border p-4 text-sm text-th-text-muted"
        >
          {demoMode
            ? "演示模式不读取实时竞品统计。"
            : "请先在左上角工作区选择已关联的品牌，再查看竞品数据。"}
        </p>
      )}
      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger"
        >
          {[...new Set(errors)].join("；")}
          <button
            type="button"
            className="ml-3 underline"
            onClick={() => setRevision((value) => value + 1)}
          >
            重试
          </button>
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-lg bg-th-card-alt p-3 text-sm text-th-text-secondary"
        >
          {notice}
        </p>
      )}
      {metadata.error && (
        <p role="alert" className="text-xs text-th-danger">
          关注名单读取失败：{metadata.error}
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => setMetadataRevision((value) => value + 1)}
          >
            重试
          </button>
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <section className={`${cardClass} px-4 py-3`}>
          <h3 className="text-xs text-th-text-secondary">{totalLabel}</h3>
          <div className="mt-1 text-3xl font-semibold tabular-nums text-th-text">
            {data.loading ? "—" : total}
          </div>
        </section>
        <section className={`${cardClass} px-4 py-3`}>
          <h3 className="text-xs text-th-text-secondary">{mentionsLabel}</h3>
          <div className="mt-1 text-3xl font-semibold tabular-nums text-th-text">
            {data.loading ? "—" : mentionTotal}
          </div>
        </section>
      </div>

      <section
        aria-label="竞品排行榜"
        aria-busy={data.loading}
        className="min-w-0 pt-1"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-th-border pb-3">
          <div>
            <h3 className="text-base font-semibold text-th-text">排行榜</h3>
            <p className="mt-1 text-xs text-th-text-muted">
              {period.from.replaceAll("-", "/")} ~{" "}
              {period.to.replaceAll("-", "/")} ·{" "}
              {onlyFollowed ? "只看关注" : "全部发现"} · 已载入{" "}
              {competitors.length} 项 · 展示 {visible.length} 项
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="排行榜展示条数"
              className="bd-input rounded-lg px-2 py-1.5 text-xs"
              value={limit}
              onChange={(event) => setLimit(Number(event.target.value))}
            >
              {[20, 50, 100].map((value) => (
                <option key={value} value={value}>
                  Top {value}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`${buttonClass} !py-1.5 !text-xs`}
              disabled={!visible.length || data.loading || exporting}
              onClick={exportImage}
            >
              <SmallIcon>
                <rect x="4" y="3" width="16" height="18" rx="2" />
                <circle cx="9" cy="8" r="1.5" />
                <path d="m5 17 5-5 4 4 3-3 3 3" />
              </SmallIcon>
              {exporting ? "导出中…" : "导出图片"}
            </button>
          </div>
        </div>
        <div className={`${cardClass} overflow-hidden`}>
          <div className="max-h-[640px] overflow-auto">
            <table
              className="w-full min-w-[780px] border-collapse text-left text-sm"
              data-testid="competitor-ranking-table"
            >
              <thead className="sticky top-0 z-10 bg-th-card-alt text-xs text-th-text-muted">
                <tr>
                  <th className="w-14 px-4 py-4 text-center">#</th>
                  <th className="min-w-44 px-3 py-4">名称</th>
                  {columns.map((column) => (
                    <th
                      key={column.key}
                      aria-sort={
                        sort === column.key
                          ? direction === "desc"
                            ? "descending"
                            : "ascending"
                          : "none"
                      }
                      className="w-24 whitespace-nowrap px-3 py-4 text-right"
                    >
                      <button
                        type="button"
                        title={column.hint}
                        onClick={() => changeSort(column.key)}
                        className={`inline-flex items-center gap-1 ${sort === column.key ? "text-th-text-accent" : "hover:text-th-text"}`}
                      >
                        {column.label}
                        <span aria-hidden="true">
                          {sort === column.key
                            ? direction === "desc"
                              ? "↓"
                              : "↑"
                            : "⇅"}
                        </span>
                      </button>
                    </th>
                  ))}
                  <th
                    className="w-32 px-4 py-4 text-center"
                    title="蓝：提及次数（独立刻度）；绿：首位率；橙：排名分。最多展示近14天。"
                  >
                    趋势
                  </th>
                  <th className="w-12 px-2 py-4 text-center">关注</th>
                </tr>
              </thead>
              <tbody>
                {!data.loading &&
                  visible.map((item, index) => (
                    <tr
                      key={item.entity_name}
                      className={`border-t border-th-border/50 transition-colors ${item.is_our_brand ? "bg-th-accent-soft" : "hover:bg-th-card-hover"}`}
                    >
                      <td className="px-4 py-3.5 text-center">
                        <span
                          className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${index === 0 ? "bg-amber-400 text-white" : index === 1 ? "bg-slate-400 text-white" : index === 2 ? "bg-orange-400 text-white" : "text-th-text-muted"}`}
                        >
                          {index + 1}
                        </span>
                      </td>
                      <td className="px-3 py-3.5">
                        <span
                          className={`font-medium ${item.is_our_brand ? "text-th-text-accent" : "text-th-text"}`}
                        >
                          {item.entity_name}
                        </span>
                        {item.is_our_brand && (
                          <span className="ml-2 inline-block rounded-full bg-th-card px-2 py-0.5 text-[10px] font-medium text-th-text-accent">
                            我的品牌
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3.5 text-right font-medium tabular-nums text-th-text">
                        {item.mention_count.toLocaleString("zh-CN")}
                      </td>
                      <td className="px-3 py-3.5 text-right tabular-nums text-th-success">
                        {fmt(item.mention_rate_pct, 1, "%")}
                      </td>
                      <td
                        className={`px-3 py-3.5 text-right tabular-nums ${item.first_position_rate ? "text-th-success" : "text-th-text-muted"}`}
                      >
                        {fmt(item.first_position_rate, 1, "%")}
                      </td>
                      <td
                        className={`px-3 py-3.5 text-right tabular-nums ${(item.avg_rank_score || 0) >= 60 ? "text-orange-500" : "text-th-text-muted"}`}
                      >
                        {fmt(item.avg_rank_score)}
                      </td>
                      <td className="px-4 py-3.5">
                        <MiniTrend
                          item={item}
                          from={period.from}
                          to={period.to}
                        />
                      </td>
                      <td className="px-2 py-3.5 text-center">
                        {!item.is_our_brand && (
                          <button
                            type="button"
                            aria-label={`${isFollowedCompetitor(item.entity_name, followed) ? "取消关注" : "关注"}${item.entity_name}`}
                            aria-pressed={isFollowedCompetitor(
                              item.entity_name,
                              followed,
                            )}
                            title={
                              isFollowedCompetitor(item.entity_name, followed)
                                ? "取消关注"
                                : "关注竞品"
                            }
                            disabled={!base || !meta || saving}
                            onClick={() => toggleFollow(item.entity_name)}
                            className={`rounded-md p-1.5 disabled:opacity-30 ${isFollowedCompetitor(item.entity_name, followed) ? "text-amber-500" : "text-th-text-muted hover:bg-th-accent-soft hover:text-th-text-accent"}`}
                          >
                            <Star
                              filled={isFollowedCompetitor(
                                item.entity_name,
                                followed,
                              )}
                            />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {data.loading && (
              <p
                role="status"
                className="p-12 text-center text-sm text-th-text-muted"
              >
                正在读取竞品数据…
              </p>
            )}
            {!data.loading && !visible.length && (
              <div className="px-4 py-16 text-center">
                <p className="text-sm font-medium text-th-text-secondary">
                  {errors.length
                    ? "竞品数据暂时无法读取"
                    : onlyFollowed
                      ? "当前范围内暂无已关注竞品"
                      : search
                        ? "未找到匹配的竞品"
                        : "当前筛选条件下暂无竞品数据"}
                </p>
                <p className="mt-2 text-xs text-th-text-muted">
                  {onlyFollowed
                    ? "点击“竞品关注”管理名单，或切换到全部发现。"
                    : "可调整统计日期、AI 平台或行业问题后重试。"}
                </p>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-th-border px-4 py-3 text-[11px] text-th-text-muted">
            <span>
              汇总不含本品牌；榜单包含本品牌。{search && "搜索仅筛选榜单。"}
            </span>
            <div className="flex items-center gap-3">
              <span>
                <i className="mr-1 inline-block h-0.5 w-3 bg-blue-500 align-middle" />
                提及次数
              </span>
              <span>
                <i className="mr-1 inline-block h-0.5 w-3 bg-emerald-500 align-middle" />
                首位率
              </span>
              <span>
                <i className="mr-1 inline-block h-0.5 w-3 bg-orange-500 align-middle" />
                排名分
              </span>
            </div>
          </div>
        </div>
      </section>

      {legacyAnalysis && (
        <details className={`${cardClass} p-4`}>
          <summary className="cursor-pointer text-sm font-medium text-th-text-secondary">
            官网对比与本地监测分析
          </summary>
          <div className="mt-4">{legacyAnalysis}</div>
        </details>
      )}

      <dialog
        ref={dialog}
        aria-labelledby="competitor-follow-title"
        className="m-auto max-h-[80vh] w-[min(560px,calc(100vw-2rem))] overflow-auto rounded-2xl border border-th-border bg-th-card p-5 text-th-text shadow-xl backdrop:bg-black/40"
        onClose={() => setManagerSearch("")}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 id="competitor-follow-title" className="text-lg font-semibold">
              竞品关注
            </h3>
            <p className="mt-1 text-xs text-th-text-muted">
              已关注 {followed.length} 个竞品，名单保存于当前品牌。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭竞品关注"
            className={buttonClass}
            onClick={() => dialog.current?.close()}
          >
            ✕
          </button>
        </div>
        <input
          aria-label="查找关注竞品"
          className={`${controlClass} mt-4 w-full`}
          placeholder="搜索已发现或已关注的竞品"
          value={managerSearch}
          onChange={(event) => setManagerSearch(event.target.value)}
        />
        <div className="mt-4 space-y-1">
          {[
            ...new Set([
              ...followed,
              ...competitors
                .filter((item) => !item.is_our_brand)
                .map((item) => item.entity_name),
            ]),
          ]
            .filter((name) =>
              name
                .toLocaleLowerCase()
                .includes(managerSearch.toLocaleLowerCase()),
            )
            .map((name) => (
              <div
                key={name}
                className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-th-card-hover"
              >
                <span className="break-all text-sm">{name}</span>
                <button
                  type="button"
                  className={`${buttonClass} shrink-0 !py-1.5 !text-xs`}
                  disabled={!base || !meta || saving}
                  onClick={() => toggleFollow(name)}
                >
                  <Star filled={isFollowedCompetitor(name, followed)} />
                  {isFollowedCompetitor(name, followed) ? "取消关注" : "关注"}
                </button>
              </div>
            ))}
          {!followed.length && !competitors.length && (
            <p className="py-8 text-center text-sm text-th-text-muted">
              暂无可关注竞品，请先读取品牌竞品数据。
            </p>
          )}
        </div>
        {notice && (
          <p role="status" className="mt-3 text-xs text-th-danger">
            {notice}
          </p>
        )}
      </dialog>
    </div>
  );
}
