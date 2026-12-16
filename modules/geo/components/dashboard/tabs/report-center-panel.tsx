"use client";

import { Fragment, useEffect, useRef, useState } from 'react';
import { requestGeoUpstream, useGeoRemote } from '@/lib/client/geo-upstream';
import { fmt, shanghaiToday, type ReportType, type UReport } from '@/lib/shared/unicorn';
import { dashboardProduct, DATA_DASHBOARD_PRODUCTS } from '@/lib/shared/data-dashboard';
import { ReportPreview } from './report-preview';

const input = 'bd-input rounded-lg px-3 py-2 text-sm';
const button = 'rounded-lg border border-th-border px-4 py-2 text-sm text-th-text hover:bg-th-card-alt disabled:opacity-50';
const primary = 'rounded-lg bg-th-text-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50';
const panel = 'rounded-xl border border-th-border bg-th-card p-5';
const typeLabel = (report:UReport)=>report.report_type==='snapshot'?'快照型':report.report_type==='trend'?'趋势型':'历史报告';
function beijingDay(value:string) {
  const date=new Date(value);if(!Number.isFinite(date.getTime()))return '日期未知';
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
function periodLabel(report:UReport) {
  if(!report.period)return `近${report.days}天`;
  return report.period.from===report.period.to?report.period.to.slice(5):`${report.period.from.slice(5)} ～ ${report.period.to.slice(5)}`;
}
function KindIcon({trend=false}:{trend?:boolean}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">{trend?<><path d="m3 17 6-6 4 4 8-10"/><path d="M15 5h6v6"/></>:<><path d="M8 6 9.5 3h5L16 6h4a1 1 0 0 1 1 1v13H3V7a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/></>}</svg>;
}
function Coverage({report}:{report:UReport}) {
  if(!report.summary)return <span className="text-xs text-th-text-muted">覆盖信息暂无数据</span>;
  const observed=new Set(report.summary!.platforms.map(value=>dashboardProduct(value)).filter(Boolean));
  const platforms=DATA_DASHBOARD_PRODUCTS.filter(p=>observed.has(p.id));
  return <div><div className="mb-2 flex items-center -space-x-1">{platforms.map(p=><span key={p.id} role="img" aria-label={p.product} title={p.product} className="grid h-7 w-7 place-items-center rounded-full border border-th-border bg-th-card text-[10px] font-semibold ring-2 ring-th-card" style={{color:p.color}}>{p.product==='DeepSeek'?'D':p.product.slice(0,1)}</span>)}</div><p className="text-[11px] text-th-text-muted">{report.summary.question_count??'—'} 个监测问题 · {platforms.length} 个平台</p><p className="mt-1 text-[10px] text-th-text-muted">{report.summary.snapshot_count} 次已采集回答</p></div>;
}
export function ReportCenterPanel({brandId,brandName,demoMode}:{brandId?:string;brandName:string;demoMode:boolean}) {
  const [modal,setModal] = useState(false),[type,setType] = useState<ReportType>('snapshot');
  const [days,setDays] = useState(30),[end,setEnd] = useState(shanghaiToday),[title,setTitle] = useState('');
  const [busy,setBusy] = useState<string|null>(null),[notice,setNotice] = useState(''),[revision,setRevision] = useState(0);
  const [filter,setFilter]=useState<'all'|ReportType>('all'),[page,setPage]=useState(1),[preview,setPreview]=useState<UReport|null>(null);
  const lifetime = useRef<AbortController|null>(null);
  useEffect(()=>{const c=new AbortController();lifetime.current=c;return()=>c.abort();},[brandId]);
  useEffect(()=>setPage(1),[filter]);
  const reportPath=brandId&&!demoMode?'/brands/'+encodeURIComponent(brandId)+'/reports?page='+page+'&page_size=20'+(filter==='all'?'':'&report_type='+filter):null;
  const reports = useGeoRemote<{data:UReport[];page:number;page_size:number;total:number;total_all:number}>(reportPath,revision);
  const base = `/brands/${encodeURIComponent(brandId||'')}/reports`;
  const today=shanghaiToday();
  const visible=reports.value?.data||[];
  const reportTotal=reports.value?.total??visible.length;
  const reportTotalAll=reports.value?.total_all??reportTotal;
  const totalPages=Math.max(1,Math.ceil(reportTotal/(reports.value?.page_size||20)));
  const groups=new Map<string,UReport[]>();
  for(const report of visible){const date=beijingDay(report.created_at);groups.set(date,[...(groups.get(date)||[]),report]);}

  async function downloadReport(report:UReport) {
    const signal=lifetime.current?.signal;if(!signal||signal.aborted||busy)return;
    setBusy(report.id);setNotice('');
    try {
      const response = await fetch(`/api/geo-monitor/upstream${base}/${encodeURIComponent(report.id)}/pdf`,{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(150_000)])});
      if (!response.ok) {const result=await response.json().catch(()=>({}));throw new Error(typeof result.detail==='string'?result.detail:'PDF 生成失败，请重试');}
      if (!response.headers.get('content-type')?.startsWith('application/pdf')) throw new Error('未收到有效的 PDF 文件');
      const blob=await response.blob(); if(signal.aborted)return;
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;
      const name=(brandName||'品牌').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_');
      a.download=`GEO体检报告-${name}-${typeLabel(report)}-${report.period?.to||beijingDay(report.created_at)}.pdf`;
      document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60_000);
      setNotice('PDF 已开始下载。');
    } catch(error) {if(!signal.aborted)setNotice(error instanceof Error?error.message:'报告下载失败');}
    finally {if(!signal.aborted)setBusy(null);}
  }
  async function createReport() {
    const signal=lifetime.current?.signal;
    if(!brandId||demoMode||busy||!signal||signal.aborted)return;
    if(!end||end>today){setNotice('请选择有效日期，不能选择未来日期。');return;}
    setBusy('create');setNotice('');
    try {
      const result=await requestGeoUpstream<{data:UReport}>(base,{method:'POST',signal,body:JSON.stringify({title:title.trim()||`${brandName} GEO${type==='snapshot'?'快照':'趋势'}报告`,report_type:type,days:type==='snapshot'?1:days,end_date:end})},300_000);
      if(signal.aborted)return;
      setFilter('all');setPage(1);setRevision(v=>v+1);setModal(false);setPreview(result.data);setNotice('报告已归档，可以预览和下载 PDF。');
    } catch(error) {if(!signal.aborted)setNotice(error instanceof Error?error.message:'报告生成失败');}
    finally {if(!signal.aborted)setBusy(null);}
  }
  if(!brandId)return <section className={panel}>请先选择品牌工作区后查看报告。</section>;
  if(demoMode)return <section className={panel}>演示模式不生成真实检测报告。</section>;
  return <div className="mx-auto max-w-[1480px] space-y-5" data-testid="report-library">
    <div className="flex flex-wrap items-center justify-between gap-4"><div><h2 className="text-2xl font-semibold tracking-tight text-th-text">报告仓库</h2><p className="mt-1 text-sm text-th-text-secondary">查看、预览和导出 {brandName} 的GEO体检报告，已归档 <b className="font-medium text-th-text-accent">{reportTotalAll}</b> 份。</p></div><button className={primary} disabled={!!busy} onClick={()=>{setNotice('');setModal(true);}}>{busy==='create'?'正在生成报告…':'+ 生成报告'}</button></div>
    <div className="border-l-2 border-th-text-accent bg-th-card px-4 py-3 text-xs leading-6 text-th-text-secondary">报告汇总可见度、AI口碑、竞品和引用来源的已有检测数据，并自动依据当前工作区的自有文章清单识别文章引用。趋势型至少15天，未抽中或未完成的监测不计为未提及。</div>
    {notice&&<p role="status" className="rounded-xl border border-th-border bg-th-card px-4 py-3 text-sm text-th-text-secondary">{notice}</p>}
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-th-border bg-th-card px-4 py-3 shadow-sm"><div role="group" aria-label="报告类型筛选" className="inline-flex rounded-xl bg-th-card-alt p-1">{([['all','全部报告'],['snapshot','快照型'],['trend','趋势型']] as const).map(([value,label])=><button key={value} aria-pressed={filter===value} onClick={()=>{setFilter(value);setPage(1);}} className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs transition-colors ${filter===value?'bg-th-card text-th-text-accent shadow-sm':'text-th-text-muted hover:text-th-text'}`}>{value!=='all'&&<KindIcon trend={value==='trend'}/>} {label}</button>)}</div><div className="flex items-center gap-4"><span className="text-xs text-th-text-muted">显示 {visible.length} / {reportTotal} 份报告</span><button className="text-xs text-th-text-secondary hover:text-th-text-accent disabled:opacity-50" disabled={reports.loading} onClick={()=>setRevision(v=>v+1)}>刷新</button></div></section>
    <div className="flex items-center justify-end gap-3 text-xs text-th-text-secondary"><button className={button} disabled={page<=1||reports.loading} onClick={()=>setPage(v=>Math.max(1,v-1))}>上一页</button><span>第 {page} / {totalPages} 页</span><button className={button} disabled={page>=totalPages||reports.loading} onClick={()=>setPage(v=>Math.min(totalPages,v+1))}>下一页</button></div>
    <section className="overflow-hidden rounded-xl border border-th-border bg-th-card shadow-sm" aria-label="报告列表">
      {reports.error&&<p role="alert" className="p-5 text-sm text-red-500">{reports.error}</p>}
      {reports.loading?<p className="p-10 text-center text-sm text-th-text-muted">正在读取报告仓库…</p>:<div className="overflow-x-auto"><table className="w-full min-w-[1080px] table-fixed text-left text-sm"><thead className="bg-th-card-alt text-[11px] font-medium text-th-text-muted"><tr><th className="w-[25%] px-5 py-3 font-medium">报告周期</th><th className="w-[10%] px-3 py-3 font-medium">报告类型</th><th className="w-[10%] px-3 py-3 font-medium" title="采用报告中AI口碑的结构化评分">口碑健康分</th><th className="w-[28%] px-3 py-3 font-medium">核心指标</th><th className="w-[17%] px-3 py-3 font-medium">覆盖范围</th><th className="w-[10%] px-3 py-3 text-right font-medium">操作</th></tr></thead><tbody>{[...groups].map(([date,rows])=><Fragment key={date}><tr className="border-t border-th-border bg-th-card-alt/50"><td colSpan={6} className="px-5 py-2.5 text-xs text-th-text-secondary"><span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-th-text-accent"/>{date.replaceAll('-','/')} <span className="ml-2 text-[11px] text-th-text-muted">{rows.length} 份</span></td></tr>{rows.map(report=><tr key={report.id} className="border-t border-th-border transition-colors hover:bg-th-card-alt/50" data-report-id={report.id}>
      <td className="px-5 py-5"><button onClick={()=>{setNotice('');setPreview(report);}} aria-label={`预览 ${report.title}`} className="flex w-full items-start gap-3 text-left"><span className={`mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${report.report_type==='trend'?'border-teal-200 bg-teal-50 text-teal-600':'border-blue-100 bg-blue-50 text-blue-600'}`}><KindIcon trend={report.report_type==='trend'}/></span><span className="min-w-0"><b className="block text-sm font-semibold text-th-text">{periodLabel(report)}</b><span className="mt-1 block truncate text-[11px] text-th-text-muted" title={report.title}>{report.title}</span><span className="mt-1 block text-[10px] text-th-text-muted">{brandName} · 生成于 {new Date(report.created_at).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false})}</span></span></button></td>
      <td className="px-3 py-5"><span className={`whitespace-nowrap rounded px-2 py-1 text-[11px] font-medium ${report.report_type==='trend'?'bg-teal-50 text-teal-700':'bg-blue-50 text-blue-600'}`}>{typeLabel(report)}</span></td>
      <td className="px-3 py-5"><b className={`font-semibold ${report.summary?.health_score==null?'text-sm text-th-text-muted':`text-xl ${report.summary.health_score>=80?'text-emerald-600':report.summary.health_score>=60?'text-amber-600':'text-orange-500'}`}`}>{report.summary?.health_score==null&&report.summary?.sentiment_sample_count?report.summary.health_label:fmt(report.summary?.health_score,0)}</b>{report.summary?.health_score!=null&&report.summary.health_label&&<span className="ml-1 block text-[10px] text-th-text-muted">{report.summary.health_label}</span>}{report.summary?.health_score==null&&report.summary?.sentiment_sample_count!=null&&report.summary.sentiment_sample_count<10&&<span className="ml-1 block text-[10px] text-th-text-muted">{report.summary.sentiment_sample_count} 条样本</span>}</td>
      <td className="px-3 py-5"><div className="grid grid-cols-4 gap-2">{[['提及率',report.summary?.mention_rate],['前三透出',report.summary?.top3_rate],['首位率',report.summary?.first_rate],['SOV',report.summary?.sov]].map(([label,value])=><div key={String(label)}><span className="block whitespace-nowrap text-[10px] text-th-text-muted">{label}</span><b className="mt-1 block text-xs font-medium text-th-text">{fmt(typeof value==='number'?value:null,2,'%')}</b></div>)}</div>
        {report.summary && <div className="mt-2 text-[11px] text-th-text-muted">
          {report.summary.snapshot_count} 条回答 · {report.summary.classified_count ?? '未知'} 条已判定 · {report.summary.pending_count ?? '未知'} 条待判定
          {report.summary.qualified_round_count != null && ` · ${report.summary.qualified_round_count} 轮达标`}
        </div>}
      </td>
      <td className="px-3 py-5"><Coverage report={report}/></td><td className="px-3 py-5 text-right"><button className="mb-2 block w-full text-right text-xs font-medium text-th-text-accent hover:underline" onClick={()=>{setNotice('');setPreview(report);}}>预览</button><button disabled={!!busy} className="block w-full whitespace-nowrap text-right text-[11px] text-th-text-secondary hover:text-th-text-accent disabled:opacity-50" onClick={()=>void downloadReport(report)}>{busy===report.id?'PDF 生成中…':'下载 PDF'}</button></td>
      </tr>)}</Fragment>)}</tbody></table>{!reports.error&&!visible.length&&<div className="p-12 text-center"><p className="text-sm text-th-text-secondary">{reportTotal?'当前类型暂无报告':'暂无归档报告'}</p><p className="mt-2 text-xs text-th-text-muted">{reportTotal?'切换报告类型查看，或生成一份新报告。':'完成监测后，点击“生成报告”创建快照或趋势分析。'}</p></div>}</div>}
    </section><p className="px-1 text-xs leading-6 text-th-text-muted">口碑健康分来自AI口碑，核心指标与覆盖范围取自该报告的归档数据。生成后内容保持固定，可随时预览或下载。</p>
    {modal&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={()=>{if(!busy)setModal(false);}}><section role="dialog" aria-modal="true" aria-labelledby="report-modal-title" className="w-full max-w-xl rounded-2xl border border-th-border bg-th-card p-6 shadow-xl" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'&&!busy)setModal(false);}}><div className="flex items-center justify-between"><h3 id="report-modal-title" className="text-lg font-semibold text-th-text">生成GEO体检报告</h3><button aria-label="关闭报告弹窗" disabled={!!busy} className={button} onClick={()=>setModal(false)}>×</button></div><p className="mt-2 text-sm text-th-text-secondary">报告展示现有可见度、AI口碑、竞品和引用数据，并可预览或导出</p><div className="mt-5 grid grid-cols-2 gap-3">{([['snapshot','快照型','可见度等按所选日期统计，AI口碑读取截止日含当天的近7天数据'],['trend','趋势型','至少15天，查看轮询覆盖与同题变化']] as const).map(([value,label,desc])=><button key={value} type="button" aria-pressed={type===value} disabled={!!busy} onClick={()=>setType(value)} className={`rounded-xl border p-4 text-left ${type===value?'border-th-text-accent bg-th-card-alt':'border-th-border'}`}><b className="text-th-text">{label}</b><span className="mt-1 block text-xs leading-5 text-th-text-secondary">{desc}</span></button>)}</div><label className="mt-5 block text-sm text-th-text-secondary">报告名称<input autoFocus aria-label="报告名称" disabled={!!busy} className={`${input} mt-2 w-full`} value={title} maxLength={120} placeholder={`${brandName} GEO体检报告`} onChange={e=>setTitle(e.target.value)}/></label><div className="mt-4 flex gap-4"><label className="flex-1 text-sm text-th-text-secondary">{type==='snapshot'?'数据日期':'截止日期'}<input aria-label={type==='snapshot'?'数据日期':'截止日期'} disabled={!!busy} type="date" max={today} className={`${input} mt-2 w-full`} value={end} onChange={e=>setEnd(e.target.value)}/></label>{type==='trend'&&<label className="flex-1 text-sm text-th-text-secondary">统计周期<select aria-label="趋势统计周期" disabled={!!busy} className={`${input} mt-2 w-full`} value={days} onChange={e=>setDays(Number(e.target.value))}>{[15,30,60,90,180].map(d=><option key={d} value={d}>{d}天</option>)}</select></label>}</div><p className="mt-4 text-xs leading-6 text-th-text-muted">{type==='trend'?'按至少15天的区间汇总，同题同平台有两期数据才计算变化；未采集的问题不计为未提及。':'可见度、排名、竞品和引用按所选日期统计；AI口碑按截止日含当天的近7天已同步记录统计，展示每日变化和平台分布。'}导出不消耗检测积分。</p>{notice&&<p role="alert" className="mt-3 text-sm text-red-500">{notice}</p>}<div className="mt-5 flex justify-end gap-3"><button className={button} disabled={!!busy} onClick={()=>setModal(false)}>取消</button><button className={primary} disabled={!!busy||!end} onClick={()=>void createReport()}>{busy?'正在生成…':'生成并预览'}</button></div></section></div>}

    {preview&&<ReportPreview key={preview.id} brandId={brandId} report={preview} downloading={!!busy} message={notice} onDownload={()=>void downloadReport(preview)} onClose={()=>setPreview(null)}/>}
  </div>;
}
