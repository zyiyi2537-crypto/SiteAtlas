import type { UCitation, UTopic } from "./unicorn";

export type SourceDistributionRow = {
  key: string;
  name: string;
  domain: string;
  url: string;
  citations: number;
  sharePercent: number;
};

export const SOURCE_DISTRIBUTION_PLATFORMS = [
  { id: "deepseek", name: "DeepSeek" },
  { id: "doubao", name: "豆包" },
  { id: "yuanbao", name: "元宝" },
  { id: "wenxin", name: "文心一言" },
  { id: "qianwen", name: "千问" },
] as const;

const PLATFORM_ALIASES: Record<string, string> = {
  deepseek: "deepseek",
  doubao: "doubao",
  yuanbao: "yuanbao",
  wenxin: "wenxin",
  "wenxin-yiyan": "wenxin",
  "文心一言": "wenxin",
  "文心": "wenxin",
  "豆包": "doubao",
  "元宝": "yuanbao",
  qianwen: "qianwen",
  qwen: "qianwen",
  "tongyi-qianwen": "qianwen",
  "通义千问": "qianwen",
  "千问": "qianwen",
};

function cleanDomain(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return trimmed.toLowerCase().replace(/^www\./, "");
  }
}

function safeHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? url.toString()
      : "";
  } catch {
    return "";
  }
}

function normalizeKeyword(value?: string) {
  return (value || "").trim().toLowerCase().replace(/\s+/g, "");
}

function normalizePlatform(value?: string) {
  const platform = (value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-(app|web|网页|应用|端)$/i, "")
    .replace(/-+$/, "");
  return PLATFORM_ALIASES[platform] || null;
}

function industryCitation(
  citation: UCitation,
  industryTopicIds: Set<string>,
  topicsById: Map<string, UTopic>,
  industryKeywords: Set<string>,
) {
  if (citation.topic_type) return citation.topic_type === "industry";
  if (citation.topic_id) {
    const knownTopic = topicsById.get(citation.topic_id);
    if (knownTopic) return industryTopicIds.has(citation.topic_id);
  }
  return industryKeywords.has(normalizeKeyword(citation.keyword));
}

export function sourceDistribution(
  citations: UCitation[],
  topics: UTopic[],
  options: { platform?: string; industryOnly?: boolean; limit?: number } = {},
): SourceDistributionRow[] {
  const industryTopics = topics.filter((topic) => topic.topic_type === "industry");
  const topicsById = new Map(topics.map((topic) => [topic.id, topic]));
  const industryTopicIds = new Set(industryTopics.map((topic) => topic.id));
  const industryKeywords = new Set(
    industryTopics.flatMap((topic) =>
      [topic.keyword, topic.search_prompt]
        .map(normalizeKeyword)
        .filter(Boolean),
    ),
  );
  const groups = new Map<
    string,
    { name: string; domain: string; url: string; citations: number }
  >();

  for (const citation of citations) {
    const platform = normalizePlatform(citation.platform);
    if (!platform) continue;
    if (options.platform && platform !== normalizePlatform(options.platform)) continue;
    if (
      options.industryOnly &&
      !industryCitation(citation, industryTopicIds, topicsById, industryKeywords)
    ) continue;

    const url = safeHttpUrl(citation.source_url);
    const domain = cleanDomain(citation.source_domain || url);
    const fallbackName = domain || citation.source_url.trim();
    const name =
      citation.source_name?.trim() ||
      citation.source_sitename?.trim() ||
      fallbackName;
    const key = domain || name.toLowerCase();
    if (!key) continue;

    const rawCount = citation.cite_count;
    const count =
      typeof rawCount === "number" && Number.isFinite(rawCount)
        ? Math.max(0, rawCount)
        : 1;
    if (!count) continue;

    const existing = groups.get(key);
    if (existing) {
      existing.citations += count;
      if (!existing.url && url) existing.url = url;
    } else {
      groups.set(key, { name, domain, url, citations: count });
    }
  }

  const total = [...groups.values()].reduce((sum, row) => sum + row.citations, 0);
  if (!total) return [];

  return [...groups.entries()]
    .map(([key, row]) => ({
      key,
      ...row,
      sharePercent: Math.round((row.citations / total) * 1000) / 10,
    }))
    .sort((a, b) => b.citations - a.citations || a.name.localeCompare(b.name))
    .slice(0, options.limit ?? 50);
}
