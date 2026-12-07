import {canonicalArticle, safeWebUrl, type UCitation} from './unicorn';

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
