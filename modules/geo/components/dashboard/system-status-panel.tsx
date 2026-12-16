"use client";

import { useState } from 'react';
import { requestGeoUpstream as upstreamRequest } from '@/lib/client/geo-upstream';

export type UpstreamStatus = {
  configured: boolean;
  source?: string;
  credential_source?: string;
  mode?: string;
  workspace_id?: string;
  workspace_set?: boolean;
  auto_sync?: boolean;
  sync?: { state?:string; synced_at?:string|null; last_success_at?:string|null; error?:string; worker_error?:string; worker_alive?:boolean };
  sync_queue?: {pending?:number;oldest_wait_seconds?:number;next_in_seconds?:number|null};
  backups?: {id:string;created_at?:string;media_files?:number;report_files?:number;private_config_files?:number}[];
  storage?: { database_ok?:boolean; database_bytes?:number|null; free_bytes?:number|null; low_disk?:boolean; recording_limit_bytes?:number };
  rotation?: { last_tick?:string|null; worker_error?:string; pending_jobs?:number; failed_jobs?:number; oldest_wait_seconds?:number|null; worker_alive?:boolean };
  brand_alerts?: { name:string; error?:string; consecutive_failures:number; last_success_at?:string|null; low_recording_space:boolean; recording_bytes?:number|null }[];
};

function formatTime(value?: string | null) {
  if (!value) return '尚未同步';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

export function SystemStatusPanel({value, refreshing, onRefresh}: {
  value: UpstreamStatus;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [backupBusy,setBackupBusy]=useState(false);
  const [backupNotice,setBackupNotice]=useState('');
  const {sync, rotation, storage} = value;
  const states: Record<string,string> = {ready:'已完成', pending:'等待同步', syncing:'同步中', partial:'部分完成', error:'同步失败'};
  const gib = (bytes?:number|null) => bytes == null ? '未知' : `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  const lastComplete = sync?.last_success_at || (sync?.state === 'ready' ? sync.synced_at : null);
  const latestBackup=value.backups?.[0];

  async function createBackup(){
    if(backupBusy)return;
    setBackupBusy(true);setBackupNotice('');
    try{
      const result=await upstreamRequest<{data:{id:string;media_files:number;report_files:number}}>('/ops/backups',{method:'POST'},420_000);
      setBackupNotice('完整备份已创建：'+result.data.id+'（'+result.data.media_files+' 个录屏文件，'+result.data.report_files+' 个报告文件）');
      onRefresh();
    }catch(error){setBackupNotice(error instanceof Error?error.message:'备份创建失败');}
    finally{setBackupBusy(false);}
  }

  async function verifyBackup(){
    if(!latestBackup||backupBusy)return;
    setBackupBusy(true);setBackupNotice('');
    try{
      const result=await upstreamRequest<{data:{valid:boolean;databases:{unicorn:boolean;monitor:boolean}}}>('/ops/backups/'+encodeURIComponent(latestBackup.id)+'/verify',{method:'POST'});
      setBackupNotice(result.data.valid?'最近备份的数据库完整性校验通过。':'最近备份校验未通过，请保留并检查该备份。');
    }catch(error){setBackupNotice(error instanceof Error?error.message:'最近备份核验失败');}
    finally{setBackupBusy(false);}
  }

  return (
    <div className="rounded-lg border border-th-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium text-th-text">系统运行状态</h4>
        <button type="button" className="text-xs text-th-text-accent disabled:opacity-60" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? '刷新中…' : '刷新状态'}
        </button>
      </div>
      <div className="mt-2 grid gap-2 text-xs text-th-text-secondary sm:grid-cols-2">
        <p>品牌目录同步 {states[sync?.state || ''] || '等待首次同步'} · 最近完整同步 {formatTime(lastComplete)}</p>
        <p>数据同步服务 {sync?.worker_alive ? '运行中' : '未运行'}</p>
        <p>待同步品牌 {value.sync_queue?.pending ?? '—'} · 最长等待 {Math.floor((value.sync_queue?.oldest_wait_seconds ?? 0)/60)} 分钟</p>
        <p>轮询调度 {rotation?.worker_alive ? '运行中' : '未运行'} · 最近处理 {formatTime(rotation?.last_tick)}</p>
        <p>待处理 {rotation?.pending_jobs ?? '—'} · 需核对 {rotation?.failed_jobs ?? '—'}
          {rotation?.oldest_wait_seconds != null && ` · 最长等待 ${Math.floor(rotation.oldest_wait_seconds/60)} 分钟`}
        </p>
        <p>数据库 {storage?.database_ok ? '可读' : '不可读'} · 数据库 {gib(storage?.database_bytes)} · 磁盘可用 {gib(storage?.free_bytes)}</p>
        <p>单品牌录屏存储上限 {gib(storage?.recording_limit_bytes)}</p>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-th-border pt-3 text-xs text-th-text-secondary">
        <span>最近完整备份 {latestBackup?.created_at ? formatTime(latestBackup.created_at) : '暂无'}{latestBackup?.id ? ' · '+latestBackup.id : ''}</span>
        <button type="button" className="ml-auto rounded-md border border-th-border px-3 py-1.5 text-th-text-accent disabled:opacity-50" disabled={backupBusy} onClick={()=>void createBackup()}>{backupBusy?'处理中…':'创建完整备份'}</button>
        <button type="button" className="rounded-md border border-th-border px-3 py-1.5 disabled:opacity-50" disabled={backupBusy||!latestBackup} onClick={()=>void verifyBackup()}>核验最近备份</button>
      </div>
      {backupNotice&&<p role="status" className="mt-2 text-xs text-th-text-secondary">{backupNotice}</p>}
      {storage?.low_disk && <p role="alert" className="mt-2 text-xs text-th-warning">磁盘空间不足，可能无法保存新的录屏，请检查服务器存储。</p>}
      {(sync?.error || sync?.worker_error) && <p role="alert" className="mt-2 text-xs text-th-warning">数据同步异常 · {sync.error || sync.worker_error}</p>}
      {rotation?.worker_error && <p role="alert" className="mt-2 text-xs text-th-danger">轮询服务异常 · {rotation.worker_error}</p>}
      {value.brand_alerts?.map((alert,index) => (
        <div key={index} className="mt-2 border-t border-th-border pt-2 text-xs text-th-warning">
          <strong>{alert.name}</strong>
          {alert.low_recording_space && <p>已使用 {gib(alert.recording_bytes)} 录屏空间，已接近上限，请检查备份和存储。</p>}
          {(alert.error || alert.consecutive_failures > 0) && <p>连续 {alert.consecutive_failures} 次未完整同步 · 最近完整同步 {formatTime(alert.last_success_at)} · {alert.error}</p>}
        </div>
      ))}
    </div>
  );
}
