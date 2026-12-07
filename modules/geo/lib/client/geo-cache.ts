"use client";

import { createStore, get, set, del, entries } from 'idb-keyval';

export type CachedGeoValue<T> = {value:T; savedAt:number};
type Entry = CachedGeoValue<unknown> & {bytes:number};
const AGE=7*86400_000, LIMIT=12*1024*1024;
const memory=new Map<string,Entry>();
let disk:ReturnType<typeof createStore>|undefined;
function database(){return disk??=createStore('geo-response-cache-v1','responses');}

export function cacheableGeoPath(path:string){
  return /^\/(brands|platforms|workspaces)$/.test(path) || /^\/brands\/[0-9a-f-]+\/(data|topics|sources|meta|reports|replays|owned-domains|sentiment-mentions)(?:\?|$)/i.test(path);
}
export function geoCacheKey(namespace:string,path:string){
  const url=new URL(path,'http://geo.local');url.searchParams.sort();
  return namespace+':'+url.pathname+url.search;
}
export async function loadGeoCache<T>(namespace:string,path:string):Promise<CachedGeoValue<T>|undefined>{
  const key=geoCacheKey(namespace,path);
  let row=memory.get(key);
  if(!row){try{row=await get<Entry>(key,database());}catch{/* Private browsing may disable IDB. */}}
  if(!row || Date.now()-row.savedAt>AGE)return;
  memory.set(key,row);return row as CachedGeoValue<T>;
}
export async function saveGeoCache(namespace:string,path:string,value:unknown){
  const key=geoCacheKey(namespace,path),bytes=new Blob([JSON.stringify(value)]).size;
  if(bytes>2*1024*1024)return;
  const row={value,savedAt:Date.now(),bytes};memory.set(key,row);
  let memoryBytes=[...memory.values()].reduce((sum,item)=>sum+item.bytes,0);
  while(memory.size>80 || memoryBytes>LIMIT){const oldest=memory.keys().next().value!;memoryBytes-=memory.get(oldest)!.bytes;memory.delete(oldest);}
  try{
    await set(key,row,database());
    const rows=(await entries<string,Entry>(database())).sort((a,b)=>b[1].savedAt-a[1].savedAt);
    let used=0;
    for(let i=0;i<rows.length;i++){
      const [id,data]=rows[i];used+=data.bytes;
      if(i>=80 || used>LIMIT || Date.now()-data.savedAt>AGE){await del(id,database());memory.delete(id);}
    }
  }catch{/* Network success remains usable if disk caching is unavailable. */}
}
export async function invalidateGeoCache(namespace:string,prefix=''){
  const match=(key:string)=>key.startsWith(namespace+':'+prefix);
  for(const key of memory.keys())if(match(key))memory.delete(key);
  try{for(const [key] of await entries<string,Entry>(database()))if(match(key))await del(key,database());}catch{}
}
