import { z } from "zod";
import {OWNED_ARTICLE_LIMIT} from '../shared/owned-sources';
const uuid = z.string().uuid();
const label = (n: number) => z.string().trim().min(1).max(n);
const url = z.string().trim().url().max(4096).refine(v => { const u = new URL(v); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password; });
const platforms = z.array(z.string().regex(/^[a-z0-9-]{1,80}$/)).min(1).max(50);
export const unicornSchemas = {
  settings: z.object({ api_key: z.string().regex(/^[a-f0-9]{32}$/i), workspace_id: z.string().regex(/^(?:|\d{8}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i).optional(), data_action: z.enum(['migrate','separate']).optional() }).strict(),
  brand: z.object({ name: label(200), website: z.union([url, z.literal("")]).optional(), description: z.string().trim().max(2000).optional(), aliases: z.array(label(200)).max(2).optional() }).strict(),
  brandDelete: z.object({ name_confirm: label(200) }).strict(),
  topics: z.object({ topics: z.array(z.object({ keyword: label(20), search_prompt: label(50), topic_type: z.enum(["brand", "industry"]), monitoring_platforms: platforms, screenshot_platforms: platforms.or(z.array(z.never()).max(0)).optional() }).strict()).min(1).max(50) }).strict(),
  plan: z.object({ topic_type: z.enum(["brand", "industry"]).optional(), monitoring_enabled: z.boolean().optional(), monitoring_platforms: platforms.optional(), screenshot_platforms: z.array(z.string().regex(/^[a-z0-9-]{1,80}$/)).max(50).optional() }).strict().refine(v => Object.keys(v).length > 0),
  source: z.object({ title: label(500), url }).strict(),
  meta: z.object({ groups: z.record(uuid, z.string().trim().max(100)), followed: z.array(label(200)).max(200), question_groups: z.array(label(100)).max(200).optional() }).strict(),
  report: z.object({ title: label(200), days: z.number().int().min(1).max(180), report_type: z.enum(['snapshot', 'trend']).optional(), end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict().refine(v => v.report_type === 'snapshot' ? v.days === 1 : v.days >= 15),
  rotationSettings: z.object({ enabled: z.boolean(), allocation_mode: z.enum(['manual', 'balanced', 'ai']).optional(), monthly_budget: z.number().min(1).max(1000000), reserve_points: z.number().min(0).max(1000000), daily_budget: z.number().min(1).max(100000), topic_limit: z.number().int().min(1).max(10000), start_hour: z.number().int().min(0).max(20) }).strict().refine(v => v.reserve_points < v.monthly_budget),
  rotationPlan: z.object({ enabled: z.boolean(), daily_limit: z.number().int().min(1).max(100), platforms: z.array(z.string().regex(/^(?:deepseek|doubao|yuanbao|wenxin|qianwen)-(?:app|web)$/)).min(1).max(10) }).strict(),
  rotationImport: z.object({ questions: z.array(z.object({ question: label(50), keyword: z.string().trim().max(20).optional(), group: z.string().trim().max(100).optional(), topic_type: z.enum(["brand", "industry"]).optional() }).strict()).min(1).max(500) }).strict(),
  questionAnalysis: z.object({ text: label(40_000) }).strict(),
  articleAnalysis: z.object({text: label(40_000), existing_urls: z.array(url).max(OWNED_ARTICLE_LIMIT).optional()}).strict(),
  ownedDomain: z.object({domain: label(2048), note: z.string().trim().max(200).optional(), include_subdomains: z.boolean().optional()}).strict(),
  rotationRun: z.object({ limit: z.number().int().min(1).max(100) }).strict(),
  rotationToggle: z.object({ enabled: z.boolean() }).strict(),
  workspace: z.object({state: z.record(z.string(),z.unknown()).refine(v=>v.brand && typeof v.brand === 'object' && uuid.safeParse(v.unicornBrandId).success), version:z.number().int().min(0), import_only:z.boolean().optional()}).strict(),
};
export function resolveUnicornRoute(method: string, parts: string[], url: URL): { service: "monitor"; path: string; schema?: z.ZodType; timeout?: number } {
  const path = parts.join("/");
  const resource = parts[3];
  const allowed = resource === "data" ? ["days", "from", "to", "platform", "topic_id", "view"] : resource === "sentiment-mentions" ? ["days", "from", "to", "platform", "topic_id", "sentiment", "q", "page", "page_size"] : resource === "replays" ? ["date"] : resource === "question-citations" ? ["from", "to", "topic_id", "platform"] : resource === "reports" ? ["page", "page_size", "report_type"] : [];
  for (const [key, value] of url.searchParams) {
    if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1) throw new Error("查询参数无效");
    if (key === "days" && !z.coerce.number().int().min(1).max(180).safeParse(value).success) throw new Error("日期范围无效");
    if (["from", "to"].includes(key) && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw new Error("日期范围无效");
    if (key === "platform" && !/^[a-z0-9-]+(?:,[a-z0-9-]+){0,49}$/.test(value)) throw new Error("平台范围无效");
    if (key === "topic_id" && !uuid.safeParse(value).success) throw new Error("话题编号无效");
    if (key === "sentiment" && !["positive", "neutral", "negative"].includes(value)) throw new Error("情感筛选无效");
    if (key === "q" && (value.length > 200 || /[\u0000-\u001f]/.test(value))) throw new Error("搜索内容无效");
    if (["page", "page_size"].includes(key) && !z.coerce.number().int().min(1).max(key === "page" ? 10000 : 100).safeParse(value).success) throw new Error("分页参数无效");
    if (key === "view" && !["dashboard", "visibility", "sentiment", "competitors", "citations"].includes(value)) throw new Error("视图无效");
    if (key === "report_type" && !["snapshot", "trend"].includes(value)) throw new Error("报告类型无效");
    if (key === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value)) throw new Error("日期无效");
    if (resource === "question-citations" && key === "platform" && !["deepseek", "doubao", "yuanbao", "wenxin", "qianwen"].includes(value)) throw new Error("平台无效");
  }
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (from !== null || to !== null) {
    if (!from || !to || from > to || url.searchParams.has("days") || Date.parse(to) - Date.parse(from) > 179 * 86_400_000) throw new Error("日期范围无效");
  }
  let schema: z.ZodType | undefined;
  let valid = false;
  if (parts.length === 3 && parts[1] === 'ops' && parts[2] === 'backups' && ['GET', 'POST'].includes(method)) valid = true;
  if (parts.length === 5 && parts[1] === 'ops' && parts[2] === 'backups'
      && /^[A-Za-z0-9-]{1,120}$/.test(parts[3]) && parts[4] === 'verify' && method === 'POST') valid = true;
  if (parts.length === 2 && ["status", "platforms"].includes(parts[1]) && method === "GET") valid = true;
  if (parts.length === 2 && parts[1] === 'workspaces' && method === 'GET') valid=true;
  if (parts.length === 2 && parts[1] === "rotation" && method === "GET") valid = true;
  if (parts.length === 3 && parts[1] === "rotation" && parts[2] === "settings" && method === "PUT") { valid = true; schema = unicornSchemas.rotationSettings; }
  if (parts.length === 3 && parts[1] === 'rotation' && parts[2] === 'allocation' && method === 'POST') valid = true;
  if (parts.length === 5 && parts[1] === 'rotation' && parts[2] === 'allocation' && parts[3] === 'clients' && uuid.safeParse(parts[4]).success && ['DELETE', 'PUT'].includes(method)) valid = true;
  if (parts.length === 2 && parts[1] === "settings" && method === "POST") { valid = true; schema = unicornSchemas.settings; }
  if (parts.length === 2 && parts[1] === "brands" && ["GET", "POST"].includes(method)) { valid = true; if (method === "POST") schema = unicornSchemas.brand; }
  if (parts.length === 3 && parts[1] === "brands" && uuid.safeParse(parts[2]).success && method === "DELETE") { valid = true; schema = unicornSchemas.brandDelete; }
  if (parts[1] === "brands" && uuid.safeParse(parts[2]).success) {
    if(parts.length===4 && resource==='sync' && ['GET','POST'].includes(method)) valid=true;
    if(parts.length===4 && resource==='workspace' && ['GET','PUT','DELETE'].includes(method)) {valid=true;if(method==='PUT')schema=unicornSchemas.workspace;}
    if (parts.length === 4 && resource === 'monitoring' && ['GET', 'PUT'].includes(method)) {valid = true; if (method === 'PUT') schema = unicornSchemas.rotationToggle;}
    if (resource === "rotation") {
      if (parts.length === 7 && parts[4] === 'jobs' && uuid.safeParse(parts[5]).success && parts[6] === 'check' && method === 'POST') valid = true;
      if (parts.length === 4 && method === "GET") valid = true;
      if (parts.length === 5 && parts[4] === "plan" && method === "PUT") { valid = true; schema = unicornSchemas.rotationPlan; }
      if (parts.length === 5 && parts[4] === 'configuration' && method === 'PUT') { valid = true; schema = z.object({settings: unicornSchemas.rotationSettings, plan: unicornSchemas.rotationPlan}).strict(); }
      if (parts.length === 5 && parts[4] === "questions" && method === "POST") { valid = true; schema = unicornSchemas.rotationImport; }
      if (parts.length === 5 && parts[4] === "analyze" && method === "POST") { valid = true; schema = unicornSchemas.questionAnalysis; }
      if (parts.length === 5 && ["preview", "run"].includes(parts[4]) && method === "POST") { valid = true; schema = unicornSchemas.rotationRun; }
      if (parts.length === 5 && parts[4] === "report" && method === "GET") valid = true;
      if (parts.length === 6 && parts[4] === "questions" && uuid.safeParse(parts[5]).success && method === "PUT") { valid = true; schema = unicornSchemas.rotationToggle; }
    }
    if (parts.length === 4 && ["data", "sentiment-mentions", "replays", "question-citations", "topics", "sources", "meta", "reports"].includes(resource) && method === "GET") valid = true;
    if (parts.length === 5 && resource === 'sources' && parts[4] === 'analyze' && method === 'POST') {valid = true; schema = unicornSchemas.articleAnalysis;}
    if (parts.length === 4 && resource === 'owned-domains' && ['GET', 'POST'].includes(method)) {valid = true; if (method === 'POST') schema = unicornSchemas.ownedDomain;}
    if (parts.length === 5 && resource === 'owned-domains' && uuid.safeParse(parts[4]).success && method === 'DELETE') valid = true;
    if (parts.length === 4 && method === "POST" && ["topics", "sources", "reports"].includes(resource)) { valid = true; schema = resource === "topics" ? unicornSchemas.topics : resource === "sources" ? unicornSchemas.source : unicornSchemas.report; }
    if (parts.length === 4 && resource === "meta" && method === "PUT") { valid = true; schema = unicornSchemas.meta; }
    if (parts.length === 5 && uuid.safeParse(parts[4]).success && resource === "topics" && ["PUT", "DELETE"].includes(method)) { valid = true; if (method === "PUT") schema = unicornSchemas.plan; }
    if (parts.length === 5 && uuid.safeParse(parts[4]).success && resource === "sources" && method === "DELETE") valid = true;
    if (parts.length === 5 && uuid.safeParse(parts[4]).success && resource === "reports" && method === "GET") valid = true;
  }
  if (!valid) throw new Error("上游接口不存在或方法不支持");
  return { service: "monitor", path: `/api/${path}${url.search}`, schema, timeout: parts[1] === 'ops' && parts[2] === 'backups' && method === 'POST' ? 420_000 : parts[1] === 'settings' ? 120_000 : parts.length === 3 && parts[1] === "brands" && method === "DELETE" ? 120_000 : ['rotation', 'sources'].includes(resource) && parts[4] === "analyze" ? 420_000 : resource === 'reports' && method === 'POST' ? 240_000 : resource === "data" || resource === "reports" || resource === "rotation" || resource === 'monitoring' || resource === 'owned-domains' || parts[1] === 'rotation' ? 120_000 : 45_000 };
}
