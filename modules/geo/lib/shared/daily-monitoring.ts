import { DATA_DASHBOARD_PRODUCTS, dashboardProduct } from './data-dashboard';
import type { RotationJob, RotationState } from './question-rotation';
import { shanghaiToday } from './unicorn';

export function dailyMonitoringStatus(job: RotationJob) {
  if (job.completed_at) return {key: 'completed', label: '已完成归档'};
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
    }));
  const unique = (jobs: typeof rows) => new Set(jobs.map(job => job.question_id)).size;
  return {day, available: Boolean(state?.daily), rows, questions: unique(rows),
    submitted: unique(rows.filter(job => job.submitted)),
    completed: unique(rows.filter(job => job.completed_at)),
    unconfirmed: unique(rows.filter(job => !job.submitted)),
  };
}
