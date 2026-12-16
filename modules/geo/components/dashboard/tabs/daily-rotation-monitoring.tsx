"use client";

import { useEffect, useState } from 'react';
import { useGeoRemote } from '@/lib/client/geo-upstream';
import { buildDailyMonitoring } from '@/lib/shared/daily-monitoring';
import { DATA_DASHBOARD_PRODUCTS } from '@/lib/shared/data-dashboard';
import type { RotationState } from '@/lib/shared/question-rotation';

const card = 'rounded-xl border border-th-border bg-th-card shadow-sm';
const input = 'bd-input min-w-0 rounded-lg px-3 py-2 text-sm text-th-text';
const button = 'bd-chip rounded-lg px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50';
const scheduledTime = (value?: string) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleTimeString('zh-CN', {timeZone: 'Asia/Shanghai', hour12: false}) : '—';

export function DailyRotationMonitoring({brandId, demoMode, onManagePlans}: {
  brandId?: string; demoMode: boolean; onManagePlans: () => void;
}) {
  const base = brandId && !demoMode ? `/brands/${encodeURIComponent(brandId)}/rotation` : null;
  const [revision, setRevision] = useState(0);
  const remote = useGeoRemote<{data: RotationState}>(base, revision);
  const daily = buildDailyMonitoring(remote.value?.data, brandId);
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const [status, setStatus] = useState('');
  const [platform, setPlatform] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (!base) return;
    const refresh = () => {if (!document.hidden) setRevision(value => value + 1);};
    const timer = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {clearInterval(timer); document.removeEventListener('visibilitychange', refresh);};
  }, [base]);
  const query = search.trim().toLocaleLowerCase();
  const visible = daily.rows.filter(row => (!query || `${row.question} ${row.group}`.toLocaleLowerCase().includes(query))
    && (!group || row.group === group) && (!status || (status === 'completed' ? row.completed_at : row.execution.key === status))
    && (!platform || row.products.some(p => p.id === platform)));
  const pages = Math.max(1, Math.ceil(visible.length / 20));
  const currentPage = Math.min(page, pages);
  const pageRows = visible.slice((currentPage - 1) * 20, currentPage * 20);
  const ready = Boolean(base) && daily.available;
  const metrics = [['今日安排', daily.questions], ['已确认提交', daily.submitted], ['回答已收齐', daily.completed], ['未确认提交', daily.unconfirmed]] as const;
  return <section className="min-w-0 space-y-4" data-testid="daily-rotation-monitoring">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-2xl font-semibold tracking-tight text-th-text">每日监测</h2>
        <p className="mt-1 text-sm text-th-text-secondary">{daily.day} · 北京时间 · 展示题库今天实际安排的轮询问题，提交后等待平台采集并归档。</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!base || remote.refreshing} onClick={()=>setRevision(value=>value+1)}>{remote.refreshing ? '刷新中…' : '刷新'}</button>
        <button type="button" className={button} onClick={onManagePlans}>管理固定监测计划</button>
      </div>
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {metrics.map(([label, count])=><div key={label} className={`${card} p-4`}><p className="text-xs text-th-text-muted">{label}</p><p className="mt-2 text-2xl font-semibold text-th-text">{ready ? count : '—'}<span className="ml-2 text-xs font-normal text-th-text-muted">题</span></p></div>)}
    </div>
    {remote.error && <p role="alert" className={`${card} p-4 text-sm text-th-danger`}>每日监测读取失败：{remote.error}{remote.value ? '；下方保留上次读取的记录。' : ''}</p>}
    {remote.value && !daily.available && <p role="status" className={`${card} p-4 text-sm text-th-text-muted`}>当日任务清单暂不可用，请稍后刷新。</p>}
    <div className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap gap-2">
        <input aria-label="搜索每日监测问题" className={`${input} min-w-48 flex-1`} placeholder="搜索轮询问题或问题分组" value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}}/>
        <select aria-label="每日监测问题分组" className={input} value={group} onChange={event=>{setGroup(event.target.value);setPage(1);}}><option value="">全部问题分组</option>{[...new Set(daily.rows.map(row=>row.group))].sort().map(value=><option key={value}>{value}</option>)}</select>
        <select aria-label="每日监测执行状态" className={input} value={status} onChange={event=>{setStatus(event.target.value);setPage(1);}}><option value="">全部执行状态</option><option value="completed">回答已收齐</option><option value="collecting">采集中</option><option value="pending">待提交 / 待核对</option><option value="attention">待补全 / 异常</option></select>
        <select aria-label="每日监测平台" className={input} value={platform} onChange={event=>{setPlatform(event.target.value);setPage(1);}}><option value="">全部平台</option>{DATA_DASHBOARD_PRODUCTS.map(p=><option key={p.id} value={p.id}>{p.product}</option>)}</select>
      </div>
      <p className="text-xs text-th-text-muted">今日共安排 {ready ? daily.questions : '—'} 题 · 筛选后 {visible.length} 条任务 · 每 30 秒更新</p>
    </div>
    <div className={`${card} overflow-hidden`}>
      <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left text-sm">
        <thead className="border-b border-th-border bg-th-bg text-xs text-th-text-muted"><tr>{['序号','轮询问题','问题分组','监测平台','回答采集','证据状态','名额状态','安排时间'].map(label=><th key={label} className="px-4 py-3 font-normal">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-th-border">{pageRows.map((row,index)=><tr key={row.id} className="text-th-text">
          <td className="px-4 py-4 text-xs text-th-text-muted">{(currentPage-1)*20+index+1}</td>
          <td className="max-w-sm px-4 py-4"><p className="whitespace-normal break-words font-medium">{row.question}</p>{row.error && <p className="mt-1 max-w-sm break-words text-xs text-th-danger">{row.error}</p>}</td>
          <td className="px-4 py-4 text-xs text-th-text-secondary">{row.group}</td>
          <td className="px-4 py-4"><div className="flex max-w-60 flex-wrap gap-1.5">{row.products.map(p=><span key={p.id} className="rounded border border-th-border px-1.5 py-0.5 text-xs" style={{color:p.color}}>{p.product}</span>)}{!row.products.length && <span className="text-th-text-muted">—</span>}</div></td>
          <td className="px-4 py-4"><span className={row.execution.key==='completed' ? 'text-th-success' : row.execution.key==='attention' ? 'text-th-danger' : 'text-th-text-accent'}>{row.progress.collection}</span><p className="mt-1 text-xs text-th-text-muted">{row.submitted ? '已确认提交' : '尚未确认提交'}</p></td>
          <td className="max-w-52 px-4 py-4 text-xs text-th-text-secondary">{row.progress.evidence}</td>
          <td className="px-4 py-4 text-xs text-th-text-secondary">{row.progress.slot}</td>
          <td className="whitespace-nowrap px-4 py-4 text-xs text-th-text-muted">{scheduledTime(row.created_at)}</td>
        </tr>)}</tbody>
      </table></div>
      {!pageRows.length && <p role="status" className="p-10 text-center text-sm text-th-text-muted">{!base ? demoMode ? '演示模式暂无实际轮询任务' : '请先选择品牌工作区' : remote.loading ? '正在读取今日轮询任务…' : remote.error ? '今日轮询任务暂时无法读取' : !daily.available ? '等待当日任务清单' : daily.rows.length ? '没有符合筛选条件的轮询任务' : '今天尚未安排轮询问题；题库中的其他问题不会列入今日清单。'}</p>}
      {pages>1 && <div className="flex items-center justify-between gap-2 border-t border-th-border px-4 py-3 text-xs text-th-text-muted"><span>每页20条 · 第 {currentPage} / {pages} 页</span><div className="flex gap-2"><button type="button" className={button} disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>上一页</button><button type="button" className={button} disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>下一页</button></div></div>}
    </div>
    <p className="text-xs text-th-text-muted">“回答已收齐”表示选中平台的原文已归档；排名、口碑和录屏可能仍在补齐。“上游名额冷却中”或“名额回收待确认”表示后续名额处理尚未完成；任务仍保留在当天清单中。</p>
  </section>;
}
