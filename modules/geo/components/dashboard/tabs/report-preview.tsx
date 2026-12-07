"use client";

import { useEffect, useRef, useState } from 'react';
import type { UReport } from '@/lib/shared/unicorn';

export function ReportPreview({brandId,report,downloading,message,onDownload,onClose}:{
  brandId:string;report:UReport;downloading:boolean;message?:string;onDownload:()=>void;onClose:()=>void;
}) {
  const [result,setResult]=useState<{html?:string;error?:string}>({});
  const [zoom,setZoom]=useState('fit');
  const [viewport,setViewport]=useState({width:1200,height:700});
  const area=useRef<HTMLDivElement>(null),dialog=useRef<HTMLElement>(null);
  const path=`/api/geo-monitor/upstream/brands/${encodeURIComponent(brandId)}/reports/${encodeURIComponent(report.id)}/preview`;
  useEffect(()=>{
    const controller=new AbortController();
    fetch(path,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(120_000)])})
      .then(async response=>{
        if(!response.ok){const payload=await response.json().catch(()=>({}));throw new Error(typeof payload.detail==='string'?payload.detail:'报告预览读取失败');}
        if(!response.headers.get('content-type')?.startsWith('text/html'))throw new Error('预览内容格式无效');
        return response.text();
      }).then(html=>{if(!controller.signal.aborted)setResult({html});})
      .catch((error:unknown)=>{if(!controller.signal.aborted)setResult({error:error instanceof Error?error.message:'报告预览读取失败'});});
    return()=>controller.abort();
  },[path]);
  useEffect(()=>{
    const target=area.current;if(!target)return;
    const observer=new ResizeObserver(([entry])=>setViewport({width:entry.contentRect.width,height:entry.contentRect.height}));
    observer.observe(target);return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const overflow=document.body.style.overflow;document.body.style.overflow='hidden';dialog.current?.focus();
    return()=>{document.body.style.overflow=overflow;previous?.focus();};
  },[]);
  const scale=zoom==='fit'?Math.min(1,Math.max(0.2,viewport.width/1200)):Number(zoom);
  const type=report.report_type==='snapshot'?'快照型':report.report_type==='trend'?'趋势型':'历史报告';
  return <div className="fixed inset-0 z-50 bg-black/50 p-2 sm:p-4">
    <section ref={dialog} role="dialog" aria-modal="true" aria-label="报告预览" tabIndex={-1} onKeyDown={e=>{if(e.key==='Escape')onClose();}} className="mx-auto flex h-full max-w-[1540px] flex-col overflow-hidden rounded-2xl border border-th-border bg-th-card shadow-2xl outline-none">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-th-border px-5 py-3">
        <div className="min-w-0"><h2 className="max-w-[65vw] truncate font-semibold text-th-text">{report.title}</h2><p className="mt-0.5 text-xs text-th-text-muted">{type} · {report.period?`${report.period.from} 至 ${report.period.to}`:`近${report.days}天`} · 已归档报告预览</p></div>
        <div className="flex items-center gap-3"><label className="hidden text-xs text-th-text-secondary sm:block">缩放 <select aria-label="预览缩放" className="bd-input ml-1 rounded-lg px-2 py-1.5" value={zoom} onChange={e=>setZoom(e.target.value)}><option value="fit">适应宽度</option><option value="1">100%</option><option value="0.75">75%</option><option value="0.5">50%</option></select></label><button disabled={downloading||!result.html} onClick={onDownload} className="rounded-lg bg-th-text-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{downloading?'图片生成中…':'下载PNG'}</button><button aria-label="关闭报告预览" onClick={onClose} className="rounded-lg border border-th-border px-3 py-1.5 text-lg text-th-text hover:bg-th-card-alt">×</button></div>
      </header>
      <div ref={area} className="relative min-h-0 flex-1 overflow-auto bg-th-card-alt" data-testid="report-preview-area">
        {result.error?<div role="alert" className="m-5 rounded-lg border border-red-200 bg-th-card p-5 text-sm text-red-500">{result.error}<p className="mt-2 text-th-text-secondary">请关闭预览后重试，已保存的报告会继续保留。</p></div>:!result.html?<div role="status" className="p-10 text-center text-sm text-th-text-muted">正在加载报告预览…</div>:<div className="mx-auto" style={{width:1200*scale,height:viewport.height}}><iframe title={`${report.title}内容`} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={result.html} style={{display:'block',width:1200,height:Math.max(200,viewport.height/scale),zoom:scale,border:0}}/></div>}
      </div>
      <p role={message?'status':undefined} className="shrink-0 border-t border-th-border px-5 py-2 text-xs text-th-text-muted">{message||'预览与图片使用同一份归档数据。可滚动阅读完整报告；趋势以至少15天的区间分析。'}</p>
    </section>
  </div>;
}
