"use client";

import {useEffect,useState} from 'react';
import {requestGeoUpstream,useGeoRemote} from '@/lib/client/geo-upstream';
import type {GeoSyncStatus} from '@/lib/shared/unicorn';

export function GeoDataStatus({brandId}:{brandId?:string}){
  const [revision,setRevision]=useState(0);
  const [submitting,setSubmitting]=useState(false);
  const [error,setError]=useState('');
  const path=brandId?`/brands/${brandId}/sync`:null;
  const remote=useGeoRemote<{data:GeoSyncStatus}>(path,revision);
  useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden)setRevision(v=>v+1);},10_000);return()=>clearInterval(timer);},[]);
  if(!brandId)return null;
  const data=remote.value?.data;
  const label=data?.state==='syncing'?'后台同步中':data?.state==='error'?'更新失败，保留上次数据':data?.state==='partial'?'部分数据待补齐':data?.state==='ready'?'数据已同步':'等待首次同步';
  async function sync(){
    setSubmitting(true);setError('');
    try{await requestGeoUpstream(path!,{method:'POST'});setRevision(v=>v+1);}catch(e){setError(e instanceof Error?e.message:'同步请求失败');}finally{setSubmitting(false);}
  }
  return <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-th-border bg-th-card px-3 py-2 text-xs text-th-text-muted" role="status">
    <span className="font-medium text-th-text-secondary">{remote.error?'服务器暂不可用，当前数据可能未更新':label}</span>
    <span>更新于 {data?.synced_at?new Date(data.synced_at).toLocaleString('zh-CN',{hour12:false}):'尚未同步'}</span>
    <span>页面优先读取缓存 · 每 5 分钟增量同步</span>
    <button type="button" className="ml-auto text-th-text-accent disabled:opacity-50" disabled={submitting||data?.state==='syncing'} onClick={()=>void sync()}>{submitting?'提交中…':'同步数据'}</button>
    {(data?.error||error||remote.error)&&<span className="w-full text-th-danger">{error||remote.error||data?.error}</span>}
  </div>;
}
