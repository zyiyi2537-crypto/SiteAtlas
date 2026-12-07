import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReportModel, canonicalEntityName, compareObservations, MIN_SENTIMENT_SCORE_SAMPLES, observationStats, type FrozenReport, type ReportObservation } from './report-model';
import { renderUnicornReport } from './unicorn-report';
const row=(id:string,yes:boolean|undefined,p='doubao-app'):ReportObservation=>({date:'2026-12-01',question_id:id,question:id,platform:p,snapshot_id:id,raw_response:'原始回答',...(yes===undefined?{}:{mentioned_brands:yes?[{entity_name:'本品牌',is_our_brand:true,rank_position:2}]:[]})});
export const fixture:FrozenReport={id:'10000000-0000-4000-8000-000000000009',title:'测试报告',created_at:'2026-12-01T04:00:00Z',days:30,report_type:'trend',period:{from:'2026-11-02',to:'2026-12-01'},brand:{id:'10000000-0000-4000-8000-000000000001',name:'测试品牌',is_active:true},bundle:{},sources:[],replay:{brand_id:'b',date:'2026-12-01',status:'archived',topics:[]},methodology:'仅比较同题同平台',observations:[row('q1',true),row('q2',false),row('q3',undefined)],questions:[{id:'q1',question:'q1'},{id:'q2',question:'q2'},{id:'q3',question:'q3'},{id:'q4',question:'q4'}],intervals:[{from:'2026-11-02',to:'2026-11-16'},{from:'2026-11-17',to:'2026-12-01'}]};
test('missing judgement differs from a measured negative; missing rank never becomes zero',()=>{
  const stats=observationStats([row('q1',true),row('q2',false),row('q3',undefined)]);
  assert.equal(stats.count,3);assert.equal(stats.classified,2);assert.equal(stats.mention,50);assert.equal(stats.top3,50);assert.equal(stats.first,0);
  const noRank=row('q4',true);delete noRank.mentioned_brands![0].rank_position;
  assert.equal(observationStats([noRank]).top3,null);
});
test('rotation comparison matches stable question/platform and weights pairs equally',()=>{
  const result=compareObservations([row('q1',true),row('q1',true),row('q2',false),row('other',true)],[row('q1',false),row('q2',true),row('other',false,'doubao-web')]);
  assert.equal(result.pairs,2);assert.equal(result.current,50);assert.equal(result.previous,50);assert.equal(result.delta,0);
  assert.equal(compareObservations([row('q1',true)],[row('q2',true)]).delta,null);
});
test('coverage excludes unobserved questions, unsupported platforms and out-of-period rows',()=>{
  const model=buildReportModel({...fixture,observations:[...fixture.observations!,row('q4',true,'kimi-app'),{...row('q4',true),date:'2026-10-01'}]});
  assert.equal(model.score.mention,50);assert.equal(model.coverage,75);assert.equal(model.score.count,3);assert.equal(model.questions.length,3);
});
test('reports merge app and web evidence into exactly five product platforms',()=>{
  const observations=[
    {...row('ds-app',true,'deepseek-app'),citations:[{source_url:'https://example.com/source',source_title:'自有来源'}]},
    {...row('ds-web',false,'deepseek-web'),citations:[{source_url:'https://example.com/source',source_title:'自有来源'}]},
    row('doubao-app',true,'doubao-app'),row('doubao-web',undefined,'doubao-web'),
    row('yuanbao-app',false,'yuanbao-app'),row('wenxin-web',undefined,'wenxin-web'),
  ];
  const report={...fixture,observations,bundle:{sentiment:{by_platform:[
    {platform:'deepseek-app',positive:2,neutral:1,negative:0,total:3},
    {platform:'deepseek-web',positive:1,neutral:0,negative:1,total:2},
    {platform:'other-platform',positive:9,neutral:0,negative:0,total:9},
  ]}}};
  const model=buildReportModel(report);
  assert.deepEqual(model.platforms.map(p=>p.id),['deepseek','doubao','yuanbao','wenxin','qianwen']);
  assert.equal(model.platforms[0].count,2);
  assert.equal(model.platforms[0].mention,50);
  assert.equal(model.platforms[1].count,2);
  assert.equal(model.platforms[1].mention,100);
  assert.deepEqual(model.sentimentPlatforms,[{platform:'deepseek',positive:3,neutral:1,negative:1,total:5}]);
  const html=renderUnicornReport(report);
  const overview=html.match(/<h3>平台表现总览<\/h3>(.*?)<\/article>/)?.[1];
  assert.ok(overview);
  assert.equal((overview.match(/<tr>/g)||[]).length-1,5);
  assert.match(overview,/<th>AI 平台<\/th>/);
  assert.match(overview,/<td>DeepSeek<\/td><td>2<\/td><td>50\.0%<\/td>/);
  const matrixHeader=html.match(/<table class="matrix"><thead><tr>(.*?)<\/tr>/)?.[1];
  assert.ok(matrixHeader);
  assert.equal((matrixHeader.match(/<th>/g)||[]).length,6);
  assert.ok(html.includes('<td>DeepSeek</td><td>5</td><td>60.0%</td>'));
  assert.ok(html.includes('DeepSeek</td>'));
  assert.ok(!html.includes('APP'));
  assert.ok(!html.includes('网页'));
  assert.ok(!html.includes('other-platform'));
  assert.ok(!html.includes('DeepSeek、DeepSeek'));
});
test('competitor aliases merge per response and owned citations sort before higher-count public sources',()=>{
  const observations=[
    {...row('q1',true),mentioned_brands:[
      {entity_name:'测试品牌有限公司',is_our_brand:true,rank_position:2},
      {entity_name:'长光华芯',is_our_brand:false},
      {entity_name:'苏州长光华芯',is_our_brand:false},
      {entity_name:'Broadcom',is_our_brand:false},
      {entity_name:'博通',is_our_brand:false},
    ],citations:[
      {source_url:'https://owned.example/article?utm_source=test',source_title:'自有文章'},
      {source_url:'https://public.example/story',source_title:'公共文章'},
    ]},
    {...row('q2',true),mentioned_brands:[
      {entity_name:'测试品牌',is_our_brand:true,rank_position:1},
      {entity_name:'长光华芯科技',is_our_brand:false},
      {entity_name:'博通 Broadcom',is_our_brand:false},
    ],citations:[{source_url:'https://public.example/story',source_title:'公共文章'}]},
  ];
  const report={...fixture,brand:{...fixture.brand,name:'测试品牌'},observations,
    sources:[{id:'owned-1',title:'自有文章',url:'https://owned.example/article'}]};
  const model=buildReportModel(report);
  assert.equal(canonicalEntityName('博通 Broadcom'),'博通');
  assert.equal(model.competition.find(c=>c.entity_name==='长光华芯')?.mention_count,2);
  assert.equal(model.competition.find(c=>c.entity_name==='博通')?.mention_count,2);
  assert.equal(model.competition.find(c=>c.entity_name==='测试品牌')?.mention_count,2);
  assert.equal(model.allMentions,6);
  assert.equal(model.citations[0].url,'https://owned.example/article');
  assert.equal(model.citations[0].owned,true);
  assert.equal(model.citations[1].count,2);
  assert.equal(model.qualified,1);
});
test('unknown citation ownership is not presented as public and low sentiment samples do not produce a health score',()=>{
  const report={...fixture,observations:[{...row('q1',true),citations:[{source_url:'https://source.example/article',source_title:'来源'}]}],
    bundle:{sentiment:{total:{positive:1,neutral:0,negative:0,total:1},health_score:100,recent_mentions:[{platform:'doubao-app',topic_keyword:'问题',sentiment:'positive',context_snippet:'AI回答节选',snapshot_date:'2026-12-01'}]}}};
  const model=buildReportModel(report);
  assert.equal(model.citations[0].ownershipKnown,false);
  const html=renderUnicornReport(report);
  assert.ok(html.includes(`少于 ${MIN_SENTIMENT_SCORE_SAMPLES} 条不计算健康分`));
  assert.ok(html.includes('归属待核验'));
  assert.ok(html.includes('采集回答情绪判定依据'));
  assert.ok(!html.includes('真实评价节选'));
  assert.ok(!html.includes('排名分'));
});
test('competitor SOV stays absolute while its bar compares against the largest visible row',()=>{
  const observations=[
    {...row('q1',true),mentioned_brands:[
      {entity_name:'测试品牌',is_our_brand:true,rank_position:1},
      {entity_name:'竞品甲',is_our_brand:false},
      {entity_name:'竞品乙',is_our_brand:false},
    ]},
    {...row('q2',true),mentioned_brands:[
      {entity_name:'测试品牌',is_our_brand:true,rank_position:2},
      {entity_name:'竞品甲',is_our_brand:false},
    ]},
  ];
  const html=renderUnicornReport({...fixture,brand:{...fixture.brand,name:'测试品牌'},observations});
  const competition=html.match(/<table class="competition">.*?<tbody>(.*?)<\/tbody>/)?.[1];
  assert.ok(competition);
  assert.match(competition,/<b>竞品甲<\/b><\/td><td>2<\/td><td>40\.0%<\/td><td><div class="bar"><i style="width:100%/);
  assert.match(competition,/<b>竞品乙<\/b><\/td><td>1<\/td><td>20\.0%<\/td><td><div class="bar"><i style="width:50%/);
  assert.ok(html.includes('条形按本榜最高 SOV 归一化'));
});
test('long image HTML contains evidence sections, interval comparison, escaped text and no daily changes',()=>{
  const html=renderUnicornReport({...fixture,title:'<script>alert(1)</script>',brand:{...fixture.brand,name:'<img src=x onerror=alert(1)>'}});
  assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('&lt;img'));
  for(const section of ['核心数据','区间趋势与同题对比','品牌排名数据','AI回答情绪','竞品格局与引用信源','下一步行动','暂无可比样本'])assert.ok(html.includes(section));
  assert.ok(!html.includes('<script>'));assert.ok(!html.includes('独角兽'));assert.ok(!html.includes('每日涨跌</th>'));
  assert.ok(!html.includes('NaN'));assert.ok(!html.includes('undefined'));
});
test('snapshot reports omit the snapshot and coverage blocks and keep section numbers consecutive',()=>{
  const html=renderUnicornReport({...fixture,report_type:'snapshot',days:1,period:{from:'2026-12-01',to:'2026-12-01'}});
  for(const removed of ['当日检测快照','数据覆盖与报告口径','实际有归档的日期','本日未抽到的问题和未完成的平台','<label>数据日期</label>'])assert.ok(!html.includes(removed),removed);
  assert.deepEqual([...html.matchAll(/<span class="section-icon">(\d+)<\/span>/g)].map(m=>m[1]),['01','02','03','04','05']);
  assert.match(html,/<span class="section-icon">02<\/span>品牌排名数据/);
  const trend=renderUnicornReport(fixture);
  assert.ok(trend.includes('区间趋势与同题对比'));
  assert.ok(!trend.includes('数据覆盖与报告口径'));
  assert.deepEqual([...trend.matchAll(/<span class="section-icon">(\d+)<\/span>/g)].map(m=>m[1]),['01','02','03','04','05','06']);
});
test('brand ranking cells show plain mention symbols and actual best ranks without percentages or counts',()=>{
  const noRank=row('q1',true,'wenxin-app');delete noRank.mentioned_brands![0].rank_position;
  const observations=[
    {...row('q1',true,'deepseek-app'),mentioned_brands:[{entity_name:'本品牌',is_our_brand:true,rank_position:4}]},
    row('q1',true,'deepseek-web'),row('q1',false,'deepseek-web'),
    row('q1',false,'doubao-app'),row('q1',undefined,'yuanbao-app'),noRank,
  ];
  const html=renderUnicornReport({...fixture,observations});
  const matrix=html.match(/<table class="matrix">.*?<tbody>(.*?)<\/tbody>/)?.[1];
  assert.ok(matrix);
  const cells=[...matrix.matchAll(/<td>(.*?)<\/td>/g)].map(m=>m[1]).slice(1);
  assert.deepEqual(cells,[
    '<span class="mention-mark" aria-label="已提及">√</span><small>最佳第 2 位</small>',
    '<span class="mention-mark" aria-label="未提及">×</span>',
    '<span class="muted">待判定</span>',
    '<span class="mention-mark" aria-label="已提及">√</span>',
    '<span class="dash">—</span>',
  ]);
  for(const cell of cells)assert.doesNotMatch(cell,/%|次|pill|class="(?:green|red)"/);
  assert.ok(!html.includes('绿色：已提及'));
});
test('legacy reports keep full-period aggregates instead of treating the end-date replay as the whole period',()=>{
  const legacy:FrozenReport={...fixture,observations:undefined,bundle:{trend:[{date:'2026-12-01',platform:'doubao-app',snapshot_count:20,mention_rate_pct:40,first_place_rate_pct:10,top3_rate_pct:25,avg_rank_score:35}],citations:[{source_url:'https://example.com/article',cite_count:20}],competitors:[{entity_name:'本品牌',is_our_brand:true,mention_count:8}],competitor_summary:{total_competitors:1,total_mentions:40}},replay:{...fixture.replay,topics:[{topic_id:'end-only',topic_keyword:'截止日问题',monitoring_platforms:['doubao-app'],status:'completed',snapshots:[row('q',true)]}]}};
  const model=buildReportModel(legacy);assert.equal(model.useArchive,false);assert.equal(model.score.count,20);assert.equal(model.score.mention,40);assert.equal(model.citations[0].count,20);assert.equal(model.sov,20);
});
