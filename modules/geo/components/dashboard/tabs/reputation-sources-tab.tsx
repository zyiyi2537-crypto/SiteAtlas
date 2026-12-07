import { useMemo, useState } from "react";
import type { ScrapeRun } from "@/components/dashboard/types";
import { ALL_PROVIDERS, PROVIDER_LABELS, type Provider } from "@/components/dashboard/types";
import type { RunDelta } from "@/components/dashboard/types";
import { stripMarkdown } from "@/lib/shared/strip-markdown";

type ReputationSourcesTabProps = {
  runs: ScrapeRun[];
  brandTerms: string[];
  competitorTerms: string[];
  runDeltas?: RunDelta[];
  onDeleteRun?: (index: number) => void;
};

function normalizeAnswerForDisplay(answer: string): string {
  let text = answer;

  // If the answer looks like raw JSON, try to extract the text content
  if (/^\s*[{\[]/.test(text)) {
    try {
      const parsed = JSON.parse(text);
      const extract = (obj: unknown): string => {
        if (typeof obj === "string") return obj;
        if (Array.isArray(obj)) return obj.map(extract).filter(Boolean).join("\n\n");
        if (obj && typeof obj === "object") {
          const rec = obj as Record<string, unknown>;
          for (const key of ["answer", "response", "output", "text", "content", "message", "body"]) {
            if (typeof rec[key] === "string" && (rec[key] as string).trim()) return (rec[key] as string).trim();
          }
          return Object.values(rec).map(extract).filter(Boolean).join("\n\n");
        }
        return String(obj ?? "");
      };
      const extracted = extract(parsed);
      if (extracted.trim().length > 20) text = extracted;
    } catch {
      // Strip JSON structural characters as fallback
      text = text
        .replace(/[{}\[\]"]/g, " ")
        .replace(/\\n/g, "\n")
        .replace(/\\t/g, " ");
    }
  }

  return stripMarkdown(text)
    .replace(/\r\n?/g, "\n")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```/g, ""))
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Highlight brand and competitor mentions in text */
function HighlightedText({
  text,
  brandTerms,
  competitorTerms,
}: {
  text: string;
  brandTerms: string[];
  competitorTerms: string[];
}) {
  if (brandTerms.length === 0 && competitorTerms.length === 0) {
    return <span>{text}</span>;
  }

  const allTerms = [
    ...brandTerms.map((t) => ({ term: t, type: "brand" as const })),
    ...competitorTerms.map((t) => ({ term: t, type: "competitor" as const })),
  ].sort((a, b) => b.term.length - a.term.length);

  const escaped = allTerms.map((t) => ({
    ...t,
    pattern: t.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  }));

  const regex = new RegExp(
    `(${escaped.map((t) => t.pattern).join("|")})`,
    "gi",
  );

  const parts = text.split(regex);

  return (
    <span>
      {parts.map((part, i) => {
        const match = allTerms.find(
          (t) => t.term.toLowerCase() === part.toLowerCase(),
        );
        if (match) {
          return (
            <mark
              key={i}
              className={
                match.type === "brand"
                  ? "rounded-sm bg-th-brand-bg px-0.5 font-medium text-th-brand-text"
                  : "rounded-sm bg-th-competitor-bg px-0.5 font-medium text-th-competitor-text"
              }
              title={match.type === "brand" ? "你的品牌" : "竞品"}
            >
              {part}
            </mark>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </span>
  );
}

function SentimentBadge({ sentiment }: { sentiment: string }) {
  const colors: Record<string, string> = {
    positive: "bg-th-success-soft text-th-success border-th-success/30",
    neutral: "bg-th-accent-soft text-th-text-accent border-th-accent/30",
    negative: "bg-th-danger-soft text-th-danger border-th-danger/30",
    mixed: "bg-th-warning-soft text-th-warning border-th-warning/30",
    "not-mentioned": "bg-th-card-alt text-th-text-muted border-th-border",
  };
  return (
    <span
      className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium uppercase ${colors[sentiment] ?? colors["neutral"]}`}
    >
      {({ positive: "正面", neutral: "中性", negative: "负面", mixed: "褒贬不一", "not-mentioned": "未提及" } as Record<string, string>)[sentiment] ?? sentiment}
    </span>
  );
}

const PROVIDER_COLORS: Record<Provider, string> = {
  deepseek: "#4d6bfe",
  doubao: "#20b8cd",
  yuanbao: "#10a37f",
  wenxin: "#4285f4",
  qwen: "#7c5bbf",
};

function ProviderBadge({ provider }: { provider: Provider }) {
  const bg = PROVIDER_COLORS[provider] ?? "#4285f4";
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ backgroundColor: bg + "22", color: bg, border: `1px solid ${bg}44` }}
    >
      {PROVIDER_LABELS[provider] ?? provider}
    </span>
  );
}

function ModelResponseCard({
  run,
  brandTerms,
  competitorTerms,
  delta,
  onDelete,
}: {
  run: ScrapeRun;
  brandTerms: string[];
  competitorTerms: string[];
  delta?: number | null;
  onDelete?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const rawDisplay = normalizeAnswerForDisplay(run.answer ?? "");
  // Filter out garbage: answers that just echo the prompt or are just a URL
  const isGarbage =
    !rawDisplay ||
    rawDisplay.toLowerCase().trim() === run.prompt.toLowerCase().trim() ||
    /^https?:\/\/\S+$/i.test(rawDisplay.trim());
  const display = isGarbage ? "" : rawDisplay;
  const preview = display.length > 300 ? display.slice(0, 300) + "…" : display;
  const uniqueSources = [...new Set(run.sources)];

  return (
    <div className="group relative rounded-lg border border-th-border bg-th-card">
      {/* Header */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-th-card-hover"
      >
        <ProviderBadge provider={run.provider} />
        <div className="flex flex-1 items-center gap-3">
          <span className="text-xs text-th-text-muted">
            得分：<span className="font-semibold text-th-text">{run.visibilityScore}</span>/100
          </span>
          {delta != null && delta !== 0 && (
            <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-bold ${
              delta > 0 ? "bg-th-success-soft text-th-success" : "bg-th-danger-soft text-th-danger"
            }`}>
              {delta > 0 ? "↑" : "↓"}{Math.abs(delta)}
            </span>
          )}
          <SentimentBadge sentiment={run.sentiment ?? "neutral"} />
          {run.collectionMode === "api" && <span className="text-xs text-th-text-muted">模型 API · {run.providerProduct || run.model || "model"}</span>}
          {run.brandMentions?.length > 0 && (
            <span className="text-xs text-th-brand-text">
              提及品牌：{run.brandMentions.join("、")}
            </span>
          )}
          {uniqueSources.length > 0 && (
            <span className="text-xs text-th-text-muted">
              {uniqueSources.length} 个来源
            </span>
          )}
        </div>
        <span className="text-xs text-th-text-muted">{run.createdAt.slice(0, 10)}</span>
        <span className="text-xs text-th-text-muted">{expanded ? "▲" : "▼"}</span>
      </button>
      {onDelete && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (window.confirm("确定删除此回答？此操作不可撤销。")) onDelete();
          }}
          className="absolute right-2 top-2 rounded p-1 text-th-text-muted opacity-0 transition-opacity hover:bg-th-danger-soft hover:text-th-danger group-hover:opacity-100"
          title="删除此回答"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
        </button>
      )}

      {run.aiVerdict && (
        <div className="space-y-2 border-t border-th-border/40 bg-th-card-alt/50 px-4 py-3 text-xs text-th-text-secondary">
          <div className="font-semibold text-th-text">AI 判定与证据</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>品牌提及：{run.aiVerdict.brand_mentioned === true ? "是" : run.aiVerdict.brand_mentioned === false ? "否" : "未返回"}</span>
            <span>引用状态：{({ cited: "已引用", not_cited: "未引用", uncertain: "不确定" } as Record<string, string>)[String(run.aiVerdict.citation_status)] ?? "未返回"}</span>
          </div>
          <div className="whitespace-pre-wrap break-words"><span className="font-medium text-th-text">品牌证据原文：</span>{String(run.aiVerdict.brand_evidence_quote ?? "未返回")}</div>
          <div className="whitespace-pre-wrap break-words"><span className="font-medium text-th-text">判定理由：</span>{String(run.aiVerdict.reason ?? "未返回")}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-th-text-muted">
            <span>判定模型：{String(run.aiVerdict.model ?? "未返回")}</span>
            <span>判定时间：{String(run.aiVerdict.verified_at ?? "未返回")}</span>
          </div>
          <p className="text-th-text-muted">指数口径：仅按 AI 判定的品牌提及计 50 分、已引用计 50 分；不使用正则匹配或品牌排名打分。</p>
        </div>
      )}

      {/* Preview when collapsed */}
      {!expanded && (
        <div className="border-t border-th-border/40 px-4 py-2.5 text-sm leading-relaxed text-th-text-secondary">
          {preview ? (
            <HighlightedText
              text={preview}
              brandTerms={brandTerms}
              competitorTerms={competitorTerms}
            />
          ) : (
            <span className="italic text-th-text-muted">未抓取到回答文本，请尝试重新运行此提示词。</span>
          )}
        </div>
      )}

      {/* Full content when expanded */}
      {expanded && (
        <div className="space-y-3 border-t border-th-border px-4 py-3">
          {/* Highlight legend */}
          {(brandTerms.length > 0 || competitorTerms.length > 0) && (
            <div className="flex items-center gap-3 text-xs text-th-text-muted">
              {brandTerms.length > 0 && (
                <span className="flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-th-brand-bg" />
                  品牌
                </span>
              )}
              {competitorTerms.length > 0 && (
                <span className="flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-th-competitor-bg" />
                  竞品
                </span>
              )}
            </div>
          )}

          <div className="max-h-[400px] overflow-auto whitespace-pre-wrap break-words pr-1 text-sm leading-7 text-th-text">
            {display ? (
              <HighlightedText
                text={display}
                brandTerms={brandTerms}
                competitorTerms={competitorTerms}
              />
            ) : (
              <span className="italic text-th-text-muted">未从此 AI 模型抓取到回答文本。请重新运行提示词以获取最新数据。</span>
            )}
          </div>

          {uniqueSources.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-th-text-muted">
                引用来源
              </div>
              <div className="flex flex-wrap gap-1.5">
                {uniqueSources.map((source) => (
                  <a
                    key={source}
                    href={source}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block max-w-[300px] truncate rounded-md border border-th-border bg-th-card-alt px-2 py-1 text-xs text-th-text-accent hover:text-th-accent"
                    title={source}
                  >
                    {source}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ReputationSourcesTab({
  runs,
  brandTerms,
  competitorTerms,
  runDeltas = [],
  onDeleteRun,
}: ReputationSourcesTabProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [filterProvider, setFilterProvider] = useState<Provider | "all">("all");
  const [filterSentiment, setFilterSentiment] = useState<string>("all");
  const [sortField, setSortField] = useState<"date" | "score">("date");

  // Apply filters
  const filteredRuns = useMemo(() => {
    let list = [...runs];
    if (filterProvider !== "all") list = list.filter((r) => r.provider === filterProvider);
    if (filterSentiment !== "all") list = list.filter((r) => r.sentiment === filterSentiment);
    return list;
  }, [runs, filterProvider, filterSentiment]);

  // Group runs by prompt
  const promptGroups = useMemo(() => {
    const m = new Map<string, ScrapeRun[]>();
    filteredRuns.forEach((run) => {
      const key = run.prompt;
      const group = m.get(key) ?? [];
      group.push(run);
      m.set(key, group);
    });
    const groups = [...m.entries()]
      .map(([prompt, groupRuns]) => ({
        prompt,
        runs: groupRuns.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        ),
      }));

    if (sortField === "score") {
      return groups.sort((a, b) => {
        const aAvg = a.runs.reduce((s, r) => s + (r.visibilityScore ?? 0), 0) / a.runs.length;
        const bAvg = b.runs.reduce((s, r) => s + (r.visibilityScore ?? 0), 0) / b.runs.length;
        return bAvg - aAvg;
      });
    }

    return groups.sort((a, b) => {
      const aLatest = new Date(a.runs[0].createdAt).getTime();
      const bLatest = new Date(b.runs[0].createdAt).getTime();
      return bLatest - aLatest;
    });
  }, [filteredRuns, sortField]);

  // Insight stats
  const insights = useMemo(() => {
    if (runs.length === 0) return null;
    const avgScore = Math.round(runs.reduce((a, r) => a + (r.visibilityScore ?? 0), 0) / runs.length);
    const sentiments = { positive: 0, neutral: 0, negative: 0, mixed: 0, "not-mentioned": 0 };
    const providerCounts: Partial<Record<Provider, number>> = {};
    const providerScores: Partial<Record<Provider, number[]>> = {};
    let brandMentioned = 0;
    let totalSources = 0;

    runs.forEach((r) => {
      sentiments[r.sentiment as keyof typeof sentiments] = (sentiments[r.sentiment as keyof typeof sentiments] ?? 0) + 1;
      providerCounts[r.provider] = (providerCounts[r.provider] ?? 0) + 1;
      if (!providerScores[r.provider]) providerScores[r.provider] = [];
      providerScores[r.provider]!.push(r.visibilityScore ?? 0);
      if ((r.brandMentions?.length ?? 0) > 0) brandMentioned++;
      totalSources += r.sources.length;
    });

    const providerAvgs = Object.entries(providerScores).map(([p, scores]) => ({
      provider: p as Provider,
      avg: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
      count: scores.length,
    })).sort((a, b) => b.avg - a.avg);

    return { avgScore, sentiments, providerAvgs, brandMentioned, totalSources };
  }, [runs]);

  // Auto-expand first group
  const isGroupOpen = (prompt: string, idx: number) => {
    return expandedGroups[prompt] ?? idx === 0;
  };

  // Build a lookup map of deltas by prompt+provider
  const deltaMap = useMemo(() => {
    const m = new Map<string, number>();
    runDeltas.forEach((d) => m.set(`${d.prompt}|||${d.provider}`, d.delta));
    return m;
  }, [runDeltas]);

  if (runs.length === 0) {
    return (
      <div className="rounded-lg border border-th-border bg-th-card-alt p-8 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-th-accent-soft">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-th-text-accent">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            <path d="M8 9h8M8 13h6" />
          </svg>
        </div>
        <p className="text-sm font-medium text-th-text">暂无模型回答</p>
        <p className="mt-1 text-sm text-th-text-secondary">运行提示词，查看各 AI 模型的品牌分析。</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Insight cards ── */}
      {insights && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          <InsightMini label="平均得分" value={`${insights.avgScore}/100`} accent />
          <InsightMini label="品牌被提及" value={`${insights.brandMentioned}/${runs.length}`} />
          <InsightMini
            label="正面"
            value={insights.sentiments.positive}
            sub={`${Math.round((insights.sentiments.positive / runs.length) * 100)}%`}
            color="text-th-success"
          />
          <InsightMini
            label="负面"
            value={insights.sentiments.negative}
            sub={`${Math.round((insights.sentiments.negative / runs.length) * 100)}%`}
            color="text-th-danger"
          />
          <InsightMini label="引用来源数" value={insights.totalSources} />
          <InsightMini label="使用模型数" value={insights.providerAvgs.length} />
        </div>
      )}

      {/* ── Per-model breakdown ── */}
      {insights && insights.providerAvgs.length > 1 && (
        <div className="rounded-xl border border-th-border bg-th-card p-3">
          <div className="mb-2 text-xs font-medium uppercase tracking-wider text-th-text-muted">
            各模型得分
          </div>
          <div className="flex flex-wrap gap-2">
            {insights.providerAvgs.map(({ provider, avg, count }) => (
              <div
                key={provider}
                className="flex items-center gap-2 rounded-lg border border-th-border bg-th-card-alt px-3 py-1.5"
              >
                <ProviderBadge provider={provider} />
                <span className="text-sm font-semibold text-th-text">{avg}</span>
                <span className="text-xs text-th-text-muted">/ 100</span>
                <span className="text-xs text-th-text-muted">({count})</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Filter / sort toolbar ── */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-th-border bg-th-card px-3 py-2.5">
        <span className="text-xs font-medium text-th-text-muted">筛选：</span>

        {/* Provider filter */}
        <select
          value={filterProvider}
          onChange={(e) => setFilterProvider(e.target.value as Provider | "all")}
          className="bd-input rounded-lg px-2.5 py-1.5 text-xs"
        >
          <option value="all">全部模型</option>
          {ALL_PROVIDERS.map((p) => (
            <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>
          ))}
        </select>

        {/* Sentiment filter */}
        <select
          value={filterSentiment}
          onChange={(e) => setFilterSentiment(e.target.value)}
          className="bd-input rounded-lg px-2.5 py-1.5 text-xs"
        >
          <option value="all">全部情感</option>
          <option value="positive">正面</option>
          <option value="neutral">中性</option>
          <option value="negative">负面</option>
          <option value="mixed">褒贬不一</option>
          <option value="not-mentioned">未提及</option>
        </select>

        {/* Sort */}
        <select
          value={sortField}
          onChange={(e) => setSortField(e.target.value as "date" | "score")}
          className="bd-input rounded-lg px-2.5 py-1.5 text-xs"
        >
          <option value="date">排序：最近</option>
          <option value="score">排序：得分</option>
        </select>

        <span className="ml-auto text-xs text-th-text-muted">
          <span className="font-semibold text-th-text">{filteredRuns.length}</span> 条回答，来自{" "}
          <span className="font-semibold text-th-text">{promptGroups.length}</span> 条提示词
        </span>
      </div>

      {/* ── Prompt groups ── */}
      <div className="space-y-2">
        {promptGroups.map(({ prompt, runs: groupRuns }, groupIdx) => {
          const open = isGroupOpen(prompt, groupIdx);
          const avgScore = Math.round(
            groupRuns.reduce((a, r) => a + (r.visibilityScore ?? 0), 0) / groupRuns.length,
          );
          const providers = [...new Set(groupRuns.map((r) => r.provider))];
          const scoreColor =
            avgScore >= 60 ? "text-th-success" : avgScore >= 30 ? "text-th-text-accent" : "text-th-danger";

          // Compute group-level average delta
          const groupDeltas = groupRuns
            .map((r) => deltaMap.get(`${r.prompt}|||${r.provider}`))
            .filter((d): d is number => d != null);
          const avgDelta = groupDeltas.length > 0
            ? Math.round(groupDeltas.reduce((a, b) => a + b, 0) / groupDeltas.length)
            : null;

          return (
            <div key={prompt} className="rounded-xl border border-th-border bg-th-card-alt">
              {/* Prompt header */}
              <button
                onClick={() =>
                  setExpandedGroups((prev) => ({ ...prev, [prompt]: !open }))
                }
                className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-th-card-hover transition-colors rounded-t-xl"
              >
                <span className="mt-0.5 text-xs text-th-text-muted">{open ? "▼" : "▶"}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium leading-snug text-th-text">
                    {prompt.length > 120 ? prompt.slice(0, 117) + "…" : prompt}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    {providers.map((p) => (
                      <ProviderBadge key={p} provider={p} />
                    ))}
                    <span className="text-xs text-th-text-muted">
                      {groupRuns.length} 条回答
                    </span>
                    <span className="text-xs text-th-text-muted">·</span>
                    <span className={`text-xs font-semibold ${scoreColor}`}>
                      平均：{avgScore}/100
                    </span>
                    {avgDelta != null && avgDelta !== 0 && (
                      <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-bold ${
                        avgDelta > 0 ? "bg-th-success-soft text-th-success" : "bg-th-danger-soft text-th-danger"
                      }`}>
                        {avgDelta > 0 ? "↑" : "↓"}{Math.abs(avgDelta)}
                      </span>
                    )}
                  </div>
                </div>
              </button>

              {/* Model cards */}
              {open && (
                <div className="space-y-2 border-t border-th-border p-3">
                  {groupRuns.map((run, i) => (
                    <ModelResponseCard
                      key={`${run.provider}-${run.createdAt}-${i}`}
                      run={run}
                      brandTerms={brandTerms}
                      competitorTerms={competitorTerms}
                      delta={deltaMap.get(`${run.prompt}|||${run.provider}`) ?? null}
                      onDelete={onDeleteRun ? () => {
                        const origIdx = runs.indexOf(run);
                        if (origIdx !== -1) onDeleteRun(origIdx);
                      } : undefined}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Insight Mini Card ── */
function InsightMini({
  label,
  value,
  sub,
  accent,
  color,
}: {
  label: string;
  value: string | number;
  sub?: string;
  accent?: boolean;
  color?: string;
}) {
  return (
    <div className={`rounded-lg border px-3 py-2 ${accent ? "border-th-accent/30 bg-th-accent-soft" : "border-th-border bg-th-card"}`}>
      <div className="text-xs uppercase tracking-wider text-th-text-muted">{label}</div>
      <div className={`mt-0.5 text-lg font-bold ${color ?? "text-th-text"}`}>
        {value}
        {sub && <span className="ml-1 text-xs font-normal text-th-text-muted">{sub}</span>}
      </div>
    </div>
  );
}
