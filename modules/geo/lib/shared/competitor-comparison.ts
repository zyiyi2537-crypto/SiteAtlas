import { ALL_PROVIDERS, type BrandConfig, type Competitor, type CompetitorAuditSnapshot, type ScrapeRun } from "../../components/dashboard/types";
import { computeShareOfVoice } from "../vendor/getcito/share-of-voice";

export const baselineChecks = [
  ["llms_txt", "llms.txt"], ["robots_ai_access", "AI 爬虫访问"], ["sitemap", "Sitemap"],
  ["json_ld", "JSON-LD"], ["faq_schema", "FAQ 结构化数据"], ["heading_hierarchy", "标题层级"], ["canonical", "规范网址"],
  ["server_content_quality", "服务端可读正文"],
] as const;
export const normalizeName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "");
export function httpUrl(value: string) {
  if (!/^https?:\/\//i.test(value.trim())) return false;
  try { const u = new URL(value); return /^https?:$/.test(u.protocol) && !u.username && !u.password; }
  catch { return false; }
}
export const articleEvidence = (r: ScrapeRun) => r.aiVerdict?.citation_status === "cited" ? (r.verifiedArticleUrls ?? []).filter(httpUrl) : [];
export const isHit = (r: ScrapeRun) => r.aiVerdict?.brand_mentioned === true && articleEvidence(r).length > 0;

/** One admission decision per job and question. Never borrow evidence across repeated jobs. */
export function qualifiedQuestions(runs: ScrapeRun[]) {
  const groups = new Map<string, ScrapeRun[]>();
  for (const run of runs) {
    if (!run.jobId || typeof run.aiVerdict?.brand_mentioned !== "boolean") continue;
    const key = JSON.stringify([run.jobId, run.prompt]);
    const group = groups.get(key) ?? [];
    if (!group.some(r => r.provider === run.provider)) group.push(run);
    groups.set(key, group);
  }
  return [...groups.values()].filter(group => group.some(isHit));
}

function mentioned(run: ScrapeRun, competitor?: Competitor): boolean | undefined {
  if (!competitor) return run.aiVerdict?.brand_mentioned === true;
  const entities = run.aiVerdict?.mentioned_brands;
  if (!Array.isArray(entities)) return undefined;
  const names = new Set([competitor.name, ...competitor.aliases].map(normalizeName).filter(Boolean));
  return entities.some(e => e && [e.name, ...(Array.isArray(e.aliases) ? e.aliases : [])]
    .some(alias => typeof alias === "string" && names.has(normalizeName(alias))));
}

export function comparison(brand: BrandConfig, competitors: Competitor[], runs: ScrapeRun[], audits: CompetitorAuditSnapshot[]) {
  const groups = qualifiedQuestions(runs);
  const samples = groups.flat();
  const entities = [ { name: brand.brandName || "当前品牌", kind: "brand" as const, url: brand.officialWebsite.trim(), competitor: undefined },
    ...competitors.map(c => ({ name: c.name, kind: "competitor" as const, url: c.websites[0]?.trim() || "", competitor: c })) ];
  const comparable = samples.filter(r => Array.isArray(r.aiVerdict?.mentioned_brands));
  const counts = entities.map(e => ({ name: e.name, mentions: comparable.filter(r => mentioned(r, e.competitor)).length }));
  const voice = computeShareOfVoice(counts[0], counts.slice(1));
  const visibility = entities.map(e => {
    const known = samples.filter(r => mentioned(r, e.competitor) !== undefined);
    return { ...e, total: known.length, mentions: known.filter(r => mentioned(r, e.competitor)).length,
      platforms: ALL_PROVIDERS.map(provider => {
        const rows = known.filter(r => r.provider === provider);
        return { provider, total: rows.length, mentions: rows.filter(r => mentioned(r, e.competitor)).length };
      }), share: voice.total ? voice.entries.find(v => v.name === e.name && v.isBrand === !e.competitor)?.share : undefined };
  });
  const sites = entities.filter(e => e.url && httpUrl(e.url)).map(e => ({ ...e,
    audit: audits.find(a => a.kind === e.kind && normalizeName(a.name) === normalizeName(e.name) && a.url === e.url) }));
  return { brand: entities[0].name, hasObservations: runs.some(r => typeof r.aiVerdict?.brand_mentioned === "boolean"), groups, samples, visibility, sites, comparable: comparable.length,
    hits: samples.filter(isHit).length, cited: samples.filter(r => articleEvidence(r).length).length,
    uncertain: samples.filter(r => r.aiVerdict?.citation_status === "uncertain" || (r.aiVerdict?.citation_status === "cited" && !articleEvidence(r).length)).length };
}
export type Comparison = ReturnType<typeof comparison>;
