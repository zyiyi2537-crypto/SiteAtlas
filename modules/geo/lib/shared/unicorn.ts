/** Independent upstream model: never coerce consumer APP/web IDs into model API IDs. */
export type UBrand = { id: string; name: string; website?: string; description?: string; is_active: boolean; created_at?: string };
export type UPlatform = { platform: string; name: string; points: number; points_with_evidence: number };
export type UTopic = { id: string; keyword: string; search_prompt?: string; topic_type: "brand" | "industry"; is_active: boolean; monitoring_enabled: boolean; monitoring_platforms: string[]; screenshot_platforms?: string[] };
export type USource = { id: string; title: string; url: string; created_at?: string };
export type UCitation = { source_title?: string; source_sitename?: string; source_url: string; source_name?: string; source_domain?: string; cite_count?: number; platform?: string; keyword?: string; topic_id?: string; topic_type?: "brand" | "industry"; is_my_source?: boolean };
export type UCitationDetail = {
  topic_id: string;
  question: string;
  platform: string;
  brand_status: "mentioned" | "not_mentioned" | "partial" | "unknown";
  brand_rank?: number | null;
  mention_position?: "前段" | "主体" | "后段" | "未定位" | null;
  own_articles: { title: string; url: string }[];
  own_article_status: "cited" | "not_cited" | "pending" | "not_configured";
  source_integrity: "reported" | "partial" | "unreported";
  source_count: number;
  sample_count: number;
  latest_date: string;
  status: "completed";
};
export type UMention = { entity_name: string; rank_position?: number; occurrence_count?: number; is_our_brand: boolean };
export type UProduct = { product_id?: string; name?: string; brand?: string; url?: string; image_url?: string; price_text?: string; store?: string; rating?: number; review_count?: number; description?: string };
export type USnapshot = { snapshot_id: string; platform: string; raw_response?: string; mentioned_brands?: UMention[]; citations?: UCitation[]; products?: UProduct[]; video_duration_ms?: number; screenshot_archive_status?: "saved" | "pending" | "missing" | "expired" | "unavailable" | "too_large" | "storage_limit"; screenshot_archive_bytes?: number; screenshot_archive_content_type?: string; video_archive_status?: "saved" | "pending" | "missing" | "expired" | "unavailable" | "too_large" | "storage_limit"; video_archive_bytes?: number; video_archive_content_type?: string };
export type UReplayTopic = { topic_id: string; topic_keyword: string; search_prompt?: string; monitoring_platforms: string[]; status: string; snapshots: USnapshot[] };
export type UReplay = { brand_id: string; date: string; status: string; retention_days?: number; topics: UReplayTopic[] };
export type UTrend = { date: string; platform: string; snapshot_count: number; mention_sample_count?:number;position_sample_count?:number;rank_sample_count?:number;mention_rate_pct: number; first_place_rate_pct: number; top3_rate_pct?: number; avg_rank_score?: number };
export type URank = { topic_id: string; keyword: string; date: string; platform: string; brand_rank?: number | null; brand_mentioned?: boolean; rank_score?: number; brand_rank_score?: number; avg_rank_score?: number };
export type UTopicOverview = { topic_id: string; keyword: string; topic_type: string; snapshot_count: number; platforms_covered: number; mention_rate_pct: number; first_place_rate_pct: number; avg_rank_score: number };
export type UCompetitor = { entity_name: string; mention_count: number; mention_rate_pct?: number; first_position_rate?: number; avg_rank_score?: number; is_our_brand?: boolean; platform_count?: number; recent_mentions?: number; previous_mentions?: number; platform_mentions?: Record<string, number>; daily_trend?: { date: string; count: number; rank_score?: number; first_position_rate?: number; platform_counts?: Record<string, number> }[] };
export type USentimentRow = { platform?: string; topic_id?: string; keyword?: string; avg_score?: number; positive: number; neutral: number; negative: number; total: number };
export type USentimentMention = { entity_name?: string; platform: string; topic_id?: string; topic_keyword: string; topic_type?: string; sentiment: string; context_snippet: string; snapshot_date: string };
export type USentimentMentionsPage = { items: USentimentMention[]; total: number; page: number; size: number };
export type USentiment = { total?: USentimentRow; health_score?: number | null; health_label?: string; positive_ratio?: number | null; neutral_ratio?: number | null; negative_ratio?: number | null; trend?: { date: string; health_score: number | null; positive: number; neutral?: number; negative: number; total: number }[]; by_platform?: USentimentRow[]; by_topic?: (USentimentRow & { topic_type?: string; has_brand_mention?: boolean })[]; heatmap?: { topics: { topic_id: string; keyword: string; topic_type?: string; has_brand_mention?: boolean }[]; platforms: string[]; cells: (USentimentRow & { topic_id: string; platform: string; health_score?: number })[] }; recent_mentions?: { entity_name?: string; platform: string; topic_id?: string; topic_keyword: string; topic_type?: string; sentiment: string; context_snippet: string; snapshot_date: string }[]; negative_top?: { entity_name?: string; platform: string; topic_id?: string; topic_keyword: string; sentiment: string; context_snippet: string; snapshot_date: string }[]; prev_compare?: { prev_total?: number; prev_health_score?: number; health_score_delta?: number; positive_ratio_delta?: number; negative_ratio_delta?: number; total_delta?: number; period_from?: string; period_to?: string } | null; keyword_cloud?: { word: string; weight: number; sentiment: string }[] };
export type GeoSyncStatus={state:'pending'|'syncing'|'ready'|'partial'|'error';synced_at?:string|null;error?:string;history_days?:number};
export type UBundle = { overview?: { topics: UTopicOverview[] }; trend?: UTrend[]; ranks?: URank[]; sentiment?: USentiment; competitors?: UCompetitor[]; competitor_summary?: { total_competitors: number; total_mentions: number }; citations?: UCitation[]; citation_details?: UCitationDetail[]; citation_trend?: { date: string; source_name: string; count: number }[]; errors?: Record<string, string>; synced_at?: string; sync?:GeoSyncStatus;data_source?:string; dataset_states?: Record<string, 'synced_with_data' | 'synced_empty' | 'not_synced' | 'partial' | 'missing'>; filter?: { days?: number; from?: string; to?: string; platform?: string; topic_id?: string }; scope_note?: string };
export type ReportType = 'snapshot' | 'trend';
export type ReportPeriod = {from: string; to: string};
export type ReportSummary = {
  snapshot_count: number; mention_rate: number | null; first_rate: number | null; top3_rate: number | null;
  sov: number | null; question_count: number | null; platforms: string[];
  health_score: number | null; health_label: string; sentiment_sample_count?: number; data_source: 'archived' | 'aggregate';
};
export type UReport = { id: string; title: string; created_at: string; days: number; report_type?: ReportType; period?: ReportPeriod; summary?: ReportSummary };
export type UFrozenReport = UReport & { brand: UBrand; bundle: UBundle; sources: USource[]; replay: UReplay; methodology: string };
export type UWorkspaceMeta = { groups: Record<string, string>; followed: string[]; question_groups?: string[] };
export type UVisibility = { count: number; mention: number | null; first: number | null; top3: number | null; rank: number | null };

export function aggregateRankCell(rows: URank[]) {
  const scores = rows
    .map((row) => row.brand_rank_score ?? row.rank_score ?? row.avg_rank_score)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const positions = rows
    .map((row) => row.brand_rank)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  const mentions = rows.filter((row) => typeof row.brand_mentioned === "boolean");
  return {
    count: rows.length,
    score: scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : null,
    bestRank: positions.length ? Math.min(...positions) : null,
    mentioned: mentions.length ? mentions.some((row) => row.brand_mentioned) : null,
    mentionCount: mentions.filter((row) => row.brand_mentioned).length,
    classifiedCount: mentions.length,
  };
}

export function filterVisibilityRankRows(
  rows: URank[],
  filters: {
    daily?: boolean;
    date?: string;
    platforms?: string[];
    topicId?: string;
  } = {},
) {
  const selectedPlatforms = new Set(filters.platforms || []);
  return rows.filter(
    (row) =>
      (!selectedPlatforms.size || selectedPlatforms.has(row.platform)) &&
      (!filters.daily || Boolean(filters.date && row.date === filters.date)) &&
      (!filters.topicId || row.topic_id === filters.topicId),
  );
}

export function rankCellPresentation(cell: ReturnType<typeof aggregateRankCell>) {
  return {
    label: cell.score !== null ? cell.score.toFixed(0) : cell.mentioned === true ? "已提及" : cell.mentioned === false ? "未提及" : cell.count ? "待判定" : "未采集",
    detail: cell.count ? `${cell.count} 条记录 · ${cell.mentionCount} 条提及${cell.classifiedCount < cell.count ? ` · ${cell.count - cell.classifiedCount} 条待判定` : ""}` : "暂无采集记录",
    tone: cell.score !== null ? cell.score >= 70 ? "success" : cell.score >= 40 ? "warning" : "danger" : cell.mentioned === true ? "success" : cell.mentioned === false ? "danger" : cell.count ? "warning" : "muted",
  };
}

export function visibility(rows: UTrend[]): UVisibility {
  const count = rows.reduce((n, r) => n + (Number(r.snapshot_count) || 0), 0);
  const average = (key: keyof UTrend): number | null => {
    const valid = rows.filter(r => typeof r[key] === "number" && Number.isFinite(r[key]) && trendWeight(r,key) > 0);
    const total = valid.reduce((n, r) => n + trendWeight(r,key), 0);
    return total ? valid.reduce((n, r) => n + Number(r[key]) * trendWeight(r,key), 0) / total : null;
  };
  return { count, mention: average("mention_rate_pct"), first: average("first_place_rate_pct"), top3: average("top3_rate_pct"), rank: average("avg_rank_score") };
}
export function trendWeight(row:UTrend,key:keyof UTrend):number{
  const known=key==='mention_rate_pct'?row.mention_sample_count:key==='first_place_rate_pct'||key==='top3_rate_pct'?row.position_sample_count:key==='avg_rank_score'?row.rank_sample_count:undefined;
  return known??row.snapshot_count;
}
export function dailyVisibility(rows: UTrend[]) {
  const grouped = new Map<string, UTrend[]>();
  for (const row of rows) grouped.set(row.date, [...(grouped.get(row.date) || []), row]);
  return [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => ({ date, ...visibility(list) }));
}
export function safeWebUrl(value?: string): string | undefined {
  if (!value || /[\s\\]/.test(value)) return undefined;
  try { const u = new URL(value); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.href : undefined; } catch { return undefined; }
}
/** Only known tracking parameters are removed. Article IDs, paths and functional queries remain. */
export function canonicalArticle(value: string): string | null {
  const valid = safeWebUrl(value); if (!valid) return null;
  const url = new URL(valid); url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key) || /^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort(); return url.href;
}
export function snapshotQualification(snapshot: USnapshot, sources: USource[]) {
  const targets = new Set(sources.map(s => canonicalArticle(s.url)).filter(Boolean));
  const matched = (snapshot.citations || []).filter(c => targets.has(canonicalArticle(c.source_url)));
  const mentioned = (snapshot.mentioned_brands || []).some(m => m.is_our_brand === true);
  return { mentioned, matched, qualified: mentioned && matched.length > 0 };
}
export function qualifiedReplayTopics(replay: UReplay, sources: USource[]) {
  return replay.topics.filter(topic => topic.snapshots.some(snapshot => snapshotQualification(snapshot, sources).qualified));
}
export function fmt(value: number | null | undefined, digits = 1, suffix = "") {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) + suffix : "—";
}
export function shanghaiToday() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
