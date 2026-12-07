type Probe = { ok: boolean; status: number; text: string };
export function inspectDiscovery(probe: Probe, sitemap = false) {
  if (!probe.ok) {
    const missing = probe.status === 404 || probe.status === 410;
    return { pass: false, value: missing ? "缺失" : "获取失败", detail: probe.status ? `HTTP ${probe.status}` : "请求超时、重定向失败或站点不可达。" };
  }
  const content = probe.text.trim();
  if (/^(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\s+html|<html\b|<head\b|<body\b)/i.test(content)) {
    return { pass: false, value: "软回退", detail: "请求成功，但返回了 HTML 页面。请检查站点回退路由和文件内容。" };
  }
  if (sitemap) {
    const root = content.replace(/^(?:\s*(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->))*/, "").trimStart().match(/^<(sitemapindex|urlset)(?:\s|>)/i)?.[1]?.toLowerCase();
    const index = root === "sitemapindex";
    const count = (content.match(index ? /<sitemap(?:\s|>)/gi : /<url(?:\s|>)/gi) || []).length;
    const pass = !!root && count > 0;
    return { pass, value: pass ? `${count} 个${index ? "子地图" : " URL"}` : "格式异常", detail: pass ? `抽样 sitemap.xml 根元素为 ${root}，不递归访问子地图。` : "此地址未返回包含条目的站点地图。" };
  }
  return { pass: !!content, value: content ? "已找到文本" : "空文件", detail: content ? `返回 ${content.length} 个文本字符。此项检查可获取性。` : "文件中没有可读取的内容。" };
}
/** Inspect JSON-LD type declarations, including graph nodes. Never treat an invalid script as a pass. */
export function jsonLdTypes(blocks: string[]): string[] {
  const types = new Set<string>();
  for (const block of blocks) {
    try {
      const pending: unknown[] = [JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/gi, ""))];
      while (pending.length) {
        const node = pending.pop();
        if (!node || typeof node !== "object") continue;
        if (!Array.isArray(node) && "@type" in node) {
          for (const value of Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]]) {
            if (typeof value === "string" && value.trim()) types.add(value.trim());
          }
        }
        for (const [key, child] of Object.entries(node)) if (key !== "@context" && typeof child === "object" && child) pending.push(child);
      }
    } catch { /* JSON-LD is often templated or malformed; skip this block. */ }
  }
  return [...types];
}
