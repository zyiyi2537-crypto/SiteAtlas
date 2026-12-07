import { canonicalArticle, type UCitation } from "./unicorn";

export type CitationSourceRow = {
  name: string;
  domain: string;
  citations: number;
  articles: number;
  url: string;
};

export type CitationPlatformRow = { platform: string; citations: number };

export type CitationArticleRow = {
  key: string;
  title: string;
  url: string;
  domain: string;
  sourceNames: string[];
  platforms: string[];
  keywords: string[];
  citations: number;
  own: boolean;
};

function countOf(citation: UCitation) {
  const count = Number(citation.cite_count ?? 0);
  return Number.isFinite(count) ? Math.max(0, count) : 0;
}

function hostname(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

export function citationSourceName(citation: UCitation) {
  return (
    citation.source_name?.trim() ||
    citation.source_sitename?.trim() ||
    citation.source_domain?.trim() ||
    hostname(citation.source_url) ||
    "未知来源"
  );
}

export function aggregateCitationSources(citations: UCitation[]) {
  const groups = new Map<string, CitationSourceRow>();
  for (const citation of citations) {
    const name = citationSourceName(citation);
    const key = name.toLocaleLowerCase();
    const row = groups.get(key) ?? {
      name,
      domain: citation.source_domain || hostname(citation.source_url),
      citations: 0,
      articles: 0,
      url: citation.source_url,
    };
    row.citations += countOf(citation);
    row.articles += 1;
    groups.set(key, row);
  }
  return [...groups.values()];
}

export function aggregateCitationPlatforms(citations: UCitation[]) {
  const groups = new Map<string, number>();
  for (const citation of citations) {
    const platform = citation.platform?.trim() || "未知平台";
    groups.set(platform, (groups.get(platform) ?? 0) + countOf(citation));
  }
  return [...groups].map(([platform, citations]) => ({ platform, citations }));
}

export function aggregateCitationArticles(
  citations: UCitation[],
  ownSourceUrls: Set<string>,
) {
  const groups = new Map<string, CitationArticleRow>();
  for (const citation of citations) {
    const url = canonicalArticle(citation.source_url) || citation.source_url;
    const key = url || `${citationSourceName(citation)}:${citation.source_title || ""}`;
    const row = groups.get(key) ?? {
      key,
      title: citation.source_title?.trim() || url || "未命名文章",
      url,
      domain: citation.source_domain || hostname(url),
      sourceNames: [],
      platforms: [],
      keywords: [],
      citations: 0,
      own: false,
    };
    row.citations += countOf(citation);
    if (citation.source_name || citation.source_sitename) {
      const source = citationSourceName(citation);
      if (!row.sourceNames.includes(source)) row.sourceNames.push(source);
    }
    if (citation.platform && !row.platforms.includes(citation.platform)) {
      row.platforms.push(citation.platform);
    }
    if (citation.keyword && !row.keywords.includes(citation.keyword)) {
      row.keywords.push(citation.keyword);
    }
    row.own ||= Boolean(citation.is_my_source) || ownSourceUrls.has(key);
    groups.set(key, row);
  }
  return [...groups.values()];
}

export type CitationTrendRow = {
  date: string;
  source_name: string;
  count: number;
};

export function citationTrendSeries(
  rows: CitationTrendRow[],
  selectedSources: string[],
) {
  const sources = new Set(selectedSources);
  const dates = [...new Set(rows.map((row) => row.date))].sort();
  return dates.map((date) => {
    const point: Record<string, string | number> = { date };
    for (const source of sources) point[source] = 0;
    for (const row of rows) {
      if (row.date === date && sources.has(row.source_name)) {
        point[row.source_name] = Number(point[row.source_name] || 0) + row.count;
      }
    }
    return point;
  });
}

export function sortCitationSources(
  rows: CitationSourceRow[],
  sort: "citations-desc" | "citations-asc" | "name-asc",
) {
  return [...rows].sort((a, b) => {
    if (sort === "name-asc") return a.name.localeCompare(b.name, "zh-CN");
    const diff = a.citations - b.citations;
    return (sort === "citations-asc" ? diff : -diff) || a.name.localeCompare(b.name, "zh-CN");
  });
}

export function sortCitationArticles(
  rows: CitationArticleRow[],
  sort: "citations-desc" | "citations-asc" | "title-asc",
) {
  return [...rows].sort((a, b) => {
    if (a.own !== b.own) return a.own ? -1 : 1;
    if (sort === "title-asc") return a.title.localeCompare(b.title, "zh-CN");
    const diff = a.citations - b.citations;
    return (sort === "citations-asc" ? diff : -diff) || a.title.localeCompare(b.title, "zh-CN");
  });
}
