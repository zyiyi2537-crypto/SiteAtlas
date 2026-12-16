import { dashboardPlatformLabel, dashboardProduct } from './data-dashboard';
import { structuredMention, type USnapshot } from './unicorn';

export const ROTATION_DEFAULT_PLATFORMS = ["deepseek-web", "doubao-app", "yuanbao-app", "wenxin-web", "qianwen-app"];
export type RotationSettings = { enabled: boolean; allocation_mode?: 'manual' | 'balanced' | 'ai'; monthly_budget: number; reserve_points: number; daily_budget: number; topic_limit: number; start_hour: number };
export type RotationPlan = { enabled: boolean; daily_limit: number; platforms: string[] };
export type BrandMonitoring = { enabled: boolean; status: 'enabled' | 'stopping' | 'stopped' | 'error'; remaining_topics?: number; total_topics?: number; stopped_topics?: number; errors?: string[]; checked_at?: string; updated_at?: string };
export type RotationQuestion = { covered_this_month?:boolean; id: string; brand_id: string; question: string; keyword: string; group: string; topic_type: "brand" | "industry"; enabled: boolean; observations: number; last_completed?: string | null };
export type RotationJob = { stopped_at?:string; collected_platforms?:string[]; pending_citations?:number; pending_mentions?:number; id: string; brand_id: string; question_id: string; question: string; day: string; status: string; cost: number; platforms: string[]; snapshots?: number; error?: string; release_at?: string; completed_at?: string; created_at?: string; upstream_id?: string; group?: string; topic_type?: 'brand' | 'industry'; rank_archived_at?:string; sentiment_archived_at?:string; sentiment_archive_status?:'waiting'|'partial'|'unavailable'|'complete'; sentiment_missing_platforms?:string[]; next_retry_at?:string; failure_count?:number; video_archive_status?:'retrying'|'partial'|'complete'; video_archive_pending_platforms?:string[] };
export type RotationException = RotationJob & {
  wait_seconds: number | null;
  reason: string;
  can_check: boolean;
  last_check?: string;
  checked_at?: string;
};
export type SharedAllocation = {
  day: string; generated_at: string; mode: string; source: 'ai' | 'balanced' | 'fallback' | 'pending'; message: string; ai_generated_at?: string;
  enabled: boolean; start_hour: number; stale?: boolean; daily_target: number; available_points: number; days_remaining: number;
  balance_points: number; available_slots: number; cooling_slots: number; blockers: string[];
  clients: { brand_id: string; name: string; enabled: boolean; library_count: number; eligible_count: number; admitted_today: number;
    spent_today: number; weight: number; reason: string; cost: number | null; count: number; estimated_points: number; reference_count: number; cycle_days: number | null; covered_count?:number; uncovered_count?:number; in_flight_count?:number; comparable_count?:number;
    estimated_completion_date?:string|null; forecast_note?:string; forecast_gap?:number; coverage_rate?:number; estimated_days_to_cover?:number|null; workspace_archived?: boolean; monitoring_status?: BrandMonitoring['status']; monitoring_remaining_topics?: number; monitoring_errors?: string[]; can_remove_archived?: boolean }[];
  removed_clients?: {brand_id: string; name: string}[];
};
export type RotationState = { exceptions?:RotationException[]; settings: RotationSettings; plan: RotationPlan; questions: RotationQuestion[]; jobs: RotationJob[]; total_jobs: number; daily?: {day: string; jobs: RotationJob[]}; last_tick?: string; worker_error?:string; error?: string; allocation?: SharedAllocation; monitoring?: BrandMonitoring; usage: { undispatched?:number; confirmed_points?:number|null; unsettled?:number; month: string; reserved_month: number; reserved_day: number; remaining: number } };
export type RotationPreview = { count: number; questions: RotationQuestion[]; estimated_points: number; points_per_question: number; balance_points: number; available_slots: number; remote_topics: number; cooling_slots: number; blockers: string[]; platforms: string[] };

export const ROTATION_STATUSES: Record<string, string> = {
  reserved: "待提交", creating: "创建中", uncertain: "创建待核对", collecting: "采集中", stopping: "正在停用", paused: "已停用·待补全", deleting: "回收中", delete_uncertain: "回收待核对", released: "已归档·名额冷却", failed: "提交失败", cancelled: "未提交",
};

export type RotationReport = {
  brand_id: string; generated_at: string; methodology: string; questions: RotationQuestion[];
  observations: { job: RotationJob; evidence: { day: string; question_id: string; question: string; topic: { snapshots: USnapshot[] } } }[];
};

function escape(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Collapse channels for comparison while keeping the evidence of every answer. */
export function rotationComparisons(report: RotationReport) {
  const groups = new Map<string, {
    questionId: string; question: string; day: string; platform: string; complete: boolean; answers: USnapshot[];
  }>();
  for (const {job,evidence} of report.observations) {
    for (const answer of evidence.topic.snapshots) {
      const product = dashboardProduct(answer.platform);
      if (!product) continue;
      const key = JSON.stringify([evidence.question_id,evidence.day,job.id,product]);
      const group = groups.get(key) ?? {questionId:evidence.question_id, question:evidence.question,
        day:evidence.day, platform:dashboardPlatformLabel(product), complete:Boolean(job.completed_at), answers:[] as USnapshot[]};
      group.answers.push(answer);
      groups.set(key, group);
    }
  }
  const rows = [...groups.values()].map(group => {
    const flags = group.answers.map(structuredMention);
    const positions = group.answers.flatMap(answer => (answer.mentioned_brands || []).flatMap(entity =>
      entity?.is_our_brand === true && Number.isSafeInteger(entity.rank_position) && entity.rank_position! > 0 ? [entity.rank_position!] : []));
    return {...group, mentioned:flags.includes(true) ? true : flags.includes(false) ? false : null,
      rank:positions.length ? Math.min(...positions) : null,
      citationCount:group.answers.every(r => Array.isArray(r.citations))
        ? group.answers.reduce((n,r) => n + r.citations!.length, 0) : null};
  }).sort((a,b) => a.day.localeCompare(b.day));
  const previous = new Map<string, typeof rows[number]>();
  const result = [];
  for (let i = 0; i < rows.length;) {
    const start = i;
    while (i < rows.length && rows[i].day === rows[start].day) {
      const row = rows[i++];
      const earlier = previous.get(JSON.stringify([row.questionId,row.platform]));
      result.push({...row, previousDay:earlier?.day, previousMention:earlier?.mentioned ?? null, previousRank:earlier?.rank ?? null});
    }
    for (const row of rows.slice(start,i)) {
      if (row.complete) previous.set(JSON.stringify([row.questionId,row.platform]),row);
    }
  }
  return result.sort((a,b) => b.day.localeCompare(a.day) || a.question.localeCompare(b.question, 'zh-CN'));
}

function mentionLabel(mentioned: boolean | null, rank: number | null) {
  if (mentioned === null) return '待判定';
  if (!mentioned) return '未提及';
  return rank === null ? '已提及' : `已提及 · 最佳第 ${rank} 位`;
}

export function renderRotationReport(report: RotationReport) {
  const rows = rotationComparisons(report);
  const answerCount = rows.reduce((n,row) => n + row.answers.length, 0);
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GEO轮换监测月报</title><style>body{font:15px/1.7 system-ui;margin:32px;color:#172554;background:#f1f5f9}main{max-width:1200px;margin:auto}section{background:white;border:1px solid #dbeafe;border-radius:12px;padding:20px;margin:18px 0}table{border-collapse:collapse;width:100%}th,td{border:1px solid #dbeafe;padding:10px;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}small{color:#64748b}@media print{body{background:white;margin:12px}section{break-inside:avoid}}</style><main><h1>GEO轮换监测月报</h1><p>生成时间：${escape(report.generated_at)} · 题库${report.questions.length}题 · 已归档${report.observations.length}次问题检测 · ${answerCount}条平台回答</p><section><h2>统计口径</h2><p>${escape(report.methodology)}</p><p>引用数量包含回答返回的全部信源，不等同于自有文章被引用。品牌提及和排名取自采集方结构化标注；没有返回标注时，报告不自行识别回答文本。</p></section><section><h2>同题同平台对比</h2><table><thead><tr><th>日期／平台</th><th>问题</th><th>品牌提及／位次</th><th>上次记录</th><th>信源数量</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escape(row.day)}<br>${escape(row.platform)}${row.complete ? "" : "<br>部分完成"}</td><td>${escape(row.question)}</td><td>${mentionLabel(row.mentioned,row.rank)}</td><td>${row.previousDay ? escape(row.previousDay) + " · " + mentionLabel(row.previousMention,row.previousRank) : "尚无同题同平台对比"}</td><td>${row.citationCount ?? '待补全'}</td></tr>`).join("")}</tbody></table></section><h2>原始回答与引用证据</h2>${rows.flatMap(row => row.answers.map(answer => `<section><h3>${escape(row.question)}</h3><small>${escape(row.day)} · ${escape(row.platform)} · 快照${escape(answer.snapshot_id)}</small><pre>${escape(answer.raw_response)}</pre><h4>引用来源</h4><ul>${!answer.citations ? '<li>待补全</li>' : answer.citations.map(c => { let href = ""; try { const u = new URL(c.source_url); if (["http:", "https:"].includes(u.protocol) && !u.username && !u.password) href = u.href; } catch {} return `<li>${href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(c.source_title || href)}</a>` : escape(c.source_title || c.source_url)}</li>`; }).join("")}</ul></section>`)).join("")}</main></html>`;
}
