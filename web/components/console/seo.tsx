"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Info, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { errMsg, post, type Project } from "@/lib/console";

type Row = Record<string, unknown>;
type Action = "audit" | "save" | "preview" | "apply" | "cancel" | "content";
type Notice = {
  action: Action;
  kind: "success" | "error";
  text: string;
};

const CARD = "min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8";
const MUTED = "text-sm leading-6 text-muted-foreground";
const EMPTY =
  "min-w-0 rounded-2xl border border-dashed border-border bg-muted/40 p-4 text-sm leading-6 text-muted-foreground";
const TEXTAREA =
  "block w-full min-w-0 resize-y rounded-2xl border border-border bg-white px-4 py-3 text-sm font-normal leading-6 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/15";
const SUCCESS =
  "min-w-0 whitespace-pre-wrap break-words rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-800";

const STATUS = {
  fail: { label: "需修复", variant: "destructive", order: 0 },
  warn: { label: "待优化", variant: "warning", order: 1 },
  pass: { label: "通过", variant: "success", order: 2 },
  deferred: { label: "发布后核验", variant: "secondary", order: 3 },
} as const;

const FIELD_LABEL = new Map<string, string>([
  ["title", "页面标题"],
  ["metaDescription", "Meta 描述"],
  ["h1", "H1 标题"],
  ["canonical", "Canonical 规范链接"],
  ["ogTitle", "og:title"],
  ["ogDescription", "og:description"],
  ["ogUrl", "og:url"],
  ["ogType", "og:type"],
  ["structuredData", "结构化数据 (JSON-LD)"],
  ["imageAlt", "图片 Alt 文本"],
  ["lang", "页面语言"],
  ["viewport", "移动端 Viewport"],
  ["sitemap", "Sitemap 清单"],
  ["robots", "Robots.txt"],
  ["hreflang", "多语言 hreflang"],
  ["internalLink", "内链建议（草稿）"],
]);

function isRecord(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): Row {
  return isRecord(value) ? value : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function records(value: unknown): Row[] {
  return asArray(value).filter(isRecord);
}

function valueText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value || fallback;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  return fallback;
}

function numOrNull(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function dateText(value: unknown): string {
  if (value == null || (typeof value === "string" && !value.trim())) return "暂无";
  if (typeof value !== "string" && typeof value !== "number") return "时间未知";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "时间未知"
    : date.toLocaleString("zh-CN", { hour12: false });
}

function cellText(value: unknown): string {
  const text = valueText(value);
  return text.trim() ? text : "—";
}

function formatValue(value: unknown): string {
  if (value == null || value === "") return "（无）";
  if (Array.isArray(value)) {
    return value.map((item) => (isRecord(item)
      ? JSON.stringify(item) : String(item))).join("\n");
  }
  if (isRecord(value)) return JSON.stringify(value, null, 2) ?? "（无）";
  return String(value);
}

function previewFileNote(check: Row): string {
  const id = valueText(check.id).trim();
  const label = valueText(check.label).trim();

  if (
    /^\/?sitemap(?:[._-]?(?:xml|exists|coverage))?$/i.test(id) ||
    /\bsitemap\.xml\b/i.test(label) ||
    /^sitemap(?:\s*(?:存在|覆盖页面))?$/i.test(label)
  ) {
    return /覆盖页面/.test(label) || /coverage$/i.test(id)
      ? "发布时自动生成 sitemap.xml，发布后可重新审计页面覆盖情况。"
      : "发布时自动生成 sitemap.xml，无需手动部署。";
  }

  if (
    /^\/?robots(?:[._-]?txt)?$/i.test(id) ||
    /\brobots\.txt\b/i.test(label) ||
    /^robots$/i.test(label)
  ) {
    return "发布时自动生成 robots.txt，发布后可重新审计。";
  }

  return "";
}

function readCheck(check: Row) {
  const status = valueText(check.status);
  const chip =
    status === "fail" || status === "warn" || status === "pass"
      ? STATUS[status]
      : { label: status || "未知", variant: "outline" as const, order: 3 };

  return {
    chip,
    label: valueText(check.label) || valueText(check.id),
    detail: valueText(check.detail),
    fix: status === "pass" ? "" : valueText(check.fix),
  };
}

function readFix(fix: Row) {
  const field = valueText(fix.field);
  return {
    field,
    label: FIELD_LABEL.get(field) ?? field,
    page: valueText(fix.page),
    before: formatValue(fix.before),
    after: formatValue(fix.after),
    reason: valueText(fix.reason),
  };
}

function normalize(raw: unknown) {
  const data = asRecord(asRecord(raw).seo || raw);
  const audit = asRecord(data.audit);
  const provider = asRecord(data.keywordProvider);
  const pending = asRecord(data.pendingFixes);
  const lastAudit = data.lastAudit;
  const lastFixes = data.lastFixes;
  const source = valueText(data.source, "none");
  const sourceLabel = valueText(data.sourceLabel, "尚未生成页面");
  const isPublished =
    /^(?:published|live|online)(?:$|[_-])/i.test(source.trim()) ||
    /已发布|已上线/.test(sourceLabel);
  const isPreview =
    /^(?:preview|generated|draft|unpublished)(?:$|[_-])/i.test(source.trim()) ||
    /未发布|未上线|预览|已生成/.test(sourceLabel);

  const rawChecks = records(data.checks || audit.checks);
  const summary: Row = { ...asRecord(data.summary || audit.summary) };
  const checks = rawChecks
    .map((check) => {
      const result = readCheck(check);
      if (isPublished) return result;

      const detail = previewFileNote(check);
      if (!detail) return result;
      if (
        !isPreview &&
        !/未发布|未上线|生成预览|预览阶段|发布后核验/.test(
          `${result.label} ${result.detail} ${result.fix}`,
        )
      ) {
        return result;
      }

      // 仅扣除实际转为发布后核验的项目，保留其他检查的服务端汇总。
      const status = valueText(check.status);
      if (status === "fail" || status === "warn" || status === "pass") {
        const count =
          numOrNull(summary[status]) ??
          rawChecks.filter((item) => item.status === status).length;
        summary[status] = Math.max(0, count - 1);
      }

      return {
        chip: STATUS.deferred,
        label: result.label,
        detail,
        fix: "",
      };
    })
    .sort((a, b) => a.chip.order - b.chip.order);

  return {
    source,
    sourceLabel,
    siteUrl: valueText(data.siteUrl) || valueText(audit.siteUrl),
    score: numOrNull(data.score ?? audit.score),
    summary,
    checks,
    pages: records(data.pages || audit.pages).map((page) => ({
      path: valueText(page.path, "/"),
      score: cellText(page.score),
      title: cellText(page.title),
      metaDescription: cellText(page.metaDescription),
      h1Count: cellText(page.h1Count),
      imagesMissingAlt: valueText(page.imagesMissingAlt, "0"),
      imagesTotal: valueText(page.imagesTotal, "0"),
      wordCount: cellText(page.wordCount),
    })),
    keywords: asArray(data.keywords || asRecord(data.config).keywords)
      .map((item) => valueText(item))
      .filter(Boolean),
    provider: {
      status: valueText(provider.status, "not_connected"),
      configured: provider.configured === true,
      note: valueText(
        provider.note,
        "未接入 Google Search Console，本页不包含排名/点击数据，不做估算。",
      ),
      rankings: records(provider.rankings).map((item) => ({
        keyword: valueText(item.keyword),
        position: item.position == null ? "未接入" : cellText(item.position),
      })),
    },
    pendingFixes: Array.isArray(pending.fixes)
      ? { at: dateText(pending.at), fixes: records(pending.fixes).map(readFix) }
      : null,
    lastAudit: isRecord(lastAudit)
      ? {
          at: dateText(lastAudit.at),
          score: cellText(lastAudit.score),
          pageCount: valueText(lastAudit.pageCount, "0"),
        }
      : null,
    lastFixes: isRecord(lastFixes)
      ? {
          at: dateText(lastFixes.at),
          count: valueText(lastFixes.count, "0"),
          skipped: asArray(lastFixes.skipped).length,
        }
      : null,
    draftNote: valueText(asRecord(data.draft).note),
    alternateLocales: records(data.alternateLocales).map((item) => ({
      lang: valueText(item.lang),
      baseUrl: valueText(item.baseUrl),
    })).filter((item) => item.lang && item.baseUrl),
    linkSuggestions: records(data.linkSuggestions).map((item) => ({
      from: valueText(item.from),
      to: valueText(item.to),
      anchor: valueText(item.anchor),
    })).filter((item) => item.from && item.to),
  };
}

function normalizeContent(raw: unknown) {
  if (!isRecord(raw)) return null;
  const metrics = asRecord(raw.metrics);
  return {
    score: cellText(raw.score),
    wordCount: cellText(metrics.wordCount),
    keywordOccurrences: cellText(metrics.keywordOccurrences),
    checks: records(raw.checks).map(readCheck),
  };
}

type SeoData = ReturnType<typeof normalize>;
type ContentResult = ReturnType<typeof normalizeContent>;

function Spinner() {
  return <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />;
}

function ScoreRing({ score }: { score: number | null }) {
  const value = Math.max(0, Math.min(100, score ?? 0));
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const color =
    score === null
      ? "text-slate-400"
      : value >= 80
        ? "text-emerald-600"
        : value >= 50
          ? "text-amber-500"
          : "text-red-500";

  return (
    <svg
      className="h-32 w-32 max-w-full shrink-0 sm:h-36 sm:w-36"
      viewBox="0 0 140 140"
      role="img"
      aria-label={`SEO 健康分 ${score === null ? "暂无" : `${Math.round(value)} 分`}`}
    >
      <circle
        cx="70"
        cy="70"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth="10"
        className={score === null ? "text-slate-300" : "text-muted"}
      />
      <circle
        cx="70"
        cy="70"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth="10"
        strokeLinecap={value === 0 ? "butt" : "round"}
        strokeDasharray={`${((circumference * value) / 100).toFixed(1)} ${circumference.toFixed(1)}`}
        transform="rotate(-90 70 70)"
        className={color}
      />
      <text
        x="70"
        y="72"
        textAnchor="middle"
        fill="currentColor"
        fontSize="32"
        fontWeight="600"
        className={score === null ? "text-muted-foreground" : "text-foreground"}
      >
        {score === null ? "—" : Math.round(value)}
      </text>
      <text
        x="70"
        y="94"
        textAnchor="middle"
        fill="currentColor"
        fontSize="11"
        className="text-muted-foreground"
      >
        健康分 / 100
      </text>
    </svg>
  );
}

function SeoKpis({ data }: { data: SeoData }) {
  const deferredCount = data.checks.filter(
    (check) => check.chip === STATUS.deferred,
  ).length;
  const previewWithoutFailures =
    deferredCount > 0 && (numOrNull(data.summary.fail) ?? 0) === 0;
  const metrics = [
    ["通过", valueText(data.summary.pass, "0"), "检查项达标", "text-emerald-700"],
    ["待优化", valueText(data.summary.warn, "0"), "建议改进", "text-amber-700"],
    [
      "需修复",
      valueText(data.summary.fail, "0"),
      previewWithoutFailures ? "暂无需修复项" : "优先处理",
      previewWithoutFailures ? "text-foreground" : "text-red-600",
    ],
  ] as const;

  return (
    <section
      className={`${CARD} grid grid-cols-1 items-center gap-3 max-sm:py-4 sm:gap-6 lg:grid-cols-2`}
      aria-label="SEO 核心指标"
    >
      <article className="flex min-w-0 items-center gap-3 sm:gap-4">
        <ScoreRing score={data.score} />
        <div className="min-w-0 space-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="text-lg font-semibold">
              {data.pages.length ? `已审计 ${data.pages.length} 页` : "尚未生成页面"}
            </h3>
            {deferredCount > 0 && (
              <Badge variant="secondary">
                <span className="whitespace-nowrap tabular-nums">
                  发布后核验 {deferredCount} 项
                </span>
              </Badge>
            )}
          </div>
          <p className={MUTED}>
            {data.pages.length
              ? deferredCount > 0
                ? "健康分沿用原始审计结果。发布后核验项单独计数，分数未重算。"
                : "分数由下方检查项通过情况计算，先处理「需修复」项。"
              : "先在「生成与预览」生成网站，再回来审计；当前分数为无页面时的审计结果。"}
          </p>
          <a
            href="#seo-keywords"
            className="hidden min-h-8 items-center rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2 sm:inline-flex"
          >
            设置目标关键词
          </a>
        </div>
      </article>
      <div className="grid min-w-0 grid-cols-3 gap-2 sm:grid-cols-2 sm:gap-3">
        {metrics.map(([label, value, hint, color]) => (
          <article
            key={label}
            className="min-w-0 rounded-2xl border border-border bg-white px-1 py-2.5 text-center sm:space-y-1 sm:bg-muted/40 sm:p-4 sm:text-left"
          >
            <p className={MUTED}>{label}</p>
            <strong className={`block break-words text-xl font-semibold leading-7 tabular-nums ${color}`}>
              {value}
            </strong>
            <p className={`${MUTED} hidden sm:block`}>{hint}</p>
          </article>
        ))}
        <article className="col-span-full flex min-w-0 items-center gap-2 sm:col-span-1 sm:block sm:rounded-2xl sm:border sm:border-border sm:bg-muted/40 sm:p-4">
          <p className={`${MUTED} shrink-0`}>核心关键词</p>
          <strong
            className="min-w-0 font-semibold text-foreground max-sm:truncate sm:mt-1 sm:block sm:break-words sm:text-xl sm:leading-7 sm:tabular-nums"
            title={data.keywords[0]}
          >
            {data.keywords[0] || "未配置"}
          </strong>
          {data.keywords.length > 0 ? (
            <p className={`${MUTED} shrink-0 sm:mt-1`}>
              共 {data.keywords.length} 个<span className="hidden sm:inline">目标词</span>
            </p>
          ) : (
            <p className={`${MUTED} hidden sm:mt-1 sm:block`}>在下方填写后审计标题</p>
          )}
          <a
            href="#seo-keywords"
            aria-label="设置目标关键词"
            className="ml-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-end rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2 sm:hidden"
          >
            设置
          </a>
        </article>
      </div>
    </section>
  );
}

function CheckList({
  checks,
  suggestion = "修复建议",
}: {
  checks: SeoData["checks"];
  suggestion?: "修复建议" | "建议";
}) {
  const badgeWidth = checks.some((check) => check.chip === STATUS.deferred)
    ? "sm:w-24"
    : "sm:w-20";

  return (
    <ul className="min-w-0 divide-y divide-border">
      {checks.map((check, index) => (
        <li
          key={`${check.label}-${index}`}
          className="flex min-w-0 flex-col gap-2 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-4"
        >
          <div className={`min-w-0 max-w-full sm:shrink-0 [&>*]:max-w-full ${badgeWidth}`}>
            <Badge variant={check.chip.variant}>
              <span
                className={check.chip === STATUS.deferred
                  ? "whitespace-nowrap"
                  : "min-w-0 whitespace-normal break-words"}
              >
                {check.chip.label}
              </span>
            </Badge>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <strong className="block font-semibold">{check.label}</strong>
            {check.detail && (
              <p className="whitespace-pre-wrap break-words text-sm leading-6">{check.detail}</p>
            )}
            {check.fix && (
              <p className={`${MUTED} whitespace-pre-wrap break-words`}>
                {suggestion}：{check.fix}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function PageTable({ pages }: { pages: SeoData["pages"] }) {
  const [expandedPages, setExpandedPages] = useState<Set<string>>(
    () => new Set<string>(),
  );

  function togglePage(key: string) {
    setExpandedPages((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  return (
    <div className="min-w-0 max-w-full sm:overflow-hidden sm:rounded-2xl sm:border sm:border-border">
      <table className="block w-full table-fixed border-collapse text-left text-sm leading-6 sm:table">
        <thead className="hidden bg-muted/40 text-muted-foreground sm:table-header-group">
          <tr>
            <th scope="col" className="w-1/3 px-4 py-3 font-medium">
              路径
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              标题
            </th>
            <th scope="col" className="w-20 whitespace-nowrap px-4 py-3 text-right font-medium">
              分数
            </th>
            <th scope="col" className="w-24 px-4 py-3">
              <span className="sr-only">详情</span>
            </th>
          </tr>
        </thead>
        {pages.map((page, index) => {
          const key = `${page.path}-${index}`;
          const expanded = expandedPages.has(key);
          const detailsId = `seo-page-details-${index}`;

          return (
            <tbody
              key={key}
              className="mt-3 block min-w-0 rounded-2xl border border-border bg-white first-of-type:mt-0 sm:table-row-group sm:rounded-none sm:border-0 sm:border-t"
            >
              <tr className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-3 p-4 sm:table-row sm:p-0 sm:align-top">
                <td className="col-start-1 row-start-1 min-w-0 sm:px-4 sm:py-4">
                  <span className="mb-1 block text-xs font-medium text-muted-foreground sm:hidden">
                    路径
                  </span>
                  <code
                    className="block max-w-full truncate break-normal text-xs leading-6"
                    title={page.path}
                  >
                    {page.path}
                  </code>
                </td>
                <td className="col-start-1 row-start-2 min-w-0 sm:px-4 sm:py-4">
                  <span className="mb-1 block text-xs font-medium text-muted-foreground sm:hidden">
                    标题
                  </span>
                  <span
                    className={`font-medium ${
                      expanded ? "block whitespace-pre-wrap" : "line-clamp-2"
                    }`}
                    title={page.title}
                  >
                    {page.title}
                  </span>
                </td>
                <td className="col-start-2 row-start-1 min-w-0 text-right sm:px-4 sm:py-4">
                  <span className="mb-1 block text-xs font-medium text-muted-foreground sm:hidden">
                    分数
                  </span>
                  <span className="font-semibold tabular-nums">{page.score}</span>
                </td>
                <td className="col-start-2 row-start-2 self-end text-right sm:px-4 sm:py-3">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={expanded ? detailsId : undefined}
                    aria-label={`${expanded ? "收起" : "展开"} ${page.path} 的详情`}
                    onClick={() => togglePage(key)}
                    className="inline-flex min-h-8 items-center justify-end gap-1 whitespace-nowrap rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2"
                  >
                    {expanded ? "收起" : "详情"}
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 transition-transform ${
                        expanded ? "rotate-180" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                </td>
              </tr>
              {expanded && (
                <tr id={detailsId} className="block min-w-0 sm:table-row">
                  <td colSpan={4} className="block min-w-0 px-4 pb-4 sm:table-cell">
                    <dl className="grid min-w-0 grid-cols-3 gap-x-3 gap-y-4 border-t border-border pt-4 text-sm leading-6 [&_dt]:text-xs [&_dt]:font-medium [&_dt]:text-muted-foreground [&_dd]:mt-1">
                      <div className="col-span-3 min-w-0">
                        <dt>完整路径</dt>
                        <dd className="min-w-0 max-w-full">
                          <code className="block max-w-full overflow-x-auto whitespace-nowrap break-normal text-xs leading-6">
                            {page.path}
                          </code>
                        </dd>
                      </div>
                      <div className="col-span-3 min-w-0">
                        <dt>Meta 描述</dt>
                        <dd className="whitespace-pre-wrap break-words">
                          {page.metaDescription}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt>H1</dt>
                        <dd className="tabular-nums">{page.h1Count}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt>缺 Alt 图片</dt>
                        <dd className="tabular-nums">
                          {page.imagesMissingAlt} / {page.imagesTotal}
                        </dd>
                      </div>
                      <div className="min-w-0 text-right sm:text-left">
                        <dt>正文字数</dt>
                        <dd className="tabular-nums">{page.wordCount}</dd>
                      </div>
                    </dl>
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function FixList({ fixes }: { fixes: ReturnType<typeof readFix>[] }) {
  return (
    <ul className="min-w-0 space-y-4">
      {fixes.map((fix, index) => (
        <li
          key={`${fix.field}-${fix.page}-${index}`}
          className="min-w-0 space-y-3 rounded-2xl border border-border bg-white p-4"
        >
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <strong className="min-w-0 break-words font-semibold">{fix.label}</strong>
            {fix.page ? (
              <code className="max-w-full break-all rounded-full bg-muted px-3 py-1 text-xs leading-5">
                {fix.page}
              </code>
            ) : (
              <Badge variant="secondary">全站</Badge>
            )}
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 rounded-2xl border border-border bg-muted/40 p-3">
              <span className="text-xs font-medium text-muted-foreground">现在</span>
              <pre className="mt-2 min-w-0 whitespace-pre-wrap break-words font-mono text-xs leading-5 [overflow-wrap:anywhere]">
                {fix.before}
              </pre>
            </div>
            <div className="min-w-0 rounded-2xl border border-emerald-100 bg-emerald-50 p-3">
              <span className="text-xs font-medium text-emerald-800">修复后（草稿）</span>
              <pre className="mt-2 min-w-0 whitespace-pre-wrap break-words font-mono text-xs leading-5 text-emerald-950 [overflow-wrap:anywhere]">
                {fix.after}
              </pre>
            </div>
          </div>
          {fix.reason && (
            <p className={`${MUTED} whitespace-pre-wrap break-words`}>{fix.reason}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function SeoLoading() {
  return (
    <section className={`${CARD} space-y-5 text-foreground`} aria-busy="true">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h2 className="text-2xl font-semibold tracking-tight">SEO 优化</h2>
          <p className={MUTED}>审计已发布 / 生成页面的搜索可见性问题。</p>
        </div>
        <Badge variant="secondary">读取中</Badge>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div key={index} className="h-24 animate-pulse rounded-2xl bg-muted" />
        ))}
      </div>
      <p role="status" className={`${MUTED} flex items-center gap-2`}>
        <Spinner />
        正在审计页面…
      </p>
    </section>
  );
}

function SeoPanel({ projectId }: { projectId: string }) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/seo`;
  const panelVersion = useRef(0);
  const activeProjectId = useRef<string | null>(null);
  const locked = useRef(false);
  const previewTarget = useRef<HTMLDivElement>(null);
  const revealPreview = useRef(false);

  const [attempt, setAttempt] = useState(0);
  const [seo, setSeo] = useState<SeoData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [fixNote, setFixNote] = useState("");
  const [keywordsText, setKeywordsText] = useState("");
  const [localesText, setLocalesText] = useState("");
  const [defaultKeyword, setDefaultKeyword] = useState("");
  const [customKeyword, setCustomKeyword] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [contentResult, setContentResult] = useState<ContentResult>(null);

  const keyword = customKeyword ?? defaultKeyword;
  const disabled = busy !== null;

  const active = useCallback(
    (version: number) =>
      panelVersion.current === version && activeProjectId.current === projectId,
    [projectId],
  );

  useEffect(() => {
    const version = ++panelVersion.current;
    activeProjectId.current = projectId;

    async function load() {
      try {
        const raw = await api<unknown>(base);
        if (!active(version)) return;
        const data = normalize(raw);
        setSeo(data);
        setKeywordsText(data.keywords.join("\n"));
        setLocalesText(data.alternateLocales
          .map((item) => `${item.lang} ${item.baseUrl}`).join("\n"));
        setDefaultKeyword(data.keywords[0] ?? "");
      } catch (error: unknown) {
        if (active(version)) setLoadError(errMsg(error));
      }
    }

    void load();
    return () => {
      panelVersion.current += 1;
      activeProjectId.current = null;
      locked.current = false;
      revealPreview.current = false;
    };
  }, [active, attempt, base, projectId]);

  useEffect(() => {
    if (!revealPreview.current) return;
    revealPreview.current = false;
    previewTarget.current?.scrollIntoView?.({ block: "nearest" });
  }, [seo, notice]);

  async function run(action: Action) {
    if (!seo || locked.current || activeProjectId.current !== projectId) return;

    // 同一项目的操作串行提交，避免较早的完整 SEO 响应覆盖后续操作。
    locked.current = true;
    const version = ++panelVersion.current;
    setBusy(action);
    setNotice(null);

    try {
      if (action === "content") {
        if (!title.trim() && !body.trim()) {
          throw new Error("请填写要检查的标题或正文");
        }
        const result = await post<unknown>(`${base}/content-check`, {
          title,
          body,
          keyword,
        });
        if (!active(version)) return;
        setContentResult(normalizeContent(result));
        return;
      }

      let raw: unknown;
      if (action === "save") {
        const keywords = keywordsText
          .split(/[\n,，;；]+/)
          .map((item) => item.trim())
          .filter(Boolean);
        const alternateLocales = localesText
          .split(/\n+/)
          .map((line) => line.trim().split(/\s+/))
          .filter((parts) => parts.length >= 2)
          .map(([lang, baseUrl]) => ({ lang, baseUrl }));
        raw = await api<unknown>(`${base}/config`, {
          method: "PUT",
          body: JSON.stringify({ keywords, alternateLocales }),
        });
      } else if (action === "audit") {
        raw = await post<unknown>(`${base}/audit`, {});
      } else if (action === "preview") {
        raw = await post<unknown>(`${base}/fixes/preview`, {});
      } else {
        raw = await post<unknown>(
          `${base}/fixes/apply`,
          action === "cancel" ? { fixes: [] } : {},
        );
      }

      if (!active(version)) return;
      const next = normalize(raw);
      setSeo(next);

      if (action === "save") {
        // 保存期间若用户继续编辑，保留新输入；否则采用服务端返回的关键词。
        setKeywordsText((current) =>
          current === keywordsText ? next.keywords.join("\n") : current,
        );
        setDefaultKeyword(next.keywords[0] ?? "");
        setNotice({ action, kind: "success", text: "目标关键词与双语地址已保存" });
      } else if (action === "audit") {
        setNotice({ action, kind: "success", text: "SEO 审计已更新" });
      } else {
        const result = asRecord(raw);
        setFixNote(valueText(result.note));
        if (action === "preview") revealPreview.current = true;
        if (action === "apply") {
          setNotice({
            action,
            kind: "success",
            text: `已应用 ${asArray(result.applied).length} 项修复到草稿`,
          });
        }
      }
    } catch (error: unknown) {
      if (!active(version)) return;
      if (action === "preview") revealPreview.current = true;
      setNotice({ action, kind: "error", text: errMsg(error) });
    } finally {
      if (active(version)) {
        locked.current = false;
        setBusy(null);
      }
    }
  }

  function feedbackFor(...actions: Action[]) {
    if (!notice || !actions.includes(notice.action)) return null;
    const { action, kind, text } = notice;
    if (kind === "success") {
      return (
        <p role="status" className={SUCCESS}>
          {text}
        </p>
      );
    }
    return (
      <div
        role="alert"
        className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm leading-6 text-red-700"
      >
        <span className="min-w-0 flex-1 basis-40 whitespace-pre-wrap break-words">{text}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => void run(action)}
        >
          重试
        </Button>
      </div>
    );
  }

  if (loadError !== null) {
    return (
      <section className={`${CARD} space-y-6 text-foreground [overflow-wrap:anywhere]`}>
        <h2 className="text-2xl font-semibold tracking-tight">SEO 优化</h2>
        <div className="min-w-0 space-y-3 rounded-2xl border border-border bg-muted/40 p-5">
          <h3 className="text-lg font-semibold">SEO 数据加载失败</h3>
          <p role="alert" className="whitespace-pre-wrap break-words text-sm leading-6 text-red-600">
            {loadError}
          </p>
          <p className={MUTED}>请检查网络后重试。</p>
          <Button
            type="button"
            onClick={() => {
              setLoadError(null);
              setAttempt((current) => current + 1);
            }}
          >
            重新加载
          </Button>
        </div>
      </section>
    );
  }

  if (!seo) return <SeoLoading />;

  const pending = seo.pendingFixes;
  const connected = seo.provider.status === "connected";
  const attentionChecks = seo.checks.filter((check) => check.chip !== STATUS.pass);
  const passedChecks = seo.checks.filter((check) => check.chip === STATUS.pass);

  return (
    <div className="min-w-0 space-y-6 break-words text-sm leading-6 text-foreground [overflow-wrap:anywhere]">
      <section className={`${CARD} space-y-5`}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64 space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight">SEO 优化</h2>
            <p className={MUTED}>
              审计{seo.sourceLabel}的标题、描述、结构化数据、站内链接等搜索可见性问题，一键修复先预览、确认后写入草稿。
            </p>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <div className="min-w-0 max-w-full [&>*]:max-w-full">
              <Badge variant="secondary">
                <span className="min-w-0 whitespace-normal break-words">{seo.sourceLabel}</span>
              </Badge>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => void run("audit")}
            >
              {busy === "audit" && <Spinner />}
              重新审计
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => void run("preview")}
            >
              {busy === "preview" && <Spinner />}
              一键修复
            </Button>
          </div>
        </div>

        {!connected && (
          <div
            role="note"
            className="flex min-w-0 items-start gap-3 rounded-2xl border border-primary/15 bg-primary/5 p-4"
          >
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <strong className="block font-semibold">未接入 Search Console</strong>
              <p className={`${MUTED} whitespace-pre-wrap`}>
                {seo.provider.note}下方只展示本站页面自身的审计结果，不显示关键词排名、点击或曝光。
              </p>
            </div>
          </div>
        )}

        {seo.lastAudit && (
          <p className={MUTED}>
            上次审计：{seo.lastAudit.at} · 健康分 {seo.lastAudit.score} · 审计 {seo.lastAudit.pageCount} 页
          </p>
        )}
        {feedbackFor("audit")}
      </section>

      <SeoKpis data={seo} />

      <section className={`${CARD} space-y-5`}>
        <h3 className="text-lg font-semibold">检查结果</h3>
        {seo.checks.length > 0 ? (
          <>
            {attentionChecks.length > 0 && (
              <CheckList checks={attentionChecks} />
            )}
            {passedChecks.length > 0 && (
              <details className="group min-w-0 rounded-2xl border border-border bg-white">
                <summary className="flex min-w-0 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 font-medium transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 [&::-webkit-details-marker]:hidden">
                  <span className="flex min-w-0 items-center gap-2">
                    <span>已通过</span>
                    <span className="font-normal tabular-nums text-muted-foreground">
                      {passedChecks.length} 项
                    </span>
                  </span>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div className="min-w-0 border-t border-border p-4">
                  <CheckList checks={passedChecks} />
                </div>
              </details>
            )}
          </>
        ) : (
          <div className={EMPTY}>暂无检查结果，点击「重新审计」后显示。</div>
        )}
      </section>

      <section className={`${CARD} space-y-5`}>
        <h3 className="text-lg font-semibold">逐页情况</h3>
        {seo.pages.length > 0 ? (
          <PageTable pages={seo.pages} />
        ) : (
          <div className={EMPTY}>
            还没有可审计的页面。生成网站后，这里会逐页显示标题、描述与内容情况。
          </div>
        )}
      </section>

      <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section className={`${CARD} space-y-4`}>
          <h3 className="text-lg font-semibold">目标关键词</h3>
          <p className={MUTED}>
            每行一个，第一个为核心关键词，用于核对首页标题是否包含核心词。排名数据需接入 Google Search Console 后才有，本页不估算。
          </p>
          <form
            id="seo-config-form"
            className="min-w-0 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run("save");
            }}
          >
            <label className="block min-w-0 space-y-2">
              <span className="block font-medium">关键词（每行一个）</span>
              <textarea
                id="seo-keywords"
                rows={4}
                className={`${TEXTAREA} scroll-mt-56`}
                value={keywordsText}
                onChange={(event) => setKeywordsText(event.currentTarget.value)}
                placeholder={"例如：精密零部件加工\n自动化设备制造"}
              />
            </label>
            <label className="block min-w-0 space-y-2">
              <span className="block font-medium">双语站地址（hreflang，可选）</span>
              <textarea
                id="seo-alternate-locales"
                rows={2}
                className={TEXTAREA}
                value={localesText}
                onChange={(event) => setLocalesText(event.currentTarget.value)}
                placeholder={"每行一个真实译文站地址，例如：\nzh-CN https://example.com\nen https://example.com/en"}
              />
              <span className={`block ${MUTED}`}>
                单语言站留空即可，无需 hreflang；只有译文站真实存在时才填写，系统不会编造英文版地址。
              </span>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={disabled}>
                {busy === "save" && <Spinner />}
                保存关键词与双语地址
              </Button>
            </div>
            {feedbackFor("save")}
          </form>

          {connected && seo.provider.rankings.length > 0 && (
            <ul className="min-w-0 divide-y divide-border rounded-2xl border border-border px-4">
              {seo.provider.rankings.map((item, index) => (
                <li
                  key={`${item.keyword}-${index}`}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
                >
                  <span className="min-w-0 break-words font-medium">{item.keyword}</span>
                  <span className={MUTED}>排名 {item.position}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`${CARD} space-y-5`}>
          <h3 className="text-lg font-semibold">一键修复</h3>
          <p className={`${MUTED} whitespace-pre-wrap break-words`}>
            根据您的真实资料拟定修复（不编造公司信息）。先预览差异，再确认应用。
            {seo.draftNote.trim() || "修复仅写入草稿，重新生成、预览确认并发布后生效，不会直接修改已发布站点。"}
          </p>
          {seo.linkSuggestions.length > 0 && (
            <div className="min-w-0 space-y-2 rounded-2xl border border-dashed border-border bg-muted/40 p-4">
              <p className="font-medium">待编辑内链建议 {seo.linkSuggestions.length} 条</p>
              <p className={MUTED}>
                以下建议已确认记入清单，但尚未自动插入正文，发布也不会自动生效；请在正文编辑时按锚文本手动添加链接。
              </p>
              <ul className="min-w-0 space-y-1 text-sm leading-6">
                {seo.linkSuggestions.map((item, index) => (
                  <li key={`${item.from}-${item.to}-${index}`} className="break-words">
                    {item.from} → {item.to}（锚文本「{item.anchor}」）
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div ref={previewTarget} className="min-w-0 scroll-mt-6 space-y-4">
            {feedbackFor("preview", "apply", "cancel")}
            {fixNote && (
              <p
                role="status"
                className="whitespace-pre-wrap break-words rounded-2xl border border-primary/15 bg-primary/5 px-4 py-3 text-sm leading-6"
              >
                {fixNote}
              </p>
            )}

            {pending && pending.fixes.length > 0 ? (
              <>
                <p className={MUTED}>
                  待确认修复 {pending.fixes.length} 项（预览于 {pending.at}，尚未写入草稿）：
                </p>
                <FixList fixes={pending.fixes} />
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    disabled={disabled}
                    onClick={() => void run("apply")}
                  >
                    {busy === "apply" && <Spinner />}
                    确认应用到草稿
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => void run("cancel")}
                  >
                    {busy === "cancel" && <Spinner />}
                    取消预览
                  </Button>
                </div>
              </>
            ) : pending ? (
              <>
                <div className={EMPTY}>
                  没有可自动修复的项目，或已确认的修复已在草稿中。发布后重新审计可见效果。
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => void run("cancel")}
                  >
                    {busy === "cancel" && <Spinner />}
                    关闭预览
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("preview")}
                >
                  {busy === "preview" && <Spinner />}
                  生成修复预览
                </Button>
              </div>
            )}
          </div>

          {seo.lastFixes && (
            <p className={MUTED}>
              上次应用：{seo.lastFixes.at}，共 {seo.lastFixes.count} 项已写入草稿
              {seo.lastFixes.skipped > 0 ? `，${seo.lastFixes.skipped} 项未应用` : ""}。
            </p>
          )}
        </section>
      </div>

      <section className={`${CARD} space-y-5`}>
        <div className="space-y-2">
          <h3 className="text-lg font-semibold">内容 SEO 检查</h3>
          <p className={MUTED}>
            写文章或产品介绍前先检查标题、关键词布局与正文长度；检查结果仅供修改参考，不会自动改动您的内容。
          </p>
        </div>
        <form
          id="seo-content-form"
          className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run("content");
          }}
        >
          <label className="block min-w-0 space-y-2">
            <span className="block font-medium">标题</span>
            <Input
              id="seo-content-title"
              type="text"
              className="w-full min-w-0"
              value={title}
              onChange={(event) => setTitle(event.currentTarget.value)}
              placeholder="例如：精密零部件加工厂家 - 公司名称"
              autoComplete="off"
            />
          </label>
          <label className="block min-w-0 space-y-2">
            <span className="block font-medium">目标关键词</span>
            <Input
              id="seo-content-keyword"
              type="text"
              className="w-full min-w-0"
              value={keyword}
              onChange={(event) => setCustomKeyword(event.currentTarget.value)}
              placeholder="例如：精密零部件加工"
              autoComplete="off"
            />
          </label>
          <label className="block min-w-0 space-y-2 sm:col-span-2">
            <span className="block font-medium">正文</span>
            <textarea
              id="seo-content-body"
              rows={7}
              className={TEXTAREA}
              value={body}
              onChange={(event) => setBody(event.currentTarget.value)}
              placeholder="粘贴要检查的正文（纯文本、Markdown 或 HTML 均可）"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <Button type="submit" disabled={disabled}>
              {busy === "content" && <Spinner />}
              开始检查
            </Button>
            <span className={`${MUTED} min-w-0`} aria-live="polite">
              {contentResult
                ? `内容分 ${contentResult.score}/100 · 正文约 ${contentResult.wordCount} 词 · 关键词出现 ${contentResult.keywordOccurrences} 次`
                : ""}
            </span>
          </div>
        </form>
        {feedbackFor("content")}
        {contentResult && (
          <CheckList checks={contentResult.checks} suggestion="建议" />
        )}
      </section>
    </div>
  );
}

export function SeoTab({ project }: { project: Project }) {
  return <SeoPanel key={project.id} projectId={project.id} />;
}
