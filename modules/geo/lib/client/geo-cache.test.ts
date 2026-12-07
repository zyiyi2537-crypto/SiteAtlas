import assert from 'node:assert/strict';
import test from 'node:test';
import {cacheableGeoPath,geoCacheKey,invalidateGeoCache,loadGeoCache,saveGeoCache} from './geo-cache';
import {readGeoCached,requestGeoUpstream} from './geo-upstream';

const brand='42662791-6c9c-45f3-a77d-a3d8fc46d3f2';
const path=`/brands/${brand}/data?days=15&view=visibility`;
test('browser cache isolates accounts, brands and filters; never caches operational decisions',async()=>{
  assert.equal(geoCacheKey('a',path),geoCacheKey('a',`/brands/${brand}/data?view=visibility&days=15`));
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
