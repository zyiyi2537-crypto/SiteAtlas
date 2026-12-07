import { canonicalArticle, visibility, type UFrozenReport, type USnapshot, type UCompetitor, type ReportPeriod } from './unicorn';
import { DATA_DASHBOARD_PRODUCTS, dashboardProduct, normalizeDashboardPlatform } from './data-dashboard';

export type ReportObservation = USnapshot & {date: string; question_id: string; question: string; group?: string; upstream_topic_id?: string};
export type FrozenReport = UFrozenReport & {
  schema_version?: number;
  observations?: ReportObservation[];
  questions?: {id: string; question: string; group?: string; enabled?: boolean}[];
  intervals?: ReportPeriod[];
  sentiment_period?: ReportPeriod;
  warnings?: string[];
  comparisons?: Record<string, {period: ReportPeriod; observations?: ReportObservation[]}>;
};
export const MIN_SENTIMENT_SCORE_SAMPLES = 10;

const ENTITY_ALIASES = new Map<string, string>([
  ['苏州长光华芯', '长光华芯'],
  ['长光华芯科技', '长光华芯'],
  ['broadcom', '博通'],
  ['博通broadcom', '博通'],
  ['博通 broadcom', '博通'],
]);

export function canonicalEntityName(value: string, ownBrandName?: string) {
  const normalized = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (ownBrandName) return ownBrandName;
  return ENTITY_ALIASES.get(normalized.toLocaleLowerCase('en-US')) || normalized;
}

export function mention(row: ReportObservation): boolean | null {
  if (!Array.isArray(row.mentioned_brands)) return null;
  if (row.mentioned_brands.some(m => m.is_our_brand === true)) return true;
  return row.mentioned_brands.every(m => m.is_our_brand === false) ? false : null;
}
export function rank(row: ReportObservation): number | null {
  const values = (row.mentioned_brands || []).filter(m => m.is_our_brand === true && typeof m.rank_position === 'number' && m.rank_position > 0).map(m => m.rank_position!);
  return values.length ? Math.min(...values) : null;
}
const mean = (values: number[]) => values.length ? values.reduce((a,b) => a+b,0) / values.length : null;
export function observationStats(rows: ReportObservation[]) {
  const known = rows.filter(r => mention(r) !== null);
  const ranked = known.filter(r => mention(r) === false || rank(r) !== null);
  return {count: rows.length, classified: known.length, mention: mean(known.map(r => mention(r) ? 100 : 0)),
    first: mean(ranked.map(r => rank(r) === 1 ? 100 : 0)), top3: mean(ranked.map(r => (rank(r) ?? Infinity) <= 3 ? 100 : 0)),
    firstCount: ranked.filter(r => rank(r) === 1).length, top3Count: ranked.filter(r => (rank(r) ?? Infinity) <= 3).length,
    mentioned: known.filter(r => mention(r)).length, rankDenominator: ranked.length};
}
export function compareObservations(current: ReportObservation[], previous: ReportObservation[]) {
  const group = (rows: ReportObservation[]) => {
    const map = new Map<string, ReportObservation[]>();
    for (const row of rows.filter(r => mention(r) !== null)) {
      const key = `${row.question_id}:${row.platform}`;
      map.set(key,[...(map.get(key)||[]),row]);
    }
    return map;
  };
  const now = group(current), before = group(previous);
  const common = [...now.keys()].filter(k => before.has(k));
  const a = common.map(k => observationStats(now.get(k)!));
  const b = common.map(k => observationStats(before.get(k)!));
  const nowRate = mean(a.map(r => r.mention!)), beforeRate = mean(b.map(r => r.mention!));
  return {pairs: common.length, current: nowRate, previous: beforeRate,
    delta: nowRate === null || beforeRate === null ? null : nowRate-beforeRate,
    currentSamples: a.reduce((n,r)=>n+r.count,0), previousSamples: b.reduce((n,r)=>n+r.count,0)};
}

export function buildReportModel(report: FrozenReport) {
  const useArchive = Array.isArray(report.observations);
  const sourceRows: ReportObservation[] = report.observations ?? (report.replay?.topics || []).flatMap(t => t.snapshots.map(s => ({...s,date:report.replay.date,question_id:t.topic_id,question:t.search_prompt||t.topic_keyword})));
  const observations = sourceRows.flatMap(r => {
    const p = normalizeDashboardPlatform(r.platform);
    return p && (!report.period || r.date >= report.period.from && r.date <= report.period.to) ? [{...r,platform:p}] : [];
  });
  const stats = observationStats(observations);
  const aggregate = visibility((report.bundle.trend || []).filter(r => normalizeDashboardPlatform(r.platform)));
  const score = useArchive && observations.length ? {...stats,rank: null as number|null} : {...aggregate,classified:aggregate.count,mentioned:null,rankDenominator:null,firstCount:null,top3Count:null};
  const platforms = DATA_DASHBOARD_PRODUCTS.map(p => {
    const rows = observations.filter(r => dashboardProduct(r.platform) === p.id);
    return {...p,label:p.product,rows,...observationStats(rows)};
  });
  const questionGroups = new Map<string,{id:string;question:string;group:string;rows:ReportObservation[]}>();
  for (const row of observations) {
    const prev = questionGroups.get(row.question_id);
    questionGroups.set(row.question_id,{id:row.question_id,question:row.question,group:row.group||'',rows:[...(prev?.rows||[]),row]});
  }
  const questions = [...questionGroups.values()].sort((a,b)=>a.question.localeCompare(b.question,'zh-CN'));
  const competitors = new Map<string,UCompetitor>();
  let structured = 0;
  for (const row of observations) {
    if (mention(row) === null) continue;
    structured++;
    const rowEntities = new Map<string, boolean>();
    for (const entity of row.mentioned_brands!) {
      if (!entity.entity_name?.trim()) continue;
      const name = canonicalEntityName(entity.entity_name, entity.is_our_brand ? report.brand.name : undefined);
      rowEntities.set(name, (rowEntities.get(name) || false) || entity.is_our_brand === true);
    }
    for (const [name, isOurBrand] of rowEntities) {
      const prev = competitors.get(name);
      competitors.set(name,{entity_name:name,mention_count:(prev?.mention_count||0)+1,
        is_our_brand:prev?.is_our_brand||isOurBrand});
    }
  }
  const competition = (useArchive && observations.length ? [...competitors.values()] : report.bundle.competitors||[]).sort((a,b)=>b.mention_count-a.mention_count);
  const allMentions = useArchive && observations.length ? competition.reduce((n,r)=>n+r.mention_count,0) : report.bundle.competitor_summary?.total_mentions;
  const ownMentions = competition.filter(r=>r.is_our_brand).reduce((n,r)=>n+r.mention_count,0);
  const sov = allMentions ? ownMentions/allMentions*100 : null;
  const citations = new Map<string,{url:string;title:string;site:string;count:number;owned:boolean;ownershipKnown:boolean;platforms:Set<string>}>();
  const owned = new Set((report.sources||[]).map(s=>canonicalArticle(s.url)).filter(Boolean));
  const addCitation = (c: NonNullable<USnapshot['citations']>[number], p: string, n: number) => {
    const key = canonicalArticle(c.source_url); if (!key) return;
    const prev = citations.get(key);
    const isOwned = owned.has(key)||c.is_my_source===true;
    const ownershipKnown = isOwned||owned.size>0||typeof c.is_my_source==='boolean';
    citations.set(key,{url:prev?.url||key,title:c.source_title||prev?.title||c.source_url,site:c.source_sitename||c.source_name||new URL(key).hostname,
      count:(prev?.count||0)+n,owned:(prev?.owned||false)||isOwned,ownershipKnown:(prev?.ownershipKnown||false)||ownershipKnown,platforms:new Set([...(prev?.platforms||[]),p].filter(Boolean))});
  };
  if (useArchive && observations.length) for (const row of observations) {
    const seen = new Set<string>();
    for (const c of row.citations||[]) {const key = canonicalArticle(c.source_url); if (key && !seen.has(key)) {addCitation(c,dashboardProduct(row.platform)||row.platform,1);seen.add(key);}}
  } else for (const c of report.bundle.citations||[]) {
    const product = dashboardProduct(c.platform || '');
    if (product || !c.platform) addCitation(c,product||'',c.cite_count||0);
  }
  const cited = [...citations.values()].sort((a,b)=>Number(b.owned)-Number(a.owned)||b.count-a.count);
  const qualified = observations.filter(r => mention(r)===true && (r.citations||[]).some(c=>owned.has(canonicalArticle(c.source_url))||c.is_my_source===true)).length;
  const compare = (key: string) => compareObservations(observations,report.comparisons?.[key]?.observations||[]);
  const intervals = (report.intervals||[]).map(p => ({...p,...observationStats(observations.filter(r=>r.date>=p.from&&r.date<=p.to))}));
  const dates = [...new Set(observations.map(r=>r.date))].sort();
  const sentiment = report.bundle.sentiment;
  const sentimentPlatforms = DATA_DASHBOARD_PRODUCTS.flatMap(product => {
    const rows = (sentiment?.by_platform || []).filter(row => dashboardProduct(row.platform) === product.id);
    const totals = rows.reduce((sum, row) => ({
      positive: sum.positive + (Number(row.positive) || 0),
      neutral: sum.neutral + (Number(row.neutral) || 0),
      negative: sum.negative + (Number(row.negative) || 0),
      total: sum.total + (Number(row.total) || 0),
    }), {positive:0,neutral:0,negative:0,total:0});
    return totals.total > 0 ? [{platform:product.id,...totals}] : [];
  });
  return {useArchive: useArchive && observations.length>0,observations,score,platforms,questions,competition,allMentions,structured,sov,citations:cited,qualified,
    previous:compare('previous'),yearOverYear:compare('year_over_year'),intervals,dates,sentiment,sentimentPlatforms,
    sentimentPeriod:report.sentiment_period||report.period,
    libraryCount:report.questions?.length||null,ownedSourceCount:owned.size,coverage:report.questions?.length ? new Set(observations.filter(r=>report.questions!.some(q=>q.id===r.question_id)).map(r=>r.question_id)).size/report.questions.length*100 : null};
}
