"use client";

import {useState} from "react";
import {dashboardPlatformLabel} from "@/lib/shared/data-dashboard";
import {safeWebUrl} from "@/lib/shared/unicorn";
import type {OwnedArticleCitationSummary} from "@/lib/shared/owned-sources";

const button = "bd-chip rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const pageSize = 10;

export function OwnedArticleCitationsDialog({title, url, summary, partial, onClose}: {
  title: string;
  url: string;
  summary: OwnedArticleCitationSummary;
  partial: boolean;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [platform, setPlatform] = useState("all");
  const [page, setPage] = useState(1);
  const query = search.trim().toLocaleLowerCase();
  const filtered = summary.questions.filter(row =>
    (platform === "all" || row.platform === platform) &&
    (!query || row.question.toLocaleLowerCase().includes(query)));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const questionCount = new Set(summary.questions.map(row => row.question)).size;
  const articleUrl = safeWebUrl(url);

  return <dialog
    open
    ref={element => {
      if (element && !element.matches(":modal")) {
        element.close();
        element.showModal();
      }
    }}
    onCancel={event => {event.preventDefault(); onClose();}}
    aria-labelledby="owned-article-citations-title"
    className="m-auto max-h-[90dvh] w-[min(960px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-th-border bg-th-card p-5 text-th-text shadow-xl backdrop:bg-black/40"
  >
    <div className="flex items-center justify-between gap-3">
      <h3 id="owned-article-citations-title" className="text-lg font-semibold">文章引用明细</h3>
      <button type="button" className={button} aria-label="关闭文章引用明细" onClick={onClose}>×</button>
    </div>
    <div className="mt-4 rounded-lg border border-th-border bg-th-card-alt p-3">
      {title && <p className="mb-1 break-words font-medium">{title}</p>}
      {articleUrl && <a className="break-all text-sm text-th-text-accent hover:underline" href={articleUrl} target="_blank" rel="noreferrer">{url}</a>}
      <p className="mt-2 text-sm text-th-text-secondary">近30天引用 {summary.count} 次 · 已关联 {questionCount} 个监测问题 · {summary.platforms.length} 个平台</p>
    </div>
    <p className="mt-3 text-xs leading-5 text-th-text-muted">以下为实际引用这篇文章的监测问题，按最近检测日期排序。同一问题在同一平台的引用合并展示，网页与App统一为平台。</p>
    {partial && <p role="status" className="mt-3 rounded-lg border border-th-border bg-th-card-alt p-3 text-sm text-th-warning">部分日期的数据尚未同步完整，当前仅展示已保存的引用记录。</p>}
    {summary.unattributedCount > 0 && <p role="status" className="mt-3 rounded-lg border border-th-border bg-th-card-alt p-3 text-sm text-th-text-secondary">另有 {summary.unattributedCount} 次历史引用只提供汇总次数，缺少对应问题，暂无法列出关键词。以下明细不包含这些次数。</p>}
    <div className="mt-4 flex flex-wrap gap-2">
      <select aria-label="按引用平台筛选" className="bd-input rounded-lg px-3 py-2 text-sm" value={platform} onChange={event => {setPlatform(event.target.value); setPage(1);}}>
        <option value="all">全部平台</option>
        {summary.platforms.map(id => <option key={id} value={id}>{dashboardPlatformLabel(id)}</option>)}
        {summary.questions.some(row => !row.platform) && <option value="">未提供平台</option>}
      </select>
      <input aria-label="搜索引用问题" className="bd-input min-w-0 flex-1 rounded-lg px-3 py-2 text-sm" placeholder="搜索监测问题 / 关键词" value={search} onChange={event => {setSearch(event.target.value); setPage(1);}} />
    </div>
    <div className="mt-3 overflow-x-auto rounded-lg border border-th-border">
      <table className="w-full min-w-[620px] border-collapse text-left text-sm">
        <thead className="bg-th-card-alt text-xs text-th-text-muted"><tr><th className="p-3">监测问题 / 关键词</th><th className="p-3">平台</th><th className="p-3">引用次数</th><th className="p-3">最近检测日期</th></tr></thead>
        <tbody>
          {rows.map(row => <tr key={row.key} className="border-t border-th-border align-top"><td className="max-w-[480px] whitespace-pre-wrap break-words p-3">{row.question}</td><td className="whitespace-nowrap p-3 text-th-text-secondary">{row.platform ? dashboardPlatformLabel(row.platform) : "未提供平台"}</td><td className="p-3 tabular-nums text-th-text-secondary">{row.count}</td><td className="whitespace-nowrap p-3 tabular-nums text-th-text-secondary">{row.latestDate || "未提供日期"}</td></tr>)}
          {!rows.length && <tr><td colSpan={4} className="p-8 text-center text-th-text-muted">{summary.questions.length ? "没有匹配的监测问题" : "已有引用统计尚未提供对应问题明细"}</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-th-text-muted">
      <span>共 {filtered.length} 条问题与平台记录{filtered.length ? `，第 ${currentPage} / ${pages} 页` : ""}</span>
      <div className="flex gap-2"><button type="button" className={button} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一页</button><button type="button" className={button} disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>下一页</button></div>
    </div>
  </dialog>;
}
