"use client";

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import * as XLSX from "@e965/xlsx";
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  canonicalArticle,
  aggregateRankCell,
  filterVisibilityRankRows,
  fmt,
  safeWebUrl,
  shanghaiToday,
  snapshotQualification,
  visibility,
  type UBrand,
  type UBundle,
  type UCitationDetail,
  type UPlatform,
  type UReplay,
  type USnapshot,
  type USource,
  type UTopic,
  type UCitation,
  type UTrend,
} from "@/lib/shared/unicorn";
import {
  SOURCE_DISTRIBUTION_PLATFORMS,
  sourceDistribution,
} from "@/lib/shared/source-distribution";
import { DATA_DASHBOARD_PRODUCTS, dashboardPlatformLabel, dashboardProduct, productVisibilityRows } from "@/lib/shared/data-dashboard";
import {
  aggregateCitationArticles,
  aggregateCitationPlatforms,
  aggregateCitationSources,
  citationTrendSeries,
  sortCitationArticles,
  sortCitationSources,
} from "@/lib/shared/citation-analysis";
import { parseOwnedArticleImport } from "@/lib/client/owned-article-import";
import {ArticleAiImport} from '@/components/dashboard/tabs/article-ai-import';
import {OwnedDomainsPanel} from '@/components/dashboard/tabs/owned-domains-panel';
import {reviewImportArticles, type ImportArticle} from '@/lib/client/article-ai-import';
import {OWNED_ARTICLE_LIMIT, ownedArticleCitationIndex} from '@/lib/shared/owned-sources';
import {OwnedArticleCitationsDialog} from '@/components/dashboard/tabs/owned-article-citations-dialog';
import { requestGeoUpstream as upstreamRequest, useGeoRemote as useRemote } from '@/lib/client/geo-upstream';
import { SystemStatusPanel, type UpstreamStatus } from '@/components/dashboard/system-status-panel';

type RemoteReplay = {
  data: UReplay;
  synced_at?: string | null;
  archived?: boolean;
};

type RemoteCatalog = { data?: { platforms?: UPlatform[] } };
type RemoteBrands = { data: UBrand[] };
type RemoteTopics = { data: UTopic[] };
type RemoteSources = { data: USource[] };
type QuestionCitationArticle = { source_url: string; title: string; source_sitename?: string; source_domain?: string; count: number; latest_date: string };
type QuestionCitationResult = { data: { items: QuestionCitationArticle[]; sample_count: number; reported_sample_count: number; citation_count: number } };

const EMPTY_CITATIONS: UCitation[] = [];
const EMPTY_CITATION_TREND: NonNullable<UBundle["citation_trend"]> = [];
const EMPTY_CITATION_DETAILS: UCitationDetail[] = [];

const inputClass =
  "bd-input w-full rounded-lg px-3 py-2 text-sm disabled:opacity-60";
const buttonClass =
  "bd-chip rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const primaryClass =
  "bd-btn-primary rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const panelClass = "rounded-xl border border-th-border bg-th-card p-4 sm:p-5";

function citationPlatformLabel(value: string) {
  return dashboardPlatformLabel(value);
}

function citationPlatformKey(value?: string) {
  return value ? dashboardProduct(value) || value : "";
}

function shiftIsoDate(value: string, offset: number) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "上游请求失败，请稍后重试。";
}

function formatTime(value?: string | null) {
  if (!value) return "尚未同步";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", { hour12: false });
}

export type CreateBrandInput = {
  name: string;
  website: string;
  description: string;
};

export async function createUnicornBrand(input: CreateBrandInput) {
  const result = await upstreamRequest<{ data: UBrand }>("/brands", {
    method: "POST",
    body: JSON.stringify({ ...input, aliases: [] }),
  });
  return result.data;
}


function Notice({
  children,
  danger = false,
}: {
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <p
      className={`rounded-lg p-3 text-xs ${danger ? "bg-th-danger-soft text-th-danger" : "bg-th-card-alt text-th-text-secondary"}`}
      role={danger ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

function EmptyUpstream({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-dashed border-th-border bg-th-card-alt p-5 text-center text-sm text-th-text-muted">
      {message}
    </div>
  );
}

function Metric({
  label,
  value,
  suffix = "",
}: {
  label: string;
  value: string | number;
  suffix?: string;
}) {
  return (
    <div className="rounded-lg border border-th-border bg-th-card-alt p-3">
      <div className="text-xs uppercase tracking-wider text-th-text-muted">
        {label}
      </div>
      <div className="mt-1 text-2xl font-bold tabular-nums text-th-text">
        {value}
        {suffix && (
          <span className="ml-1 text-sm font-medium text-th-text-muted">
            {suffix}
          </span>
        )}
      </div>
    </div>
  );
}

function runDownload(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function WorkspaceBrandSelector({
  demoMode,
  disabled = false,
  onSelectBrand,
  onCreateBrand,
  onOpenSettings,
}: {
  demoMode: boolean;
  disabled?: boolean;
  onSelectBrand: (brand: UBrand) => Promise<void>;
  onCreateBrand: (input: CreateBrandInput) => Promise<void>;
  onOpenSettings: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const [newBrandOpen, setNewBrandOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newWebsite, setNewWebsite] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [createError, setCreateError] = useState("");
  const status = useRemote<UpstreamStatus>(demoMode ? null : "/status");
  const brands = useRemote<RemoteBrands>(
    status.value?.configured ? "/brands" : null,
    revision,
  );
  const registry=useRemote<{data:unknown[];archived_brand_ids:string[]}>(status.value?.configured?'/workspaces':null,revision);

  async function selectBrand(id: string) {
    const brand = brands.value?.data.find((item) => item.id === id);
    if (!brand || selecting || creating || disabled) return;
    setSelecting(true);
    setCreateError("");
    try {
      await onSelectBrand(brand);
    } catch (error) {
      setCreateError(errorText(error));
    } finally {
      setSelecting(false);
    }
  }

  async function submitNewBrand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      setCreateError("请填写品牌名称。");
      return;
    }
    setCreating(true);
    setCreateError("");
    try {
      await onCreateBrand({
        name,
        website: newWebsite.trim(),
        description: newDescription.trim(),
      });
      setNewName("");
      setNewWebsite("");
      setNewDescription("");
      setNewBrandOpen(false);
      setRevision((value) => value + 1);
    } catch (error) {
      setCreateError(errorText(error));
    } finally {
      setCreating(false);
      setRevision((value) => value + 1);
    }
  }

  if (demoMode) return null;

  return (
    <div className="mt-2 border-t border-th-border pt-2">
      <label className="block text-xs font-medium text-th-text-muted">
        已有品牌工作区
        {status.loading ? (
          <span className="mt-1 block px-2 py-1.5 text-th-text-muted">
            正在读取…
          </span>
        ) : status.error || !status.value?.configured ? (
          <button
            type="button"
            className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-th-text-accent hover:bg-th-accent-soft"
            onClick={onOpenSettings}
          >
            {status.error ? "连接异常 · 查看设置" : "配置品牌数据"}
          </button>
        ) : brands.loading || registry.loading ? (
          <span className="mt-1 block px-2 py-1.5 text-th-text-muted">
            正在读取品牌…
          </span>
        ) : brands.error || registry.error ? (
          <span className="mt-1 block truncate px-2 py-1.5 text-th-danger" title={brands.error}>
            品牌暂不可用
          </span>
        ) : (
          <select
            className="bd-input mt-1 w-full rounded-md px-2 py-1.5 text-sm"
            value=""
            onChange={(event) => void selectBrand(event.target.value)}
            disabled={disabled || selecting || creating}
            aria-label="打开已有品牌工作区"
          >
            <option value="">{selecting ? "正在打开工作区…" : "选择品牌并进入工作区"}</option>
            {(brands.value?.data || []).filter(item=>!registry.value?.archived_brand_ids.includes(item.id)).map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
                {item.is_active ? "" : "（已冻结）"}
              </option>
            ))}
          </select>
        )}
      </label>
      {status.value?.configured && !status.error && (
        <>
          <button
            type="button"
            className="mt-2 w-full rounded-md border border-dashed border-th-border px-2 py-1.5 text-left text-sm text-th-text-accent transition-colors hover:bg-th-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
            disabled={disabled || creating || selecting}
            onClick={() => {
              setCreateError("");
              setNewBrandOpen((value) => !value);
            }}
          >
            {newBrandOpen ? "取消新建" : "+ 新增品牌 / 工作区"}
          </button>
          {newBrandOpen && (
            <form
              className="mt-2 space-y-2 rounded-md border border-th-border bg-th-card-alt p-2"
              onSubmit={(event) => void submitNewBrand(event)}
            >
              <label className="block text-xs text-th-text-muted">
                品牌名称
                <input
                  className="bd-input mt-1 w-full rounded-md px-2 py-1.5 text-sm"
                  value={newName}
                  maxLength={200}
                  required
                  disabled={creating || disabled}
                  onChange={(event) => setNewName(event.target.value)}
                />
              </label>
              <label className="block text-xs text-th-text-muted">
                官网 URL
                <input
                  className="bd-input mt-1 w-full rounded-md px-2 py-1.5 text-sm"
                  type="url"
                  value={newWebsite}
                  maxLength={4096}
                  disabled={creating || disabled}
                  onChange={(event) => setNewWebsite(event.target.value)}
                  placeholder="https://..."
                />
              </label>
              <label className="block text-xs text-th-text-muted">
                品牌简介
                <textarea
                  className="bd-input mt-1 w-full rounded-md p-2 text-sm"
                  value={newDescription}
                  maxLength={2000}
                  disabled={creating || disabled}
                  onChange={(event) => setNewDescription(event.target.value)}
                  rows={3}
                />
              </label>
              <p className="text-xs text-th-text-muted">
                校验品牌额度后创建独立工作区，完成后进入监测问题；当前工作区的数据将保留。
              </p>
              <button
                type="submit"
                className="bd-btn-primary w-full rounded-md px-2 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                disabled={creating || disabled || !newName.trim()}
              >
                {creating ? "正在检查额度并创建…" : "创建品牌工作区"}
              </button>
            </form>
          )}
        </>
      )}
      {createError && <p role="alert" className="mt-2 text-xs text-th-danger">{createError}</p>}
    </div>
  );
}

export function UnicornConnectionSettings({ demoMode }: { demoMode: boolean }) {
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaceTouched, setWorkspaceTouched] = useState(false);
  const [dataAction,setDataAction]=useState<'migrate'|'separate'|''>('');
  const status = useRemote<UpstreamStatus>(
    demoMode ? null : "/status",
    revision,
  );
  useEffect(() => {
    if (!workspaceTouched && status.value) {
      setWorkspaceId(status.value.workspace_id || "");
    }
  }, [status.value, workspaceTouched]);

  const workspaceChanged = workspaceId.trim() !== (status.value?.workspace_id || '');
  const actionValid = !status.value?.configured || dataAction === 'separate' || (dataAction === 'migrate' && !workspaceChanged);
  const canConfigure = Boolean(!busy && !demoMode && status.value && !status.loading && !status.error && apiKey.trim() && actionValid);

  async function configureUpstream() {
    if (!canConfigure) return;
    const key = apiKey.trim();
    const workspace = workspaceId.trim();
    if (!/^[a-f\d]{32}$/i.test(key)) {
      setNotice("API Key 应为服务商个人中心生成的 32 位十六进制密钥。");
      return;
    }
    if (workspace && !/^(?:\d{8}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(workspace)) {
      setNotice("工作区 ID 应为 8 位数字或 UUID；使用自己的工作区时可留空。");
      return;
    }
    setBusy("settings");
    setNotice("");
    try {
      const result = await upstreamRequest<{
        platform_count: number;
        workspace_set: boolean;
        historical_data_migrated?:boolean;
        backup_id?:string;
      }>("/settings", {
        method: "POST",
        body: JSON.stringify({ api_key: key, workspace_id: workspace, ...(status.value?.configured ? {data_action:dataAction || undefined} : {}) }),
      }, 120_000);
      setApiKey("");
      setWorkspaceTouched(false);
      setDataAction('');
      setRevision((value) => value + 1);
      setNotice(`连接验证成功，已读取 ${result.platform_count} 个可用平台，密钥已保存在服务端。${result.historical_data_migrated?'已沿用本地历史数据。':''}${result.backup_id ? '备份编号 ' + result.backup_id : ''}`);
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy("");
    }
  }

  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-th-text">数据接口配置</h3>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-th-text-secondary">
            API Key 仅在表单提交时临时经过浏览器，验证后只保存在服务端；不会写入浏览器存储或当前品牌工作区。
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-xs ${status.value?.configured ? "bg-th-success-soft text-th-success" : "bg-th-warning-soft text-th-warning"}`}
        >
          {demoMode
            ? "演示模式"
            : status.loading
              ? "检查中"
              : status.value?.configured
                ? "已配置"
                : "未配置"}
        </span>
      </div>
      <div className="mt-4 space-y-3">
        {demoMode ? (
          <Notice>
            当前为演示模式，无法连接服务端 OpenAPI。正式部署中可在这里配置 API Key。
          </Notice>
        ) : status.error ? (
          <Notice danger>{status.error}</Notice>
        ) : status.value && !status.value.configured ? (
          <Notice>尚未配置数据接口。填写 API Key 并完成连接验证后，即可在左上角新增或打开品牌工作区。</Notice>
        ) : null}
        {!demoMode && (
          <form
            className="rounded-lg border border-th-border bg-th-card-alt p-3 sm:p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void configureUpstream();
            }}
          >
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-sm font-medium text-th-text">OpenAPI 配置</div>
              <a
                className="text-xs text-th-text-accent underline-offset-2 hover:underline"
                href="https://geo-docs.yueyuezi.com/open-api/quick-start"
                target="_blank"
                rel="noreferrer"
              >
                查看 OpenAPI 文档
              </a>
            </div>
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(220px,0.7fr)_auto] md:items-end">
              <label className="block text-xs font-medium text-th-text-muted">
                API Key
                <input
                  className={`${inputClass} mt-1`}
                  type="password"
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setDataAction('');
                  }}
                  placeholder={status.value?.configured ? "已配置；输入新 Key 可替换" : "粘贴 32 位十六进制 API Key"}
                  autoComplete="new-password"
                  spellCheck={false}
                  maxLength={32}
                  disabled={busy !== ""}
                />
              </label>
              <label className="block text-xs font-medium text-th-text-muted">
                服务商工作区 ID（可选）
                <input
                  className={`${inputClass} mt-1`}
                  value={workspaceId}
                  onChange={(event) => {
                    setWorkspaceId(event.target.value);
                    setDataAction('');
                    setWorkspaceTouched(true);
                  }}
                  placeholder="8 位数字或 UUID；默认使用 Key 所属工作区"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={36}
                  disabled={busy !== ""}
                />
              </label>
              <button
                type="submit"
                className={`${primaryClass} whitespace-nowrap`}
                disabled={!canConfigure}
              >
                {busy === "settings" ? "验证并保存中…" : status.value?.configured ? "验证并更新" : "验证并保存"}
              </button>
            </div>
            {status.value?.configured && apiKey.trim() && (
              <fieldset className="mt-3 rounded-lg border border-th-border p-3" disabled={Boolean(busy)}>
                <legend className="px-1 text-xs font-medium text-th-text">更换密钥后的本地历史</legend>
                <p className="mb-2 text-xs leading-relaxed text-th-text-secondary">沿用历史前，系统会核对个人工作区及目标工作区的品牌编号。切换前会生成可隔离恢复的数据库、报告和录屏快照；快照不含 API 密钥，恢复后需重新配置连接。</p>
                <label className="flex items-start gap-2 text-xs">
                  <input type="radio" name="unicorn-data-action" checked={dataAction === 'migrate'} onChange={() => setDataAction('migrate')} disabled={workspaceChanged}/>
                  <span>核验同一账号与工作区，沿用本地历史和在途任务</span>
                </label>
                <label className="mt-2 flex items-start gap-2 text-xs">
                  <input type="radio" name="unicorn-data-action" checked={dataAction === 'separate'} onChange={() => setDataAction('separate')}/>
                  <span>隔离保存，使用该连接自己的工作区和历史</span>
                </label>
              </fieldset>
            )}
            <p className="mt-2 text-xs leading-relaxed text-th-text-muted">
              {status.value?.configured && workspaceChanged && '工作区已改变，请选择隔离保存。切换前会自动备份，并使用该连接自己的数据分区。'}
              点击后会通过官方只读平台列表验证密钥，验证成功才写入 monitor 服务的数据目录。密钥不会回传，也不会保存到浏览器或当前品牌工作区。
              {status.value?.configured && status.value.credential_source === "environment" ? " 当前连接来自服务环境变量；保存新 Key 后将改用此处配置。" : ""}
            </p>
          </form>
        )}
        {!demoMode && status.value?.configured && (
          <SystemStatusPanel value={status.value} refreshing={Boolean(status.refreshing || busy)} onRefresh={() => setRevision(v => v + 1)} />
        )}
      </div>
      {notice && (
        <Notice danger={/失败|无效|错误|请先|未配置|不存在|限流|额度已满/.test(notice)}>
          {notice}
        </Notice>
      )}
    </section>
  );
}

export function UnicornOwnedSourcesPanel({
  brandId,
  articleUrls,
  articleTitles = {},
  demoMode,
  onArticleUrlsChange,
}: {
  brandId?: string;
  brandName: string;
  articleUrls: string[];
  articleTitles?: Record<string, string>;
  demoMode: boolean;
  onArticleUrlsChange: (urls: string[], titles?: Record<string, string>) => void;
}) {
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState<"articles" | "domains">("articles");
  const [statusFilter, setStatusFilter] = useState<"all" | "cited" | "uncited" | "candidates">("all");
  const [domainFilter, setDomainFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [articlePage, setArticlePage] = useState(1);
  const [selectedArticle, setSelectedArticle] = useState<{key: string; brandId?: string} | null>(null);
  const [draft, setDraft] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importMode, setImportMode] = useState<'ai' | 'manual'>('ai');
  const [bulkDraft, setBulkDraft] = useState("");
  const [excelBusy, setExcelBusy] = useState(false);
  const [excelError, setExcelError] = useState("");
  const [excelPreview, setExcelPreview] = useState<{ filename: string; urls: string[]; duplicates: number; invalid: number } | null>(null);
  const busy = excelBusy;
  const [notice, setNotice] = useState("");
  const citationData = useRemote<UBundle>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/data?days=30&view=citations`
      : null,
    revision,
  );
  // Load discovered URLs as candidates; only workspace-confirmed URLs count as owned articles.
  const sources = useRemote<RemoteSources>(
    brandId && !demoMode ? `/brands/${encodeURIComponent(brandId)}/sources` : null,
    revision,
  );

  const entries = useMemo(() => {
    const citations = ownedArticleCitationIndex(citationData.value?.citations || []);

    const rows = new Map<string, { url: string; local: boolean; remote?: USource }>();
    for (const url of articleUrls) {
      const key = canonicalArticle(url) || url.trim();
      if (key) rows.set(key, { url, local: true });
    }
    for (const source of sources.value?.data || []) {
      const key = canonicalArticle(source.url) || source.url;
      const current = rows.get(key);
      if (!current && source.confirmed !== false) continue;
      rows.set(key, { url: current?.url || source.url, local: current?.local || false, remote: source });
    }

    return [...rows.entries()].map(([key, row]) => {
      const cite = citations.get(canonicalArticle(row.url) || key);
      return {
        ...row,
        key,
        title: articleTitles[key] || row.remote?.title || '',
        citeCount: cite?.count || 0,
        platforms: (cite?.platforms || []).map(citationPlatformLabel),
        citationSummary: cite || {count: 0, unattributedCount: 0, platforms: [], questions: []},
      };
    });
  }, [articleUrls, articleTitles, citationData.value?.citations, sources.value?.data]);

  const selectedEntry = selectedArticle?.brandId === brandId
    ? entries.find(entry => entry.key === selectedArticle?.key) : undefined;

  const localCount = articleUrls.filter((url) => canonicalArticle(url)).length;
  const citedCount = entries.filter((entry) => entry.local && entry.citeCount > 0).length;
  const citationCount = entries.filter((entry) => entry.local).reduce((total, entry) => total + entry.citeCount, 0);
  const citationError = citationData.error || citationData.value?.errors?.citations;
  const citationKnown = Boolean(brandId && !demoMode && !citationData.loading && !citationError);
  const domains = [...new Set(entries.map((entry) => domainOf(entry.url)).filter(Boolean))].sort();
  const visibleEntries = entries.filter((entry) => {
    const host = domainOf(entry.url);
    const matchesStatus = statusFilter === "candidates" ? !entry.local : entry.local && (
      statusFilter === "all" || (statusFilter === "cited" ? entry.citeCount > 0 : entry.citeCount === 0));
    const matchesDomain = domainFilter === "all" || host === domainFilter;
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || `${entry.title} ${entry.url} ${host}`.toLowerCase().includes(query);
    return matchesStatus && matchesDomain && matchesSearch;
  });
  const articlePageSize = 25;
  const articlePageCount = Math.max(1, Math.ceil(visibleEntries.length / articlePageSize));
  const activeArticlePage = Math.min(articlePage, articlePageCount);
  const pageEntries = visibleEntries.slice(
    (activeArticlePage - 1) * articlePageSize,
    activeArticlePage * articlePageSize,
  );

  function addLocalUrls(rawUrls: string[]) {
    if (demoMode) return;
    const existing = new Set(articleUrls.map(canonicalArticle).filter(Boolean));
    const added: string[] = [];
    let invalid = 0;
    let duplicate = 0;
    for (const raw of rawUrls) {
      const value = raw.trim();
      if (!value) continue;
      const url = safeWebUrl(value);
      if (!url || value.length > 4096) { invalid += 1; continue; }
      const key = canonicalArticle(url);
      if (!key) { invalid += 1; continue; }
      if (existing.has(key)) { duplicate += 1; continue; }
      existing.add(key);
      added.push(url);
    }
    if (articleUrls.length + added.length > OWNED_ARTICLE_LIMIT) {
      setNotice(`当前工作区最多保存 ${OWNED_ARTICLE_LIMIT} 篇文章，还可导入 ${Math.max(0, OWNED_ARTICLE_LIMIT - articleUrls.length)} 篇。本次未导入，请减少数量后重试。`);
      return 0;
    }
    if (added.length) onArticleUrlsChange([...articleUrls, ...added]);
    setNotice(
      `${added.length ? `已添加 ${added.length} 篇` : "没有新增文章"}${duplicate ? `，忽略重复 ${duplicate} 篇` : ""}${invalid ? `，忽略无效 URL ${invalid} 条` : ""}。`,
    );
    return added.length;
  }

  function addSingle() {
    if (!draft.trim()) return;
    const added = addLocalUrls([draft]);
    if (added) setDraft("");
  }

  function importBulk() {
    const count = addLocalUrls(bulkDraft.split(/\r?\n/));
    if (count) setBulkDraft("");
  }

  async function importAiArticles(articles: ImportArticle[]) {
    if (demoMode || busy) throw new Error('当前无法导入文章，请稍后重试。');
    const checked = reviewImportArticles(articles, articleUrls);
    if (checked.some(r => r.error)) throw new Error('文章清单包含重复或无效项，请核对后导入。');
    if (articleUrls.length + checked.length > OWNED_ARTICLE_LIMIT) throw new Error(`当前工作区最多${OWNED_ARTICLE_LIMIT}篇，请减少勾选。`);
    const titles = {...articleTitles};
    for (const row of checked) if (row.title) titles[canonicalArticle(row.url)!] = row.title;
    onArticleUrlsChange([...articleUrls, ...checked.map(r => r.normalizedUrl!)], titles);
    setNotice(`已导入${checked.length}篇到当前工作区的自有文章清单。`);
  }

  async function previewExcel(file?: File) {
    if (!file || excelBusy) return;
    setExcelBusy(true);
    setExcelError("");
    setExcelPreview(null);
    try {
      const imported = parseOwnedArticleImport(await file.arrayBuffer(), file.name);
      const seen = new Set(articleUrls.map(canonicalArticle).filter(Boolean));
      const urls: string[] = [];
      let duplicates = 0;
      let invalid = 0;
      for (const value of imported) {
        const url = safeWebUrl(value);
        const key = url && value.length <= 4096 ? canonicalArticle(url) : null;
        if (!url || !key) { invalid += 1; continue; }
        if (seen.has(key)) { duplicates += 1; continue; }
        seen.add(key);
        urls.push(url);
      }
      setExcelPreview({ filename: file.name, urls, duplicates, invalid });
    } catch (error) {
      setExcelError(error instanceof Error ? error.message : "Excel 文件读取失败。");
    } finally {
      setExcelBusy(false);
    }
  }

  function downloadArticleTemplate() {
    const workbook = XLSX.utils.book_new();
    const articles = XLSX.utils.aoa_to_sheet([["文章URL"], ...Array.from({ length: 10 }, () => [""])]);
    articles["!cols"] = [{ wch: 72 }];
    articles["!autofilter"] = { ref: "A1:A11" };
    XLSX.utils.book_append_sheet(workbook, articles, "文章清单");
    const instructions = XLSX.utils.aoa_to_sheet([
      ["填写说明", "内容"],
      ["填写位置", "在“文章清单”工作表的“文章URL”列中，每行填写一篇已发布文章的完整链接。"],
      ["链接格式", "仅支持 http:// 或 https:// 开头的链接。"],
      ["导入上限", `每个工作区最多保存 ${OWNED_ARTICLE_LIMIT} 篇文章；导入前会预览重复项和无效链接。`],
      ["导入后", "确认导入后会加入当前工作区的自有文章清单，检测和报告共用这份清单。"],
    ]);
    instructions["!cols"] = [{ wch: 18 }, { wch: 100 }];
    XLSX.utils.book_append_sheet(workbook, instructions, "填写说明");
    XLSX.writeFile(workbook, "自有文章导入模板.xlsx");
  }

  function applyExcelImport() {
    if (!excelPreview) return;
    if (articleUrls.length + excelPreview.urls.length > OWNED_ARTICLE_LIMIT) {
      setExcelError(`当前工作区最多保存 ${OWNED_ARTICLE_LIMIT} 篇文章，还可导入 ${Math.max(0, OWNED_ARTICLE_LIMIT - articleUrls.length)} 篇。`);
      return;
    }
    addLocalUrls(excelPreview.urls);
    setExcelPreview(null);
    setExcelError("");
  }

  function saveRemoteToLocal(url: string) {
    if (demoMode) return;
    if (articleUrls.length >= OWNED_ARTICLE_LIMIT) {
      setNotice(`当前工作区最多保存 ${OWNED_ARTICLE_LIMIT} 篇文章。`);
      return;
    }
    const normalized = safeWebUrl(url);
    if (!normalized || articleUrls.some((item) => canonicalArticle(item) === canonicalArticle(normalized))) return;
    onArticleUrlsChange([...articleUrls, normalized]);
    setNotice("已加入当前工作区文章清单。");
  }

  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-th-text">自有文章</h3>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-th-text-secondary">
            本工作区已确认的文章用于核对近 30 天引用和联合达标结果。
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={!brandId || demoMode || sources.loading || citationData.loading || busy}
            onClick={() => setRevision((value) => value + 1)}
            title="重新读取信源和引用数据"
          >刷新</button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-th-border">
        <div className="flex gap-5">
          <button type="button" onClick={() => setView("articles")} className={`border-b-2 px-1 pb-2 text-sm ${view === "articles" ? "border-th-accent font-medium text-th-text-accent" : "border-transparent text-th-text-secondary"}`}>
            文章清单
          </button>
          <button type="button" onClick={() => setView("domains")} className={`border-b-2 px-1 pb-2 text-sm ${view === "domains" ? "border-th-accent font-medium text-th-text-accent" : "border-transparent text-th-text-secondary"}`}>
            自有域名
          </button>
        </div>
        <div className="pb-2 text-xs text-th-text-muted">
          工作区自有文章 {localCount} 篇 · 已引用 {citationKnown ? citedCount : "—"} 篇 · 自有文章近 30 天引用 {citationKnown ? citationCount : "—"} 次 · 待确认候选 {Math.max(0,entries.length-localCount)} 篇
        </div>
      </div>

      {sources.error && <div className="mt-3"><Notice danger>{sources.error}</Notice></div>}
      {citationData.error && <div className="mt-3"><Notice danger>引用数据暂不可用：{citationData.error}</Notice></div>}
      {!brandId && !demoMode && <div className="mt-3"><Notice>文章会保存在当前工作区。绑定品牌后可查看引用数据。</Notice></div>}
      {notice && <div className="mt-3"><Notice danger={/无效|失败|错误|暂不可用/.test(notice)}>{notice}</Notice></div>}

      {view === "articles" ? (
        <>
          <form className="mt-4 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); addSingle(); }}>
            <input
              className={`${inputClass} min-w-[240px] flex-1`}
              type="url"
              value={draft}
              disabled={demoMode || busy}
              maxLength={4096}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="粘贴已发布文章 URL"
              aria-label="文章 URL"
            />
            <button type="submit" className={primaryClass} disabled={demoMode || busy || !draft.trim() || localCount >= OWNED_ARTICLE_LIMIT}>添加文章</button>
            <button type="button" className={buttonClass} disabled={demoMode || busy || localCount >= OWNED_ARTICLE_LIMIT} onClick={() => setBulkOpen((value) => !value)}>
              {bulkOpen ? "收起批量导入" : "批量导入"}
            </button>
          </form>
          {bulkOpen && (
            <div className="mt-3 space-y-2">
              <div className="flex flex-wrap gap-2"><button type="button" className={importMode === 'ai' ? primaryClass : buttonClass} aria-pressed={importMode === 'ai'} onClick={() => setImportMode('ai')}>AI批量导入</button><button type="button" className={importMode === 'manual' ? primaryClass : buttonClass} aria-pressed={importMode === 'manual'} onClick={() => setImportMode('manual')}>按行 / 模板导入</button></div>
              {importMode === 'ai' ? <ArticleAiImport brandId={brandId} existingUrls={articleUrls} disabled={demoMode || busy} onImport={importAiArticles}/> : <>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={buttonClass} disabled={demoMode || busy} onClick={downloadArticleTemplate}>下载 Excel 模板</button>
                <label className={`${buttonClass} cursor-pointer`}>{excelBusy ? "正在读取…" : "选择 Excel / CSV 文件"}<input aria-label="导入自有文章 Excel 或 CSV" className="sr-only" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" disabled={demoMode || busy || excelBusy} onChange={(event) => { void previewExcel(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>
              </div>
              <p className="text-xs text-th-text-muted">表格需包含“文章URL”列。确认导入后会加入当前工作区的自有文章清单，检测和报告共用这份清单。</p>
              {excelError && <p role="alert" className="text-xs text-th-danger">{excelError}</p>}
              {excelPreview && <div className="space-y-2 rounded-lg border border-th-border bg-th-card-alt p-3 text-sm">
                <p className="text-th-text-secondary">{excelPreview.filename}：识别到 {excelPreview.urls.length} 条有效新链接，重复 {excelPreview.duplicates} 条，无效 {excelPreview.invalid} 条。</p>
                {excelPreview.urls.length > 0 && <div className="max-h-36 overflow-y-auto rounded border border-th-border bg-th-card p-2 text-xs text-th-text-secondary">{excelPreview.urls.slice(0, 8).map((url) => <div key={url} className="truncate py-1">{url}</div>)}{excelPreview.urls.length > 8 && <div className="pt-1 text-th-text-muted">另有 {excelPreview.urls.length - 8} 条</div>}</div>}
                {articleUrls.length + excelPreview.urls.length > OWNED_ARTICLE_LIMIT && <p role="alert" className="text-xs text-th-danger">超出当前工作区 {OWNED_ARTICLE_LIMIT} 篇文章的上限，请先移除部分文章。</p>}
                <div className="flex gap-2"><button type="button" className={primaryClass} disabled={demoMode || busy || excelPreview.urls.length === 0 || articleUrls.length + excelPreview.urls.length > OWNED_ARTICLE_LIMIT} onClick={applyExcelImport}>确认导入 {excelPreview.urls.length} 篇</button><button type="button" className={buttonClass} onClick={() => setExcelPreview(null)}>取消</button></div>
              </div>}
              <textarea
                className="bd-input min-h-24 w-full rounded-lg p-3 text-sm"
                value={bulkDraft}
                disabled={demoMode || busy}
                onChange={(event) => setBulkDraft(event.target.value)}
                placeholder="每行一个文章 URL"
                aria-label="批量文章 URL"
              />
              <button type="button" className={buttonClass} disabled={demoMode || busy || !bulkDraft.trim()} onClick={importBulk}>导入到当前工作区</button>
              </>}
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {(["all", "cited", "uncited", "candidates"] as const).map((filter) => (
              <button key={filter} type="button" disabled={(filter === "cited" || filter === "uncited") && !citationKnown} className={`rounded-md px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${statusFilter === filter ? "bg-th-accent-soft text-th-text-accent" : "text-th-text-secondary hover:bg-th-card-hover"}`} onClick={() => { setStatusFilter(filter); setArticlePage(1); }}>
                {filter === "all" ? `已确认 ${localCount}` : filter === "candidates" ? `待确认 ${entries.filter(row => !row.local).length}` : filter === "cited" ? `已引用 ${citationKnown ? citedCount : "—"}` : `未引用 ${citationKnown ? localCount - citedCount : "—"}`}
              </button>
            ))}
            <select className="bd-input rounded-md px-2.5 py-1.5 text-sm" value={domainFilter} onChange={(event) => { setDomainFilter(event.target.value); setArticlePage(1); }} aria-label="按域名筛选">
              <option value="all">全部域名</option>
              {domains.map((domain) => <option value={domain} key={domain}>{domain}</option>)}
            </select>
            <input className="bd-input min-w-[190px] flex-1 rounded-md px-3 py-1.5 text-sm" value={search} onChange={(event) => { setSearch(event.target.value); setArticlePage(1); }} placeholder="搜索标题、链接或域名" aria-label="搜索文章" />
          </div>
          <div className="mt-3 overflow-x-auto rounded-lg border border-th-border">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead className="bg-th-card-alt text-xs text-th-text-muted">
                <tr><th className="p-3">文章</th><th className="p-3">域名</th><th className="p-3">近 30 天引用</th><th className="p-3 text-right">操作</th></tr>
              </thead>
              <tbody>
                {pageEntries.map((entry) => {
                  const validUrl = safeWebUrl(entry.url);
                  return (
                    <tr key={entry.key} className="border-t border-th-border align-top">
                      <td className="max-w-[520px] p-3">
                        {validUrl ? <a className="break-all font-medium text-th-text-accent hover:underline" href={validUrl} target="_blank" rel="noreferrer">{entry.title || entry.url}</a> : <span className="break-all text-th-text">{entry.url}</span>}
                        {validUrl && entry.title && <div className="mt-1 break-all text-xs text-th-text-muted">{entry.url}</div>}
                        {!entry.local && entry.remote && <div className="mt-1 text-xs text-th-warning">候选信源须加入工作区确认后才计入自有文章效果</div>}
                        {entry.platforms.length > 0 && <div className="mt-1 text-xs text-th-text-muted">平台：{entry.platforms.slice(0, 3).join("、")}{entry.platforms.length > 3 ? ` 等 ${entry.platforms.length} 个` : ""}</div>}
                      </td>
                      <td className="p-3 text-th-text-secondary">{domainOf(entry.url) || "—"}</td>
                      <td className="p-3 tabular-nums text-th-text-secondary">
                        {citationData.loading ? "读取中" : entry.citeCount > 0 ? (
                          <button type="button" className="text-left text-th-text-accent hover:underline" aria-label={`查看文章引用问题：${entry.title || entry.url}`} onClick={() => setSelectedArticle({key: entry.key, brandId})}>
                            <span>{entry.citeCount} 次</span>
                            <span className="mt-1 block text-xs">查看引用问题</span>
                          </button>
                        ) : citationKnown ? 0 : "—"}
                      </td>
                      <td className="p-3 text-right">
                        {entry.local ? (
                          <button type="button" className="text-xs text-th-danger hover:underline disabled:opacity-50" disabled={demoMode || busy} onClick={() => onArticleUrlsChange(articleUrls.filter((url) => (canonicalArticle(url) || url.trim()) !== entry.key))}>从清单移除</button>
                        ) : (
                          <button type="button" className="text-xs text-th-text-accent hover:underline disabled:opacity-50" disabled={demoMode || busy || localCount >= OWNED_ARTICLE_LIMIT || !safeWebUrl(entry.url)} onClick={() => saveRemoteToLocal(entry.url)}>加入工作区</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!visibleEntries.length && <tr><td colSpan={4} className="p-8 text-center text-sm text-th-text-muted">{sources.loading ? "正在读取信源…" : "暂无匹配文章"}</td></tr>}
              </tbody>
            </table>
          </div>
          {visibleEntries.length > articlePageSize && (
            <div className="flex items-center justify-between border-t border-th-border px-3 py-3 text-xs text-th-text-muted">
              <span>共 {visibleEntries.length} 篇，第 {activeArticlePage} / {articlePageCount} 页</span>
              <div className="flex gap-2">
                <button type="button" className={buttonClass} disabled={activeArticlePage <= 1} onClick={() => setArticlePage(activeArticlePage - 1)}>上一页</button>
                <button type="button" className={buttonClass} disabled={activeArticlePage >= articlePageCount} onClick={() => setArticlePage(activeArticlePage + 1)}>下一页</button>
              </div>
            </div>
          )}
          <p className="mt-2 text-xs text-th-text-muted">移出清单后，新报告停止认领该文章。已生成的报告保留当时的清单。</p>
        </>
      ) : (
        <OwnedDomainsPanel brandId={brandId} demoMode={demoMode} citations={citationData.value?.citations || EMPTY_CITATIONS} loading={citationData.loading} dataError={citationError} onChanged={() => setRevision(v => v + 1)}/>
      )}
      {view === "articles" && selectedEntry && <OwnedArticleCitationsDialog
        key={`${brandId}:${selectedEntry.key}`}
        title={selectedEntry.title}
        url={selectedEntry.url}
        summary={selectedEntry.citationSummary}
        partial={Boolean(citationError)}
        onClose={() => setSelectedArticle(null)}
      />}
    </section>
  );
}

function domainOf(value: string) {
  const safe = safeWebUrl(value);
  if (!safe) return "";
  try { return new URL(safe).hostname.replace(/^www\./i, ""); } catch { return ""; }
}

export function UnicornTopicsPanel({
  brandId,
  brandName,
  prompts,
  demoMode,
}: {
  brandId?: string;
  brandName: string;
  prompts: string[];
  demoMode: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const [selectedPrompt, setSelectedPrompt] = useState(prompts[0] || "");
  const [keyword, setKeyword] = useState(brandName.slice(0, 20));
  const [searchPrompt, setSearchPrompt] = useState(
    (prompts[0] || "").slice(0, 50),
  );
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const topics = useRemote<RemoteTopics>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/topics`
      : null,
    revision,
  );
  const catalog = useRemote<RemoteCatalog>(
    brandId && !demoMode ? "/platforms" : null,
    revision,
  );
  const platformRows = useMemo(
    () => catalog.value?.data?.platforms || [],
    [catalog.value?.data?.platforms],
  );

  useEffect(() => {
    if (!selectedPrompt && prompts[0]) setSelectedPrompt(prompts[0]);
  }, [prompts, selectedPrompt]);

  useEffect(() => {
    setKeyword(brandName.slice(0, 20));
  }, [brandName]);

  useEffect(() => {
    setSearchPrompt(selectedPrompt.slice(0, 50));
  }, [selectedPrompt]);

  useEffect(() => {
    if (platformRows.length && !selectedPlatforms.length)
      setSelectedPlatforms(platformRows.map((item) => item.platform));
  }, [platformRows, selectedPlatforms.length]);

  function togglePlatform(id: string) {
    setSelectedPlatforms((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }

  async function createTopic() {
    if (!brandId) return;
    if (!keyword.trim() || !searchPrompt.trim() || !selectedPlatforms.length) {
      setNotice("请填写关键词、问题，并至少选择一个上游平台。");
      return;
    }
    setBusy("create");
    setNotice("");
    try {
      await upstreamRequest(`/brands/${encodeURIComponent(brandId)}/topics`, {
        method: "POST",
        body: JSON.stringify({
          topics: [
            {
              keyword: keyword.trim(),
              search_prompt: searchPrompt.trim(),
              topic_type: "brand",
              monitoring_platforms: selectedPlatforms,
              screenshot_platforms: [],
            },
          ],
        }),
      });
      setRevision((value) => value + 1);
      setNotice("监测问题已加入独角兽每日计划。");
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy("");
    }
  }

  async function updateTopic(topic: UTopic, patch: Record<string, unknown>) {
    if (!brandId) return;
    setBusy(topic.id);
    setNotice("");
    try {
      await upstreamRequest(
        `/brands/${encodeURIComponent(brandId)}/topics/${encodeURIComponent(topic.id)}`,
        { method: "PUT", body: JSON.stringify(patch) },
      );
      setRevision((value) => value + 1);
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy("");
    }
  }

  async function removeTopic(topic: UTopic) {
    if (
      !brandId ||
      !window.confirm(
        `确定删除独角兽监测问题“${topic.search_prompt || topic.keyword}”？`,
      )
    )
      return;
    setBusy(topic.id);
    setNotice("");
    try {
      await upstreamRequest(
        `/brands/${encodeURIComponent(brandId)}/topics/${encodeURIComponent(topic.id)}`,
        { method: "DELETE" },
      );
      setRevision((value) => value + 1);
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy("");
    }
  }

  if (!brandId)
    return (
      <section className={panelClass}>
        <h3 className="font-semibold text-th-text">独角兽每日监测计划</h3>
        <div className="mt-3">
          <EmptyUpstream message="请先在“项目设置”绑定独角兽品牌，再从这里把提示词加入上游每日计划。" />
        </div>
      </section>
    );
  if (demoMode)
    return (
      <section className={panelClass}>
        <h3 className="font-semibold text-th-text">独角兽每日监测计划</h3>
        <div className="mt-3">
          <Notice>演示模式不会提交上游写操作。</Notice>
        </div>
      </section>
    );

  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-th-text">独角兽每日监测计划</h3>
          <p className="mt-1 text-sm leading-relaxed text-th-text-secondary">
            平台目录来自上游，不写死五个平台。新增问题、修改平台或删除问题都可能消耗上游配额，请按需操作；本地页面不会自行启动定时任务。
          </p>
        </div>
        <span className="rounded-full bg-th-accent-soft px-2.5 py-1 text-xs text-th-text-accent">
          上游每日采集
        </span>
      </div>
      {catalog.error ? (
        <div className="mt-3">
          <Notice danger>{catalog.error}</Notice>
        </div>
      ) : (
        <>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="block text-xs font-medium text-th-text-muted">
              从本地提示词选择
              <input
                list="unicorn-prompt-options"
                className={`${inputClass} mt-1`}
                value={selectedPrompt}
                onChange={(event) => {
                  setSelectedPrompt(event.target.value);
                  setSearchPrompt(event.target.value.slice(0, 50));
                }}
                placeholder="先在监测问题添加问题"
              />
              <datalist id="unicorn-prompt-options">
                {prompts.map((prompt) => (
                  <option value={prompt} key={prompt} />
                ))}
              </datalist>
            </label>
            <label className="block text-xs font-medium text-th-text-muted">
              上游关键词（最多 20 字）
              <input
                className={`${inputClass} mt-1`}
                maxLength={20}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </label>
            <label className="block text-xs font-medium text-th-text-muted md:col-span-2">
              上游检索问题（最多 50 字）
              <input
                className={`${inputClass} mt-1`}
                maxLength={50}
                value={searchPrompt}
                onChange={(event) => setSearchPrompt(event.target.value)}
              />
            </label>
          </div>
          <div className="mt-3">
            <div className="mb-2 text-xs font-medium text-th-text-muted">
              监测平台
            </div>
            <div className="flex flex-wrap gap-2">
              {platformRows.map((platform) => (
                <label
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${selectedPlatforms.includes(platform.platform) ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-th-border text-th-text-muted"}`}
                  key={platform.platform}
                >
                  <input
                    className="sr-only"
                    type="checkbox"
                    checked={selectedPlatforms.includes(platform.platform)}
                    onChange={() => togglePlatform(platform.platform)}
                  />
                  <span>{platform.name}</span>
                </label>
              ))}
            </div>
          </div>
          <button
            type="button"
            className={`${primaryClass} mt-4`}
            disabled={busy !== "" || !platformRows.length}
            onClick={() => void createTopic()}
          >
            {busy === "create" ? "加入中…" : "加入独角兽监测"}
          </button>
        </>
      )}
      {notice && (
        <div className="mt-3">
          <Notice danger={/失败|无效|错误|请先|不存在|限流/.test(notice)}>
            {notice}
          </Notice>
        </div>
      )}
      <div className="mt-5 overflow-x-auto rounded-lg border border-th-border">
        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
          <thead className="bg-th-card-alt text-xs text-th-text-muted">
            <tr>
              <th className="p-3">问题</th>
              <th className="p-3">平台</th>
              <th className="p-3">状态</th>
              <th className="p-3">操作</th>
            </tr>
          </thead>
          <tbody>
            {(topics.value?.data || []).map((topic) => (
              <tr className="border-t border-th-border" key={topic.id}>
                <td className="max-w-[300px] p-3">
                  <div className="font-medium text-th-text">
                    {topic.keyword}
                  </div>
                  <div className="mt-1 text-xs text-th-text-muted">
                    {topic.search_prompt}
                  </div>
                </td>
                <td className="p-3">
                  <div className="flex max-w-[360px] flex-wrap gap-1">
                    {platformRows.map((platform) => (
                      <button
                        type="button"
                        key={platform.platform}
                        disabled={busy === topic.id}
                        onClick={() => {
                          const next = topic.monitoring_platforms.includes(
                            platform.platform,
                          )
                            ? topic.monitoring_platforms.filter(
                                (item) => item !== platform.platform,
                              )
                            : [
                                ...topic.monitoring_platforms,
                                platform.platform,
                              ];
                          if (next.length)
                            void updateTopic(topic, {
                              monitoring_platforms: next,
                            });
                        }}
                        className={`rounded px-1.5 py-0.5 text-[11px] ${topic.monitoring_platforms.includes(platform.platform) ? "bg-th-accent-soft text-th-text-accent" : "bg-th-card-alt text-th-text-muted"}`}
                      >
                        {platform.name}
                      </button>
                    ))}
                  </div>
                </td>
                <td className="p-3">
                  <button
                    type="button"
                    disabled={busy === topic.id}
                    onClick={() =>
                      void updateTopic(topic, {
                        monitoring_enabled: !topic.monitoring_enabled,
                      })
                    }
                    className={`rounded-full px-2 py-1 text-xs ${topic.monitoring_enabled ? "bg-th-success-soft text-th-success" : "bg-th-card-alt text-th-text-muted"}`}
                  >
                    {topic.monitoring_enabled ? "已启用" : "已停用"}
                  </button>
                </td>
                <td className="p-3">
                  <button
                    type="button"
                    className="text-xs text-th-danger hover:underline"
                    disabled={busy === topic.id}
                    onClick={() => void removeTopic(topic)}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {topics.loading && (
          <p className="p-4 text-sm text-th-text-muted">
            正在读取独角兽监测问题…
          </p>
        )}
        {!topics.loading &&
          !topics.error &&
          !(topics.value?.data || []).length && (
            <p className="p-4 text-sm text-th-text-muted">
              上游还没有监测问题。可以从上方选择本地提示词加入。
            </p>
          )}
      </div>
    </section>
  );
}

function NoBrandData({ title, brandId }: { title: string; brandId?: string }) {
  return (
    <section className={panelClass}>
      <h3 className="font-semibold text-th-text">{title}</h3>
      <div className="mt-3">
        <EmptyUpstream
          message={
            brandId ? "正在准备数据…" : "请先在“项目设置”选择或创建品牌。"
          }
        />
      </div>
    </section>
  );
}

function QuestionCitationsDialog({brandId,question,topicId,platform,fromDate,toDate,onClose}:{brandId:string;question:string;topicId:string;platform:string;fromDate:string;toDate:string;onClose:()=>void}) {
  const path="/brands/"+encodeURIComponent(brandId)+"/question-citations?from="+encodeURIComponent(fromDate)+"&to="+encodeURIComponent(toDate)+"&topic_id="+encodeURIComponent(topicId)+"&platform="+encodeURIComponent(platform);
  const result=useRemote<QuestionCitationResult>(path,fromDate+":"+toDate+":"+topicId+":"+platform);
  const payload=result.value?.data;
  const articles=payload?.items||[];
  return <dialog
    open
    ref={element=>{
      if(element&&!element.matches(":modal")){element.close();element.showModal();}
    }}
    onCancel={event=>{event.preventDefault();onClose();}}
    aria-labelledby="question-citations-title"
    className="m-auto max-h-[90dvh] w-[min(760px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-th-border bg-th-card p-5 text-th-text shadow-xl backdrop:bg-black/40"
  >
    <div className="flex items-center justify-between gap-3">
      <h3 id="question-citations-title" className="text-lg font-semibold">引用文章详情</h3>
      <button type="button" className={buttonClass} aria-label="关闭引用文章详情" onClick={onClose}>关闭</button>
    </div>
    <div className="mt-4 rounded-lg border border-th-border bg-th-card-alt p-3">
      <p className="break-words font-medium">{question}</p>
      <p className="mt-2 text-xs text-th-text-secondary">{citationPlatformLabel(platform)} · {fromDate===toDate?fromDate:fromDate+" 至 "+toDate}</p>
    </div>
    <p className="mt-3 text-xs leading-5 text-th-text-muted">以下文章来自本地保存的该问题回答引用链接；未提供来源链接的回答不会推测或补充文章。</p>
    {result.error&&<p role="alert" className="mt-4 rounded-lg border border-th-border bg-th-card-alt p-3 text-sm text-th-danger">{result.error}</p>}
    {result.loading&&!payload&&<p className="p-8 text-center text-sm text-th-text-muted">正在读取引用文章…</p>}
    {!result.loading&&!result.error&&payload&&<>
      <p className="mt-4 text-xs text-th-text-secondary">已保存回答 {payload.sample_count} 条 · 含引用字段 {payload.reported_sample_count} 条 · 引用链接 {payload.citation_count} 次</p>
      {articles.length? <ul className="mt-3 space-y-2">
        {articles.map(article=>{
          const href=safeWebUrl(article.source_url);
          return <li key={article.source_url} className="rounded-lg border border-th-border p-3">
            <p className="break-words text-sm font-medium">{article.title||article.source_sitename||article.source_domain||article.source_url}</p>
            {(article.source_sitename||article.source_domain)&&<p className="mt-1 text-xs text-th-text-muted">{article.source_sitename||article.source_domain}</p>}
            {href?<a className="mt-2 block break-all text-xs text-th-text-accent hover:underline" href={href} target="_blank" rel="noreferrer">{article.source_url}</a>:<p className="mt-2 break-all text-xs text-th-text-muted">{article.source_url}</p>}
            <p className="mt-2 text-xs text-th-text-muted">引用于 {article.count} 条回答 · 最近 {article.latest_date||"日期未知"}</p>
          </li>;
        })}
      </ul>:<p className="mt-4 rounded-lg border border-th-border bg-th-card-alt p-5 text-center text-sm text-th-text-secondary">{payload.sample_count===0?"所选时间段没有找到该问题的平台回答记录。":payload.reported_sample_count===0?"已保存回答记录，但没有返回引用来源明细。":"已保存回答没有返回可识别的引用文章链接。"}</p>}
    </>}
  </dialog>;
}

export function UnicornVisibilityPanel({
  brandId,
  demoMode,
}: {
  brandId?: string;
  demoMode: boolean;
}) {
  const [days, setDays] = useState(30);
  const [analysisMode, setAnalysisMode] = useState<"range" | "daily">("range");
  const [trendMode, setTrendMode] = useState<"combined" | "platform">("combined");
  const [selectedDay, setSelectedDay] = useState("");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [matrixTopic, setMatrixTopic] = useState("all");
  const [hideNoData, setHideNoData] = useState(false);
  const [citationSelection,setCitationSelection]=useState<{topicId:string;question:string;platform:string}|null>(null);
  const data = useRemote<UBundle>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/data?days=${days}&view=visibility`
      : null,
    days,
  );
  const {trend: trendRows, ranks: rankRows} = useMemo(() => productVisibilityRows(data.value), [data.value]);
  const platforms = [...new Set([
    ...trendRows.map((row) => row.platform),
    ...rankRows.map((row) => row.platform),
  ])].sort((a, b) => a.localeCompare(b));
  const dates = [...new Set([
    ...trendRows.map((row) => row.date),
    ...rankRows.map((row) => row.date),
  ])].sort((a, b) => a.localeCompare(b));
  const activeDay = dates.includes(selectedDay) ? selectedDay : dates.at(-1) || "";
  const selectedTrendRows = trendRows.filter((row) =>
    (!selectedPlatforms.length || selectedPlatforms.includes(row.platform)) &&
    (analysisMode !== "daily" || Boolean(activeDay && row.date === activeDay)),
  );
  const visibilityStats = visibility(selectedTrendRows);
  const chartTrendRows = trendRows.filter((row) =>
    !selectedPlatforms.length || selectedPlatforms.includes(row.platform),
  );
  const chartPlatforms = [...new Set(chartTrendRows.map((row) => row.platform))];
  const chartData = (() => {
    const values = new Map<string, Map<string,UTrend[]>>();
    for (const row of chartTrendRows) {
      const seriesName = trendMode === "platform" ? row.platform : "综合";
      const day = values.get(row.date) || new Map<string,UTrend[]>();
      day.set(seriesName,[...(day.get(seriesName)||[]),row]);
      values.set(row.date, day);
    }
    return [...values.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, series]) => {
        const result: Record<string, string | number | null> = { date };
        for (const [name, value] of series) {
          const metrics = visibility(value);
          result[`${name}::mention_rate_pct`] = metrics.mention;
        }
        return result;
      });
  })();
  const dailyMatrixRankRows = filterVisibilityRankRows(rankRows, {
    daily: true,
    date: activeDay,
    platforms: selectedPlatforms,
  });
  const matrixTopicsMap = new Map<string, { id: string; keyword: string }>();
  const dailyTopicIds = analysisMode === "daily"
    ? new Set(dailyMatrixRankRows.map((row) => row.topic_id))
    : null;
  for (const row of data.value?.overview?.topics || []) {
    if (dailyTopicIds) {
      if (!dailyTopicIds.has(row.topic_id)) continue;
    } else if (!rankRows.some((rank) => rank.topic_id === row.topic_id)) {
      continue;
    }
    matrixTopicsMap.set(row.topic_id, { id: row.topic_id, keyword: row.keyword });
  }
  for (const row of dailyTopicIds ? dailyMatrixRankRows : rankRows) {
    if (!matrixTopicsMap.has(row.topic_id)) {
      matrixTopicsMap.set(row.topic_id, { id: row.topic_id, keyword: row.keyword });
    }
  }
  const matrixTopics = [...matrixTopicsMap.values()];
  const activeMatrixTopic = matrixTopics.some((topic) => topic.id === matrixTopic)
    ? matrixTopic
    : "all";
  const matrixRows = matrixTopics.filter((topic) => activeMatrixTopic === "all" || topic.id === activeMatrixTopic);
  const matrixRankRows = filterVisibilityRankRows(rankRows, {
    daily: analysisMode === "daily",
    date: activeDay,
    platforms: selectedPlatforms,
    topicId: activeMatrixTopic === "all" ? undefined : activeMatrixTopic,
  });
  const matrixPlatforms = platforms.filter((platform) =>
    (!selectedPlatforms.length || selectedPlatforms.includes(platform)) &&
    (analysisMode === "daily" || !hideNoData || matrixRankRows.some((row) => row.platform === platform)),
  );
  const rankCells = (() => {
    const groups = new Map<string, typeof rankRows>();
    for (const row of matrixRankRows) {
      const key = `${row.topic_id}|||${row.platform}`;
      groups.set(key, [...(groups.get(key) || []), row]);
    }
    return new Map([...groups].map(([key, rows]) => [key, aggregateRankCell(rows)]));
  })();
  const mentionedQuestions = new Set(matrixRankRows.filter(row => row.brand_mentioned === true).map(row => row.topic_id)).size;
  const rankedQuestions = new Set(matrixRankRows.filter(row => typeof row.brand_rank === "number" && Number.isSafeInteger(row.brand_rank) && row.brand_rank > 0).map(row => row.topic_id)).size;
  const bestRank = matrixRankRows
    .map((row) => row.brand_rank)
    .filter((rank): rank is number => typeof rank === "number" && Number.isSafeInteger(rank) && rank > 0)
    .reduce<number | null>((best, rank) => best === null ? rank : Math.min(best, rank), null);
  const metricCharts = [
    { key: "mention_rate_pct", title: "提及率趋势", color: "#e58a00" },
  ] as const;
  const trendColors = ["#3268e8", "#e58a00", "#168b67", "#d83b58", "#7654c8", "#1595aa", "#92720b"];

  if (!brandId) return <NoBrandData title="可见度分析" />;
  if (demoMode)
    return (
      <section className={panelClass}>
        <h3 className="font-semibold text-th-text">可见度分析</h3>
        <div className="mt-3">
          <Notice>演示模式不会读取或伪造上游数据。</Notice>
        </div>
      </section>
    );

  function exportMatrix() {
    const quote = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
    const lines: (string | number)[][] = [["监测问题", "平台", "采集样本", "是否提及", "最佳排名"]];
    for (const topic of matrixRows) {
      for (const platform of matrixPlatforms) {
        const cell = rankCells.get(`${topic.id}|||${platform}`) || aggregateRankCell([]);
        lines.push([
          topic.keyword,
          citationPlatformLabel(platform),
          cell.count,
          rankCellLabel(cell),
          cell.bestRank ?? "",
        ]);
      }
    }
    runDownload(
      `可见度矩阵-${days}天.csv`,
      `\uFEFF${lines.map((row) => row.map(quote).join(",")).join("\r\n")}`,
      "text/csv;charset=utf-8",
    );
  }

  function rankCellLabel(cell: ReturnType<typeof aggregateRankCell>) {
    if (!cell.count) return "未采集";
    if (!cell.classifiedCount) return "待判定";
    if (cell.mentioned) return "已提及";
    if (cell.classifiedCount < cell.count) return "部分待判定";
    return "未提及";
  }

  function rankCellDetail(cell: ReturnType<typeof aggregateRankCell>) {
    if (!cell.count) return "暂无采集记录";
    const pendingCount = cell.count - cell.classifiedCount;
    return `${cell.count} 条记录 · ${cell.mentionCount} 条提及${pendingCount ? ` · ${pendingCount} 条待判定` : ""}`;
  }

  function togglePlatform(platform: string) {
    setSelectedPlatforms((current) =>
      current.includes(platform)
        ? current.filter((value) => value !== platform)
        : [...current, platform],
    );
  }

  function rankCellClass(cell: ReturnType<typeof aggregateRankCell>) {
    if (!cell.count) return "border border-dashed border-th-border/70 bg-th-card text-th-text-muted";
    if (cell.mentioned) return "bg-th-success-soft text-th-success";
    if (cell.classifiedCount === cell.count) return "bg-th-danger-soft text-th-danger";
    return "bg-th-warning-soft text-th-warning";
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-th-text">可见度数据</h2>
          <p className="mt-1 text-sm text-th-text-secondary">查看品牌是否被提及，以及各问题的最佳排名。</p>
        </div>
        <span className="text-xs text-th-text-muted">
          {data.value?.synced_at ? `最近同步：${formatTime(data.value.synced_at)}` : "数据来自已同步的上游监测"}
        </span>
      </header>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-th-border bg-th-card p-3">
        <div className="inline-flex rounded-lg bg-th-card-alt p-1" aria-label="统计范围">
          {(["range", "daily"] as const).map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={analysisMode === mode}
              className={`rounded-md px-3 py-1.5 text-sm ${analysisMode === mode ? "bg-th-card text-th-text shadow-sm" : "text-th-text-muted"}`}
              onClick={() => setAnalysisMode(mode)}
            >
              {mode === "range" ? "范围数据" : "每日数据"}
            </button>
          ))}
        </div>
        <select
          aria-label="统计时间范围"
          className="bd-input rounded-lg px-2.5 py-2 text-sm"
          value={days}
          onChange={(event) => { setDays(Number(event.target.value)); setSelectedDay(""); }}
        >
          {[7, 14, 30, 90, 180].map((value) => (
            <option value={value} key={value}>近 {value} 天</option>
          ))}
        </select>
        {analysisMode === "daily" && (
          <select
            aria-label="统计日期"
            className="bd-input rounded-lg px-2.5 py-2 text-sm"
            value={activeDay}
            onChange={(event) => setSelectedDay(event.target.value)}
          >
            {dates.map((date) => <option value={date} key={date}>{date}</option>)}
          </select>
        )}
        <span className="ml-1 text-xs text-th-text-muted">平台</span>
        <button
          type="button"
          aria-pressed={!selectedPlatforms.length}
          className={`rounded-md border px-2.5 py-1.5 text-xs ${!selectedPlatforms.length ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-th-border text-th-text-secondary"}`}
          onClick={() => setSelectedPlatforms([])}
        >全部平台</button>
        {platforms.map((platform) => (
          <button
            type="button"
            key={platform}
            aria-pressed={selectedPlatforms.includes(platform)}
            className={`rounded-md border px-2.5 py-1.5 text-xs ${selectedPlatforms.includes(platform) ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-th-border text-th-text-secondary"}`}
            onClick={() => togglePlatform(platform)}
          >{citationPlatformLabel(platform)}</button>
        ))}
      </div>

      {data.error && <Notice danger>{data.error}</Notice>}
      {data.loading && <Notice>正在读取可见度统计…</Notice>}
      {!data.loading && (!data.error || data.value) && (
        <>
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
            <Metric label="采集次数" value={visibilityStats.count} />
            <Metric label="提及率" value={fmt(visibilityStats.mention,2)} suffix="%" />
            <Metric label="最佳排名" value={bestRank === null ? "暂无" : `第 ${bestRank} 位`} />
          </div>

          <section className="overflow-hidden rounded-lg border border-th-border bg-th-card">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-th-border px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-th-text">品牌提及趋势</h3>
                <p className="mt-1 text-xs text-th-text-muted">展示已采集样本中的品牌提及率变化。</p>
              </div>
              <div className="inline-flex rounded-lg bg-th-card-alt p-1" aria-label="趋势拆分方式">
                {(["combined", "platform"] as const).map((mode) => (
                  <button
                    type="button"
                    key={mode}
                    aria-pressed={trendMode === mode}
                    className={`rounded-md px-3 py-1 text-xs ${trendMode === mode ? "bg-th-card text-th-text shadow-sm" : "text-th-text-muted"}`}
                    onClick={() => setTrendMode(mode)}
                  >{mode === "combined" ? "综合" : "分平台"}</button>
                ))}
              </div>
            </header>
            <div className="grid gap-3 p-3">
              {metricCharts.map((metric) => (
                <div className="min-w-0 rounded-md bg-th-card-alt p-3" key={metric.key}>
                  <h4 className="mb-2 text-xs font-semibold text-th-text">{metric.title}</h4>
                  {chartData.length ? (
                    <div className="h-[220px] min-w-0">
                      <ResponsiveContainer minHeight={200} initialDimension={{ width: 360, height: 220 }}>
                        <LineChart data={chartData} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
                          <CartesianGrid stroke="var(--th-chart-grid)" strokeDasharray="3 3" />
                          <XAxis dataKey="date" tickFormatter={(value: string) => value.slice(5)} tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }} />
                          <YAxis domain={[0, 100]} tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }} />
                          <Tooltip
                            contentStyle={{ backgroundColor: "var(--th-card)", border: "1px solid var(--th-border)", borderRadius: "8px", color: "var(--th-text)" }}
                            formatter={(value, name) => [typeof value === "number" ? `${value.toFixed(1)}%` : "—", name]}
                          />
                          {trendMode === "platform" && chartPlatforms.length > 1 && <Legend formatter={(value) => citationPlatformLabel(String(value))} />}
                          {(trendMode === "platform" ? chartPlatforms : ["综合"]).map((series, seriesIndex) => (
                            <Line
                              type="monotone"
                              key={`${metric.key}-${series}`}
                              dataKey={`${series}::${metric.key}`}
                              name={trendMode === "platform" ? citationPlatformLabel(series) : "综合"}
                              stroke={trendMode === "platform" ? trendColors[seriesIndex % trendColors.length] : metric.color}
                              strokeWidth={2}
                              dot={chartData.length <= 12 ? { r: 2.5 } : false}
                              connectNulls
                              isAnimationActive={false}
                            />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="flex h-[220px] items-center justify-center text-sm text-th-text-muted">暂无趋势数据</div>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="overflow-hidden rounded-lg border border-th-border bg-th-card">
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-th-border px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-th-text">监测问题 × AI 平台结果</h3>
                <p className="mt-1 text-xs text-th-text-muted">{analysisMode === "daily" ? "仅展示所选日期实际采集的问题和平台。" : "逐个平台查看品牌是否被提及，以及上游记录的最佳名次。"}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="筛选监测问题"
                  className="bd-input max-w-[280px] rounded-lg px-2.5 py-2 text-sm"
                  value={activeMatrixTopic}
                  onChange={(event) => setMatrixTopic(event.target.value)}
                >
                  <option value="all">全部监测问题</option>
                  {matrixTopics.map((topic) => <option key={topic.id} value={topic.id}>{topic.keyword}</option>)}
                </select>
                {analysisMode !== "daily" && (
                  <label className="flex items-center gap-2 text-xs text-th-text-secondary">
                    <input type="checkbox" checked={hideNoData} onChange={(event) => setHideNoData(event.target.checked)} />
                    隐藏无数据列
                  </label>
                )}
                <button type="button" className={buttonClass} onClick={exportMatrix} disabled={!matrixRows.length || !matrixPlatforms.length}>导出矩阵</button>
              </div>
            </header>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-th-border px-4 py-2 text-[11px] text-th-text-muted">
              <span>{analysisMode === "daily" ? `统计日期 ${activeDay || "—"}` : `近 ${days} 天`} · {matrixRows.length} 个问题 · {matrixPlatforms.length} 个平台 · {matrixRankRows.length} 条记录 · {mentionedQuestions} 题已提及 · {rankedQuestions} 题有排名</span>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="rounded bg-th-success-soft px-2 py-1 text-th-success">已提及</span>
                <span className="rounded bg-th-danger-soft px-2 py-1 text-th-danger">未提及</span>
                <span className="rounded bg-th-warning-soft px-2 py-1 text-th-warning">部分待判定</span>
                <span className="rounded bg-th-warning-soft px-2 py-1 text-th-warning">待判定</span>
                <span className="rounded border border-dashed border-th-border px-2 py-1">未采集</span>
              </div>
            </div>
            <div className="overflow-x-auto">
              {matrixRows.length && matrixPlatforms.length ? (
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead className="bg-th-card-alt text-th-text-muted">
                    <tr>
                      <th className="sticky left-0 z-10 min-w-[260px] bg-th-card-alt px-4 py-3">监测问题组 / 监测问题</th>
                      {matrixPlatforms.map((platform) => <th className="min-w-[100px] px-2 py-3 text-center" key={platform}>{citationPlatformLabel(platform)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {matrixRows.map((topic) => (
                      <tr className="border-t border-th-border" key={topic.id}>
                        <th className="sticky left-0 z-10 bg-th-card px-4 py-3 text-left font-medium text-th-text">{topic.keyword}</th>
                        {matrixPlatforms.map((platform) => {
                          const cell = rankCells.get(`${topic.id}|||${platform}`) || aggregateRankCell([]);
                          const label = rankCellLabel(cell);
                          return (
                            <td className="px-1.5 py-1.5 text-center" key={platform}>
                              <div className="flex flex-col items-center">
                                <div className={"mx-auto flex min-h-11 min-w-[78px] flex-col items-center justify-center rounded-md px-2 py-1 " + rankCellClass(cell)} title={rankCellDetail(cell)+"；最佳排名："+(cell.bestRank !== null ? "第 "+cell.bestRank+" 位" : "暂无排名")}>
                                  <span className="font-semibold">{label}</span>
                                  {cell.bestRank !== null && <span className="mt-0.5 text-[10px] opacity-75">最佳第 {cell.bestRank} 位</span>}
                                </div>
                                {!demoMode && (label === "已提及" || label === "未提及") && <button type="button" className="mt-1 text-xs text-th-text-accent hover:underline" onClick={() => setCitationSelection({topicId: topic.id, question: topic.keyword, platform})}>详情</button>}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="p-8 text-center text-sm text-th-text-muted">当前筛选条件下没有可展示的数据。</div>
              )}
            </div>
          </section>
        </>
      )}
        {citationSelection && brandId && <QuestionCitationsDialog
          brandId={brandId}
          question={citationSelection.question}
          topicId={citationSelection.topicId}
          platform={citationSelection.platform}
          fromDate={analysisMode === "daily" ? (activeDay || shanghaiToday()) : shiftIsoDate(shanghaiToday(), 1 - days)}
          toDate={analysisMode === "daily" ? (activeDay || shanghaiToday()) : shanghaiToday()}
          onClose={() => setCitationSelection(null)}
        />}
</section>
  );
}

export function UnicornReplayPanel({
  brandId,
  sourceUrls,
  demoMode,
}: {
  brandId?: string;
  sourceUrls: string[];
  demoMode: boolean;
}) {
  const [date, setDate] = useState(shanghaiToday());
  const [scope, setScope] = useState<'all' | 'qualified' | 'pending'>('all');
  const replay = useRemote<RemoteReplay>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/replays?date=${encodeURIComponent(date)}`
      : null,
    date,
  );
  const sources = useMemo<USource[]>(
    () =>
      sourceUrls.map((url, index) => ({ id: String(index), title: url, url })),
    [sourceUrls],
  );
  if (!brandId) return <NoBrandData title="检测记录" />;
  if (demoMode)
    return (
      <section className={panelClass}>
        <h3 className="font-semibold text-th-text">检测记录</h3>
        <div className="mt-3">
          <Notice>演示模式不会读取实时原始回答。</Notice>
        </div>
      </section>
    );
  const all = (replay.value?.data.topics || []).map(topic => {
    const answers = topic.snapshots.filter(s => dashboardProduct(s.platform));
    const statuses = answers.map(s => snapshotQualification(s, sources).status);
    const status = topic.qualification ?? (statuses.includes('qualified') ? 'qualified'
      : !answers.length || statuses.includes('pending') ? 'pending' : 'not_qualified');
    return {...topic, snapshots: answers, status};
  });
  const rows = all.filter(topic => scope === 'all' || topic.status === scope);
  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-th-text">检测记录</h3>
          <p className="mt-1 text-sm text-th-text-secondary">
            录屏、截图和回答原文按各平台实际返回内容展示；媒体链接可能过期。
          </p>
        </div>
        <label className="text-xs text-th-text-muted">
          日期
          <input
            type="date"
            className="bd-input ml-2 rounded-lg px-2.5 py-1.5 text-sm"
            value={date}
            max={shanghaiToday()}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      </div>
      {replay.error && (
        <div className="mt-3">
          <Notice danger>{replay.error}</Notice>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="检测结果筛选">
        {([['all','全部记录'],['qualified','达标问题'],['pending','待补全']] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}
            className={`rounded-md px-3 py-1.5 text-sm ${scope === key ? 'bg-th-accent-soft text-th-text-accent' : 'text-th-text-secondary'}`}>
            {label} {key === 'all' ? all.length : all.filter(t => t.status === key).length}
          </button>
        ))}
      </div>
      {replay.loading && (
        <div className="mt-3">
          <Notice>正在读取检测记录…</Notice>
        </div>
      )}
      {!replay.loading && (!replay.error || replay.value) && (
        <div className="mt-4 space-y-3">
          {rows.map((topic) => (
            <details
              className="rounded-lg border border-th-border bg-th-card-alt p-3"
              key={topic.round_id || topic.topic_id}
            >
              <summary className="cursor-pointer text-sm font-medium text-th-text">
                {topic.search_prompt || topic.topic_keyword}{" "}
                <span className="ml-2 text-xs text-th-text-muted">
                  {new Set(topic.snapshots.filter(s => s.raw_response?.trim()).map(s => dashboardProduct(s.platform))).size} 个平台有回答
                  {topic.status === 'qualified' ? ' · 联合达标' : topic.status === 'pending' ? ' · 待补全' : ' · 未达标'}
                </span>
              </summary>
              <div className="mt-3 space-y-3">
                {DATA_DASHBOARD_PRODUCTS.map(product => {
                  const snapshots = topic.snapshots.filter(s => dashboardProduct(s.platform) === product.id);
                  if (!snapshots.length) return topic.status === 'qualified' ? (
                    <div key={product.id} className="border-t border-th-border py-3 text-sm text-th-text-muted">{product.product} · 未采集</div>
                  ) : null;
                  return <div key={product.id}>
                    {snapshots.map((snapshot, index) => (
                      <ReplaySnapshotCard key={`${snapshot.platform}:${snapshot.snapshot_id}:${snapshot.screenshot_archive_status || ""}:${index}`}
                        snapshot={snapshot} sources={sources} brandId={brandId} date={date} />
                    ))}
                  </div>;
                })}
                {!topic.snapshots.length && <p className="text-sm text-th-text-muted">等待平台返回回答。</p>}
              </div>
            </details>
          ))}
          {!rows.length && (
            <EmptyUpstream message={scope === 'qualified' ? '当日暂无同时提及品牌并引用已确认文章的回答。' : scope === 'pending' ? '当日暂无待补全记录。' : '所选日期暂无检测记录。'} />
          )}
        </div>
      )}
    </section>
  );
}

type ReplayEvidenceMode = "video" | "screenshot" | "text";

function ReplaySnapshotCard({ snapshot, sources, brandId, date }: { snapshot: USnapshot; sources: USource[]; brandId: string; date: string }) {
  const [mode, setMode] = useState<ReplayEvidenceMode>("video");
  const [videoFailed, setVideoFailed] = useState(false);
  const [screenshotFailed, setScreenshotFailed] = useState(false);
  const qualification = snapshotQualification(snapshot, sources);
  const videoUrl = snapshot.video_archive_status === "saved"
    ? `/api/geo-monitor/upstream/brands/${encodeURIComponent(brandId)}/replays/${encodeURIComponent(date)}/snapshots/${encodeURIComponent(snapshot.snapshot_id)}/video`
    : "";
  const screenshotUrl = snapshot.screenshot_archive_status === "saved"
    ? `/api/geo-monitor/upstream/brands/${encodeURIComponent(brandId)}/replays/${encodeURIComponent(date)}/snapshots/${encodeURIComponent(snapshot.snapshot_id)}/screenshot`
    : "";
  const noMediaEvidence = (snapshot.screenshot_archive_status === "missing" || !snapshot.screenshot_archive_status) && (snapshot.video_archive_status === "missing" || !snapshot.video_archive_status);
  const tabs: { id: ReplayEvidenceMode; label: string }[] = [
    { id: "video", label: "录屏" },
    { id: "screenshot", label: "截图" },
    { id: "text", label: "原文" },
  ];

  return (
    <article className="border-t border-th-border pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-th-text">{dashboardPlatformLabel(snapshot.platform)}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${qualification.qualified ? "bg-th-success-soft text-th-success" : qualification.mentioned ? "bg-th-warning-soft text-th-warning" : "bg-th-card-alt text-th-text-muted"}`}>
          {!snapshot.raw_response?.trim() ? '未采集' : qualification.qualified ? '已提及 · 引用达标' :
            [qualification.mentioned == null ? '待判定' : qualification.mentioned ? '已提及' : '未提及',
             !Array.isArray(snapshot.citations) ? '引用待补全' : qualification.matched.length ? '引用自有文章' : '未引用自有文章'].join(' · ')}
        </span>
      </div>

      <div className="mt-3 inline-flex max-w-full rounded-md bg-th-card-alt p-1" role="tablist" aria-label={`${snapshot.platform}检测证据`}>
        {tabs.map((tab) => (
          <button key={tab.id} type="button" role="tab" aria-selected={mode === tab.id}
            className={`min-h-9 min-w-16 rounded px-3 text-sm transition-colors ${mode === tab.id ? "bg-th-card text-th-text shadow-sm" : "text-th-text-secondary hover:text-th-text"}`}
            onClick={() => setMode(tab.id)}>
            {tab.label}
          </button>
        ))}
      </div>

      {mode === "video" && (
        <div className="mt-3">
          {videoUrl && !videoFailed ? (
            <>
              <video className="aspect-video max-h-[560px] w-full bg-black object-contain" controls playsInline preload="metadata"
                src={videoUrl} onError={() => setVideoFailed(true)} />
              <a className="mt-2 inline-block text-xs text-th-text-accent hover:underline" href={videoUrl} target="_blank" rel="noreferrer">
                在新窗口打开本地录屏
              </a>
            </>
          ) : (
            <ReplayEvidenceEmpty
              title={snapshot.video_archive_status === "untrusted" ? "录屏地址未通过安全校验" : noMediaEvidence ? "本次没有录屏或截图" : videoFailed ? "本地录屏暂时无法播放" : snapshot.video_archive_status === "saved" ? "本地录屏暂时无法播放" : snapshot.video_archive_status === "pending" ? "录屏正在归档到本地" : snapshot.video_archive_status === "expired" ? "上游录屏链接已过期" : snapshot.video_archive_status === "too_large" ? "录屏超过本地归档大小限制" : snapshot.video_archive_status === "storage_limit" ? "本地录屏空间不足" : snapshot.video_archive_status === "unavailable" ? "暂时无法归档录屏" : "该平台未提供录屏"}
              detail={snapshot.video_archive_status === "untrusted" ? "上游返回了非允许域名的地址，未下载该录屏。" : noMediaEvidence ? "本次没有返回媒体证据，可切换到“原文”查看回答内容。" : videoFailed ? "本地归档文件读取失败，请刷新后重试。" : snapshot.video_archive_status === "pending" ? "同步任务正在将录屏下载并保存到服务器本地。" : snapshot.video_archive_status === "expired" ? "系统检测到可用录屏链接后会自动下载并保存到本地。" : snapshot.video_archive_status === "too_large" ? "当前录屏超过单文件归档上限，暂未保存。" : snapshot.video_archive_status === "storage_limit" ? "本地录屏归档空间已达到上限，或服务器剩余空间不足。" : snapshot.video_archive_status === "unavailable" ? "同步任务会继续检查上游录屏并尝试本地归档。" : snapshot.video_archive_status === "saved" ? "视频已保存在本地，但当前无法读取。" : "上游这次没有返回录屏文件。"} />
          )}
        </div>
      )}

      {mode === "screenshot" && (
        <div className="mt-3">
          {screenshotUrl && !screenshotFailed ? (
            <div className="relative aspect-video w-full overflow-hidden bg-black">
              <Image src={screenshotUrl} alt={`${snapshot.platform}检测截图`} fill unoptimized className="object-contain" onError={() => setScreenshotFailed(true)} />
            </div>
          ) : (
            <ReplayEvidenceEmpty
              title={noMediaEvidence ? "本次没有录屏或截图" : screenshotFailed ? "本地截图暂时无法加载" : snapshot.screenshot_archive_status === "saved" ? "本地截图暂时无法加载" : snapshot.screenshot_archive_status === "pending" ? "截图正在归档到本地" : snapshot.screenshot_archive_status === "expired" ? "上游截图链接已过期" : snapshot.screenshot_archive_status === "too_large" ? "截图超过本地归档大小限制" : snapshot.screenshot_archive_status === "storage_limit" ? "本地截图空间不足" : snapshot.screenshot_archive_status === "unavailable" ? "暂时无法归档截图" : "该平台未提供截图"}
              detail={noMediaEvidence ? "本次没有返回媒体证据，可切换到“原文”查看回答内容。" : screenshotFailed ? "本地归档文件读取失败，请刷新后重试。" : snapshot.screenshot_archive_status === "pending" ? "同步任务正在将截图下载并保存到服务器本地。" : snapshot.screenshot_archive_status === "expired" ? "系统检测到可用截图链接后会自动下载并保存到本地。" : snapshot.screenshot_archive_status === "too_large" ? "当前截图超过单文件归档上限，暂未保存。" : snapshot.screenshot_archive_status === "storage_limit" ? "本地截图归档空间已达到上限，或服务器剩余空间不足。" : snapshot.screenshot_archive_status === "unavailable" ? "同步任务会继续检查上游截图并尝试本地归档。" : snapshot.screenshot_archive_status === "saved" ? "截图已保存在本地，但当前无法读取。" : "上游这次没有返回截图文件。"} />
          )}
        </div>
      )}

      {mode === "text" && (
        <div className="mt-3 max-h-[420px] min-h-48 overflow-auto bg-th-inset p-3">
          {snapshot.raw_response?.trim() ? (
            <pre className="whitespace-pre-wrap break-words text-xs leading-6 text-th-text-secondary">{snapshot.raw_response}</pre>
          ) : (
            <p className="text-sm text-th-text-muted">平台未返回回答原文。</p>
          )}
          <div className="mt-4 space-y-2 border-t border-th-border pt-3">
            <h4 className="text-xs font-medium text-th-text">引用来源</h4>
            {(snapshot.citations || []).map((citation, index) => {
              const matched = qualification.matched.some((item) => canonicalArticle(item.source_url) === canonicalArticle(citation.source_url));
              return (
                <a className="block break-all text-xs text-th-text-accent hover:underline" href={safeWebUrl(citation.source_url)} target="_blank" rel="noreferrer"
                  key={`${snapshot.snapshot_id}-${citation.source_url}-${index}`}>
                  {matched ? '已确认文章 · ' : citation.match_reason === 'domain' ? '自有域名 · ' : citation.match_reason === 'provider' ? '平台标记 · ' : ''}{citation.source_title || citation.source_url}
                </a>
              );
            })}
            {!snapshot.citations?.length && <p className="text-xs text-th-text-muted">{Array.isArray(snapshot.citations) ? '本次回答没有引用。' : '引用明细待补全。'}</p>}
          </div>
        </div>
      )}
    </article>
  );
}

function ReplayEvidenceEmpty({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-th-border bg-th-card-alt px-4 py-5 text-center">
      <p className="text-sm font-medium text-th-text-secondary">{title}</p>
      <p className="text-xs text-th-text-muted">{detail}</p>
    </div>
  );
}

export function UnicornCitationPanel({
  brandId,
  sourceUrls,
  demoMode,
}: {
  brandId?: string;
  sourceUrls: string[];
  demoMode: boolean;
}) {
  const [days, setDays] = useState(30);
  const [analysisMode, setAnalysisMode] = useState<"range" | "daily">("range");
  const [citationView, setCitationView] = useState<"details" | "articles">("details");
  const [citationPage, setCitationPage] = useState(1);
  const [detailArticleFilter, setDetailArticleFilter] = useState<"all" | "cited" | "not_cited" | "pending">("all");
  const [platformFilter, setPlatformFilter] = useState("");
  const [topicFilter, setTopicFilter] = useState("");
  const [sourceSearch, setSourceSearch] = useState("");
  const [ownOnly, setOwnOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState("");
  const [sourceSort, setSourceSort] = useState<
    "citations-desc" | "citations-asc" | "name-asc"
  >("citations-desc");
  const [articleSort, setArticleSort] = useState<
    "citations-desc" | "citations-asc" | "title-asc"
  >("citations-desc");
  const [trendSelection, setTrendSelection] = useState<string[] | null>(null);
  const data = useRemote<UBundle>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/data?days=${days}&view=citations`
      : null,
    days,
  );
  const topics = useRemote<RemoteTopics>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/topics`
      : null,
  );
  const sourceSet = useMemo(() => new Set(sourceUrls.map(canonicalArticle)
    .filter((value): value is string => Boolean(value))), [sourceUrls]);
  const citations = data.value?.citations ?? EMPTY_CITATIONS;
  const citationDetails = data.value?.citation_details ?? EMPTY_CITATION_DETAILS;
  const platformOptions = useMemo(
    () =>
      [...new Set([...citations.map((item) => citationPlatformKey(item.platform)), ...citationDetails.map((row) => row.platform)].filter(Boolean))].sort(
        (a, b) => a.localeCompare(b, "zh-CN"),
      ) as string[],
    [citations, citationDetails],
  );
  const topicOptions = useMemo(() => {
    const available = topics.value?.data || [];
    if (available.length) return available;
    return [...new Set(citations.map((item) => item.keyword).filter(Boolean))].map(
      (keyword) => ({
        id: keyword!,
        keyword: keyword!,
        topic_type: "industry" as const,
        is_active: true,
        monitoring_enabled: true,
        monitoring_platforms: [],
      }),
    );
  }, [citations, topics.value?.data]);
  const filteredCitations = useMemo(
    () =>
      citations.filter((item) => {
        if (platformFilter && citationPlatformKey(item.platform) !== platformFilter) return false;
        if (topicFilter) {
          const topic = topicOptions.find((row) => row.id === topicFilter);
          if (
            item.topic_id !== topicFilter &&
            (!topic || item.keyword !== topic.keyword)
          ) {
            return false;
          }
        }
        return true;
      }),
    [citations, platformFilter, topicFilter, topicOptions],
  );
  const sourceRowsAll = useMemo(
    () => aggregateCitationSources(filteredCitations),
    [filteredCitations],
  );
  const sourceRows = useMemo(
    () => sortCitationSources(sourceRowsAll, sourceSort).slice(0, 30),
    [sourceRowsAll, sourceSort],
  );
  const topSources = useMemo(
    () => sortCitationSources(sourceRowsAll, "citations-desc").slice(0, 30),
    [sourceRowsAll],
  );
  const sourceTotal = sourceRowsAll.reduce((sum, row) => sum + row.citations, 0);
  const platformRows = useMemo(
    () =>
      aggregateCitationPlatforms(filteredCitations.map((row) => ({ ...row, platform: citationPlatformKey(row.platform) }))).sort(
        (a, b) => b.citations - a.citations,
      ).map((row) => ({ ...row, label: citationPlatformLabel(row.platform) })),
    [filteredCitations],
  );
  const filteredCitationDetails = useMemo(() => {
    const search = sourceSearch.trim().toLocaleLowerCase();
    const topic = topicOptions.find((row) => row.id === topicFilter);
    return citationDetails
      .filter((row) => !platformFilter || row.platform === platformFilter)
      .filter((row) => !topicFilter || row.topic_id === topicFilter || row.question === topic?.keyword)
      .filter((row) => detailArticleFilter === "all" || row.own_article_status === detailArticleFilter || (detailArticleFilter === "pending" && row.own_article_status === "not_configured"))
      .filter((row) => !ownOnly || row.own_article_status === "cited")
      .filter((row) => !search || [row.question, ...row.own_articles.flatMap((article) => [article.title, article.url])].join(" ").toLocaleLowerCase().includes(search))
      .sort((a, b) => Number(b.own_article_status === "cited") - Number(a.own_article_status === "cited") || b.latest_date.localeCompare(a.latest_date) || a.question.localeCompare(b.question, "zh-CN"));
  }, [citationDetails, detailArticleFilter, ownOnly, platformFilter, sourceSearch, topicFilter, topicOptions]);
  const detailPageCount = Math.max(1, Math.ceil(filteredCitationDetails.length / 25));
  const activeCitationPage = Math.min(citationPage, detailPageCount);
  const visibleCitationDetails = filteredCitationDetails.slice((activeCitationPage - 1) * 25, activeCitationPage * 25);
  const platformTotal = platformRows.reduce((sum, row) => sum + row.citations, 0);
  const articleRows = useMemo(() => {
    const search = sourceSearch.trim().toLocaleLowerCase();
    return sortCitationArticles(
      aggregateCitationArticles(filteredCitations.map((row) => ({ ...row, platform: citationPlatformKey(row.platform) })), sourceSet)
        .filter((row) => !ownOnly || row.own)
        .filter((row) => !sourceFilter || row.sourceNames.includes(sourceFilter))
        .filter(
          (row) =>
            !search ||
            [row.title, row.url, row.domain, ...row.sourceNames, ...row.keywords]
              .join(" ")
              .toLocaleLowerCase()
              .includes(search),
        ),
      articleSort,
    );
  }, [
    articleSort,
    filteredCitations,
    ownOnly,
    sourceFilter,
    sourceSearch,
    sourceSet,
  ]);
  const citationTrend = data.value?.citation_trend ?? EMPTY_CITATION_TREND;
  const trendTopSources = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of citationTrend) {
      totals.set(row.source_name, (totals.get(row.source_name) || 0) + row.count);
    }
    return [...totals]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name]) => name);
  }, [citationTrend]);
  const selectedTrendSources = trendSelection ?? trendTopSources;
  const trendSeries = useMemo(
    () => citationTrendSeries(citationTrend, selectedTrendSources),
    [citationTrend, selectedTrendSources],
  );
  const ownArticleCount = useMemo(
    () => aggregateCitationArticles(filteredCitations, sourceSet).filter((row) => row.own).length,
    [filteredCitations, sourceSet],
  );
  const citationCount = filteredCitations.reduce(
    (sum, item) => sum + (Number(item.cite_count) || 0),
    0,
  );

  function exportArticles() {
    const sheet = XLSX.utils.json_to_sheet(
      articleRows.map((row, index) => ({
        排名: index + 1,
        文章标题: row.title,
        文章链接: row.url,
        域名: row.domain,
        引用来源: row.sourceNames.join("、"),
        AI平台: row.platforms.map(citationPlatformLabel).join("、"),
        引用问题: row.keywords.join("、"),
        是否自有: row.own ? "是" : "否",
        引用次数: row.citations,
      })),
    );
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "文章引用排名");
    XLSX.writeFile(workbook, `引用来源排名-${days}天.xlsx`);
  }

  function exportCitationDetails() {
    const sheet = XLSX.utils.json_to_sheet(filteredCitationDetails.map((row) => ({
      监测问题: row.question,
      平台: citationPlatformLabel(row.platform),
      目标品牌: row.brand_status === "mentioned" ? "已提及" : row.brand_status === "not_mentioned" ? "未提及" : row.brand_status === "partial" ? "部分提及" : "待判定",
      品牌排名: row.brand_rank ?? "—",
      提及位置: row.mention_position || "—",
      目标文章: row.own_articles.map((article) => article.title).join("、") || ({ cited: "已引用", not_cited: "未引用", pending: "待核查", not_configured: "未配置" }[row.own_article_status] || "—"),
      来源完整性: row.source_integrity === "reported" ? "已报告" : row.source_integrity === "partial" ? "部分报告" : "未报告",
      来源数: row.source_count,
      状态: `已完成（${row.sample_count}次回答）`,
      最近采集日期: row.latest_date,
    })));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "问题平台明细");
    XLSX.writeFile(workbook, `引用问题平台明细-${days}天.xlsx`);
  }

  if (!brandId) return <NoBrandData title="AI 回答引用追踪" />;
  if (demoMode)
    return (
      <section className={panelClass}>
        <h3 className="font-semibold text-th-text">AI 回答引用追踪</h3>
        <div className="mt-3">
          <Notice>演示模式不会读取上游引用统计。</Notice>
        </div>
      </section>
    );
  const colors = [
    "#3978f6", "#8798ac", "#13b981", "#f97316", "#8b5cf6", "#ec4899",
    "#0ea5e9", "#eab308", "#14b8a6", "#ef4444", "#6366f1", "#84cc16",
  ];
  const tooltipStyle = {
    backgroundColor: "var(--th-card)",
    border: "1px solid var(--th-border)",
    borderRadius: "8px",
    color: "var(--th-text)",
  };
  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-th-text">AI 回答引用追踪</h2>
          <p className="mt-1 text-sm text-th-text-secondary">
            查看引用来源分布、AI 平台占比、每日趋势与文章排名。
          </p>
        </div>
        <span className="text-xs text-th-text-muted">
          {data.value?.synced_at ? `数据更新于 ${formatTime(data.value.synced_at)}` : "按所选周期读取上游统计"}
        </span>
      </header>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-th-border bg-th-card p-3">
        <div className="inline-flex rounded-lg bg-th-card-alt p-1" aria-label="分析视图">
          <button
            type="button"
            className={`rounded-md px-3 py-1.5 text-sm ${analysisMode === "range" ? "bg-th-card text-th-text shadow-sm" : "text-th-text-muted"}`}
            onClick={() => setAnalysisMode("range")}
          >
            范围数据
          </button>
          <button
            type="button"
            className={`rounded-md px-3 py-1.5 text-sm ${analysisMode === "daily" ? "bg-th-card text-th-text shadow-sm" : "text-th-text-muted"}`}
            onClick={() => setAnalysisMode("daily")}
          >
            每日数据
          </button>
        </div>
        <select
          aria-label="统计周期"
          className="bd-input rounded-lg px-3 py-2 text-sm"
          value={days}
          onChange={(event) => { setDays(Number(event.target.value)); setCitationPage(1); }}
        >
          {[7, 14, 30, 90, 180].map((value) => (
            <option value={value} key={value}>近 {value} 天</option>
          ))}
        </select>
        <select
          aria-label="AI 平台筛选"
          className="bd-input min-w-40 rounded-lg px-3 py-2 text-sm"
          value={platformFilter}
          onChange={(event) => { setPlatformFilter(event.target.value); setCitationPage(1); }}
        >
          <option value="">全部 AI 平台</option>
          {platformOptions.map((platform) => (
            <option value={platform} key={platform}>{citationPlatformLabel(platform)}</option>
          ))}
        </select>
        <select
          aria-label="监测问题筛选"
          className="bd-input min-w-48 rounded-lg px-3 py-2 text-sm"
          value={topicFilter}
          onChange={(event) => { setTopicFilter(event.target.value); setCitationPage(1); }}
        >
          <option value="">全部监测问题</option>
          {topicOptions.map((topic) => (
            <option value={topic.id} key={topic.id}>{topic.keyword}</option>
          ))}
        </select>
        <span className="ml-auto text-xs text-th-text-muted">
          {platformFilter || topicFilter ? "筛选影响来源分布和文章排名；趋势按上游整体口径展示" : `共 ${citationCount} 次引用`}
        </span>
      </div>

      {data.error && (
        <div className="mt-3">
          <Notice danger>{data.error}</Notice>
        </div>
      )}
      {data.loading && (
        <div className="mt-3">
          <Notice>正在读取引用统计…</Notice>
        </div>
      )}
      {!data.loading && (!data.error || data.value) && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="引用次数" value={citationCount} />
            <Metric label="引用来源平台" value={sourceRowsAll.length} />
            <Metric label="AI 平台" value={platformRows.length} />
            <Metric label="自有文章" value={ownArticleCount} />
          </div>

          <div className="grid grid-cols-1 gap-5">
          <section className={`space-y-3 ${analysisMode === "daily" ? "order-2" : "order-1"}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-th-border pb-2">
              <h3 className="font-semibold text-th-text">引用源平台分布</h3>
              <span className="text-xs text-th-text-muted">
                共 {sourceTotal} 次引用 · {sourceRowsAll.length} 个来源平台
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
              <div className="rounded-lg border border-th-border bg-th-card p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-th-text">各引用源站点占比</h4>
                    <p className="mt-1 text-xs text-th-text-muted">Top 30 引用来源，按引用次数统计</p>
                  </div>
                  <select
                    aria-label="来源排序"
                    className="bd-input rounded-lg px-2.5 py-1.5 text-xs"
                    value={sourceSort}
                    onChange={(event) => setSourceSort(event.target.value as typeof sourceSort)}
                  >
                    <option value="citations-desc">引用次数从高到低</option>
                    <option value="citations-asc">引用次数从低到高</option>
                    <option value="name-asc">按来源名称排序</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(190px,0.9fr)_minmax(260px,1.1fr)]">
                  <div className="h-[260px] min-w-0">
                    {topSources.length ? (
                      <ResponsiveContainer minHeight={240} initialDimension={{ width: 320, height: 260 }}>
                        <PieChart>
                          <Pie data={topSources} dataKey="citations" nameKey="name" innerRadius="52%" outerRadius="82%" paddingAngle={1}>
                            {topSources.map((row, index) => (
                              <Cell key={row.name} fill={colors[index % colors.length]} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={tooltipStyle} formatter={(value, name) => [`${value} 次`, name]} />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyUpstream message="当前筛选条件下暂无来源分布。" />
                    )}
                  </div>
                  <div className="max-h-[280px] overflow-y-auto">
                    <div className="grid grid-cols-[34px_minmax(0,1fr)_64px_52px] gap-2 border-b border-th-border bg-th-card-alt px-2 py-2 text-[11px] text-th-text-muted">
                      <span>#</span><span>引用源平台</span><span className="text-right">引用次数</span><span className="text-right">占比</span>
                    </div>
                    {sourceRows.map((row, index) => (
                      <button
                        type="button"
                        key={row.name}
                        onClick={() => setSourceFilter(sourceFilter === row.name ? "" : row.name)}
                        className={`grid w-full grid-cols-[34px_minmax(0,1fr)_64px_52px] gap-2 border-b border-th-border px-2 py-2 text-left text-xs hover:bg-th-card-alt ${sourceFilter === row.name ? "bg-th-card-alt" : ""}`}
                        title="点击筛选该来源的文章"
                      >
                        <span className="text-th-text-muted">{index + 1}</span>
                        <span className="truncate text-th-text">{row.name}</span>
                        <span className="text-right tabular-nums text-th-text">{row.citations}</span>
                        <span className="text-right tabular-nums text-th-text-muted">{sourceTotal ? ((row.citations / sourceTotal) * 100).toFixed(1) : "0.0"}%</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-th-border bg-th-card p-4">
                <h4 className="text-sm font-semibold text-th-text">各 AI 平台引用占比</h4>
                <p className="mt-1 text-xs text-th-text-muted">引用内容在 AI 平台中的分布情况</p>
                <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[minmax(150px,0.9fr)_minmax(120px,1.1fr)] xl:grid-cols-1 2xl:grid-cols-[minmax(150px,0.9fr)_minmax(120px,1.1fr)]">
                  <div className="h-[230px] min-w-0">
                    {platformRows.length ? (
                      <ResponsiveContainer minHeight={210} initialDimension={{ width: 300, height: 230 }}>
                        <PieChart>
                          <Pie data={platformRows} dataKey="citations" nameKey="label" innerRadius="54%" outerRadius="78%" paddingAngle={2}>
                            {platformRows.map((row, index) => (
                              <Cell key={row.platform} fill={colors[index % colors.length]} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={tooltipStyle} formatter={(value, name) => [`${value} 次`, name]} />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyUpstream message="当前筛选条件下暂无平台数据。" />
                    )}
                  </div>
                  <div className="space-y-2">
                    {platformRows.map((row, index) => (
                      <div key={row.platform} className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex min-w-0 items-center gap-2 truncate text-th-text">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
                          <span className="truncate">{row.label}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-th-text-muted">
                          {platformTotal ? ((row.citations / platformTotal) * 100).toFixed(1) : "0.0"}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className={`space-y-3 ${analysisMode === "daily" ? "order-1" : "order-2"}`}>
            <div className="border-b border-th-border pb-2">
              <h3 className="font-semibold text-th-text">引用源占比趋势</h3>
            </div>
            <div className="rounded-lg border border-th-border bg-th-card p-4">
              <h4 className="text-sm font-semibold text-th-text">各引用源平台每日引用趋势</h4>
              <p className="mt-1 text-xs text-th-text-muted">
                Top 10 来源平台的每日引用次数。上游未提供趋势按 AI 平台或问题拆分，趋势保持上游整体口径。
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className={`rounded-full border px-2.5 py-1 text-xs ${selectedTrendSources.length === trendTopSources.length ? "border-th-text bg-th-text text-th-card" : "border-th-border text-th-text-secondary"}`}
                  onClick={() => setTrendSelection(null)}
                >
                  全部 {trendTopSources.length}
                </button>
                {trendTopSources.map((source, index) => {
                  const selected = selectedTrendSources.includes(source);
                  return (
                    <button
                      type="button"
                      key={source}
                      className={`max-w-44 truncate rounded-full border px-2.5 py-1 text-xs ${selected ? "border-th-border bg-th-card text-th-text" : "border-transparent bg-th-card-alt text-th-text-muted"}`}
                      onClick={() =>
                        setTrendSelection((current) => {
                          const selectedRows = current ?? trendTopSources;
                          return selectedRows.includes(source)
                            ? selectedRows.filter((item) => item !== source)
                            : [...selectedRows, source];
                        })
                      }
                    >
                      <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
                      {source}
                    </button>
                  );
                })}
              </div>
              {trendSeries.length ? (
                <div className="mt-2 h-[300px] min-w-0">
                  <ResponsiveContainer minHeight={260} initialDimension={{ width: 720, height: 300 }}>
                    <LineChart data={trendSeries} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                      <CartesianGrid stroke="var(--th-chart-grid)" strokeDasharray="3 3" />
                      <XAxis dataKey="date" tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fill: "var(--th-chart-axis)", fontSize: 11 }} />
                      <Tooltip contentStyle={tooltipStyle} />
                      {selectedTrendSources.map((source) => (
                        <Line
                          key={source}
                          type="monotone"
                          dataKey={source}
                          name={source}
                          stroke={colors[trendTopSources.indexOf(source) % colors.length]}
                          strokeWidth={2}
                          dot={false}
                          activeDot={{ r: 4 }}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyUpstream message="选择至少一个来源平台以查看趋势。" />
              )}
              {!citationTrend.length && (
                <p className="mt-2 text-sm text-th-text-muted">当前周期暂无每日趋势数据。</p>
              )}
            </div>
          </section>
          </div>

          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-th-border pb-2">
              <div>
                <h3 className="font-semibold text-th-text">{citationView === "details" ? "问题 × 平台明细" : "文章引用排名"}</h3>
                <p className="mt-1 text-xs text-th-text-muted">
                  {citationView === "details" ? "按本地归档回答汇总；平台不区分网页与 APP，自有文章有引用的记录优先展示。" : "按引用文章 URL 合并各 AI 平台及监测问题的引用次数。自有文章始终排在公共来源前。"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg bg-th-card-alt p-1" role="tablist" aria-label="引用来源视图">
                  <button type="button" role="tab" aria-selected={citationView === "details"} className={`rounded-md px-3 py-1.5 text-sm ${citationView === "details" ? "bg-th-card text-th-text shadow-sm" : "text-th-text-muted"}`} onClick={() => { setCitationView("details"); setOwnOnly(false); }}>
                    问题 × 平台
                  </button>
                  <button type="button" role="tab" aria-selected={citationView === "articles"} className={`rounded-md px-3 py-1.5 text-sm ${citationView === "articles" ? "bg-th-card text-th-text shadow-sm" : "text-th-text-muted"}`} onClick={() => setCitationView("articles")}>
                    文章排名
                  </button>
                </div>
                <button type="button" className={buttonClass} onClick={citationView === "details" ? exportCitationDetails : exportArticles} disabled={citationView === "details" ? !filteredCitationDetails.length : !articleRows.length}>
                  导出 Excel
                </button>
                {citationView === "articles" ? (
                  <>
                    <label className="flex items-center gap-2 text-sm text-th-text-secondary">
                      <input type="checkbox" checked={ownOnly} onChange={(event) => setOwnOnly(event.target.checked)} />
                      只看我的信源
                    </label>
                    <span className="text-xs text-th-text-muted">自有 {articleRows.filter((row) => row.own).length} · 共 {articleRows.length} 篇</span>
                  </>
                ) : (
                  <span className="text-xs text-th-text-muted">自有文章已引用 {filteredCitationDetails.filter((row) => row.own_article_status === "cited").length} · 共 {filteredCitationDetails.length} 条</span>
                )}
              </div>
            </div>
            <div className="rounded-lg border border-th-border bg-th-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                {citationView === "details" && <select aria-label="自有文章引用状态" className="bd-input rounded-lg px-3 py-2 text-sm" value={detailArticleFilter} onChange={(event) => { setDetailArticleFilter(event.target.value as typeof detailArticleFilter); setCitationPage(1); }}>
                  <option value="all">全部状态</option>
                  <option value="cited">自有文章已引用</option>
                  <option value="not_cited">自有文章未引用</option>
                  <option value="pending">待核查 / 未设置</option>
                </select>}
                {citationView === "articles" && <select
                  aria-label="文章排序"
                  className="bd-input rounded-lg px-3 py-2 text-sm"
                  value={articleSort}
                  onChange={(event) => setArticleSort(event.target.value as typeof articleSort)}
                >
                  <option value="citations-desc">引用次数从高到低</option>
                  <option value="citations-asc">引用次数从低到高</option>
                  <option value="title-asc">按文章标题排序</option>
                </select>}
                {citationView === "articles" && sourceFilter && (
                  <button type="button" className={buttonClass} onClick={() => setSourceFilter("")}>
                    来源：{sourceFilter} ×
                  </button>
                )}
                <label className="ml-auto flex min-w-56 flex-1 items-center gap-2 rounded-lg border border-th-border px-3 py-2">
                  <span aria-hidden="true" className="text-th-text-muted">⌕</span>
                  <input
                    className="w-full bg-transparent text-sm text-th-text outline-none placeholder:text-th-text-muted"
                    value={sourceSearch}
                    onChange={(event) => { setSourceSearch(event.target.value); setCitationPage(1); }}
                    placeholder={citationView === "details" ? "搜索问题或自有文章" : "搜索文章标题或链接"}
                    aria-label={citationView === "details" ? "搜索问题或自有文章" : "搜索文章标题或链接"}
                  />
                </label>
                <span className="text-xs text-th-text-muted">{citationView === "details" ? `共 ${filteredCitationDetails.length} 条` : `共 ${articleRows.length} 篇`}</span>
              </div>
              {citationView === "details" ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[1160px] border-collapse text-left text-sm">
                    <thead className="bg-th-card-alt text-xs text-th-text-muted">
                      <tr>
                        <th className="p-3">问题</th>
                        <th className="p-3">平台</th>
                        <th className="p-3">目标品牌</th>
                        <th className="p-3">品牌排名</th>
                        <th className="p-3">提及位置</th>
                        <th className="p-3">目标文章</th>
                        <th className="p-3">来源完整性</th>
                        <th className="p-3">来源数</th>
                        <th className="p-3">状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleCitationDetails.map((row) => {
                        const brandLabel = { mentioned: "✓ 已提及", not_mentioned: "× 未提及", partial: "部分提及", unknown: "待判定" }[row.brand_status];
                        const articleLabel = { cited: "已引用", not_cited: "未引用", pending: "待核查", not_configured: "未配置" }[row.own_article_status];
                        const integrityLabel = { reported: "已报告", partial: "部分报告", unreported: "未报告" }[row.source_integrity];
                        return (
                          <tr className={`border-t border-th-border align-top ${row.own_article_status === "cited" ? "bg-th-success-soft/30" : ""}`} key={`${row.topic_id}:${row.platform}`}>
                            <td className="max-w-[360px] p-3 font-medium text-th-text">{row.question}</td>
                            <td className="p-3 text-th-text-secondary">{citationPlatformLabel(row.platform)}</td>
                            <td className="p-3"><span className={`rounded-full px-2 py-1 text-xs ${row.brand_status === "mentioned" ? "bg-th-success-soft text-th-success" : row.brand_status === "not_mentioned" ? "bg-th-card-alt text-th-text-muted" : "bg-th-warning-soft text-th-warning"}`}>{brandLabel}</span></td>
                            <td className="p-3 tabular-nums text-th-text">{row.brand_rank ?? "—"}</td>
                            <td className="p-3 text-th-text-secondary">{row.mention_position || "—"}</td>
                            <td className="max-w-[260px] p-3">
                              {row.own_articles.length ? row.own_articles.map((article) => {
                                const link = safeWebUrl(article.url);
                                return link ? <a key={article.url} className="mb-1 block break-words text-th-text-accent hover:underline" href={link} target="_blank" rel="noreferrer">{article.title}</a> : <span key={article.url} className="mb-1 block break-words text-th-text">{article.title}</span>;
                              }) : <span className={`rounded-full px-2 py-1 text-xs ${row.own_article_status === "not_cited" ? "bg-th-card-alt text-th-text-muted" : "bg-th-warning-soft text-th-warning"}`}>{articleLabel}</span>}
                            </td>
                            <td className="p-3"><span className={`rounded-full px-2 py-1 text-xs ${row.source_integrity === "reported" ? "bg-th-success-soft text-th-success" : "bg-th-warning-soft text-th-warning"}`}>{integrityLabel}</span></td>
                            <td className="p-3 tabular-nums text-th-text">{row.source_count}</td>
                            <td className="p-3"><span className="text-xs text-th-success">已完成</span><div className="mt-1 whitespace-nowrap text-[11px] text-th-text-muted">{row.sample_count} 次 · {row.latest_date}</div></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!filteredCitationDetails.length && <p className="p-6 text-center text-sm text-th-text-muted">当前周期没有已归档的回答明细。</p>}
                  {filteredCitationDetails.length > 25 && <div className="flex items-center justify-between border-t border-th-border px-3 py-3 text-xs text-th-text-muted"><span>第 {activeCitationPage} / {detailPageCount} 页</span><div className="flex gap-2"><button type="button" className={buttonClass} disabled={activeCitationPage <= 1} onClick={() => setCitationPage(activeCitationPage - 1)}>上一页</button><button type="button" className={buttonClass} disabled={activeCitationPage >= detailPageCount} onClick={() => setCitationPage(activeCitationPage + 1)}>下一页</button></div></div>}
                </div>
              ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[980px] border-collapse text-left text-sm">
                  <thead className="bg-th-card-alt text-xs text-th-text-muted">
                    <tr>
                      <th className="p-3">排名</th>
                      <th className="p-3">文章信息</th>
                      <th className="p-3">引用来源</th>
                      <th className="p-3">引用平台</th>
                      <th className="p-3">引用问题</th>
                      <th className="p-3">是否自有</th>
                      <th className="p-3 text-right">引用次数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {articleRows.slice(0, 100).map((row, index) => {
                      const link = safeWebUrl(row.url);
                      return (
                        <tr className="border-t border-th-border align-top" key={row.key}>
                          <td className="p-3 text-right tabular-nums text-th-text-muted">{index + 1}</td>
                          <td className="max-w-[300px] p-3">
                            {link ? (
                              <a className="font-medium text-th-text-accent hover:underline" href={link} target="_blank" rel="noreferrer">{row.title}</a>
                            ) : (
                              <span className="font-medium text-th-text">{row.title}</span>
                            )}
                            <div className="mt-1 break-all text-xs text-th-text-muted">{row.domain || row.url}</div>
                          </td>
                          <td className="max-w-[170px] p-3 text-xs text-th-text-secondary">
                            {row.sourceNames.length ? row.sourceNames.join("、") : row.domain || "—"}
                          </td>
                          <td className="max-w-[190px] p-3">
                            <div className="flex flex-wrap gap-1">
                              {row.platforms.map((platform) => (
                                <span key={platform} className="rounded-full bg-th-card-alt px-2 py-1 text-[11px] text-th-text-secondary">{citationPlatformLabel(platform)}</span>
                              ))}
                              {!row.platforms.length && <span className="text-xs text-th-text-muted">—</span>}
                            </div>
                          </td>
                          <td className="max-w-[220px] p-3 text-xs text-th-text-secondary">
                            {row.keywords.length ? row.keywords.slice(0, 3).join("、") : "—"}
                            {row.keywords.length > 3 && <span className="text-th-text-muted"> 等 {row.keywords.length} 个问题</span>}
                          </td>
                          <td className="p-3">
                            {row.own ? (
                              <span className="text-xs text-th-success">自有</span>
                            ) : (
                              <span className="text-xs text-th-text-muted">非自有</span>
                            )}
                          </td>
                          <td className="p-3 text-right text-base font-semibold tabular-nums text-th-text">{row.citations}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!articleRows.length && (
                  <p className="p-6 text-center text-sm text-th-text-muted">没有符合当前筛选条件的引用文章。</p>
                )}
                {articleRows.length > 100 && (
                  <p className="p-3 text-center text-xs text-th-text-muted">页面显示前 100 篇，导出 Excel 包含全部 {articleRows.length} 篇。</p>
                )}
              </div>
              )}
            </div>
          </section>
        </>
      )}
    </section>
  );
}

function SourceRanking({
  title,
  rows,
  loading,
  emptyMessage,
}: {
  title: string;
  rows: ReturnType<typeof sourceDistribution>;
  loading: boolean;
  emptyMessage: string;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-th-border bg-th-card">
      <header className="flex items-center justify-between gap-3 border-b border-th-border px-4 py-3">
        <h3 className="text-sm font-semibold text-th-text">{title}</h3>
        <span className="shrink-0 text-xs text-th-text-muted">最多展示 Top 50</span>
      </header>
      <div className="grid grid-cols-[48px_minmax(0,1fr)_76px] gap-2 px-4 py-2 text-xs text-th-text-muted">
        <span>排名</span>
        <span>信源</span>
        <span className="text-right">占比</span>
      </div>
      {loading ? (
        <p className="px-4 py-8 text-center text-sm text-th-text-muted">
          正在读取信源数据…
        </p>
      ) : rows.length ? (
        <ol className="max-h-[640px] overflow-y-auto">
          {rows.map((row, index) => {
            const badge =
              index === 0
                ? "bg-th-accent text-th-text-inverse"
                : index === 1
                  ? "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
                  : index === 2
                    ? "bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300"
                    : "bg-th-card-alt text-th-text-muted";
            const percent = Number.isInteger(row.sharePercent)
              ? `${row.sharePercent}%`
              : `${row.sharePercent.toFixed(1)}%`;
            return (
              <li
                key={row.key}
                className="grid min-h-12 grid-cols-[48px_minmax(0,1fr)_76px] items-center gap-2 px-4 py-2"
              >
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ${badge}`}
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0">
                  {row.url ? (
                    <a
                      className="block truncate text-sm font-medium text-th-text hover:text-th-text-accent hover:underline"
                      href={row.url}
                      target="_blank"
                      rel="noreferrer"
                      title={row.name}
                    >
                      {row.name}
                    </a>
                  ) : (
                    <span className="block truncate text-sm font-medium text-th-text" title={row.name}>
                      {row.name}
                    </span>
                  )}
                  <span className="block truncate text-xs text-th-text-muted" title={row.domain}>
                    {row.domain} · {row.citations} 次引用
                  </span>
                </div>
                <span className="text-right text-sm font-semibold tabular-nums text-th-text">
                  {percent}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="px-4 py-8 text-center text-sm text-th-text-muted">
          {emptyMessage}
        </p>
      )}
    </section>
  );
}

export function UnicornSourceDistributionPanel({
  brandId,
  demoMode,
}: {
  brandId?: string;
  demoMode: boolean;
}) {
  const [days, setDays] = useState(30);
  const [selectedPlatform, setSelectedPlatform] = useState("");
  const data = useRemote<UBundle>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/data?days=${days}&view=citations`
      : null,
    days,
  );
  const topics = useRemote<RemoteTopics>(
    brandId && !demoMode
      ? `/brands/${encodeURIComponent(brandId)}/topics`
      : null,
  );
  const citations = data.value?.citations ?? EMPTY_CITATIONS;
  const allSources = useMemo(
    () => sourceDistribution(citations, topics.value?.data || [], { platform: selectedPlatform || undefined }),
    [citations, topics.value?.data, selectedPlatform],
  );
  const industrySources = useMemo(
    () => sourceDistribution(citations, topics.value?.data || [], { platform: selectedPlatform || undefined, industryOnly: true }),
    [citations, topics.value?.data, selectedPlatform],
  );

  if (!brandId) return <NoBrandData title="信源分布" />;
  if (demoMode) {
    return (
      <section className={panelClass}>
        <h3 className="font-semibold text-th-text">信源分布</h3>
        <div className="mt-3">
          <Notice>演示模式不会读取上游信源统计。</Notice>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-th-text">信源分布</h2>
          <p className="mt-1 text-sm text-th-text-secondary">
            查看整体与行业问题中，AI 回答引用信源的排名和占比。
          </p>
        </div>
        <label className="text-xs text-th-text-muted">
          统计周期
          <select
            className="bd-input ml-2 rounded-lg px-2.5 py-2 text-sm"
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            {[7, 14, 30, 90, 180].map((value) => (
              <option value={value} key={value}>
                近 {value} 天
              </option>
            ))}
          </select>
        </label>
      </header>

      <div className="rounded-lg border border-th-border bg-th-card p-3">
        <div className="flex flex-wrap gap-2 pb-1" role="group" aria-label="筛选 AI 平台">
          <button
            type="button"
            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${selectedPlatform ? "border-th-border text-th-text-secondary hover:bg-th-card-hover" : "border-th-accent bg-th-accent text-th-text-inverse"}`}
            aria-pressed={!selectedPlatform}
            onClick={() => setSelectedPlatform("")}
          >
            全部平台
          </button>
          {SOURCE_DISTRIBUTION_PLATFORMS.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs transition-colors ${selectedPlatform === item.id ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-th-border text-th-text-secondary hover:bg-th-card-hover"}`}
              aria-pressed={selectedPlatform === item.id}
              onClick={() => setSelectedPlatform(item.id)}
            >
              {item.name}
            </button>
          ))}
        </div>
      </div>

      {data.error && <Notice danger>{data.error}</Notice>}
      {data.value?.errors?.citations && (
        <Notice danger>{data.value.errors.citations}</Notice>
      )}
      {topics.error && (
        <Notice danger>行业问题分类暂不可用：{topics.error}</Notice>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <SourceRanking
          title="整体信源排名"
          rows={allSources}
          loading={data.loading}
          emptyMessage="当前周期暂无可用引用数据。"
        />
        <SourceRanking
          title="行业信源排名"
          rows={industrySources}
          loading={data.loading || topics.loading}
          emptyMessage="当前周期暂无行业问题的引用数据。"
        />
      </div>
    </div>
  );
}

export { CompetitorAnalysisTab as UnicornCompetitorPanel } from "./tabs/competitor-analysis-tab";

export { ReportCenterPanel as UnicornReportCenterPanel } from "./tabs/report-center-panel";
