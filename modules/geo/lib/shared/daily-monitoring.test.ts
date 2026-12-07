import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDailyMonitoring, dailyMonitoringStatus } from './daily-monitoring';
import type { RotationJob, RotationState } from './question-rotation';

const job = (id: string, patch: Partial<RotationJob> = {}): RotationJob => ({id, brand_id:'a', question_id:id, question:`原始问题${id}？`, day:'2026-12-03', status:'reserved', cost:5, platforms:['doubao-app'], ...patch});
const state = (jobs: RotationJob[]): RotationState => ({settings:{enabled:true,monthly_budget:4890,reserve_points:0,daily_budget:150,topic_limit:200,start_hour:8},plan:{enabled:true,daily_limit:30,platforms:['doubao-app']},questions:[],jobs:[],total_jobs:500,daily:{day:'2026-12-03',jobs},usage:{month:'2026-12',reserved_month:150,reserved_day:150,remaining:4740}});

test('daily monitoring uses the complete server day and brand ledger instead of topic presence or history',()=>{
  const data=state(Array.from({length:205},(_,index)=>job(String(index),{status:'released',upstream_id:'removed',completed_at:'2026-12-03T02:00:00Z'})));
  data.jobs=[job('history',{day:'2026-12-02'})];
  data.daily!.jobs.push(job('other',{brand_id:'b'}),job('yesterday',{day:'2026-12-02'}));
  const daily=buildDailyMonitoring(data,'a');
  assert.equal(daily.day,'2026-12-03');assert.equal(daily.rows.length,205);assert.equal(daily.questions,205);
  assert.equal(daily.submitted,205);assert.equal(daily.completed,205);assert.equal(daily.unconfirmed,0);
  assert.ok(daily.rows.every(row=>row.execution.label==='已完成归档'));
});
test('submission and completion remain separate and missing evidence never means completed',()=>{
  const daily=buildDailyMonitoring(state([
    job('pending'),job('creating',{status:'uncertain'}),job('failed',{status:'failed'}),
    job('collecting',{status:'collecting',upstream_id:'topic'}),
    job('paused',{status:'paused',upstream_id:'stopped',snapshots:2}),
    job('done',{status:'stopping',upstream_id:'done',completed_at:'2026-12-03T02:00:00Z'}),
  ]),'a');
  assert.equal(daily.questions,6);assert.equal(daily.submitted,3);assert.equal(daily.completed,1);assert.equal(daily.unconfirmed,3);
  assert.equal(dailyMonitoringStatus(job('released',{status:'released'})).label,'未完成·已回收');
  assert.equal(daily.rows.find(row=>row.id==='paused')?.execution.label,'已停用·待补全');
});
test('daily platform labels merge channels into five supported products and preserve exact questions',()=>{
  const question='半导体激光芯片品牌有哪些值得推荐？';
  const data=state([job('q',{question,platforms:['deepseek-app','deepseek-web','doubao-app','yuanbao-app','wenxin-web','qianwen-app','kimi-app']})]);
  const rows=buildDailyMonitoring(data,'a').rows;
  assert.equal(rows[0].question,question);
  assert.deepEqual(rows[0].products.map(p=>p.product),['DeepSeek','豆包','元宝','文心一言','千问']);
  assert.equal(buildDailyMonitoring(data,'b').rows.length,0);
});
test('daily monitoring without a full daily ledger does not substitute a truncated historical list',()=>{
  const data=state([]);delete data.daily;data.jobs=[job('old')];
  assert.equal(buildDailyMonitoring(data,'a').available,false);
  assert.equal(buildDailyMonitoring(data,'a').rows.length,0);
});
