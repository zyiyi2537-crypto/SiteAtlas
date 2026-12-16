import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import {handleGeoMonitorRequest,resolveGeoMonitorRoute} from '../lib/server/geo-monitor.ts';
import {unicornSchemas} from '../lib/server/unicorn-routes.ts';
const A='10000000-0000-4000-8000-000000000001',R='10000000-0000-4000-8000-000000000009';
const parts=['upstream','brands',A,'reports',R,'image'];
const pdfParts=[...parts.slice(0,-1),'pdf'];
const env={NODE_ENV:'development',GEO_MONITOR_JWT_SECRET:'test',GEO_MONITOR_ADMIN_TOKEN:'internal-render-token'};
const original=globalThis.fetch;afterEach(()=>{globalThis.fetch=original;});
const req=(route=parts)=>new Request('http://localhost:3000/api/geo-monitor/'+route.join('/'),{headers:{host:'localhost:3000'}});
test('reports enforce snapshot one day and trend at least fifteen days',()=>{
  for(const days of [1,7,14])assert.equal(unicornSchemas.report.safeParse({title:'趋势',days,report_type:'trend'}).success,false);
  for(const days of [15,30,180])assert.equal(unicornSchemas.report.safeParse({title:'趋势',days,report_type:'trend'}).success,true);
  assert.equal(unicornSchemas.report.safeParse({title:'快照',days:1,report_type:'snapshot'}).success,true);
  assert.equal(unicornSchemas.report.safeParse({title:'快照',days:15,report_type:'snapshot'}).success,false);
});
test('export endpoints are scoped to report UUID and accept no render parameters',()=>{
  for (const [route, format] of [[parts,'png'],[pdfParts,'pdf']]) {
    const url=new URL(req(route).url);
    assert.equal(resolveGeoMonitorRoute('GET',route,url).reportFormat,format);
    for(const invalid of [[...route,'extra'],[...route.slice(0,4),'bad',route.at(-1)]])assert.throws(()=>resolveGeoMonitorRoute('GET',invalid,url));
    assert.throws(()=>resolveGeoMonitorRoute('GET',route,new URL('?url=http://example.com',url)));
    assert.throws(()=>resolveGeoMonitorRoute('POST',route,url));
  }
});
test('foreign or missing report never reaches PDF renderer',async()=>{
  let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({data:{id:R,brand:{id:'other'}}});};
  assert.equal((await handleGeoMonitorRequest(req(pdfParts),pdfParts,env)).status,502);assert.equal(calls,1);
  calls=0;globalThis.fetch=async()=>{calls++;return Response.json({detail:'报告不存在'},{status:404});};
  assert.equal((await handleGeoMonitorRequest(req(pdfParts),pdfParts,env)).status,404);assert.equal(calls,1);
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
const pdfFixture = {
  id:R, title:'报告', days:1, created_at:'2026-12-01', report_type:'snapshot',
  period:{from:'2026-12-01',to:'2026-12-01'}, brand:{id:A,name:'测试品牌'},
  bundle:{}, replay:{date:'2026-12-01',topics:[]}, sources:[], methodology:'已有数据',
};
test('PDF export sends the saved report HTML to the internal renderer and returns a PDF download',async()=>{
  const calls=[];
  const content='%PDF-1.4\n%%EOF\n';
  globalThis.fetch=async(url,init)=>{
    calls.push(String(url));
    if(calls.length===1) return Response.json({data:pdfFixture});
    assert.equal(init.method,'POST');
    assert.equal(init.headers.Authorization,'Bearer internal-render-token');
    const payload=JSON.parse(init.body);
    assert.deepEqual(Object.keys(payload),['html']);
    assert.match(payload.html, /@media print/);
    assert.match(payload.html, /测试品牌/);
    return new Response(content,{headers:{'Content-Type':'application/pdf'}});
  };
  const result=await handleGeoMonitorRequest(req(pdfParts),pdfParts,env);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('Content-Type'),'application/pdf');
  assert.match(decodeURIComponent(result.headers.get('Content-Disposition')),/GEO体检报告-测试品牌-快照型-2026-12-01\.pdf$/);
  assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.equal(await result.text(),content);
  assert.deepEqual(calls.map(url=>new URL(url).pathname),['/api/upstream/brands/'+A+'/reports/'+R,'/internal/reports/pdf']);
});
test('PDF export rejects invalid renderer bytes and media type',async()=>{
  for (const [body,contentType] of [['<html>error</html>','application/pdf'],['%PDF-1.4','text/html']]) {
    globalThis.fetch=async url=>String(url).endsWith('/internal/reports/pdf')
      ? new Response(body,{headers:{'Content-Type':contentType}})
      : Response.json({data:pdfFixture});
    assert.equal((await handleGeoMonitorRequest(req(pdfParts),pdfParts,env)).status,502);
  }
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
