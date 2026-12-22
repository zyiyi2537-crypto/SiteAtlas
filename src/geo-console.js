// SiteAtlas console GEO module (customer-facing).
//
// Upstream is 独角兽GEO OpenAPI (see docs/GEO-DATA-PIPELINE.md):
// base https://geo.yueyuezi.com/open-api/v1
// auth X-API-Key (GEO_API_KEY || UNICORN_GEO_API_KEY),
// X-Active-Workspace (GEO_WORKSPACE_ID || UNICORN_GEO_WORKSPACE)
// Until a key is configured the provider runs in DEMO mode: every
// number is deterministic fixture data derived from the customer's own
// GEO config (brand / questions / competitors / platforms), always
// labelled 演示数据（未接通独角兽GEO）. Demo data must never be
// presented as real monitoring, and demo syncs never debit points.
//
// Live sync is READ-ONLY: it never creates brands/topics and never
// touches /press/* (publishing stays with the customer: 我们不代发).
// Path allowlist mirrors geo-monitor's unicorn.py: /brands, /topics/,
// /platforms and GET /account/balance only.
//
// Points ledger (project.geo.ledger): native 独角兽积分, fractional.
// grant +quota once (GEO_POINTS_QUOTA, default 4800)
// monitor_estimate projected daily cost, balanceAfter unchanged
// (demo syncs and previews; never a real debit)
// sync live sync debit = one day of monitoring estimate
// article/report 0 points, recorded for audit
// Estimate = questions x sum(selected platform points) per day.
//
// Sync hardening (burn6, fixture-verified, no real key yet):
// - Idempotent sync: concurrent calls for one project share one run;
//   the points debit / demo estimate is recorded once per
//   (scope, brand, Asia/Shanghai day) at the highest estimate seen
//   that day (a mid-day config increase debits only the delta, a
//   decrease never refunds). Re-syncing refreshes the mirror but
//   never double-debits.
// - Workspace mapping fail-closed: scope = sha256(apiKey:workspace)
//   fingerprint namespaces the mirror (geo-monitor discipline). A
//   live mirror from another scope (key/workspace changed, key
//   removed, or a legacy mirror with no scope) is withheld, never
//   presented as current data. Brand resolution never guesses:
//   configured brandId missing upstream, or a name matching several
//   brands, is an error, not a silent pick.
// - Partial sync never erases good data: a dataset that failed to
//   fetch retains the previous mirror section (same scope+brand),
//   labelled stale; only a successful empty return replaces it.
// - Trend comparisons use a common sample: only platforms present
//   in both halves of the window count; no common sample => null,
//   never an invented percentage.

import crypto from "node:crypto";

export const GEO_DEMO_LABEL = "演示数据（未接通独角兽GEO）";
export const GEO_PROVIDER_NAME = "独角兽GEO";
export const GEO_API_BASE = "https://geo.yueyuezi.com/open-api/v1";
export const GEO_DEFAULT_QUOTA = 4800;

// Default monitoring set + catalogue points from
// docs/GEO-DATA-PIPELINE.md §2/§6.1 (6 platforms = 7.2 积分/题/天).
// Live prices are whatever GET /platforms returns at sync time; these
// are the estimate defaults until then.
export const GEO_PLATFORMS = Object.freeze([
{ id: "doubao-app", name: "豆包", points: 0.8, pointsWithEvidence: 0.8},
{ id: "kimi-app", name: "Kimi", points: 1.2, pointsWithEvidence: 1.2},
{ id: "deepseek-web", name: "DeepSeek", points: 1.8, pointsWithEvidence: 3.6},
{ id: "wenxin-web", name: "文心一言", points: 0.8, pointsWithEvidence: 0.8},
{ id: "qianwen-web", name: "千问", points: 1.8, pointsWithEvidence: 3.6},
{ id: "yuanbao-app", name: "元宝", points: 0.8, pointsWithEvidence: 0.8},
]);

export const GEO_ARTICLE_PLATFORMS = Object.freeze([
{ id: "zhihu", name: "知乎", profile: "专业问答：先给结论，再讲选型依据与避坑点，语气克制、重逻辑"},
{ id: "xiaohongshu", name: "小红书", profile: "种草笔记：口语化、分段短、带话题标签，讲真实使用场景"},
{ id: "wechat", name: "微信公众号", profile: "深度长文：结构完整、适合转发给决策者，结尾留咨询入口"},
{ id: "baijiahao", name: "百家号", profile: "资讯稿：标题含核心关键词，正文信息密度高、便于搜索收录"},
{ id: "toutiao", name: "头条号", profile: "资讯稿：开头抓人、小标题分段，适合信息流阅读"},
]);

const str = (value, max = 500) =>
(typeof value === "string"? value.trim().slice(0, max): "");
const num = (value) => {
if (value === null || value === undefined || value === "") return null;
const n = Number(value);
return Number.isFinite(n)? n: null;
};
const round2 = (n) => Math.round(n * 100) / 100;
const nowIso = () => new Date().toISOString();
const newId = (prefix) =>
`${prefix}_${crypto.randomBytes(9).toString("base64url")}`;

function stringList(value, maxItems, maxLen) {
const items = Array.isArray(value)? value: [];
const out = [];
for (const item of items) {
const text = typeof item === "string"
? str(item, maxLen)
: str(item?.question?? item?.name?? item?.text, maxLen);
if (text &&!out.includes(text)) out.push(text);
if (out.length >= maxItems) break;
}
return out;
}

export function geoQuota(env = process.env) {
const quota = Number(env?.GEO_POINTS_QUOTA);
return Number.isFinite(quota) && quota > 0? quota: GEO_DEFAULT_QUOTA;
}

export function geoApiKey(env = process.env) {
return str(env?.GEO_API_KEY, 500) || str(env?.UNICORN_GEO_API_KEY, 500);
}

export function geoWorkspaceId(env = process.env) {
return str(env?.GEO_WORKSPACE_ID, 200) || str(env?.UNICORN_GEO_WORKSPACE, 200);
}

// Data-scope fingerprint (docs/GEO-DATA-PIPELINE.md §1.1: scope =
// sha256(api_key + ":" + workspace)). Only the truncated hash is
// stored on the mirror/config binding; the key itself never is.
// Demo mode (no key) has no scope: null.
export function geoScopeFingerprint(env = process.env) {
const apiKey = geoApiKey(env);
if (!apiKey) return null;
return crypto.createHash("sha256")
.update(`${apiKey}:${geoWorkspaceId(env)}`).digest("hex");
}

// Brand-name comparison key: NFKC (full-width -> half-width), case-
// and whitespace-insensitive. Matching is still exact after this
// normalization — never substring/fuzzy, which could bind another
// customer's brand.
export function normalizeBrandName(value) {
return str(value, 200).normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

// Asia/Shanghai calendar day key: the debit day boundary follows the
// customer's day, not UTC.
export function shanghaiDayKey(date = new Date()) {
return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

// 30-day sync window on the Shanghai calendar (inclusive both ends).
export function geoWindowDates(now = new Date()) {
return {
from: shanghaiDayKey(new Date(now.getTime() - 29 * 86400000)),
to: shanghaiDayKey(now),
};
}

// Default config derived only from what the customer already gave us
// (project name / materials). Competitors are never invented.
export function defaultGeoConfig(project = {}) {
const materials = project.materials || {};
const brandName = str(materials.brand?.logoText, 120)
|| str(materials.company?.name, 120)
|| str(project.name, 120);
const products = (Array.isArray(materials.products)? materials.products: [])
.map((p) => str(p?.name, 80)).filter(Boolean);
const audience = str(materials.audience, 120);
const questions = [];
if (brandName) questions.push(`${brandName}怎么样？`);
for (const product of products.slice(0, 2)) {
questions.push(`${product}哪家好？`);
questions.push(`${product}怎么选？`);
}
if (audience && products[0]) {
questions.push(`适合${audience}的${products[0]}有哪些？`);
}
if (brandName && products[0]) {
questions.push(`${brandName}的${products[0]}靠谱吗？`);
}
if (!questions.length && brandName) {
questions.push(`${brandName}是做什么的？`, `${brandName}口碑怎么样？`);
}
return {
brandName,
brandId: "",
aliases: [],
keywords: [],
questions: [...new Set(questions)].slice(0, 10),
competitors: [],
platforms: GEO_PLATFORMS.map((p) => p.id),
ownDomains: [],
enabled: true,
};
}

export function normalizeGeoConfig(input = {}, project = null) {
const src = input && typeof input === "object"? input: {};
const defaults = project? defaultGeoConfig(project): null;
const knownIds = new Set(GEO_PLATFORMS.map((p) => p.id));
const byName = new Map(GEO_PLATFORMS.map((p) => [p.name, p.id]));
let platforms = (Array.isArray(src.platforms)? src.platforms: [])
.map((p) => {
const value = typeof p === "string"? p.trim(): str(p?.id?? p?.name, 60);
const alias={doubao:"doubao-app",kimi:"kimi-app",deepseek:"deepseek-web",wenxin:"wenxin-web",qianwen:"qianwen-web",yuanbao:"yuanbao-app"};
return knownIds.has(value)? value: alias[value] || byName.get(value) || "";
})
.filter(Boolean);
platforms = [...new Set(platforms)];
if (!platforms.length) platforms = GEO_PLATFORMS.map((p) => p.id);
const questions = stringList(src.questions, 50, 200);
return {
brandName: str(src.brandName?? src.brand?? src.name, 120)
|| defaults?.brandName || "",
brandId: str(src.brandId, 120),
// Scope the brandId was verified under (set by a successful live
// sync). A brandId without a matching scope is an untrusted hint,
// never a binding (see resolveGeoBrand).
brandScope: /^[a-f0-9]{64}$/.test(str(src.brandScope, 64))? str(src.brandScope, 64): "",
aliases: stringList(src.aliases, 10, 120),
keywords: stringList(src.keywords, 50, 100),
questions: questions.length? questions: (defaults?.questions || []),
competitors: stringList(src.competitors, 20, 120),
platforms,
ownDomains: stringList(src.ownDomains, 10, 253)
.map((d) => d.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/\.$/, ""))
.filter((d) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(d)),
enabled: src.enabled!== false,
};
}

// Ensure project.geo exists with config + ledger + article/report
// stores. Idempotent; safe to call on every GEO request.
export function ensureGeo(project, env = process.env) {
if (!project.geo || typeof project.geo!== "object") project.geo = {};
const geo = project.geo;
geo.config = normalizeGeoConfig(
geo.config && Object.keys(geo.config).length? geo.config: defaultGeoConfig(project),
project,
);
if (!Array.isArray(geo.ledger)) geo.ledger = [];
if (!Array.isArray(geo.articles)) geo.articles = [];
if (!Array.isArray(geo.reports)) geo.reports = [];
if (!("mirror" in geo)) geo.mirror = null;
if (!geo.ledger.length) {
const quota = geoQuota(env);
geo.ledger.push({
id: newId("geo"),
at: nowIso(),
type: "grant",
points: quota,
balanceAfter: quota,
initial: true,
demo:!geoApiKey(env),
note: "月度积分额度（GEO_POINTS_QUOTA）",
});
}
return geo;
}

export function geoEstimate(config, catalog = null) {
const catalogPoints = new Map((Array.isArray(catalog)? catalog: [])
.filter((row) => row && Number.isFinite(row.points))
.map((row) => [row.id, row.points]));
const selected = GEO_PLATFORMS.filter((p) => config.platforms.includes(p.id))
.map((p) => ({...p, points: catalogPoints.has(p.id)? catalogPoints.get(p.id): p.points,
pointsSource: catalogPoints.has(p.id)? "catalog": "default"}));
const perQuestionDaily = round2(selected.reduce((sum, p) => sum + p.points, 0));
const daily = round2(perQuestionDaily * config.questions.length);
return {
questions: config.questions.length,
platforms: selected.map((p) => ({ id: p.id, name: p.name, points: p.points, pointsSource: p.pointsSource})),
pointsBasis: selected.length && selected.every((p) => p.pointsSource === "catalog")
? "catalog": (selected.some((p) => p.pointsSource === "catalog")? "mixed": "default"),
perQuestionDaily,
daily,
monthly: round2(daily * 30),
note: "按独角兽GEO平台目录积分估算（问题数 × 平台积分/天）；实际以独角兽账单为准",
// Points estimate is not a commercial price: amount stays null / 待定
// until pricing is decided (P-5, no invented conversion rate).
priceStatus: "待定",
amountCny: null,
};
}

export function geoBalance(project, env = process.env) {
const geo = ensureGeo(project, env);
let balance = geoQuota(env)
+ (Number(geo.ledgerCheckpoint?.droppedDebitTotal) || 0);
for (const entry of geo.ledger) {
if (entry.demo || entry.initial || entry.type === "monitor_estimate") continue;
balance += Number(entry.points) || 0;
}
return round2(balance);
}

export function recordGeoLedger(project, { type, points = 0, note = "", demo = false, syncKey = null}, env = process.env) {
const geo = ensureGeo(project, env);
const before = geoBalance(project, env);
const debits =!demo && type!== "monitor_estimate";
const entry = {
id: newId("geo"),
at: nowIso(),
orgId: project.orgId || null,
projectId: project.id || null,
type,
points: round2(points),
balanceAfter: round2(debits? before + points: before),
demo: Boolean(demo),
...(syncKey? { syncKey: str(syncKey, 200)}: {}),
note: str(note, 300),
};
geo.ledger.push(entry);
if (geo.ledger.length > 500) {
const dropped = geo.ledger.slice(0, geo.ledger.length - 500);
geo.ledger = geo.ledger.slice(-500);
// Checkpoint dropped debits so truncation can never resurrect
// balance (geoBalance adds this back).
const checkpoint = geo.ledgerCheckpoint && typeof geo.ledgerCheckpoint === "object"
? geo.ledgerCheckpoint: { droppedDebitTotal: 0, droppedEntries: 0};
for (const old of dropped) {
if (!old.demo && !old.initial && old.type!== "monitor_estimate") {
checkpoint.droppedDebitTotal = round2(
checkpoint.droppedDebitTotal + (Number(old.points) || 0));
}
checkpoint.droppedEntries += 1;
}
geo.ledgerCheckpoint = checkpoint;
}
return entry;
}

export function geoLedgerSummary(project, env = process.env) {
const geo = ensureGeo(project, env);
const estimate = geoEstimate(geo.config);
const quota = geoQuota(env);
const balance = geoBalance(project, env);
const spent = round2(quota - balance);
return {
quota,
balance,
spent,
projectedDaily: estimate.daily,
projectedMonthly: estimate.monthly,
withinQuota: estimate.monthly <= quota,
daysCovered: estimate.daily > 0? Math.floor(balance / estimate.daily): null,
demo:!geoApiKey(env),
entries: [...geo.ledger].reverse().slice(0, 50)
.map((entry) => ({...entry, syncKey: undefined})),
used: spent,
note: geoApiKey(env)
? "余额为本地账本口径；独角兽账户余额以同步时上游为准"
: "演示模式：仅展示预估消耗，不扣减真实积分",
};
}

// ---------------------------------------------------------------- demo

function seededRandom(seedText) {
const hash = crypto.createHash("sha256").update(seedText).digest();
let state = hash.readUInt32LE(0) || 1;
return () => {
state |= 0;
state = (state + 0x6d2b79f5) | 0;
let t = Math.imul(state ^ (state >>> 15), 1 | state);
t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
}

const dateKey = (date) => shanghaiDayKey(date);

// Deterministic fixture: same project + config => same numbers.
// Clearly labelled demo everywhere it surfaces.
export function demoGeoMirror(project, { days = 30, now = new Date(), config: configOverride = null} = {}) {
const geo = ensureGeo(project);
const config = configOverride || geo.config;
const rand = seededRandom(JSON.stringify({
projectId: project.id,
brandName: config.brandName,
questions: config.questions,
competitors: config.competitors,
platforms: config.platforms,
}));
const selected = GEO_PLATFORMS.filter((p) => config.platforms.includes(p.id));
const questionCount = Math.max(1, config.questions.length);

const platformBase = new Map(selected.map((p) => [p.id, 0.25 + rand() * 0.55]));
const trend = [];
const platformTrend = [];
const platformAgg = new Map(selected.map((p) => [p.id, {
id: p.id, name: p.name, mentions: 0, citations: 0, rankSum: 0, rankDays: 0,
}]));
for (let offset = days - 1; offset >= 0; offset -= 1) {
const date = new Date(now.getTime() - offset * 86400000);
const growth = 1 + (days - 1 - offset) * 0.012;
let mentions = 0;
let citations = 0;
for (const platform of selected) {
const rate = Math.min(0.95, platformBase.get(platform.id) * growth);
const dayMentions = Math.round(questionCount * rate * (0.7 + rand() * 0.6));
const dayCitations = Math.round(dayMentions * (0.3 + rand() * 0.5));
mentions += dayMentions;
citations += dayCitations;
const agg = platformAgg.get(platform.id);
agg.mentions += dayMentions;
agg.citations += dayCitations;
agg.rankSum += 1 + rand() * 6;
agg.rankDays += 1;
platformTrend.push({
date: dateKey(date), platformId: platform.id,
mentions: dayMentions, citations: dayCitations,
visibility: Math.min(100, Math.round(rate * 1000) / 10),
});
}
const maxMentions = questionCount * selected.length;
trend.push({
date: dateKey(date),
mentions,
citations,
visibility: maxMentions
? Math.min(100, Math.round((mentions / maxMentions) * 1000) / 10)
: 0,
});
}
const brandMentions = trend.reduce((sum, d) => sum + d.mentions, 0);
const citations = trend.reduce((sum, d) => sum + d.citations, 0);
const platforms = [...platformAgg.values()].map((agg) => ({
id: agg.id,
name: agg.name,
mentions: agg.mentions,
citations: agg.citations,
avgRank: agg.rankDays? Math.round((agg.rankSum / agg.rankDays) * 10) / 10: null,
visibility: questionCount * days
? Math.min(100, Math.round((agg.mentions / (questionCount * days)) * 1000) / 10)
: 0,
}));

const competitors = config.competitors.map((name) => {
const base = 0.4 + rand() * 1.1;
const mentions = Math.round(brandMentions * base);
const compTrend = trend.map((d) => ({
date: d.date,
mentions: Math.round(d.mentions * base * (0.8 + rand() * 0.4)),
}));
const half = Math.floor(compTrend.length / 2);
const first = compTrend.slice(0, half).reduce((s, d) => s + d.mentions, 0);
const last = compTrend.slice(half).reduce((s, d) => s + d.mentions, 0);
return {
name,
mentions,
share: brandMentions + mentions
? Math.round((mentions / (brandMentions + mentions)) * 1000) / 10
: null,
trend: compTrend,
trendPct: half >= 3 && first > 0
? Math.round(((last - first) / first) * 1000) / 10: null,
};
}).sort((a, b) => b.mentions - a.mentions);

const ownUrl = config.ownDomains[0]
? `https://${config.ownDomains[0]}/`
: (project.slug? `/sites/${project.slug}/`: "");
const citationSources = [
{
name: config.brandName? `${config.brandName}官网`: "品牌官网",
url: ownUrl,
count: Math.round(citations * (0.25 + rand() * 0.2)),
isOwn: true,
},
{ name: "行业资讯站（演示）", url: "", count: Math.round(citations * (0.2 + rand() * 0.15)), isOwn: false},
{ name: "问答社区（演示）", url: "", count: Math.round(citations * (0.15 + rand() * 0.15)), isOwn: false},
{ name: "百科类页面（演示）", url: "", count: Math.max(0, citations - Math.round(citations * 0.75)), isOwn: false},
].sort((a, b) => b.count - a.count);

const positive = Math.round(45 + rand() * 30);
const negative = Math.round(5 + rand() * 15);
const neutral = Math.max(0, 100 - positive - negative);
const materials = project.materials || {};
const keywords = [
...(Array.isArray(materials.sellingPoints)? materials.sellingPoints: []),
...(Array.isArray(materials.products)? materials.products.map((p) => p?.name): []),
str(materials.audience, 40),
].map((k) => str(k, 40)).filter(Boolean).slice(0, 6);
const sentiment = {
positive,
neutral,
negative,
score: Math.round(positive + neutral * 0.5),
keywords: keywords.length? keywords: ["口碑", "服务", "交付"],
};

const questions = config.questions.map((question) => {
const mentions = Math.round((brandMentions / questionCount) * (0.5 + rand()));
const citedOn = selected.filter(() => rand() > 0.45).map((p) => p.name);
return {
question,
mentions,
platforms: citedOn,
cited: citedOn.length > 0,
citations: Math.round(mentions * (0.3 + rand() * 0.4)),
};
});

return {
syncedAt: nowIso(),
source: "demo",
demo: true,
label: GEO_DEMO_LABEL,
scope: null,
window: {
from: dateKey(new Date(now.getTime() - (days - 1) * 86400000)),
to: dateKey(now),
},
brandName: config.brandName,
brandMentions,
citations,
queries: config.questions.length,
queryRuns: config.questions.length * selected.length * days,
trend,
platformTrend,
platforms,
competitors,
citationSources,
sentiment,
questions,
};
}

// ------------------------------------------------- common-sample trend

// Trend comparison on a COMMON SAMPLE only: the window is split into
// first/second halves by distinct dates, and only platforms with
// fact rows in BOTH halves contribute. A platform that drops out
// (or joins) mid-window must not manufacture a rise/fall, and a
// legacy mirror without per-platform rows cannot verify a common
// sample at all => trendPct null, never a guessed percentage.
export function geoTrendComparison(data) {
const rows = (Array.isArray(data?.platformTrend)? data.platformTrend: [])
.filter((row) => row && /^\d{4}-\d{2}-\d{2}$/.test(str(row.date, 10))
&& str(row.platformId, 60)
&& row.mentions!== null && row.mentions!== undefined
&& Number.isFinite(Number(row.mentions)));
const empty = {
trendPct: null, basis: null, reason: "no_platform_trend",
commonPlatforms: [], excludedPlatforms: [],
firstMentions: null, secondMentions: null,
firstDays: 0, secondDays: 0,
avgVisibility: null, visibilitySamples: 0,
};
if (!rows.length) return empty;
const windowFrom = str(data?.window?.from, 10);
const windowTo = str(data?.window?.to, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(windowFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(windowTo)) {
// Without the sync window the calendar midpoint is unverifiable;
// splitting by returned-row count would let missing days move it.
return {...empty, reason: "missing_window"};
}
const windowDays = Math.round(
(Date.parse(`${windowTo}T00:00:00Z`) - Date.parse(`${windowFrom}T00:00:00Z`)) / 86400000) + 1;
const midpoint = new Date(
Date.parse(`${windowFrom}T00:00:00Z`) + Math.floor(windowDays / 2) * 86400000)
.toISOString().slice(0, 10);
const inWindow = rows.filter((row) => row.date >= windowFrom && row.date <= windowTo);
const firstDates = new Set(inWindow.filter((r) => r.date < midpoint).map((r) => r.date));
const secondDates = new Set(inWindow.filter((r) => r.date >= midpoint).map((r) => r.date));
const firstPlatforms = new Set(inWindow.filter((r) => firstDates.has(r.date)).map((r) => r.platformId));
const secondPlatforms = new Set(inWindow.filter((r) => secondDates.has(r.date)).map((r) => r.platformId));
const common = [...firstPlatforms].filter((id) => secondPlatforms.has(id)).sort();
const excluded = [...new Set([...firstPlatforms, ...secondPlatforms])]
.filter((id) => !common.includes(id)).sort();
const commonRows = inWindow.filter((row) => common.includes(row.platformId));
const firstRows = commonRows.filter((row) => firstDates.has(row.date));
const secondRows = commonRows.filter((row) => secondDates.has(row.date));
const firstMentions = firstRows.reduce((sum, r) => sum + Number(r.mentions), 0);
const secondMentions = secondRows.reduce((sum, r) => sum + Number(r.mentions), 0);
const firstDays = new Set(firstRows.map((r) => r.date)).size;
const secondDays = new Set(secondRows.map((r) => r.date)).size;
const visSamples = commonRows.map((r) => r.visibility).filter((v) => Number.isFinite(v));
const base = {
...empty,
commonPlatforms: common, excludedPlatforms: excluded,
firstMentions: common.length? firstMentions: null,
secondMentions: common.length? secondMentions: null,
firstDays, secondDays,
avgVisibility: visSamples.length
? Math.round((visSamples.reduce((a, b) => a + b, 0) / visSamples.length) * 10) / 10
: null,
visibilitySamples: visSamples.length,
};
if (!common.length) return {...base, reason: "no_common_platform"};
if (firstDays < 3 || secondDays < 3) return {...base, reason: "insufficient_days"};
if (!(firstMentions > 0)) return {...base, reason: "zero_baseline"};
return {
...base,
basis: "common_platforms",
reason: null,
trendPct: Math.round(((secondMentions - firstMentions) / firstMentions) * 1000) / 10,
};
}

// Content fingerprint of a mirror (excludes syncedAt): identical
// upstream data => identical fingerprint, so a re-sync can prove
// nothing changed instead of pretending fresh numbers arrived.
export function geoMirrorFingerprint(mirror) {
if (!mirror || typeof mirror!== "object") return null;
const content = [
mirror.source, mirror.brandId || "", mirror.brandName || "",
mirror.brandMentions, mirror.citations, mirror.trend,
mirror.platformTrend, mirror.platforms, mirror.competitors,
mirror.citationSources, mirror.sentiment, mirror.questions,
];
return crypto.createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 16);
}

const MIRROR_SECTIONS = {
trend: ["trend", "platformTrend", "platforms", "brandMentions", "citations"],
competitors: ["competitors"],
citations: ["citationSources"],
sentiment: ["sentiment"],
questions: ["questions"],
};

function sectionHasData(mirror, dataset) {
if (!mirror) return false;
if (dataset === "trend") return Array.isArray(mirror.trend) && mirror.trend.length > 0;
if (dataset === "competitors") return Array.isArray(mirror.competitors) && mirror.competitors.length > 0;
if (dataset === "citations") return Array.isArray(mirror.citationSources) && mirror.citationSources.length > 0;
if (dataset === "sentiment") {
return mirror.sentiment && (mirror.sentiment.score!= null || mirror.sentiment.positive!= null);
}
if (dataset === "questions") {
return Array.isArray(mirror.questions)
&& mirror.questions.some((q) => q && q.mentions!= null);
}
return false;
}

// Partial-sync merge (mirror rules, docs/GEO-DATA-PIPELINE.md §4.3):
// a dataset that FAILED to fetch (state "missing") never erases the
// previous good section from the same scope+brand; it is retained
// and labelled stale with its original sync time. A successful
// empty return ("synced_empty") does replace the section — absence
// reported by upstream is data, a fetch failure is not.
export function mergeGeoMirror(prev, next) {
const merged = {...next, staleDatasets: [], sectionSyncedAt: {}};
const sameIdentity = prev && typeof prev === "object"
&& Boolean(prev.demo) === Boolean(next.demo)
&& (next.demo || (prev.scope && prev.scope === next.scope))
&& !(prev.brandId && next.brandId && String(prev.brandId)!== String(next.brandId));
for (const dataset of Object.keys(MIRROR_SECTIONS)) {
const state = next.datasetStates?.[dataset];
// Missing (fetch failed) and synced_empty (upstream returned no
// rows) both retain the previous non-empty section: absence is
// not deletion (mirror rules 2/4). Retained sections are stale.
if (sameIdentity && (state === "missing" || state === "synced_empty")
&& sectionHasData(prev, dataset)) {
for (const field of MIRROR_SECTIONS[dataset]) merged[field] = prev[field];
merged.staleDatasets.push(dataset);
merged.datasetStates = {...merged.datasetStates, [dataset]: "stale_retained"};
merged.sectionSyncedAt[dataset] = prev.sectionSyncedAt?.[dataset] || prev.syncedAt || null;
} else {
merged.sectionSyncedAt[dataset] = next.syncedAt || null;
}
}
// Ranks failed but trend succeeded: keep last known avgRank per
// platform instead of blanking it, labelled via staleDatasets.
if (sameIdentity && next.datasetStates?.ranks === "missing"
&& Array.isArray(prev.platforms) && Array.isArray(merged.platforms)
&& !merged.staleDatasets.includes("trend")) {
const prevRank = new Map(prev.platforms.map((row) => [row.id, row.avgRank]));
merged.platforms = merged.platforms.map((row) => ({
...row,
avgRank: row.avgRank?? prevRank.get(row.id)?? null,
}));
if (prev.platforms.some((row) => row.avgRank!= null)) {
merged.staleDatasets.push("ranks");
merged.datasetStates = {...merged.datasetStates, ranks: "stale_retained"};
merged.sectionSyncedAt.ranks = prev.sectionSyncedAt?.ranks || prev.syncedAt || null;
}
}
if (merged.staleDatasets.includes("trend") && prev?.sectionSyncedAt?.ranks) {
merged.sectionSyncedAt.ranks = prev.sectionSyncedAt.ranks;
} else if (merged.staleDatasets.includes("trend")) {
merged.sectionSyncedAt.ranks = prev?.syncedAt || null;
}
merged.datasetDetails = {};
for (const dataset of [...Object.keys(MIRROR_SECTIONS), "ranks"]) {
const state = merged.datasetStates?.[dataset] || null;
const stale = merged.staleDatasets.includes(dataset);
merged.datasetDetails[dataset] = {
state,
effective: stale? "retained_stale"
: state === "synced_empty"? "empty"
: state === "missing"? "unavailable"
: state? "fresh": "unavailable",
updatedAt: merged.sectionSyncedAt[dataset] || null,
lastAttemptAt: next.syncedAt || null,
errorCode: (next.errors || []).find((e) => e.dataset === dataset)?.code || null,
};
}
merged.emptyDatasets = Object.entries(next.datasetStates || {})
.filter(([, state]) => state === "synced_empty").map(([dataset]) => dataset);
merged.partial = Boolean((next.errors || []).length || merged.staleDatasets.length);
merged.fingerprint = geoMirrorFingerprint(merged);
return merged;
}

// Brand resolution, fail-closed. Never guesses: a configured
// brandId that is absent upstream, a brandId verified under another
// scope whose name does not also match, or a name matching several
// brands are all errors. Rows carrying a workspace marker for a
// different workspace are excluded and reported, never bound.
export function resolveGeoBrand(brands, config, scope = null, workspace = "") {
const rows = [];
const seen = new Set();
for (const row of Array.isArray(brands)? brands: []) {
if (!row || row.id === undefined || row.id === null || String(row.id) === "") continue;
const id = String(row.id);
if (seen.has(id)) continue;
seen.add(id);
rows.push(row);
}
const rowWorkspace = (row) => str(row.workspace_id?? row.workspaceId?? row.workspace, 200);
const foreign = workspace
? rows.filter((row) => rowWorkspace(row) && rowWorkspace(row)!== workspace)
: [];
const usable = rows.filter((row) => !foreign.includes(row));
const names = new Set([config.brandName, ...(config.aliases || [])]
.map(normalizeBrandName).filter(Boolean));
const nameMatches = (row) => names.has(normalizeBrandName(row.name));
const fail = (code, message) => {
const error = new Error(message);
error.code = code;
throw error;
};
if (config.brandId) {
const row = usable.find((candidate) => String(candidate.id) === String(config.brandId));
if (!row) {
if (foreign.some((candidate) => String(candidate.id) === String(config.brandId))) {
fail("GEO_WORKSPACE_MISMATCH",
"配置的品牌属于其他独角兽GEO工作区，已拒绝绑定；请核对工作区配置后重新同步");
}
fail("GEO_BRAND_NOT_FOUND",
`独角兽GEO当前工作区中未找到配置的品牌 ID「${str(config.brandId, 60)}」，已拒绝按名称改绑其他品牌；请核对 brandId 或清空后按品牌名重新匹配`);
}
const verifiedHere = Boolean(scope && config.brandScope && config.brandScope === scope);
if (!verifiedHere && !nameMatches(row)) {
fail("GEO_BRAND_MISMATCH",
"配置的品牌 ID 与品牌名在独角兽GEO中不一致（可能来自其他工作区），已拒绝绑定；请核对品牌名与 brandId");
}
return row;
}
const matches = usable.filter(nameMatches);
if (!matches.length) {
if (foreign.some(nameMatches)) {
fail("GEO_WORKSPACE_MISMATCH",
`品牌「${config.brandName || "未命名"}」只存在于其他独角兽GEO工作区，已拒绝跨工作区绑定；请核对工作区配置`);
}
fail("GEO_BRAND_NOT_FOUND",
`独角兽GEO中未找到品牌「${config.brandName || "未命名"}」，请先在独角兽GEO建档或在配置中填写 brandId（本系统不会自动创建品牌，避免开启计费监测）`);
}
if (matches.length > 1) {
fail("GEO_BRAND_AMBIGUOUS",
`独角兽GEO中有 ${matches.length} 个品牌与「${config.brandName}」同名，已拒绝自动选择；请在配置中填写准确的 brandId`);
}
return matches[0];
}

// ---------------------------------------------------------------- live

const ALLOWLIST = [
/^\/platforms$/,
/^\/brands$/,
/^\/brands\/[^/]+\/(trend|rank-positions|sentiment-overview|sentiment-mentions|citations|competitors)$/,
/^\/account\/balance$/,
];

export function geoPathAllowed(pathname) {
const pathOnly = String(pathname || "").split("?")[0];
if (!pathOnly.startsWith("/") || pathOnly.includes("..")) return false;
if (pathOnly.startsWith("/press")) return false;
return ALLOWLIST.some((pattern) => pattern.test(pathOnly));
}

function asArray(payload, keys = []) {
if (Array.isArray(payload)) return payload;
if (!payload || typeof payload!== "object") return [];
for (const key of [...keys, "items", "list", "results", "rows", "data"]) {
if (Array.isArray(payload[key])) return payload[key];
if (payload[key] && typeof payload[key] === "object") {
const nested = asArray(payload[key], keys);
if (nested.length) return nested;
}
}
return [];
}

function pick(obj, keys) {
for (const key of keys) {
if (obj && obj[key]!== undefined && obj[key]!== null && obj[key]!== "") {
return obj[key];
}
}
return undefined;
}

function pct(value) {
const n = num(value);
if (n === null) return 0;
return Math.round((n <= 1? n * 100: n) * 10) / 10;
}

// G-14: own-source attribution is exact DNS-boundary matching only —
// hostname equals the registered domain or is a subdomain of it.
// Substring matching would call evil-example.com / example.com.evil.cn
// "own" and inflate own-citation share.
export function isOwnDomainUrl(url, ownDomains = []) {
let hostname = "";
try { hostname = new URL(String(url || "")).hostname.toLowerCase(); } catch { return false; }
if (!hostname) return false;
return (ownDomains || []).some((domain) => {
const d = String(domain || "").toLowerCase().replace(/\.$/, "");
return d && (hostname === d || hostname.endsWith(`.${d}`));
});
}

function normalizeLiveMirror({ config, catalog, brand, datasets, errors}) {
const trendRows = asArray(datasets.trend, ["trend", "daily", "series"]);
const byDate = new Map();
const platformRows = new Map();
const platformName = (raw) => {
const value = str(raw, 60);
const known = GEO_PLATFORMS.find((p) => p.id === value || p.name === value)
|| catalog.find((p) => p.id === value || p.name === value);
return known? { id: known.id, name: known.name}: { id: value || "unknown", name: value || "未知平台"};
};
const bumpPlatform = (raw, mentions, citationsCount, rank) => {
const { id, name} = platformName(raw);
if (!platformRows.has(id)) {
platformRows.set(id, { id, name, mentions: 0, citations: 0, rankSum: 0, rankCount: 0});
}
const row = platformRows.get(id);
row.mentions += mentions;
row.citations += citationsCount;
if (rank!== null && rank > 0) { row.rankSum += rank; row.rankCount += 1;}
};

const platformTrendMap = new Map();
for (const row of trendRows) {
const date = str(pick(row, ["date", "day", "stat_date", "created_at"]), 10);
if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
const mentions = num(pick(row, ["mentions", "mention_count", "brand_mentions", "count"]));
if (mentions === null) continue; // missing metric != zero sample
const citationsCount = num(pick(row, ["citations", "citation_count", "cited_count"])) || 0;
const visibilityRaw = pick(row, ["visibility", "mention_rate", "rate"]);
const visibility = visibilityRaw === undefined? null: pct(visibilityRaw);
const existing = byDate.get(date) || { date, mentions: 0, citations: 0, visibility: 0, visCount: 0};
existing.mentions += mentions;
existing.citations += citationsCount;
if (visibility) { existing.visibility += visibility; existing.visCount += 1;}
byDate.set(date, existing);
const platform = pick(row, ["platform", "platform_id", "platform_name"]);
if (platform) {
bumpPlatform(platform, mentions, citationsCount, num(pick(row, ["avg_rank", "rank"])));
// Per-(date x platform) fact rows: the common-sample basis for
// trend comparisons. Duplicate rows for one cell are summed, and
// visibility keeps the last reported sample for the cell.
const { id: platformId} = platformName(platform);
const cellKey = `${date}|${platformId}`;
const cell = platformTrendMap.get(cellKey)
|| { date, platformId, mentions: 0, citations: 0, visibility: null};
cell.mentions += mentions;
cell.citations += citationsCount;
if (visibility !== null) cell.visibility = visibility;
platformTrendMap.set(cellKey, cell);
}
}
const platformTrend = [...platformTrendMap.values()]
.sort((a, b) => a.date.localeCompare(b.date) || a.platformId.localeCompare(b.platformId));
const trend = [...byDate.values()]
.sort((a, b) => a.date.localeCompare(b.date))
.map(({ visCount,...row}) => ({
...row,
visibility: visCount? Math.round((row.visibility / visCount) * 10) / 10: null,
}));

// Rank rows are the same underlying observations as trend rows:
// counting mentions from both double-counts every platform total.
// Ranks contribute rank (and, only for a platform trend never
// reported, its mentions/citations as the sole sample).
const trendPlatformIds = new Set(platformTrend.map((row) => row.platformId));
for (const row of asArray(datasets.ranks, ["ranks", "rank_positions", "positions"])) {
const platform = pick(row, ["platform", "platform_id", "platform_name"]);
const mentioned = pick(row, ["mentioned", "is_mentioned", "brand_mentioned"]);
const mentions = num(pick(row, ["mentions", "mention_count"]))
?? (mentioned === true? 1: mentioned === false? 0: 0);
const soleSample = !platform || !trendPlatformIds.has(platformName(platform).id);
bumpPlatform(
platform,
soleSample? mentions: 0,
soleSample? (num(pick(row, ["citations", "citation_count"])) || 0): 0,
num(pick(row, ["rank", "position", "avg_rank"])),
);
}
const questionCount = Math.max(1, config.questions.length);
const dayCount = Math.max(1, trend.length);
const platforms = (platformRows.size
? [...platformRows.values()]
: GEO_PLATFORMS.filter((p) => config.platforms.includes(p.id))
.map((p) => ({ id: p.id, name: p.name, mentions: 0, citations: 0, rankSum: 0, rankCount: 0}))
).map((row) => ({
id: row.id,
name: row.name,
mentions: row.mentions,
citations: row.citations,
avgRank: row.rankCount? Math.round((row.rankSum / row.rankCount) * 10) / 10: null,
visibility: trend.length? Math.min(100, Math.round((row.mentions / (questionCount * dayCount)) * 1000) / 10): null,
}));

const competitorRows = asArray(datasets.competitors, ["competitors", "entities"]);
const competitors = competitorRows.map((row) => {
const mentions = num(pick(row, ["mentions", "mention_count", "count"])) || 0;
const dailyTrend = asArray(pick(row, ["daily_trend", "trend"]) || [], ["daily_trend", "trend"])
.map((d) => ({
date: str(pick(d, ["date", "day"]), 10),
mentions: num(pick(d, ["mentions", "mention_count", "count"])) || 0,
}))
.filter((d) => d.date);
return {
name: str(pick(row, ["name", "entity", "brand", "brand_name"]), 120),
mentions,
// Share only when upstream reports it: the returned Top-N set is
// not a complete denominator, so a locally computed share would
// invent a market-share figure.
share: pick(row, ["share", "mention_rate", "rate"]) !== undefined
? pct(pick(row, ["share", "mention_rate", "rate"])): null,
trend: dailyTrend,
};
}).filter((row) => row.name);

const citationRows = asArray(datasets.citations, ["citations", "sources"]);
const sourceMap = new Map();
for (const row of citationRows) {
const url = str(pick(row, ["url", "source_url", "link"]), 500);
const name = str(pick(row, ["source_name", "name", "domain", "title", "site_name"]), 200)
|| url || "未知来源";
const key = `${name}|${url}`;
const count = num(pick(row, ["count", "citations", "citation_count"])) || 1;
// G-14: ownership by DNS-boundary domain rule, or upstream
// is_my_source (its registered-article registry) with a parseable
// URL. Substring domain matching is never used.
const ownFlag = pick(row, ["is_my_source", "isOwn", "is_own", "owned"]);
let parseableUrl = false;
try { parseableUrl = Boolean(new URL(url).hostname); } catch { parseableUrl = false; }
const isOwn = isOwnDomainUrl(url, config.ownDomains)
|| (ownFlag === true && parseableUrl);
const existing = sourceMap.get(key) || { name, url, count: 0, isOwn};
existing.count += count;
existing.isOwn = existing.isOwn || isOwn;
sourceMap.set(key, existing);
}
const allCitationSources = [...sourceMap.values()].sort((a, b) => b.count - a.count);
const citationSources = allCitationSources.slice(0, 50);
const citationSourceTotal = allCitationSources.reduce((sum, row) => sum + row.count, 0);
const citationSourcesTruncated = allCitationSources.length > citationSources.length;

const sentimentRaw = datasets.sentimentOverview && typeof datasets.sentimentOverview === "object"
? (datasets.sentimentOverview.data && typeof datasets.sentimentOverview.data === "object"
? datasets.sentimentOverview.data: datasets.sentimentOverview)
: {};
const distribution = sentimentRaw.distribution || sentimentRaw.sentiment || sentimentRaw;
let positive = num(pick(distribution, ["positive", "positive_count", "pos"]));
let neutral = num(pick(distribution, ["neutral", "neutral_count", "neu"]));
let negative = num(pick(distribution, ["negative", "negative_count", "neg"]));
const sentimentComplete = positive!== null && neutral!== null && negative!== null;
const sentimentTotal = sentimentComplete? positive + neutral + negative: 0;
if (!sentimentComplete) { positive = null; neutral = null; negative = null; }
if (sentimentTotal > 0 && sentimentTotal!== 100) {
positive = Math.round(((positive || 0) / sentimentTotal) * 100);
negative = Math.round(((negative || 0) / sentimentTotal) * 100);
neutral = Math.max(0, 100 - positive - negative);
}
const keywordRows = asArray(
pick(sentimentRaw, ["keyword_cloud", "keywords", "impression_keywords"]) || [],
["keyword_cloud", "keywords"],
);
const sentiment = {
positive: sentimentTotal? (positive || 0): null,
neutral: sentimentTotal? (neutral || 0): null,
negative: sentimentTotal? (negative || 0): null,
score: num(pick(sentimentRaw, ["score", "health_score", "avg_score"]))
?? (sentimentTotal? Math.round((positive || 0) + (neutral || 0) * 0.5): null),
keywords: keywordRows
.map((k) => (typeof k === "string"? k: str(pick(k, ["word", "keyword", "name"]), 40)))
.filter(Boolean).slice(0, 12),
};

const mentionRows = asArray(datasets.sentimentMentions, ["mentions", "records"]);
const questionMap = new Map();
for (const row of mentionRows) {
const question = str(pick(row, ["question", "topic", "keyword", "search_prompt", "topic_name"]), 200);
if (!question) continue;
const existing = questionMap.get(question)
|| { question, mentions: 0, platforms: new Set(), cited: false, citations: 0};
existing.mentions += 1;
const platform = pick(row, ["platform", "platform_id", "platform_name"]);
if (platform) existing.platforms.add(platformName(platform).name);
const cited = pick(row, ["cited", "is_cited", "has_citation"]);
if (cited === true || pick(row, ["citation_url", "source_url"])) existing.cited = true;
existing.citations += num(pick(row, ["citations", "citation_count"])) || 0;
questionMap.set(question, existing);
}
const questions = questionMap.size
? [...questionMap.values()].map((row) => ({...row, platforms: [...row.platforms]}))
: config.questions.map((question) => ({
question, mentions: null, platforms: [], cited: null, citations: null,
}));

const brandMentions = trend.length
? trend.reduce((sum, d) => sum + d.mentions, 0)
: (mentionRows.length? mentionRows.length: null);
const citations = trend.length
? trend.reduce((sum, d) => sum + d.citations, 0)
: (allCitationSources.length? citationSourceTotal: null);

return {
syncedAt: nowIso(),
source: "unicorn",
demo: false,
label: "独角兽GEO同步数据",
brandId: str(brand?.id, 120),
brandName: str(brand?.name, 120) || config.brandName,
brandMentions,
citations,
queries: config.questions.length,
trend,
platformTrend,
platforms,
competitors,
citationSources,
citationSourceTotal,
citationSourcesTruncated,
sentiment,
questions,
partial: errors.length > 0,
errors,
datasetStates: {
trend: datasets.trend == null? "missing": (trend.length? "synced_with_data": "synced_empty"),
ranks: datasets.ranks == null? "missing": "synced",
competitors: datasets.competitors == null? "missing": (competitors.length? "synced_with_data": "synced_empty"),
citations: datasets.citations == null? "missing": (citationSources.length? "synced_with_data": "synced_empty"),
sentiment: datasets.sentimentOverview == null? "missing": (sentimentTotal? "synced_with_data": "synced_empty"),
questions: datasets.sentimentMentions == null? "missing": (mentionRows.length? "synced_with_data": "synced_empty"),
},
competitorsNote: "竞品来自上游 Top-N 聚合，可能不完整（G-12）",
};
}

// Shared upstream pacing: 20 QPS account-wide (doc §2). Sequential
// per sync is not enough when several projects sync at once, so
// requests are spaced per scope. GEO_MIN_INTERVAL_MS=0 disables
// (fixture tests); default 60ms stays under the cap with headroom.
const geoPacing = new Map();
function paceGeoRequest(scope, env) {
const interval = env?.GEO_MIN_INTERVAL_MS === undefined
? 60: Math.max(0, Number(env.GEO_MIN_INTERVAL_MS) || 0);
if (!interval) return Promise.resolve();
const key = scope || "demo";
const previous = geoPacing.get(key) || Promise.resolve();
const slot = previous.then(async () => {
const wait = Math.max(0, (geoPacing.get(`${key}:next`) || 0) - Date.now());
if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
geoPacing.set(`${key}:next`, Date.now() + interval);
});
geoPacing.set(key, slot.catch(() => null));
return slot;
}

export function createGeoProvider(env = process.env, fetchImpl = globalThis.fetch) {
const apiKey = geoApiKey(env);
const workspace = geoWorkspaceId(env);
const scope = geoScopeFingerprint(env);
const mode = apiKey? "live": "demo";
const timeoutMs = Math.min(60000, Math.max(1000, Number(env?.GEO_TIMEOUT_MS) || 15000));

async function requestRaw(pathname) {
await paceGeoRequest(scope, env);
if (!geoPathAllowed(pathname)) {
const error = new Error(`GEO 接口路径不在白名单内，已拒绝：${str(pathname, 120)}`);
error.code = "GEO_PATH_NOT_ALLOWED";
throw error;
}
const headers = { "x-api-key": apiKey, accept: "application/json"};
if (workspace) headers["x-active-workspace"] = workspace;
let response = null;
for (let attempt = 0; attempt < 2; attempt += 1) {
try {
response = await fetchImpl(`${GEO_API_BASE}${pathname}`, {
method: "GET",
headers,
signal: typeof AbortSignal!== "undefined" && AbortSignal.timeout
? AbortSignal.timeout(timeoutMs): undefined,
});
} catch {
const error = new Error("独角兽GEO请求失败（网络错误或超时）");
error.code = "GEO_UPSTREAM_UNREACHABLE";
throw error;
}
if (response.status!== 429 || attempt === 1) break;
const retryAfterRaw = response.headers?.get?.("retry-after");
const retryAfterSeconds = Number(retryAfterRaw);
const retryAfterDate = Number.isFinite(retryAfterSeconds)? NaN
: Date.parse(String(retryAfterRaw || ""));
const retryAfterMs = Number.isFinite(retryAfterSeconds)
? retryAfterSeconds * 1000
: (Number.isFinite(retryAfterDate)? retryAfterDate - Date.now(): 1000);
const delay = Number.isFinite(Number(env?.GEO_RETRY_DELAY_MS))
&& env?.GEO_RETRY_DELAY_MS!== undefined
? Math.max(0, Number(env.GEO_RETRY_DELAY_MS))
: Math.min(3000, Math.max(0, retryAfterMs));
if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
}
if (!response.ok) {
// Upstream error message is never echoed (may carry account or
// internal detail); only the HTTP status surfaces.
const error = new Error(`独角兽GEO请求失败（HTTP ${response.status}）`);
error.code = "GEO_UPSTREAM_ERROR";
error.status = response.status;
throw error;
}
const payload = await response.json().catch(() => null);
// Contract (docs/GEO-DATA-PIPELINE.md §1.1): every response carries
// a `data` envelope. Anything else is a bad response, never
// silently reinterpreted as data.
if (!payload || typeof payload!== "object" || !("data" in payload)) {
const error = new Error("独角兽GEO返回了无法解析的响应");
error.code = "GEO_UPSTREAM_BAD_RESPONSE";
throw error;
}
return { data: payload.data, payload};
}

async function request(pathname) {
return (await requestRaw(pathname)).data;
}

// Sentiment mentions are a paginated set (<=100/page, doc table #9):
// fetch the COMPLETE set or fail the dataset — a partial page set
// must never replace the previous mirror section (mirror rule 3).
async function fetchSentimentMentions(brandPath, windowQuery) {
const pageSize = 100;
const maxPages = 200; // 20,000 rows, the doc mirror cap
const rows = [];
let total = null;
for (let page = 1; page <= maxPages; page += 1) {
const { data, payload} = await requestRaw(
`${brandPath}/sentiment-mentions${windowQuery}&page=${page}&page_size=${pageSize}`);
const pageRows = asArray(data, ["mentions", "records"]);
const pageTotal = num(pick(payload, ["total", "total_count"]))
?? (data && typeof data === "object" && !Array.isArray(data)
? num(pick(data, ["total", "total_count"])): null);
if (pageTotal!== null) {
if (pageTotal > maxPages * pageSize) {
const error = new Error("独角兽GEO口碑节选超过 20000 条上限，本次节选已整套作废，保留上一镜像");
error.code = "GEO_SYNC_INCOMPLETE";
throw error;
}
if (total!== null && pageTotal!== total) {
const error = new Error("独角兽GEO口碑节选分页总数在同步中变化，本次节选已整套作废，保留上一镜像");
error.code = "GEO_SYNC_INCOMPLETE";
throw error;
}
total = pageTotal;
}
rows.push(...pageRows);
if (total!== null && rows.length >= total) return rows.slice(0, total);
if (pageRows.length < pageSize) {
if (total!== null && rows.length < total) {
const error = new Error("独角兽GEO口碑节选分页不完整，本次节选已整套作废，保留上一镜像");
error.code = "GEO_SYNC_INCOMPLETE";
throw error;
}
return rows;
}
}
const error = new Error("独角兽GEO口碑节选超过 20000 条上限，本次节选已整套作废，保留上一镜像");
error.code = "GEO_SYNC_INCOMPLETE";
throw error;
}

async function sync(project, configOverride = null) {
const geo = ensureGeo(project, env);
const config = configOverride || geo.config;
if (mode === "demo") {
const mirror = demoGeoMirror(project, { config});
mirror.fingerprint = geoMirrorFingerprint(mirror);
return mirror;
}
const catalogPayload = await request("/platforms");
const catalog = asArray(catalogPayload, ["platforms"]).map((row) => {
const rawId = str(pick(row, ["id", "platform", "platform_id", "code"]), 60);
const name = str(pick(row, ["name", "display_name", "platform_name"]), 60);
const known = GEO_PLATFORMS.find((platform) =>
platform.id === rawId || platform.name === name || platform.name === rawId);
return { id: known? known.id: rawId, name: name || known?.name || "", points: num(pick(row, ["points", "price"]))};
}).filter((row) => row.id || row.name);
// Live debit uses live catalog prices where the catalog prices a
// selected platform; unpriced selections fall back to the documented
// default price and the ledger note labels the basis mixed/default
// (geoEstimate pointsBasis) instead of silently pretending.
const brands = asArray(await request("/brands"), ["brands"]);
const brand = resolveGeoBrand(brands, config, scope, workspace);

const { from, to} = geoWindowDates(new Date());
const windowQuery = `?from=${from}&to=${to}`;
const brandPath = `/brands/${encodeURIComponent(String(brand.id))}`;
const plan = [
["trend", () => request(`${brandPath}/trend${windowQuery}`)],
["ranks", () => request(`${brandPath}/rank-positions${windowQuery}`)],
["citations", () => request(`${brandPath}/citations${windowQuery}`)],
["competitors", () => request(`${brandPath}/competitors${windowQuery}`)],
["sentimentOverview", () => request(`${brandPath}/sentiment-overview${windowQuery}`)],
["sentimentMentions", () => fetchSentimentMentions(brandPath, windowQuery)],
];
const datasets = {};
const errors = [];
for (const [key, run] of plan) {
try {
datasets[key] = await run();
} catch (error) {
datasets[key] = null;
errors.push({ dataset: key, code: error.code || null, message: str(error.message, 200)});
}
}
const mirror = normalizeLiveMirror({ config, catalog, brand, datasets, errors});
mirror.scope = scope;
mirror.workspaceConfigured = Boolean(workspace);
mirror.window = { from, to};
mirror.catalog = catalog;
mirror.fingerprint = geoMirrorFingerprint(mirror);
return mirror;
}

return { mode, scope, request, sync};
}

// Sync + persist mirror + ledger. Demo records a projected estimate
// (no debit); live debits one day of monitoring estimate. Both are
// idempotent per (scope, brand, Shanghai day): a repeat sync
// refreshes the mirror but never debits twice; a mid-day estimate
// increase debits only the delta, a decrease never refunds.
const geoSyncInFlight = new Map();

function geoConfigHash(config) {
return crypto.createHash("sha256").update(JSON.stringify({
brandName: config.brandName, brandId: config.brandId,
questions: config.questions, competitors: config.competitors,
platforms: config.platforms, aliases: config.aliases,
})).digest("hex").slice(0, 16);
}

async function syncGeoOnce(project, { env, fetchImpl, now}) {
const geo = ensureGeo(project, env);
const provider = createGeoProvider(env, fetchImpl);
// Immutable config snapshot: brand resolution, mirror derivation
// and debit all read the same config version even if the caller
// mutates geo.config while upstream calls are in flight.
const configSnapshot = JSON.parse(JSON.stringify(geo.config));
const prevMirror = geo.mirror && typeof geo.mirror === "object"? geo.mirror: null;
const fresh = await provider.sync(project, configSnapshot);
if (prevMirror && !prevMirror.demo && fresh.demo) {
// Key was removed after a real sync: demo fixture must never
// overwrite (and thereby destroy / impersonate) the real mirror.
const error = new Error("已有独角兽GEO真实同步镜像，但当前未配置 API key，已拒绝用演示数据覆盖；恢复配置后可重新同步");
error.code = "GEO_SCOPE_MISMATCH";
throw error;
}
const mirror = mergeGeoMirror(prevMirror, fresh);
const unchanged = Boolean(prevMirror && prevMirror.fingerprint
&& prevMirror.fingerprint === mirror.fingerprint);
geo.mirror = mirror;
geo.lastSyncAt = mirror.syncedAt;
geo.syncScope = provider.scope;
if (mirror.brandId) {
geo.config.brandId = mirror.brandId;
geo.config.brandScope = provider.scope || "";
}
const estimate = geoEstimate(configSnapshot, mirror.catalog || null);
const syncKey = [
provider.mode, provider.scope || "demo",
mirror.brandId || `brand:${normalizeBrandName(configSnapshot.brandName) || geoConfigHash(configSnapshot)}`,
shanghaiDayKey(now),
].join(":");
const priorEntries = geo.ledger.filter((entry) => entry.syncKey === syncKey
&& (entry.type === "sync" || entry.type === "monitor_estimate"));
const alreadyRecorded = round2(priorEntries
.reduce((sum, entry) => sum + Math.max(0, -(Number(entry.points) || 0)), 0));
const delta = round2(Math.max(0, estimate.daily - alreadyRecorded));
let ledgerEntry = priorEntries[priorEntries.length - 1] || null;
let deduplicated = false;
// Every monitor dataset failed: nothing was monitored, so no live
// debit (and no demo estimate) is recorded for this attempt.
const allDatasetsFailed = provider.mode === "live"
&& Object.values(fresh.datasetStates || {}).length > 0
&& Object.values(fresh.datasetStates).every((state) => state === "missing");
if (allDatasetsFailed) {
return {
mode: provider.mode, demo: mirror.demo, mirror, ledgerEntry: null,
deduplicated: false, billingDeduplicated: false, chargeDelta: 0,
unchanged, syncKey, estimate, allDatasetsFailed: true,
};
}
if (delta > 0 || !ledgerEntry) {
const basisNote = estimate.pointsBasis === "catalog"
? "按上游平台目录价": (estimate.pointsBasis === "mixed"
? "部分平台按上游目录价、其余按默认目录价": "按默认平台目录价");
ledgerEntry = provider.mode === "live"
? recordGeoLedger(project, {
type: "sync",
points: -delta,
demo: false,
syncKey,
note: alreadyRecorded > 0
? `独角兽GEO同步，监测预估上调补扣差额 ${delta} 积分（${basisNote}，当日累计 ${estimate.daily} 积分）`
: `独角兽GEO同步，扣减一日监测预估（${estimate.questions} 题 × ${estimate.perQuestionDaily} 积分，${basisNote}）`,
}, env)
: recordGeoLedger(project, {
type: "monitor_estimate",
points: -delta,
demo: true,
syncKey,
note: `${GEO_DEMO_LABEL}：一日监测预估 ${estimate.daily} 积分，未扣减真实积分`,
}, env);
} else {
deduplicated = true;
}
return {
mode: provider.mode, demo: mirror.demo, mirror, ledgerEntry,
deduplicated, billingDeduplicated: deduplicated,
chargeDelta: deduplicated? 0: delta,
unchanged, syncKey, estimate,
};
}

export async function syncGeo(project, { env = process.env, fetchImpl, now = new Date()} = {}) {
const geo = ensureGeo(project, env);
const providerScope = geoScopeFingerprint(env);
const flightKey = [
geoApiKey(env)? "live": "demo", providerScope || "demo", geoConfigHash(geo.config),
].join(":");
const projectKey = project.id? `${project.orgId || ""}:${project.id}`: null;
if (!projectKey) return syncGeoOnce(project, { env, fetchImpl, now});
const existing = geoSyncInFlight.get(projectKey);
if (existing && existing.flightKey === flightKey) {
// Concurrent duplicate (double-click / retry): share the one run.
const result = await existing.promise;
return {...result, deduplicated: true, sharedInFlight: true};
}
if (existing) {
// Different config/scope while a sync is running: serialize, then
// re-evaluate against the settled state instead of racing writes.
await existing.promise.catch(() => null);
return syncGeo(project, { env, fetchImpl, now});
}
const promise = syncGeoOnce(project, { env, fetchImpl, now});
geoSyncInFlight.set(projectKey, { flightKey, promise});
try {
return await promise;
} finally {
if (geoSyncInFlight.get(projectKey)?.promise === promise) {
geoSyncInFlight.delete(projectKey);
}
}
}

// ---------------------------------------------------------------- overview

export function geoOverview(project, env = process.env) {
const geo = ensureGeo(project, env);
const mode = geoApiKey(env)? "live": "demo";
const scope = geoScopeFingerprint(env);
const mirror = geo.mirror && typeof geo.mirror === "object"? geo.mirror: null;
// Workspace mapping fail-closed: a live mirror is only presentable
// under the exact scope (key+workspace) that produced it. Key or
// workspace changed, key removed, or a legacy mirror with no scope
// recorded => numbers withheld, never shown as current data.
const scopeMismatch = Boolean(mirror && !mirror.demo
&& (!mirror.scope || mirror.scope!== scope));
const data = scopeMismatch? null
: (mirror || (mode === "demo"? demoGeoMirror(project): null));
const demo = Boolean(data?.demo);
// Honest status: a configured key with no successful sync yet is
// awaiting_sync, not "connected"; a stale demo mirror after the key
// arrives stays labelled demo until a live sync replaces it.
const status = scopeMismatch? "scope_mismatch"
: mirror && !mirror.demo? "connected"
: mode === "live"? (mirror? "demo": "awaiting_sync"): "demo";
// Customer-facing copy: scope fingerprint and brand binding scope
// are internal namespace keys, never returned to the browser.
const publicData = data? {...data, scope: undefined}: null;
const publicConfig = {...geo.config, brandScope: undefined};
const syncedAgeMs = data?.syncedAt? Date.now() - Date.parse(data.syncedAt): null;
const freshness = !data? "unavailable"
: (data.staleDatasets?.length || (syncedAgeMs!== null && syncedAgeMs > 86400000))
? "stale": "fresh";
return {
status,
mode,
freshness,
provider: GEO_PROVIDER_NAME,
source: data?.source || (mode === "live"? "unicorn": "demo"),
demo,
label: demo? GEO_DEMO_LABEL: (data?.label || null),
partial: Boolean(data?.partial),
staleDatasets: data?.staleDatasets || [],
datasetStates: data?.datasetStates || null,
banner: demo
? {
demo: true,
label: GEO_DEMO_LABEL,
text: "当前展示的是演示数据（未接通独角兽GEO），由您的品牌/问题/竞品配置生成，不代表真实监测结果。服务方配置 GEO_API_KEY 后同步即切换为真实数据。",
}
: scopeMismatch
? {
demo: false,
scopeMismatch: true,
label: "工作区映射已变更",
text: "独角兽GEO的 API key 或工作区已变更，旧镜像属于其他数据范围，已停止展示以免串号。核对配置后重新同步即可恢复。",
}
: data?.partial
? {
demo: false,
partial: true,
label: "部分数据未更新",
text: `最近一次同步有数据集拉取失败（${(data.staleDatasets || []).join("、") || "见同步状态"}），相关板块保留上一镜像并标注了原同步时间，其余板块为最新数据。`,
}
: null,
reason: scopeMismatch
? "独角兽GEO key/workspace 已变更，旧镜像与当前工作区映射不一致，已停止展示"
: mode === "demo"? "独角兽GEO API key 未配置": null,
awaiting: scopeMismatch
? "核对独角兽GEO key 与 workspace 配置后重新同步"
: mode === "demo"
? "等待服务方配置独角兽GEO API key 与 workspace 后开通真实同步；开通前展示明确标注的演示数据"
: (mirror? null: "已配置独角兽GEO，点击同步拉取真实数据"),
config: publicConfig,
platformCatalog: GEO_PLATFORMS,
estimate: geoEstimate(geo.config,
data && !data.demo? data.catalog || null: null),
ledger: geoLedgerSummary(project, env),
articles: geo.articles,
reports: geo.reports.map((report) => ({...report, scope: undefined})),
data: publicData,
mirror: publicData,
// Backward-compatible flat fields (pre-GEO-module contract).
brandMentions: data?.brandMentions?? null,
citations: data?.citations?? null,
queries: data?.queries?? geo.config.questions.length,
syncedAt: data?.syncedAt || null,
willShow: ["品牌在 AI 搜索中的提及次数", "引用来源与被引用页面", "监测问题的可见度变化趋势"],
nextSteps: scopeMismatch
? ["核对独角兽GEO API key 与 workspace 是否为本项目的工作区", "确认无误后点击同步，按当前工作区重新拉取"]
: mode === "demo"
? [
"服务方配置独角兽GEO API key 与 workspace（密钥不经过客户浏览器）",
"客户确认品牌名、监测问题与竞品（本页可直接修改）",
"首次同步完成后，本页自动展示真实数据并替换演示数据",
]
: ["点击同步从独角兽GEO拉取最新监测数据"],
projectId: project.id,
checkedAt: nowIso(),
};
}

// Mirror summary for the monthly report route: real mirror if we have
// one, otherwise the labelled demo fixture (demo flag carried through
// so the report can never pass it off as real).
export function geoMirrorForReport(project, env = process.env) {
const overview = geoOverview(project, env);
if (!overview.data) {
// Scope mismatch is a reportable state (numbers withheld), not
// "not connected": surface it so monthly reports cannot quietly
// present another workspace's data or claim GEO was never set up.
if (overview.status === "scope_mismatch") {
return {
status: "scope_mismatch",
syncedAt: null, brandMentions: null, citations: null, queries: null,
avgVisibility: null, trendPct: null, trendBasis: null,
sentimentScore: null, topCompetitor: null,
demo: false, source: overview.source, label: null,
reason: overview.reason,
};
}
return null;
}
const data = overview.data;
const comparison = geoTrendComparison(data);
const trend = Array.isArray(data.trend)? data.trend: [];
const vis = trend.map((d) => d.visibility).filter((v) => Number.isFinite(v));
const topCompetitor = [...(data.competitors || [])]
.sort((x, y) => (y.mentions || 0) - (x.mentions || 0))[0] || null;
return {
status: overview.status,
syncedAt: data.syncedAt || null,
brandMentions: data.brandMentions?? null,
citations: data.citations?? null,
queries: data.queries?? null,
// Common-sample visibility when per-platform rows exist; otherwise
// the plain average of reported daily samples. No sample => null,
// never 0 (G-10).
avgVisibility: comparison.avgVisibility
?? (vis.length? Math.round((vis.reduce((x, y) => x + y, 0) / vis.length) * 10) / 10: null),
visibilitySamples: comparison.visibilitySamples || vis.length,
// Common-sample trend only; no common sample => null.
trendPct: comparison.trendPct,
trendBasis: comparison.basis,
trendReason: comparison.reason,
commonPlatforms: comparison.commonPlatforms,
excludedPlatforms: comparison.excludedPlatforms,
partial: Boolean(data.partial),
staleDatasets: data.staleDatasets || [],
sentimentScore: data.sentiment?.score?? null,
topCompetitor: topCompetitor?.name || null,
demo: overview.demo,
source: overview.source,
label: overview.label,
};
}

// ---------------------------------------------------------------- articles

function materialsFacts(project) {
const materials = project.materials || {};
const geo = ensureGeo(project);
return {
brandName: geo.config.brandName || str(project.name, 120),
companyIntro: str(materials.company?.intro, 1000),
products: (Array.isArray(materials.products)? materials.products: [])
.map((p) => ({ name: str(p?.name, 120), description: str(p?.description, 600)}))
.filter((p) => p.name),
sellingPoints: (Array.isArray(materials.sellingPoints)? materials.sellingPoints: [])
.map((p) => str(p, 200)).filter(Boolean),
audience: str(materials.audience, 300),
};
}

function templateArticle(platform, topic, facts) {
const productLines = facts.products.length
? facts.products.map((p) => `- ${p.name}${p.description? `：${p.description}`: ""}`).join("\n")
: "- （产品资料待补充：请在资料页填写产品清单后重新生成）";
const pointLines = facts.sellingPoints.length
? facts.sellingPoints.map((p) => `- ${p}`).join("\n")
: "- （卖点资料待补充：请在资料页填写卖点后重新生成）";
const intro = facts.companyIntro || "";
const audienceLine = facts.audience? `\n面向客户：${facts.audience}。`: "";
const bodies = {
zhihu: `先说结论：选型时先看需求匹配度，再看交付与服务，最后才是价格。\n\n## ${facts.brandName}是做什么的\n${intro}${audienceLine}\n\n## 主要产品\n${productLines}\n\n## 值得关注的几点\n${pointLines}\n\n## 选型建议\n建议先明确使用场景与规模，再逐项核对产品参数与服务范围；涉及价格与资质的问题，请以${facts.brandName}官方资料为准。`,
xiaohongshu: `最近在研究「${topic}」，把了解到的整理一下👇\n\n🏷 ${facts.brandName}\n${intro}\n\n✨ 产品一览\n${productLines}\n\n💡 亮点\n${pointLines}\n\n有同样需求的可以先收藏，选型前记得核对参数和服务范围～\n#${facts.brandName} #选型攻略 #行业干货`,
wechat: `${intro}${audienceLine}\n\n## 产品与服务\n${productLines}\n\n## 核心优势\n${pointLines}\n\n## 写在最后\n如果您正在评估「${topic}」，欢迎通过${facts.brandName}官网了解更多产品细节，或直接与我们沟通具体需求。`,
baijiahao: `${facts.brandName}相关信息整理如下。\n\n${intro}${audienceLine}\n\n产品方面：\n${productLines}\n\n优势方面：\n${pointLines}\n\n以上内容整理自${facts.brandName}公开资料，具体参数与服务范围请以官方最新信息为准。`,
toutiao: `关注「${topic}」的朋友，这篇整理值得一看。\n\n## 先认识一下${facts.brandName}\n${intro}${audienceLine}\n\n## 产品一览\n${productLines}\n\n## 几个亮点\n${pointLines}\n\n选型没有标准答案，适合自己的场景最重要。`,
};
return bodies[platform.id] || bodies.wechat;
}

const RISKY_CLAIM = /价格|报价|售价|认证|证书|专利|获奖|第一|领先|市场份额/;

// Five platform drafts from customer materials only. Publishing is
// always the customer's own action (我们不代发).
export async function generateArticleDrafts(project, { topic = "", chat = null, env = process.env} = {}) {
const geo = ensureGeo(project, env);
const facts = materialsFacts(project);
const resolvedTopic = str(topic, 200)
|| geo.config.questions[0]
|| `${facts.brandName}怎么样`;
const materialsText = JSON.stringify(facts);
// G-18: annotate drafts with the citation gap they are meant to close
// (which platforms cited the brand / which are missing / keywords),
// from the mirror when one exists. Demo mirror => labelled demo.
const overview = geoOverview(project, env);
const mirrorData = overview.data;
const citedPlatforms = (mirrorData?.platforms || [])
.filter((pl) => (pl.mentions || 0) > 0).map((pl) => pl.name);
const missingPlatforms = (mirrorData?.platforms || [])
.filter((pl) => !(pl.mentions > 0)).map((pl) => pl.name);
const citationGap = {
demo: overview.demo,
label: overview.demo? GEO_DEMO_LABEL: (mirrorData?.label || null),
citedPlatforms,
missingPlatforms,
keywords: [...new Set([
...(geo.config.keywords || []),
...facts.products.map((pr) => pr.name),
...facts.sellingPoints.slice(0, 3),
])].filter(Boolean).slice(0, 10),
targetQuestion: resolvedTopic,
note: overview.demo
? "引用缺口基于演示数据（未接通独角兽GEO），仅供预览草稿形态"
: mirrorData
? "引用缺口基于最近一次独角兽GEO同步镜像"
: "尚未同步独角兽GEO，引用缺口不可评估（无数据不等于无引用）",
};
const missingMaterial = [
...(!facts.companyIntro? ["companyIntro"]: []),
...(!facts.products.length? ["products"]: []),
...(!facts.sellingPoints.length? ["sellingPoints"]: []),
];
const drafts = await Promise.all(GEO_ARTICLE_PLATFORMS.map(async (platform) => {
let body = templateArticle(platform, resolvedTopic, facts);
let generatedBy = "template";
if (typeof chat === "function") {
try {
const reply = await chat({
system: "你是企业内容编辑。只能使用用户提供的客户资料写作，禁止编造价格、认证、专利、奖项、案例与市场份额；资料缺失处写。只输出正文，不要解释。",
prompt: `为「${platform.name}」写一篇关于「${resolvedTopic}」的文章草稿。平台风格：${platform.profile}。\n客户资料（唯一事实来源）：${materialsText}`,
temperature: 0.7,
maxTokens: 900,
});
const text = str(typeof reply === "string"? reply: reply?.text, 8000);
// Fail closed: model claims that are not in the materials
// fall back to the deterministic template.
if (text &&!(RISKY_CLAIM.test(text) &&!RISKY_CLAIM.test(materialsText + resolvedTopic))) {
body = text;
generatedBy = "model";
}
} catch {
// Template fallback; draft generation never hard-fails.
}
}
return {
id: newId("art"),
platform: platform.id,
platformName: platform.name,
profile: platform.profile,
topic: resolvedTopic,
title: `${resolvedTopic.replace(/[？?]$/, "")}｜${facts.brandName}`,
body,
status: "draft",
publishing: "customer",
publishNote: "我们不代发：请审核后自行发布到对应平台账号",
generatedBy,
basedOn: "materials",
citationGap,
missingMaterial,
createdAt: nowIso(),
};
}));
geo.articles = [...drafts,...geo.articles].slice(0, 50);
recordGeoLedger(project, {
type: "article",
points: 0,
demo:!geoApiKey(env),
note: `生成 5 个平台文章草稿（${resolvedTopic}），发布由客户自行完成`,
}, env);
return drafts;
}

// ---------------------------------------------------------------- report

export function buildGeoReport(project, month, env = process.env) {
const geo = ensureGeo(project, env);
const resolvedMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(str(month, 7))
? str(month, 7)
: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
const overview = geoOverview(project, env);
if (overview.status === "scope_mismatch") {
// Real mirror exists but belongs to another key/workspace scope:
// never substitute demo numbers into a frozen report.
const error = new Error("独角兽GEO key/workspace 已变更，旧镜像与当前工作区映射不一致；核对配置并重新同步后再生成报告");
error.code = "GEO_SCOPE_MISMATCH";
throw error;
}
const data = overview.data || demoGeoMirror(project);
const trend = Array.isArray(data.trend)? data.trend: [];
// G-10/G-15: no sample => null, never 0; trend only on a common
// sample (platforms present in both halves), else no percentage.
const comparison = geoTrendComparison(data);
const trendPct = comparison.trendPct;
const visSamples = trend.map((d) => d.visibility).filter((v) => Number.isFinite(v));
const avgVisibility = comparison.avgVisibility
?? (visSamples.length
? Math.round((visSamples.reduce((s, v) => s + v, 0) / visSamples.length) * 10) / 10
: null);
const topPlatform = [...(data.platforms || [])]
.sort((a, b) => (b.mentions || 0) - (a.mentions || 0))[0] || null;
const weakPlatform = [...(data.platforms || [])]
.filter((pl) => Number.isFinite(pl.visibility))
.sort((a, b) => a.visibility - b.visibility)[0] || null;
const topCompetitor = [...(data.competitors || [])]
.sort((a, b) => (b.mentions || 0) - (a.mentions || 0))[0] || null;
const ownCitations = (data.citationSources || [])
.filter((s) => s.isOwn).reduce((s, row) => s + (row.count || 0), 0);
const ownCitationShare = data.citations && !data.citationSourcesTruncated
? Math.round((ownCitations / data.citations) * 1000) / 10: null;

const highlights = [
`近 30 天品牌提及 ${data.brandMentions?? "暂无数据"} 次，被引用 ${data.citations?? "暂无数据"} 次，平均可见度 ${avgVisibility?? "暂无数据"}${avgVisibility == null? "": "%"}`,
trendPct === null
? "提及趋势共同样本不足（两段窗口无共同平台或样本天数不够），本期不计算涨跌（缺失不计为负面）"
: trendPct >= 0
? `提及量后半段较前半段增长 ${trendPct}%（共同样本：${comparison.commonPlatforms.length} 个平台两段均有数据${comparison.excludedPlatforms.length? `，已排除 ${comparison.excludedPlatforms.length} 个样本不一致的平台`: ""}）`
: `提及量后半段较前半段下降 ${Math.abs(trendPct)}%（共同样本：${comparison.commonPlatforms.length} 个平台两段均有数据${comparison.excludedPlatforms.length? `，已排除 ${comparison.excludedPlatforms.length} 个样本不一致的平台`: ""}）`,
];
if (topPlatform && topPlatform.mentions > 0) highlights.push(`${topPlatform.name} 是提及最高的平台（${topPlatform.mentions} 次）`);
if (data.sentiment?.score!= null) {
highlights.push(`口碑健康分 ${data.sentiment.score}（正面 ${data.sentiment.positive?? "—"}% / 中性 ${data.sentiment.neutral?? "—"}% / 负面 ${data.sentiment.negative?? "—"}%）`);
}

const risks = [];
if (data.demo) risks.push(`${GEO_DEMO_LABEL}：本报告基于演示数据，不能作为经营决策依据`);
if (data.partial) {
risks.push(`最近一次同步部分数据集未更新（${(data.staleDatasets || []).join("、") || "见同步状态"}），相关板块为上一镜像数据，结论需谨慎`);
}
if (weakPlatform && weakPlatform.visibility < 30) {
risks.push(`${weakPlatform.name} 可见度仅 ${weakPlatform.visibility}%，该平台问答中品牌经常缺席`);
}
if (topCompetitor && data.brandMentions != null && topCompetitor.mentions > data.brandMentions) {
risks.push(`竞品「${topCompetitor.name}」提及量（${topCompetitor.mentions}）高于本品牌（竞品榜可能不完整）`);
}
if ((data.sentiment?.negative || 0) >= 20) {
risks.push(`负面口碑占比 ${data.sentiment.negative}%，需排查负面来源`);
}
if (ownCitationShare !== null && ownCitationShare < 20) {
risks.push(`自有信源引用占比仅 ${ownCitationShare}%，AI 回答主要引用第三方页面`);
}
if (!risks.length) risks.push("本期未发现显著风险，继续保持监测频率");

const actions = [
weakPlatform
? `针对 ${weakPlatform.name} 补一篇问答型内容，覆盖监测问题中的高频问法`
: "保持现有内容节奏，新增监测问题覆盖长尾问法",
"用本页「文章草稿」生成五平台稿件，审核后自行发布并登记链接",
ownCitationShare !== null && ownCitationShare < 20
? "完善官网产品页与 FAQ，让 AI 有自有页面可引用"
: "维护官网内容更新频率，巩固自有信源引用",
];
if (data.demo) actions.push("服务方配置独角兽GEO API key 后重新同步，获取真实监测数据");

// G-15 frozen snapshot: regenerating a month creates a new version;
// the previously delivered snapshot is never overwritten.
const version = geo.reports.filter((r) => r.month === resolvedMonth).length + 1;
const report = {
id: newId("georep"),
month: resolvedMonth,
version,
frozen: true,
frozenAt: nowIso(),
generatedAt: nowIso(),
demo: Boolean(data.demo),
label: data.demo? GEO_DEMO_LABEL: "独角兽GEO同步数据",
source: data.source,
scope: data.scope || null,
summary: {
brandMentions: data.brandMentions?? null,
citations: data.citations?? null,
queries: data.queries?? null,
avgVisibility,
trendPct,
trendBasis: comparison.basis,
commonPlatforms: comparison.commonPlatforms,
excludedPlatforms: comparison.excludedPlatforms,
partial: Boolean(data.partial),
staleDatasets: data.staleDatasets || [],
sentimentScore: data.sentiment?.score?? null,
topPlatform: topPlatform?.name || null,
topCompetitor: topCompetitor?.name || null,
ownCitationShare,
},
highlights,
risks,
actions,
ledger: geoLedgerSummary(project, env),
};
report.contentHash = crypto.createHash("sha256")
.update(JSON.stringify({...report, contentHash: undefined})).digest("hex");
geo.reports = [report, ...geo.reports].slice(0, 36);
recordGeoLedger(project, {
type: "report",
points: 0,
demo: Boolean(data.demo),
note: `生成 ${resolvedMonth} GEO 月报 v${version}${data.demo? `（${GEO_DEMO_LABEL}）`: ""}`,
}, env);
return report;
}
