"use client";

import { useEffect, useState } from "react";
import { cacheableGeoPath, invalidateGeoCache, loadGeoCache, saveGeoCache } from './geo-cache';

let namespace='', epoch=0, identityCheckedAt=0;
let identityRequest:Promise<string>|undefined;
const inFlight=new Map<string,Promise<unknown>>();
export const GEO_DATA_CHANGED='geo-data-changed';
export class GeoRequestError extends Error{constructor(message:string,public status:number){super(message);}}

async function rawRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 90_000,
): Promise<T> {
  const response = await fetch(`/api/geo-monitor/upstream${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...init.headers,
    },
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new GeoRequestError(
      payload && typeof payload.detail === "string"
        ? payload.detail
        : "读取数据失败，请稍后重试。", response.status,
    );
  return payload as T;
}

// Authenticate this browser session before selecting an account's disk cache.
export function geoCacheNamespace():Promise<string>{
  if(identityRequest && Date.now()-identityCheckedAt>30_000)identityRequest=undefined;
  if(!identityRequest)identityCheckedAt=Date.now();
  return identityRequest??=rawRequest<{cache_namespace?:string}>('/status',{},15_000).then(async status=>{
    const next=status.cache_namespace||'';
    if(namespace && namespace!==next){await invalidateGeoCache(namespace);epoch++;changed('connection');}
    namespace=next;return next;
  }).catch(error=>{identityRequest=undefined;throw error;});
}

function changed(prefix:string){
  if(typeof window==='undefined')return;
  window.dispatchEvent(new CustomEvent(GEO_DATA_CHANGED,{detail:prefix}));
  try{localStorage.setItem('geo-data-change',JSON.stringify({namespace,prefix,at:Date.now()}));}catch{}
}

export async function requestGeoUpstream<T>(path:string,init:RequestInit={},timeoutMs=90_000):Promise<T>{
  const requestEpoch=epoch;
  const value=await rawRequest<T>(path,init,timeoutMs);
  if((init.method||'GET').toUpperCase()!=='GET'){
    if(path.endsWith('/workspace') && init.method?.toUpperCase()==='PUT')return value;
    const prefix=/^\/brands\/[^/]+/.exec(path)?.[0]||'';
    epoch++;
    if(namespace)await invalidateGeoCache(namespace,prefix);
    if(path==='/settings'){identityRequest=undefined;namespace='';inFlight.clear();}
    changed(path==='/settings'?'connection':prefix);
  }else if(requestEpoch!==epoch)throw new Error('数据连接已切换，请重新加载');
  return value;
}

export async function readGeoCached<T>(path:string,onCache?:(value:T,savedAt:number)=>void):Promise<T>{
  if(!cacheableGeoPath(path))return requestGeoUpstream<T>(path);
  const requestEpoch=epoch;
  const account=await geoCacheNamespace();
  if(account){
    const cached=await loadGeoCache<T>(account,path);
    if(requestEpoch!==epoch)throw new Error('数据连接已切换，请重新加载');
    if(cached)onCache?.(cached.value,cached.savedAt);
  }
  const key=account+':'+path;
  let pending=inFlight.get(key) as Promise<T>|undefined;
  if(!pending){
    pending=rawRequest<T>(path).then(async value=>{
      if(requestEpoch!==epoch)throw new Error('数据连接已切换，请重新加载');
      if(account)await saveGeoCache(account,path,value);
      return value;
    }).finally(()=>inFlight.delete(key));
    inFlight.set(key,pending);
  }
  return pending;
}

export function useGeoRemote<T>(path:string|null,revision:number|string=0){
  const [refresh,setRefresh]=useState(0);
  const [result,setResult]=useState<{path:string;value?:T;error?:string;refreshing?:boolean;cached?:boolean;updatedAt?:number}>({path:''});
  useEffect(()=>{
    if(!path)return;
    let active=true;
    const read=()=>{
      setResult(old=>old.path===path?{...old,refreshing:true}: {path,refreshing:true});
      readGeoCached<T>(path,(value,savedAt)=>{
        if(active)setResult({path,value,cached:true,updatedAt:savedAt,refreshing:true});
      }).then(value=>{if(active)setResult({path,value,updatedAt:Date.now(),refreshing:false,cached:false});},error=>{
        if(active)setResult(old=>({...old,path,error:error instanceof Error?error.message:'读取数据失败。',refreshing:false}));
      });
    };
    read();
    const timer=cacheableGeoPath(path)?setInterval(()=>{if(!document.hidden)read();},30_000):undefined;
    return()=>{active=false;if(timer)clearInterval(timer);};
  },[path,revision,refresh]);
  useEffect(()=>{
    const reload=(event?:Event)=>{
      if(event instanceof CustomEvent && event.detail==='connection')setResult({path:''});
      setRefresh(v=>v+1);
    };
    const storage=(event:StorageEvent)=>{
      if(event.key==='geo-data-change'){
        try{
          const value=JSON.parse(event.newValue||'{}');
          if(value.namespace!==namespace){epoch++;identityRequest=undefined;namespace='';setResult({path:''});}
          reload();
        }catch{}
      }
    };
    window.addEventListener(GEO_DATA_CHANGED,reload);window.addEventListener('storage',storage);
    return()=>{window.removeEventListener(GEO_DATA_CHANGED,reload);window.removeEventListener('storage',storage);};
  },[]);
  const current=result.path===path;
  return {value:current?result.value:undefined,error:current?result.error:undefined,loading:Boolean(path)&&(!current||!result.value&&!result.error),refreshing:current&&result.refreshing,cached:current&&result.cached,updatedAt:current?result.updatedAt:undefined};
}
