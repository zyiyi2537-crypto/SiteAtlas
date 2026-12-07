import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import {handleGeoMonitorRequest,resolveGeoMonitorRoute} from '../lib/server/geo-monitor.ts';
import {unicornSchemas} from '../lib/server/unicorn-routes.ts';
const A='10000000-0000-4000-8000-000000000001',R='10000000-0000-4000-8000-000000000009';
const parts=['upstream','brands',A,'reports',R,'image'];
const env={NODE_ENV:'development',GEO_MONITOR_JWT_SECRET:'test',GEO_MONITOR_ADMIN_TOKEN:'internal-render-token'};
const original=globalThis.fetch;afterEach(()=>{globalThis.fetch=original;});
const req=()=>new Request('http://localhost:3000/api/geo-monitor/'+parts.join('/'),{headers:{host:'localhost:3000'}});
test('reports enforce snapshot one day and trend at least fifteen days',()=>{
  for(const days of [1,7,14])assert.equal(unicornSchemas.report.safeParse({title:'趋势',days,report_type:'trend'}).success,false);
  for(const days of [15,30,180])assert.equal(unicornSchemas.report.safeParse({title:'趋势',days,report_type:'trend'}).success,true);
  assert.equal(unicornSchemas.report.safeParse({title:'快照',days:1,report_type:'snapshot'}).success,true);
  assert.equal(unicornSchemas.report.safeParse({title:'快照',days:15,report_type:'snapshot'}).success,false);
});
test('image endpoint is scoped to report UUID and cannot proxy arbitrary HTML or URLs',()=>{
  assert.ok(resolveGeoMonitorRoute('GET',parts,new URL(req().url)).reportImage);
  for(const p of [[...parts,'extra'],[...parts.slice(0,4),'bad','image']])assert.throws(()=>resolveGeoMonitorRoute('GET',p,new URL(req().url)));
  assert.throws(()=>resolveGeoMonitorRoute('GET',parts,new URL(req().url+'?url=http://evil')));
  assert.throws(()=>resolveGeoMonitorRoute('POST',parts,new URL(req().url)));
});
test('foreign or missing report never reaches renderer',async()=>{
  let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({data:{id:R,brand:{id:'other'}}});};
  assert.equal((await handleGeoMonitorRequest(req(),parts,env)).status,502);assert.equal(calls,1);
  calls=0;globalThis.fetch=async()=>{calls++;return Response.json({detail:'报告不存在'},{status:404});};
  assert.equal((await handleGeoMonitorRequest(req(),parts,env)).status,404);assert.equal(calls,1);
});
test('PNG bridge validates bytes and keeps renderer credentials on the server',async()=>{
  const frozen={id:R,title:'报告',days:1,created_at:'2026-12-01',report_type:'snapshot',period:{from:'2026-12-01',to:'2026-12-01'},brand:{id:A,name:'测试品牌'},bundle:{},replay:{date:'2026-12-01',topics:[]},sources:[],methodology:'已有数据'};
  let calls=0;globalThis.fetch=async(url,init)=>{
    calls++;if(calls===1){assert.ok(String(url).endsWith(`/brands/${A}/reports/${R}`));return Response.json({data:frozen});}
    assert.ok(String(url).endsWith('/internal/reports/png'));assert.equal(init.method,'POST');assert.equal(init.headers.Authorization,'Bearer internal-render-token');
    assert.ok(JSON.parse(init.body).html.includes('测试品牌'));
    return new Response(new Uint8Array([137,80,78,71,13,10,26,10,1]),{headers:{'Content-Type':'image/png'}});
  };
  const response=await handleGeoMonitorRequest(req(),parts,env);assert.equal(response.status,200);assert.equal(response.headers.get('Content-Type'),'image/png');assert.ok(response.headers.get('Content-Disposition').includes('.png'));assert.equal((await response.arrayBuffer()).byteLength,9);
  assert.equal(calls,2);
});
test('report preview returns the same escaped static HTML using only the owned frozen report',async()=>{
  const previewParts=[...parts.slice(0,-1),'preview'];
  const request=new Request('http://localhost:3000/api/geo-monitor/'+previewParts.join('/'),{headers:{host:'localhost:3000'}});
  let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({data:{id:R,title:'<script>untrusted</script>',days:1,report_type:'snapshot',created_at:'2026-12-01',brand:{id:A,name:'品牌'},bundle:{},sources:[],replay:{date:'2026-12-01',topics:[]},methodology:'已归档'}});};
  const response=await handleGeoMonitorRequest(request,previewParts,env);
  assert.equal(response.status,200);assert.equal(response.headers.get('Content-Type'),'text/html; charset=utf-8');
  assert.ok(response.headers.get('Content-Security-Policy').includes("default-src 'none'"));assert.ok(!response.headers.get('Content-Security-Policy').includes('allow-scripts'));
  assert.equal(response.headers.get('X-Frame-Options'),'SAMEORIGIN');assert.equal(calls,1);
  const html=await response.text();assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
  globalThis.fetch=async()=>Response.json({data:{id:R,brand:{id:'other'}}});
  assert.equal((await handleGeoMonitorRequest(request,previewParts,env)).status,502);
  globalThis.fetch=async()=>Response.json({detail:'报告不存在'},{status:404});
  assert.equal((await handleGeoMonitorRequest(request,previewParts,env)).status,404);
  assert.throws(()=>resolveGeoMonitorRoute('GET',previewParts,new URL(request.url+'?html=arbitrary')));
  assert.throws(()=>resolveGeoMonitorRoute('POST',previewParts,new URL(request.url)));
});
