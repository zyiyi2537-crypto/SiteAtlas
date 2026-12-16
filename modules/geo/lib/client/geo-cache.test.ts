import assert from 'node:assert/strict';
import test from 'node:test';
import {cacheableGeoPath,geoCacheKey,invalidateGeoCache,loadGeoCache,saveGeoCache} from './geo-cache';
import {readGeoCached,requestGeoUpstream} from './geo-upstream';

const brand='42662791-6c9c-45f3-a77d-a3d8fc46d3f2';
const path=`/brands/${brand}/data?days=15&view=visibility`;
test('browser cache isolates accounts, brands and filters; never caches operational decisions',async()=>{
  assert.equal(geoCacheKey('a',path),geoCacheKey('a',`/brands/${brand}/data?view=visibility&days=15`));
  assert.equal(cacheableGeoPath('/press/media?media_type=website&page_no=1&page_size=20'),false); // PRD G-17: press catalog postponed in SiteAtlas
  for(const p of ['/status','/settings','/rotation',`/brands/${brand}/monitoring`,`/brands/${brand}/rotation`,`/brands/${brand}/workspace`])assert.equal(cacheableGeoPath(p),false,p);
  await saveGeoCache('a',path,{count:7});
  assert.equal((await loadGeoCache<{count:number}>('a',path))?.value.count,7);
  assert.equal(await loadGeoCache('b',path),undefined);
  assert.equal(await loadGeoCache('a',path.replace('15','30')),undefined);
  await invalidateGeoCache('a',`/brands/${brand}`);assert.equal(await loadGeoCache('a',path),undefined);
});

test('warm reads arrive before network, concurrent reads deduplicate, failed updates retain successful cache',async()=>{
  const original=globalThis.fetch;let calls=0,fail=false;
  globalThis.fetch=async input=>{
    const route=String(input);
    if(route.endsWith('/status'))return Response.json({cache_namespace:'test-account'});
    if(route.includes('/data')){calls++;await new Promise(resolve=>setTimeout(resolve,10));if(fail)throw new Error('offline');return Response.json({count:calls});}
    return Response.json({ok:true});
  };
  try{
    await readGeoCached(path);
    let cached=0;
    const read1=readGeoCached<{count:number}>(path,v=>{cached=v.count;});
    const read2=readGeoCached<{count:number}>(path);
    await Promise.resolve();await Promise.resolve();
    assert.equal(cached,1);
    await Promise.all([read1,read2]);assert.equal(calls,2);
    fail=true;
    await assert.rejects(()=>readGeoCached(path),/offline/);
    assert.equal((await loadGeoCache<{count:number}>('test-account',path))?.value.count,2);
    await requestGeoUpstream(`/brands/${brand}/meta`,{method:'PUT',body:'{}'});
    assert.equal(await loadGeoCache('test-account',path),undefined);
  }finally{globalThis.fetch=original;}
});

const firstTag = 'W/"geo-' + 'a'.repeat(64) + '"';
const secondTag = 'W/"geo-' + 'b'.repeat(64) + '"';
const account = 'test-account';
const status = () => Response.json({cache_namespace:account});

test('cached body paints before conditional GET; 304 does not replace it; 200 updates body and validator together',async t=>{
  await invalidateGeoCache(account);
  const events:string[]=[];
  let tag=firstTag;
  t.mock.method(globalThis,'fetch',async (input:string,init:RequestInit)=>{
    if(input.endsWith('/status'))return status();
    const validator=new Headers(init.headers).get('if-none-match');
    events.push(validator || 'cold');
    await new Promise(resolve=>setTimeout(resolve,5));
    if(validator===tag)return new Response(null,{status:304,headers:{ETag:tag}});
    return Response.json({count:tag===firstTag?7:8},{headers:{ETag:tag}});
  });
  const first=await readGeoCached<{count:number}>(path);
  const saved=await loadGeoCache(account,path);
  const reordered='/brands/'+brand+'/data?view=visibility&days=15';
  const [one,two]=await Promise.all([
    readGeoCached<{count:number}>(path,value=>events.push('paint:'+value.count)),
    readGeoCached(reordered),
  ]);
  assert.deepEqual(events,['cold','paint:7',firstTag]);
  assert.equal(one,first);
  assert.equal(two,first);
  assert.equal(await loadGeoCache(account,path),saved);
  tag=secondTag;
  const fresh=await readGeoCached<{count:number}>(path,value=>events.push('paint:'+value.count));
  assert.equal(fresh.count,8);
  assert.deepEqual(events.slice(-2),['paint:7',firstTag]);
  assert.equal((await loadGeoCache(account,path))?.etag,secondTag);
  assert.equal(await readGeoCached(path),fresh);
  assert.equal(events.at(-1),secondTag);
});

test('empty sync advances the clock without a new body and access revocation clears the old response',async t=>{
  const now='2026-12-10T04:05:06Z';
  await saveGeoCache(account,path,{synced_at:null,sync:{state:'ready'},count:7},firstTag);
  const savedAt=(await loadGeoCache(account,path))?.savedAt;
  let allowed=true;
  t.mock.method(globalThis,'fetch',async (input:string)=>{
    if(input.endsWith('/status'))return status();
    return allowed ? new Response(null,{status:304,headers:{ETag:firstTag,'X-Geo-Synced-At':now}})
      : Response.json({detail:'无权访问'},{status:403});
  });
  const value=await readGeoCached(path);
  assert.deepEqual(value,{count:7,synced_at:now,sync:{state:'ready',synced_at:now}});
  assert.equal((await loadGeoCache(account,path))?.savedAt,savedAt);
  allowed=false;
  await assert.rejects(()=>readGeoCached(path,v=>assert.equal(v,value)),/无权访问/);
  assert.equal(await loadGeoCache(account,path),undefined);
});

test('missing body, legacy entry, unusable 304, malformed JSON and oversized replacement fail safely',async t=>{
  const url='/brands/'+brand+'/meta';
  await saveGeoCache(account,url,{legacy:true});
  const headers:(string|null)[]=[];
  t.mock.method(globalThis,'fetch',async (input:string,init:RequestInit)=>{
    if(input.endsWith('/status'))return status();
    headers.push(new Headers(init.headers).get('if-none-match'));
    if(headers.length===1 || headers.length===4)return new Response(null,{status:304,headers:{ETag:firstTag}});
    if(headers.length===3)return new Response('invalid json');
    return Response.json({n:1},{headers:{ETag:firstTag}});
  });
  assert.deepEqual(await readGeoCached(url),{n:1});
  assert.deepEqual(headers,[null,null]);
  await assert.rejects(()=>readGeoCached(url));
  assert.equal((await loadGeoCache(account,url))?.etag,firstTag);
  await saveGeoCache(account,url,'x'.repeat(2*1024*1024),secondTag);
  assert.equal(await loadGeoCache(account,url),undefined);
  assert.deepEqual(await readGeoCached(url),{n:1});
  assert.deepEqual(headers,[null,null,firstTag,null,null]);
});

test('an in-flight read started before a mutation cannot repopulate the invalidated cache or displace its successor',async t=>{
  const url='/brands/'+brand+'/sources';
  const resolvers:Array<(r:Response)=>void>=[];
  t.mock.method(globalThis,'fetch',async (input:string,init:RequestInit)=>{
    if(input.endsWith('/status'))return status();
    if(init.method==='POST')return Response.json({ok:true});
    return new Promise<Response>(resolve=>resolvers.push(resolve));
  });
  const old=readGeoCached(url);
  await new Promise(resolve=>setImmediate(resolve));
  await requestGeoUpstream(url,{method:'POST',body:'{}'});
  const newer=readGeoCached(url);
  await new Promise(resolve=>setImmediate(resolve));
  resolvers[0](Response.json({old:true},{headers:{ETag:firstTag}}));
  await assert.rejects(()=>old,/切换/);
  assert.equal(await loadGeoCache(account,url),undefined);
  const same=readGeoCached(url);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(resolvers.length,2);
  resolvers[1](Response.json({old:false},{headers:{ETag:secondTag}}));
  assert.equal(await newer,await same);
  assert.equal((await loadGeoCache(account,url))?.etag,secondTag);
});

test('operational reads bypass validators; an account change never files the new response under the previous account',async t=>{
  const next='next-account';
  let switched=false;
  t.mock.method(globalThis,'fetch',async (input:string,init:RequestInit)=>{
    if(input.endsWith('/status'))return Response.json({cache_namespace:switched?next:account});
    if(input.endsWith('/monitoring')){
      assert.equal(new Headers(init.headers).has('if-none-match'),false);
      return Response.json({enabled:true});
    }
    switched=true;
    return Response.json({brand:'new'},{headers:{ETag:secondTag,'X-Geo-Cache-Namespace':next}});
  });
  const control='/brands/'+brand+'/monitoring';
  assert.deepEqual(await readGeoCached(control),{enabled:true});
  assert.equal(await loadGeoCache(account,control),undefined);
  await saveGeoCache(account,path,{brand:'old'},firstTag);
  await assert.rejects(()=>readGeoCached(path),/切换/);
  assert.equal(await loadGeoCache(account,path),undefined);
  assert.deepEqual(await readGeoCached(path,()=>assert.fail('painted previous account')),{brand:'new'});
  assert.equal((await loadGeoCache(next,path))?.etag,secondTag);
});
