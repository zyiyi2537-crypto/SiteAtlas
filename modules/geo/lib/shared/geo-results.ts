/** Adapt browser evidence and validated AI verdicts to the main dashboard model. */
export type GeoEngine = "deepseek" | "doubao" | "yuanbao" | "wenxin" | "qwen";
export type GeoVerdict = {
  brand_mentioned: boolean;
  brand_sentiment: "positive" | "neutral" | "negative" | "mixed" | null;
  citation_status: "cited" | "not_cited" | "uncertain";
  [key: string]: unknown;
};
export type GeoMappedRun = {
  jobId?: string; verifiedArticleUrls?: string[];
  provider: GeoEngine; prompt: string; answer: string; sources: string[];
  collectionMode?: "browser" | "api"; providerProduct?: string; model?: string;
  createdAt: string; visibilityScore: number;
  sentiment: "positive" | "neutral" | "negative" | "mixed" | "not-mentioned";
  brandMentions: string[]; competitorMentions: string[];
  aiVerdict: GeoVerdict;
};
export type GeoRunError = { provider: string; prompt: string; error: string };
const engines = new Set(["deepseek", "doubao", "yuanbao", "wenxin", "qwen"]);
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** Failed collection or judging stays an explicit error, never a negative observation. */
export function geoResultsToRuns(payload: unknown, jobId?: string, submittedArticles?: string[]): { runs: GeoMappedRun[]; errors: GeoRunError[] } {
  const data = object(payload);
  const articles = object(data.config).articles;
  const configured = Array.isArray(articles) ? articles.map(a => object(a).url) : submittedArticles;
  const runs: GeoMappedRun[] = [];
  const errors: GeoRunError[] = [];
  if (!Array.isArray(data.results)) return { runs, errors: [{ provider: "", prompt: "", error: "监测结果格式无效" }] };
  for (const value of data.results) {
    const row = object(value);
    const provider = typeof row.engine === "string" ? row.engine : "";
    const prompt = typeof row.query === "string" ? row.query : "";
    const verdict = object(row.ai_verdict);
    let error = typeof row.error === "string" && row.error ? row.error : typeof row.ai_error === "string" && row.ai_error ? `AI 判定失败：${row.ai_error}` : "";
    if (!error && (!engines.has(provider) || !prompt || typeof row.answer !== "string" || !row.answer.trim())) error = "平台返回的回答或标识无效";
    const mentioned = verdict.brand_mentioned;
    const sentiment = verdict.brand_sentiment;
    if (!error && (typeof mentioned !== "boolean" || !["cited", "not_cited", "uncertain"].includes(String(verdict.citation_status)) || (mentioned ? !["positive", "neutral", "negative", "mixed"].includes(String(sentiment)) : sentiment !== null))) error = "AI 判定尚未完成或格式无效";
    if (error) { errors.push({ provider, prompt, error }); continue; }
    const sources = Array.isArray(row.citations) ? row.citations.map((item) => object(item).url).filter((url): url is string => typeof url === "string") : [];
    const entities = Array.isArray(verdict.mentioned_brands) ? verdict.mentioned_brands.map(object) : [];
    const brand = typeof data.brand === "string" ? data.brand : "";
    const names = entities.map((entity) => entity.name).filter((name): name is string => typeof name === "string");
    // This is a declared display index from AI outcomes, not text matching or sentiment inference.
    const visibilityScore = (mentioned ? 50 : 0) + (verdict.citation_status === "cited" ? 50 : 0);
    const matched = strings(verdict.matched_article_urls);
    const pairs = Array.isArray(verdict.matched_citations) ? verdict.matched_citations.map(object) : [];
    const pairedArticles = new Set(pairs.filter(pair => typeof pair.citation_url === "string" && sources.includes(pair.citation_url)).map(pair => pair.article_url));
    const verifiedArticleUrls = configured ? matched.filter(url => configured.includes(url) && pairedArticles.has(url)) : undefined;
    runs.push({ jobId, verifiedArticleUrls, provider: provider as GeoEngine, prompt, answer: row.answer as string, sources,
      collectionMode: row.collection_mode === "api" ? "api" : "browser",
      providerProduct: typeof row.provider_product === "string" ? row.provider_product : undefined,
      model: typeof row.returned_model === "string" ? row.returned_model : typeof row.requested_model === "string" ? row.requested_model : undefined,
      createdAt: typeof verdict.verified_at === "string" ? verdict.verified_at : typeof data.generated_at === "string" ? data.generated_at : "",
      visibilityScore, sentiment: mentioned ? sentiment as GeoMappedRun["sentiment"] : "not-mentioned",
      brandMentions: mentioned && brand ? [brand] : [],
      competitorMentions: names.filter((name) => name !== brand && !entities.some((entity) => entity.name === name && strings(entity.aliases).includes(brand))),
      aiVerdict: verdict as GeoVerdict,
    });
  }
  return { runs, errors };
}
