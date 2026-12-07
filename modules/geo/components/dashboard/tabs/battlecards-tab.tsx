"use client";

import { useMemo, useState } from "react";
import type {
  AuditCheck,
  BrandConfig,
  Competitor,
  CompetitorAuditSnapshot,
  ScrapeRun,
} from "@/components/dashboard/types";
import { ALL_PROVIDERS, PROVIDER_LABELS } from "@/components/dashboard/types";

import { baselineChecks, comparison, httpUrl, normalizeName } from "@/lib/shared/competitor-comparison";
import { renderComparisonHtml, comparisonCsv, outcome } from "@/lib/shared/competitor-report";

type BattlecardsTabProps = {
  brand: BrandConfig;
  competitors: Competitor[];
  runs: ScrapeRun[];
  audits: CompetitorAuditSnapshot[];
  busy: boolean;
  hasTaskReport: boolean;
  demoMode: boolean;
  onCompetitorsChange: (value: Competitor[]) => void;
  onRunWebsiteComparison: () => void;
};

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间未知" : date.toLocaleString("zh-CN", { hour12: false });
}

export function BattlecardsTab({
  brand,
  competitors,
  runs,
  audits,
  busy,
  hasTaskReport,
  demoMode,
  onCompetitorsChange,
  onRunWebsiteComparison,
}: BattlecardsTabProps) {
  const [newName, setNewName] = useState("");
  const [newWebsite, setNewWebsite] = useState("");
  const [notice, setNotice] = useState("");

  const model = useMemo(() => comparison(brand, competitors, runs, audits), [brand, competitors, runs, audits]);
  const { visibility, sites: validTargets } = model;
  const canExport = hasTaskReport || model.hasObservations || validTargets.some(s => s.audit);
  const inputProblem = (!!brand.officialWebsite && !httpUrl(brand.officialWebsite)) || competitors.some(c => !c.name.trim() || (c.websites[0] && !httpUrl(c.websites[0]))) ||
    new Set([brand.brandName, ...competitors.map(c => c.name)].map(normalizeName)).size !== competitors.length + 1;

  function addCompetitor() {
    const name = newName.trim();
    const website = newWebsite.trim();
    if (!name) { setNotice("请填写竞品名称。"); return; }
    if (competitors.some((item) => normalizeName(item.name) === normalizeName(name))) { setNotice("该竞品已添加。"); return; }
    if (website && !httpUrl(website)) { setNotice("竞品官网必须是有效的 HTTP(S) URL。"); return; }
    if (normalizeName(name) === normalizeName(brand.brandName)) { setNotice("请输入与本品牌不同的竞品名称。"); return; }
    onCompetitorsChange([...competitors, { name, aliases: [], websites: website ? [website] : [] }]);
    setNewName("");
    setNewWebsite("");
    setNotice("");
  }

  function updateCompetitor(index: number, patch: Partial<Competitor>) {
    onCompetitorsChange(competitors.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  }

  function download(format: "html" | "csv") {
    const text = format === "csv" ? comparisonCsv(model) : renderComparisonHtml(model, new Date().toLocaleString("zh-CN"), demoMode);
    const blob = new Blob([text], { type: format === "csv" ? "text/csv;charset=utf-8" : "text/html;charset=utf-8" });
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = `${model.brand.replace(/[\\/:*?"<>|]/g, "_")}-竞品分析.${format}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-th-border bg-th-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-th-text">工作区竞品分析</h2>
            <p className="mt-1 max-w-4xl text-sm leading-relaxed text-th-text-secondary">
              先配置本品牌与竞品官网，再运行同口径技术审计；AI 可见度直接汇总本工作区已完成的五平台监测，不额外发起模型请求。
            </p>
          </div>
          <div className="flex gap-2">{(["html", "csv"] as const).map(format => <button key={format} type="button" disabled={!canExport || inputProblem} className="bd-chip rounded-lg px-3 py-2 text-sm disabled:opacity-50" onClick={() => download(format)}>导出{format === "html" ? " HTML 报告" : " CSV 明细"}</button>)}</div>
        </div>

        <div className="mt-4 grid gap-3 rounded-lg border border-th-border bg-th-card-alt p-3 text-sm md:grid-cols-3">
          <div><span className="font-semibold text-th-text">品牌官网</span><p className="mt-1 break-all text-xs text-th-text-muted">{brand.officialWebsite || "请到项目设置填写品牌官网"}</p></div>
          <div><span className="font-semibold text-th-text">竞品配置</span><p className="mt-1 text-xs text-th-text-muted">已配置 {competitors.length} 个竞品</p></div>
          <div><span className="font-semibold text-th-text">对比数据</span><p className="mt-1 text-xs text-th-text-muted">{model.groups.length} 组达标问题 · {validTargets.filter(s => s.audit).length} 个官网审计快照</p></div>
        </div>

        <fieldset className="mt-5" disabled={demoMode || busy}>
          <h3 className="mb-2 text-sm font-semibold text-th-text">竞品清单</h3>
          <div className="space-y-2">
            {competitors.map((competitor, index) => (
              <div key={index} className="rounded-lg border border-th-border p-3">
                <div className="grid gap-2 md:grid-cols-[minmax(150px,0.7fr)_minmax(250px,1.5fr)_minmax(180px,1fr)_auto]">
                  <input aria-label="竞品名称" className="bd-input rounded-lg px-3 py-2 text-sm" value={competitor.name} placeholder="竞品名称" onChange={(event) => updateCompetitor(index, { name: event.target.value })} />
                  <input aria-label="竞品官网" className="bd-input rounded-lg px-3 py-2 text-sm" value={competitor.websites[0] ?? ""} placeholder="竞品官网，例如 https://www.example.com" onChange={(event) => updateCompetitor(index, { websites: event.target.value ? [event.target.value.trim()] : [] })} />
                  <input aria-label="竞品别名" className="bd-input rounded-lg px-3 py-2 text-sm" value={(competitor.aliases ?? []).join(", ")} placeholder="回答中可能出现的别名（逗号分隔）" onChange={(event) => updateCompetitor(index, { aliases: event.target.value.split(/[,，]/).map((value) => value.trim()) })} />
                  <button type="button" className="rounded-lg px-3 py-2 text-sm text-th-danger hover:bg-th-danger-soft" onClick={() => onCompetitorsChange(competitors.filter((_, itemIndex) => itemIndex !== index))}>移除</button>
                </div>
              </div>
            ))}
            {competitors.length === 0 && <p className="rounded-lg border border-dashed border-th-border p-4 text-sm text-th-text-muted">还没有竞品。添加竞品名称和官网后，系统才能做可复核的官网对比。</p>}
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-[minmax(150px,0.7fr)_minmax(250px,1.5fr)_auto]">
            <input className="bd-input rounded-lg px-3 py-2 text-sm" value={newName} placeholder="新增竞品名称" onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCompetitor(); } }} />
            <input className="bd-input rounded-lg px-3 py-2 text-sm" value={newWebsite} placeholder="竞品官网 URL（可稍后补充）" onChange={(event) => setNewWebsite(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCompetitor(); } }} />
            <button type="button" className="bd-chip rounded-lg px-4 py-2 text-sm disabled:opacity-50" disabled={demoMode || busy || !newName.trim()} onClick={addCompetitor}>添加竞品</button>
          </div>
          {inputProblem && <p role="alert" className="mt-2 text-xs text-th-danger">请确保品牌和竞品名称互不重复、名称非空、官网使用完整 HTTP(S) 地址。</p>}
          {notice && <p role="status" className="mt-2 text-xs text-th-text-muted">{notice}</p>}
          <p className="mt-2 text-xs text-th-text-muted">别名仅用于匹配 AI 已核验的品牌实体，不做回答文本关键词猜测。每个竞品填写一个主官网；如存在多个站点，请选择最具代表性的官网。</p>
        </fieldset>
      </section>

      <section className="rounded-xl border border-th-border bg-th-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-th-text">AI 回答可见度对比</h3>
            <p className="mt-1 text-xs text-th-text-muted">仅收录同一任务、同一问题中至少一个平台同时提及本品牌并引用已登记文章的回答组。</p>
          </div>
          <span className="rounded-full bg-th-card-alt px-3 py-1 text-xs text-th-text-secondary">{model.samples.length} 条有效样本</span>
        </div>
        {model.samples.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-th-border p-5 text-center text-sm text-th-text-muted">{hasTaskReport ? "本工作区暂无达标问题。可打开本次 GEO 任务报告核对原始回答。" : "暂无达标问题。请在“自有文章”登记文章，到“监测问题”运行监测。"}旧记录缺少任务编号或文章证据时，可从该品牌的任务历史重新导入。</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-th-border">
            <table className="w-full min-w-[850px] border-collapse text-left text-sm">
              <thead className="bg-th-card-alt text-xs text-th-text-muted"><tr><th className="p-3">品牌</th><th className="p-3">有效回答</th><th className="p-3">被提及</th><th className="p-3">提及率</th><th className="p-3">提及份额</th><th className="p-3">平台拆分（提及 / 回答）</th></tr></thead>
              <tbody>{visibility.map((row) => (
                <tr key={row.kind + row.name} className="border-t border-th-border align-top">
                  <td className="p-3 font-medium text-th-text">{row.name}{row.kind === "brand" && <span className="ml-2 rounded bg-th-accent-soft px-1.5 py-0.5 text-xs text-th-text-accent">本品牌</span>}</td>
                  <td className="p-3 tabular-nums">{row.total}</td>
                  <td className="p-3 tabular-nums">{row.mentions}</td>
                  <td className="p-3 tabular-nums">{row.total ? `${Math.round(row.mentions / row.total * 100)}%` : "—"}</td>
                  <td className="p-3 tabular-nums">{row.share === undefined ? "—" : `${(row.share * 100).toFixed(1)}%`}</td>
                  <td className="p-3"><div className="flex flex-wrap gap-1.5">{row.platforms.map((item) => <span key={item.provider} className="rounded bg-th-card-alt px-2 py-1 text-xs text-th-text-secondary">{PROVIDER_LABELS[item.provider]} {item.total ? `${item.mentions}/${item.total}` : "—"}</span>)}</div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-th-text-muted">本品牌文章被引用 {model.cited} 次，其中同时提及品牌 {model.hits} 次，引用待核验 {model.uncertain} 次。提及份额按 {model.comparable} 条有品牌实体清单的回答计算。</p>
        {model.groups.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-sm text-th-text-accent">查看达标问题与平台明细</summary>
          {model.groups.map(group => <div key={JSON.stringify([group[0].jobId, group[0].prompt])} className="mt-3 border-t border-th-border pt-2"><strong>{group[0].prompt}</strong><p className="text-xs text-th-text-muted">{ALL_PROVIDERS.map(p => `${PROVIDER_LABELS[p]}：${outcome(group.find(r => r.provider === p))}`).join(" ｜ ")}</p></div>)}
        </details>}
      </section>

      <section className="rounded-xl border border-th-border bg-th-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-th-text">官网 GEO 基线（同口径实测）</h3>
            <p className="mt-1 text-xs text-th-text-muted">对本品牌官网和已配置竞品官网调用同一套现有 AEO 检查。分数是技术/页面就绪度参考，不是 AI 提及率或品牌排名。</p>
          </div>
          <button type="button" className="bd-btn-primary rounded-lg px-4 py-2 text-sm disabled:opacity-50" disabled={busy || demoMode || inputProblem || !httpUrl(brand.officialWebsite) || !competitors.some((item) => item.websites[0]?.trim())} onClick={onRunWebsiteComparison}>
            {busy ? "正在按同一口径检测…" : "运行官网对比"}
          </button>
        </div>
        {(!brand.officialWebsite.trim() || !competitors.some((item) => item.websites[0]?.trim())) && <p className="mt-3 rounded-lg bg-th-warning-soft p-3 text-xs text-th-text-secondary">请先在项目设置填写本品牌官网，并为至少一个竞品填写官网。已发布文章 URL 仅用于文章引用核验，不会被误当成品牌官网。</p>}
        {demoMode && <p className="mt-3 text-xs text-th-text-muted">演示模式不调用外部网站审计接口。</p>}

        {validTargets.some(s => s.audit) && <div className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {validTargets.map((target) => {
              const audit = target.audit;
              return <div key={target.kind + target.name} className="rounded-lg border border-th-border bg-th-card-alt p-3">
                <div className="flex items-start justify-between gap-2"><strong className="text-sm text-th-text">{target.name}</strong>{audit?.report ? <span className="text-sm font-bold tabular-nums text-th-text-accent">{audit.report.score}/100</span> : <span className="text-xs text-th-text-muted">{audit ? "审计失败" : "尚未审计"}</span>}</div>
                <a className="mt-1 block break-all text-xs text-th-text-accent hover:underline" href={target.url} target="_blank" rel="noreferrer">{target.url}</a>
                {audit && <p className="mt-2 text-xs text-th-text-muted">{audit.error ? audit.error : `检测时间：${formatDate(audit.checkedAt)}`}</p>}
              </div>;
            })}
          </div>
          <div className="overflow-x-auto rounded-lg border border-th-border">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead className="bg-th-card-alt text-xs text-th-text-muted"><tr><th className="sticky left-0 bg-th-card-alt p-3">同口径检查</th>{validTargets.map((target) => <th className="p-3" key={target.kind + target.name}>{target.name}</th>)}</tr></thead>
              <tbody>{baselineChecks.map(([id, label]) => <tr key={id} className="border-t border-th-border"><th className="sticky left-0 bg-th-card p-3 text-left font-medium text-th-text">{label}</th>{validTargets.map((target) => {
                const audit = target.audit;
                const check: AuditCheck | undefined = audit?.report?.checks.find((value) => value.id === id);
                return <td key={target.kind + target.name} className="p-3 text-xs text-th-text-secondary">{check ? <><span className={check.pass ? "text-th-success" : "text-th-warning"}>{check.pass ? "✓ " : "! "}</span>{check.sourceUrl && httpUrl(check.sourceUrl) ? <a className="hover:underline" href={check.sourceUrl} target="_blank" rel="noreferrer" title={check.detail}>{check.value} ↗</a> : <span title={check.detail}>{check.value}</span>}</> : audit?.error ? <span className="text-th-danger" title={audit.error}>获取失败</span> : <span className="text-th-text-muted">未检测</span>}</td>;
              })}</tr>)}</tbody>
            </table>
          </div>
          <p className="text-xs text-th-text-muted">证据链接可打开对应官网页面或 llms.txt、robots.txt、sitemap.xml。需要产品参数横向比较时，应另行指定同品类/同型号页面；当前不会用 AI 补造缺失数据。</p>
        </div>}
      </section>
    </div>
  );
}
