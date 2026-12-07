import {canonicalArticle, safeWebUrl} from '@/lib/shared/unicorn';

export type ImportArticle = {title: string; url: string};
export type ArticleAnalysis = {
  brand_id: string; articles: (ImportArticle & {duplicate: boolean; invalid: boolean; over_limit: boolean})[];
  warnings: string[]; repeated_in_source: number; existing_count: number; invalid_count: number;
};

export function reviewImportArticles(articles: ImportArticle[], existing: string[]) {
  const known = new Set(existing.map(canonicalArticle).filter(Boolean));
  return articles.map(item => {
    const title = item.title.trim(), raw = item.url.trim(), url = safeWebUrl(raw), key = canonicalArticle(raw);
    const duplicate = key && known.has(key);
    if (key) known.add(key);
    const error = !url || !key ? '无效文章链接' : raw.length > 4096 ? '链接超过4096字' : title.length > 500 ? '标题超过500字' : duplicate ? '当前工作区已存在或清单重复' : '';
    return {title, url: raw, normalizedUrl: url, error};
  });
}
