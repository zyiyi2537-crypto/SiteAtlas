"use client";

import { useEffect, useRef, useState } from 'react';
import { requestGeoUpstream } from '@/lib/client/geo-upstream';
import type { BrandMonitoring } from '@/lib/shared/question-rotation';

export function BrandMonitoringControl({brandId,demoMode,onChange}:{brandId?:string;demoMode:boolean;onChange:(value:BrandMonitoring)=>void}) {
  const [result,setResult]=useState<BrandMonitoring>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const callback=useRef(onChange);useEffect(()=>{callback.current=onChange;},[onChange]);
  const lifetime=useRef<AbortController|null>(null),lock=useRef(false);
  const sequence=useRef(0);
  const path=brandId?`/brands/${encodeURIComponent(brandId)}/monitoring`:null;
  useEffect(()=>{
    if(!path||demoMode)return;
    const controller=new AbortController();lifetime.current=controller;
    const read=()=>{
      if(lock.current)return;
      const version=++sequence.current;
      requestGeoUpstream<{data:BrandMonitoring}>(path,{signal:controller.signal})
        .then(({data})=>{if(!controller.signal.aborted&&version===sequence.current&&!lock.current){setResult(data);setError('');callback.current(data);}})
        .catch(e=>{if(!controller.signal.aborted&&version===sequence.current)setError(e instanceof Error?e.message:'读取品牌监测状态失败');});
    };
    read();const timer=setInterval(read,5000);
    return()=>{controller.abort();clearInterval(timer);};
  },[path,demoMode]);
  async function change(enabled:boolean) {
    const signal=lifetime.current?.signal;if(!path||!signal||signal.aborted||lock.current)return;
    lock.current=true;++sequence.current;setBusy(true);setError('');
    try {
      const {data}=await requestGeoUpstream<{data:BrandMonitoring}>(path,{method:'PUT',signal,body:JSON.stringify({enabled})},120_000);
      if(!signal.aborted){setResult(data);callback.current(data);}
    } catch(e){if(!signal.aborted)setError(e instanceof Error?e.message:'保存失败，请刷新核对品牌状态');}
    finally{if(!signal.aborted){lock.current=false;setBusy(false);}}
  }
  if(!path||demoMode)return null;
  const disabled=result?.enabled===false,stopping=disabled&&result.status==='stopping',failed=disabled&&result.status==='error';
  return <section aria-label="品牌监测总开关" className="rounded-xl border border-th-border bg-th-card p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-3 font-semibold text-th-text">品牌监测总开关 <span role="status" className={`rounded-full px-2 py-1 text-xs font-normal ${disabled?'bg-amber-50 text-amber-700':'bg-emerald-50 text-emerald-700'}`}>{!result?'正在读取…':stopping?'正在停止全部监测':failed?'停止尚未完成':disabled?'品牌监测已关闭':'允许品牌监测'}</span></h2><p className="mt-2 text-xs leading-6 text-th-text-secondary">一键停止当前品牌的轮换与每日监测计划，并禁止新增检测。题库、文章和历史报告继续保留，其他客户继续监测。</p></div>
    <div className="flex gap-2">{disabled&&(stopping||failed)&&<button type="button" disabled={busy} onClick={()=>void change(false)} className="rounded-lg border border-th-border px-3 py-2 text-sm text-th-text disabled:opacity-50">{busy?'处理中…':'重试停止'}</button>}<button type="button" disabled={busy||!result||stopping||failed} onClick={()=>void change(disabled)} className={`rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-50 ${disabled?'border-th-border text-th-text-accent':'border-red-200 bg-red-50 text-red-600 hover:bg-red-100'}`}>{busy?'处理中…':disabled?'重新允许监测':'一键停止监测'}</button></div></div>
    {disabled&&<p className="mt-3 text-xs leading-6 text-th-text-secondary">{result.status==='stopped'?'全部监测计划已确认停用。重新允许后按原轮换设置调度，已停用的每日计划需手动开启。':`已阻止新检测提交，正在核对并停用已有计划${typeof result.remaining_topics==='number'?`，待停用 ${result.remaining_topics} 个`:''}。`}已开始的本轮采集可能继续返回，已消耗的积分不会因关闭而退回。</p>}
    {Boolean(error||result?.errors?.length)&&<p role="alert" className="mt-2 text-xs text-th-danger">{error||result?.errors?.join('；')}</p>}
  </section>;
}
