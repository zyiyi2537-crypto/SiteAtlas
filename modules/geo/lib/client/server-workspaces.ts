"use client";

import type { AppState, Workspace } from '@/components/dashboard/types';
import { GeoRequestError, geoCacheNamespace, readGeoCached, requestGeoUpstream } from './geo-upstream';
import { clearSovereignStore, loadSovereignValue, saveSovereignValue } from './sovereign-store';

type Saved={state:AppState|null;version:number;archived:boolean};
type Registry={data:Workspace[];archived_brand_ids:string[]};
type Pending={state:AppState;version:number;id:string};
const versions=new Map<string,number>();
const saves=new Map<string,Promise<void>>();
export const workspaceStorageKey=(id:string)=>id==='default'?'sovereign-aeo-tracker-v1':`sovereign-aeo-tracker-${id}`;
const serverPath=(brand:string)=>`/brands/${encodeURIComponent(brand)}/workspace`;
async function scopedKey(brand:string){return `server-workspace:${await geoCacheNamespace()}:${brand}`;}

export async function loadServerWorkspace(ws:Workspace,fallback:AppState):Promise<AppState>{
  if(!ws.unicornBrandId)return loadSovereignValue(workspaceStorageKey(ws.id),fallback);
  const brand=ws.unicornBrandId,key=await scopedKey(brand);
  const pending=await loadSovereignValue<Pending|null>(key+':pending',null);
  // Revalidate the edit version with the database. The request has no upstream IO.
  try{
    const {data}=await requestGeoUpstream<{data:Saved}>(serverPath(brand));
    if(data.archived)throw new GeoRequestError('该工作区已移除，请刷新品牌列表',410);
    if(pending && JSON.stringify(pending.state)!==JSON.stringify(data.state)){
      versions.set(brand,pending.version);
      if(pending.version!==data.version)window.dispatchEvent(new CustomEvent('geo-workspace-notice',{detail:'已恢复未同步的本地修改。服务器已有较新版本，保存会提示冲突，请先备份当前修改。'}));
      return pending.state;
    }
    versions.set(brand,data.version);
    const state=data.state||{...fallback,unicornBrandId:brand,brand:{...fallback.brand,brandName:ws.brandName}};
    await saveSovereignValue(key,state);
    return state;
  }catch(error){
    if(error instanceof GeoRequestError && [401,403,404,409,410].includes(error.status))throw error;
    const cached=await loadSovereignValue<AppState|null>(key,null);
    if(pending){versions.set(brand,pending.version);return pending.state;}
    if(cached && versions.has(brand))return cached;
    throw error;
  }
}

export async function saveServerWorkspace(ws:Workspace,state:AppState){
  if(!ws.unicornBrandId)return saveSovereignValue(workspaceStorageKey(ws.id),state);
  const brand=ws.unicornBrandId,key=await scopedKey(brand);
  await saveSovereignValue(key,state);
  const pending:Pending={state,version:versions.get(brand)??0,id:`${Date.now()}-${Math.random()}`};
  await saveSovereignValue(key+':pending',pending);
  const previous=saves.get(brand)||Promise.resolve();
  const saving=previous.catch(()=>{}).then(async()=>{
    const version=versions.get(brand)??0;
    const current=await loadSovereignValue<Pending|null>(key+':pending',null);
    if(current?.id===pending.id)await saveSovereignValue(key+':pending',{...pending,version});
    const {data}=await requestGeoUpstream<{data:Saved}>(serverPath(brand),{method:'PUT',body:JSON.stringify({state,version})});
    versions.set(brand,data.version);
    const latest=await loadSovereignValue<Pending|null>(key+':pending',null);
    if(latest?.id===pending.id)await clearSovereignStore(key+':pending');
  });
  saves.set(brand,saving);
  try{await saving;}finally{if(saves.get(brand)===saving)saves.delete(brand);}
}

export async function initializeServerWorkspaces(legacy:Workspace[]):Promise<Workspace[]>{
  // Wait for revalidation before using the registry to authorize a migration.
  const registry=await readGeoCached<Registry>('/workspaces');
  const allowed=new Set(registry.data.map(w=>w.unicornBrandId));
  // Import exact saved brand bindings once; a server row or tombstone wins.
  for(const ws of legacy){
    const value=await loadSovereignValue<AppState|null>(workspaceStorageKey(ws.id),null);
    const brand=value?.unicornBrandId||ws.unicornBrandId;
    if(!brand||!value||!allowed.has(brand)||registry.archived_brand_ids.includes(brand))continue;
    const {data}=await requestGeoUpstream<{data:Saved}>(serverPath(brand),{method:'PUT',body:JSON.stringify({state:value,version:0,import_only:true})});
    versions.set(brand,data.version);
  }
  if(registry.data.length)return registry.data;
  // An unbound draft remains available while initial catalog sync completes.
  return legacy.filter(w=>!w.unicornBrandId).slice(0,1);
}

export async function archiveServerWorkspace(ws:Workspace){
  if(ws.unicornBrandId)await requestGeoUpstream(serverPath(ws.unicornBrandId),{method:'DELETE'});
}

export async function deleteServerBrand(ws:Workspace,nameConfirm:string){
  if(!ws.unicornBrandId)throw new Error('此工作区没有绑定上游品牌，无法执行品牌删除');
  const brand=ws.unicornBrandId;
  const namespace=await geoCacheNamespace();
  const receipt=await requestGeoUpstream<{backup_id?:string}>(`/brands/${encodeURIComponent(brand)}`,{
    method:'DELETE',
    body:JSON.stringify({name_confirm:nameConfirm}),
  },120_000);
  versions.delete(brand);
  // Browser storage cleanup cannot reverse a confirmed server deletion.
  const cleanup=await Promise.allSettled([
    clearSovereignStore(workspaceStorageKey(ws.id)),
    clearSovereignStore(`server-workspace:${namespace}:${brand}`),
    clearSovereignStore(`server-workspace:${namespace}:${brand}:pending`),
  ]);
  return {backupId:receipt.backup_id,cacheCleared:cleanup.every(row=>row.status==='fulfilled')};
}
