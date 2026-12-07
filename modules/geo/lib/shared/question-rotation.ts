export const ROTATION_DEFAULT_PLATFORMS = ["deepseek-web", "doubao-app", "yuanbao-app", "wenxin-web", "qianwen-app"];
export type RotationSettings = { enabled: boolean; allocation_mode?: 'manual' | 'balanced' | 'ai'; monthly_budget: number; reserve_points: number; daily_budget: number; topic_limit: number; start_hour: number };
export type RotationPlan = { enabled: boolean; daily_limit: number; platforms: string[] };
export type BrandMonitoring = { enabled: boolean; status: 'enabled' | 'stopping' | 'stopped' | 'error'; remaining_topics?: number; total_topics?: number; stopped_topics?: number; errors?: string[]; checked_at?: string; updated_at?: string };
export type RotationQuestion = { id: string; brand_id: string; question: string; keyword: string; group: string; topic_type: "brand" | "industry"; enabled: boolean; observations: number; last_completed?: string | null };
export type RotationJob = { id: string; brand_id: string; question_id: string; question: string; day: string; status: string; cost: number; platforms: string[]; snapshots?: number; error?: string; release_at?: string; completed_at?: string; created_at?: string; upstream_id?: string; group?: string; topic_type?: 'brand' | 'industry' };
export type SharedAllocation = {
  day: string; generated_at: string; mode: string; source: 'ai' | 'balanced' | 'fallback' | 'pending'; message: string; ai_generated_at?: string;
  enabled: boolean; start_hour: number; stale?: boolean; daily_target: number; available_points: number; days_remaining: number;
  balance_points: number; available_slots: number; cooling_slots: number; blockers: string[];
  clients: { brand_id: string; name: string; enabled: boolean; library_count: number; eligible_count: number; admitted_today: number;
    spent_today: number; weight: number; reason: string; cost: number | null; count: number; estimated_points: number; reference_count: number; cycle_days: number | null }[];
};
export type RotationState = { settings: RotationSettings; plan: RotationPlan; questions: RotationQuestion[]; jobs: RotationJob[]; total_jobs: number; daily?: {day: string; jobs: RotationJob[]}; last_tick?: string; error?: string; allocation?: SharedAllocation; monitoring?: BrandMonitoring; usage: { month: string; reserved_month: number; reserved_day: number; remaining: number } };
export type RotationPreview = { count: number; questions: RotationQuestion[]; estimated_points: number; points_per_question: number; balance_points: number; available_slots: number; remote_topics: number; cooling_slots: number; blockers: string[]; platforms: string[] };

export const ROTATION_STATUSES: Record<string, string> = {
  reserved: "待提交", creating: "创建中", uncertain: "创建待核对", collecting: "采集中", stopping: "正在停用", paused: "已停用·待补全", deleting: "回收中", delete_uncertain: "回收待核对", released: "已归档·名额冷却", failed: "提交失败", cancelled: "未提交",
};

export type RotationReport = {
  brand_id: string; generated_at: string; methodology: string; questions: RotationQuestion[];
  observations: { job: RotationJob; evidence: { day: string; question_id: string; question: string; topic: { snapshots: { snapshot_id: string; platform: string; raw_response?: string; mentioned_brands?: { is_our_brand: boolean; rank_position?: number; entity_name: string }[]; citations?: { source_title?: string; source_url: string }[] }[] } } }[];
};

function escape(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Report comparisons require the same local question and consumer platform. */
export function rotationComparisons(report: RotationReport) {
  const rows = report.observations.flatMap(({ job, evidence }) => evidence.topic.snapshots.map(snapshot => ({
    questionId: evidence.question_id, question: evidence.question, day: evidence.day, platform: snapshot.platform,
    mentions: snapshot.mentioned_brands?.filter(brand => brand.is_our_brand) || [],
    citations: snapshot.citations || [], answer: snapshot.raw_response || "", complete: Boolean(job.completed_at), snapshotId: snapshot.snapshot_id,
  })));
  return rows.map(row => {
    const earlier = rows.filter(other => other.questionId === row.questionId && other.platform === row.platform && other.day < row.day && other.complete).sort((a, b) => b.day.localeCompare(a.day))[0];
    return { ...row, previousDay: earlier?.day, previousMention: earlier ? earlier.mentions.length > 0 : null, previousRank: earlier?.mentions[0]?.rank_position ?? null };
  }).sort((a, b) => b.day.localeCompare(a.day) || a.question.localeCompare(b.question, "zh-CN"));
}

export function renderRotationReport(report: RotationReport) {
  const rows = rotationComparisons(report);
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GEO轮换监测月报</title><style>body{font:15px/1.7 system-ui;margin:32px;color:#172554;background:#f1f5f9}main{max-width:1200px;margin:auto}section{background:white;border:1px solid #dbeafe;border-radius:12px;padding:20px;margin:18px 0}table{border-collapse:collapse;width:100%}th,td{border:1px solid #dbeafe;padding:10px;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}small{color:#64748b}@media print{body{background:white;margin:12px}section{break-inside:avoid}}</style><main><h1>GEO轮换监测月报</h1><p>生成时间：${escape(report.generated_at)} · 题库${report.questions.length}题 · 已归档${report.observations.length}次问题检测 · ${rows.length}条平台回答</p><section><h2>统计口径</h2><p>${escape(report.methodology)}</p><p>引用数量包含回答返回的全部信源，不等同于自有文章被引用。品牌提及和排名取自采集方结构化标注；没有返回标注时，报告不自行识别回答文本。</p></section><section><h2>同题同平台对比</h2><table><thead><tr><th>日期／平台</th><th>问题</th><th>品牌提及／位次</th><th>上次记录</th><th>信源数量</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escape(row.day)}<br>${escape(row.platform)}${row.complete ? "" : "<br>部分完成"}</td><td>${escape(row.question)}</td><td>${row.mentions.length ? "已提及 · " + escape(row.mentions[0].rank_position ?? "位次未返回") : "未返回本品牌提及标注"}</td><td>${row.previousDay ? escape(row.previousDay) + " · " + (row.previousMention ? "已提及" : "未返回提及标注") + " · 位次" + escape(row.previousRank ?? "—") : "尚无同题同平台对比"}</td><td>${row.citations.length}</td></tr>`).join("")}</tbody></table></section><h2>原始回答与引用证据</h2>${rows.map(row => `<section><h3>${escape(row.question)}</h3><small>${escape(row.day)} · ${escape(row.platform)} · 快照${escape(row.snapshotId)}</small><pre>${escape(row.answer)}</pre><h4>引用来源</h4><ul>${row.citations.map(c => { let href = ""; try { const u = new URL(c.source_url); if (["http:", "https:"].includes(u.protocol) && !u.username && !u.password) href = u.href; } catch {} return `<li>${href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(c.source_title || href)}</a>` : escape(c.source_title || c.source_url)}</li>`; }).join("")}</ul></section>`).join("")}</main></html>`;
}
