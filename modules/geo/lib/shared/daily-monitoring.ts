import { DATA_DASHBOARD_PRODUCTS, dashboardProduct } from './data-dashboard';
import type { RotationJob, RotationState } from './question-rotation';
import { shanghaiToday } from './unicorn';

export function rotationProgress(job: RotationJob, now = Date.now()) {
  const collected = job.completed_at ? job.platforms.length : job.collected_platforms?.length ?? job.snapshots ?? 0;
  const collection = job.completed_at ? '回答已收齐' : job.upstream_id ? `已采集 ${collected}/${job.platforms.length}`
    : ({reserved:'待提交',creating:'提交待确认',uncertain:'提交待确认',failed:'提交失败',cancelled:'未提交'} as Record<string,string>)[job.status] || '待核对';
  const evidence = [];
  if (job.completed_at && !job.rank_archived_at) evidence.push('排名待补全');
  if (job.pending_mentions) evidence.push('提及待判定');
  if (job.pending_citations) evidence.push('引用待补全');
  if (job.sentiment_archive_status === 'partial') evidence.push('口碑部分归档');
  else if (job.sentiment_archive_status === 'unavailable') evidence.push('缺口碑标注');
  else if (job.sentiment_archive_status === 'waiting' || (job.completed_at && !job.sentiment_archived_at)) evidence.push('口碑待补全');
  if (job.video_archive_status === 'retrying') evidence.push('录屏重试中');
  if (job.video_archive_status === 'partial') evidence.push('部分录屏未保存');
  const released = job.status === 'released';
  const releaseTime = Date.parse(job.release_at || '');
  const slot = released ? !Number.isFinite(releaseTime) ? '已回收 · 释放时间未知' : releaseTime > now ? '名额冷却中' : '冷却已结束'
    : ['deleting','delete_uncertain'].includes(job.status) ? '回收待确认'
    : job.stopped_at ? '已停用 · 仍占用' : job.status === 'stopping' ? '停用待确认'
    : job.upstream_id ? '占用中' : job.status === 'reserved' ? '已预留'
    : ['creating','uncertain'].includes(job.status) ? '创建待确认' : '未占用';
  return {collection, slot, evidence: evidence.length ? evidence.join(' · ') : job.completed_at ? '已归档' : collected ? '部分归档' : '待采集'};
}

export function dailyMonitoringStatus(job: RotationJob) {
  if (job.status==='released' && job.completed_at && job.release_at && Date.parse(job.release_at) <= Date.now()) {
    return {key:'completed', label:'回答已归档·冷却已结束'};
  }
  if (job.status==='released' && job.completed_at && job.video_archive_status==='partial') return {key:'attention',label:'回答已归档·部分录屏未保存·上游名额冷却中'};
  if (job.status==='released' && job.completed_at) return {key:'completed',label:'回答已归档·上游名额冷却中'};
  if (job.status==='delete_uncertain' || job.status==='deleting') return {key:'attention',label:job.completed_at?'回答已收齐·名额回收待确认':'名额回收待确认'};
  if (job.status==='paused') return {key:'attention',label:job.completed_at?'回答已收齐·归档暂停':'已停用·待补全'};
  if (job.video_archive_status==='retrying') return {key:'attention',label:'回答已收齐·正在重试保存录屏'};
  if (job.video_archive_status==='partial') return {key:'attention',label:'回答已收齐·部分录屏未保存'};
  if (job.completed_at && job.sentiment_archive_status==='waiting') return {key:'attention',label:'回答已收齐·口碑归档待补全'};
  if (job.completed_at && job.sentiment_archive_status==='partial') return {key:'attention',label:'回答已收齐·口碑部分归档'};
  if (job.completed_at) return {key:'completed',label:'回答已收齐·后续归档处理中'};
  const labels: Record<string, string> = {
    reserved: '待提交', creating: '提交中', uncertain: '提交待核对',
    collecting: '采集中', stopping: '停用中·待补全', paused: '已停用·待补全',
    deleting: '回收中·待核对', delete_uncertain: '回收待核对',
    released: '未完成·已回收', failed: '提交失败', cancelled: '未提交',
  };
  const key = job.status === 'collecting' ? 'collecting'
    : ['reserved', 'creating', 'uncertain'].includes(job.status) ? 'pending' : 'attention';
  return {key, label: labels[job.status] || '状态待核对'};
}

/** Use the server's full Beijing-day ledger, never the truncated history or current topic list. */
export function buildDailyMonitoring(state: RotationState | undefined, brandId: string | undefined) {
  const day = state?.daily?.day || shanghaiToday();
  const groups = new Map((state?.questions || []).map(q => [q.id, q.group]));
  const rows = (state?.daily?.jobs || [])
    .filter(job => job.brand_id === brandId && job.day === day)
    .map(job => ({
      ...job,
      group: job.group || groups.get(job.question_id) || '未分组',
      products: DATA_DASHBOARD_PRODUCTS.filter(p => job.platforms.some(value => dashboardProduct(value) === p.id)),
      submitted: Boolean(job.upstream_id),
      execution: dailyMonitoringStatus(job),
      progress: rotationProgress(job),
    }));
  const unique = (jobs: typeof rows) => new Set(jobs.map(job => job.question_id)).size;
  return {day, available: Boolean(state?.daily), rows, questions: unique(rows),
    submitted: unique(rows.filter(job => job.submitted)),
    completed: unique(rows.filter(job => job.completed_at)),
    unconfirmed: unique(rows.filter(job => !job.submitted)),
  };
}
