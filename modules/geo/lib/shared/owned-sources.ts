import {canonicalArticle, safeWebUrl, type UCitation} from './unicorn';
import {dashboardProduct} from './data-dashboard';

export const OWNED_ARTICLE_LIMIT = 500;

export type OwnedDomain = {id: string; domain: string; note: string; include_subdomains: boolean; created_at: string};

export function normalizeOwnedDomain(value: string) {
  try {
    const u = new URL(value.includes('://') ? value.trim() : `https://${value.trim()}`);
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.port || !['', '/'].includes(u.pathname) || u.search || u.hash || host.length > 253 || !host.includes('.') || /^\d+(?:\.\d+){3}$/.test(host) || host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
    return host;
  } catch { return null; }
}

export function matchesOwnedDomain(value: string, rule: Pick<OwnedDomain, 'domain' | 'include_subdomains'>) {
  const url = safeWebUrl(value);
  if (!url) return false;
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  return host === rule.domain || rule.include_subdomains && host.endsWith(`.${rule.domain}`);
}

export function ownedDomainStats(rules: OwnedDomain[], citations: UCitation[]) {
  return rules.map(rule => {
    const matched = citations.filter(row => matchesOwnedDomain(row.source_url, rule));
    return {...rule, article_count: new Set(matched.map(row => canonicalArticle(row.source_url)).filter(Boolean)).size,
      cite_count: matched.reduce((sum, row) => sum + (typeof row.cite_count === 'number' && Number.isFinite(row.cite_count) ? Math.max(0, row.cite_count) : 1), 0)};
  });
}


export type OwnedArticleCitationQuestion = {
  key: string;
  question: string;
  platform: string;
  count: number;
  firstDate: string | null;
  latestDate: string | null;
};

export type OwnedArticleCitationSummary = {
  count: number;
  unattributedCount: number;
  platforms: string[];
  questions: OwnedArticleCitationQuestion[];
};

/** Reverse index from recorded article URLs only; missing questions are never inferred. */
export function ownedArticleCitationIndex(citations: UCitation[]) {
  const index = new Map<string, OwnedArticleCitationSummary>();
  const questions = new Map<string, Map<string, OwnedArticleCitationQuestion>>();
  for (const citation of citations) {
    const article = canonicalArticle(citation.source_url);
    const platform = dashboardProduct(citation.platform);
    if (!article || (citation.platform && !platform)) continue;
    const count = citation.cite_count === undefined ? 1 : citation.cite_count;
    if (!Number.isFinite(count) || count <= 0) continue;
    const summary = index.get(article) || {count: 0, unattributedCount: 0, platforms: [], questions: []};
    summary.count += count;
    if (platform && !summary.platforms.includes(platform)) summary.platforms.push(platform);
    index.set(article, summary);
    if (!citation.keyword?.trim()) {
      summary.unattributedCount += count;
      continue;
    }
    // Older aggregate records may have no local ID. Keep that fallback separate.
    const key = JSON.stringify([citation.topic_id || null, citation.topic_id ? null : citation.keyword, platform || '']);
    const groups = questions.get(article) || new Map<string, OwnedArticleCitationQuestion>();
    const row = groups.get(key) || {
      key, question: citation.keyword, platform: platform || '', count: 0,
      firstDate: null, latestDate: null,
    };
    row.count += count;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(citation.date || '') ? citation.date! : null;
    if (date && (!row.firstDate || date < row.firstDate)) row.firstDate = date;
    if (date && (!row.latestDate || date > row.latestDate)) row.latestDate = date;
    groups.set(key, row);
    questions.set(article, groups);
  }
  for (const [article, summary] of index) {
    summary.questions = [...(questions.get(article)?.values() || [])].sort((a, b) =>
      (b.latestDate || '').localeCompare(a.latestDate || '') || b.count - a.count ||
      a.question.localeCompare(b.question, 'zh-CN') || a.platform.localeCompare(b.platform));
  }
  return index;
}
