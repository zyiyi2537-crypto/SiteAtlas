import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { fetchWithTimeout } from "@/lib/server/http";
import { assertPublicHttpUrl } from "@/lib/server/ssrf";
import { inspectDiscovery, jsonLdTypes } from "@/lib/server/discovery-probe";
import { AI_CRAWLERS, isAllowed, parseRobots } from "@/lib/server/robots";

export const runtime = "nodejs";

const bodySchema = z.object({
  url: z.string().url(),
});

function stripHtml(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type Check = {
  id: string;
  label: string;
  category: "discovery" | "structure" | "content" | "technical" | "rendering";
  pass: boolean;
  value: string;
  detail: string;
};

const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** Read a response body as text, stopping after MAX_BODY_BYTES. */
async function readCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_BODY_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES).toString("utf8");
}

async function tryFetch(
  url: string,
): Promise<{ ok: boolean; text: string; status: number }> {
  let current = url;
  try {
    // Follow redirects manually so we can re-validate every hop — a public URL
    // that 30x-redirects to an internal address must not slip past the SSRF guard.
    for (let hop = 0; hop < 4; hop++) {
      await assertPublicHttpUrl(current);
      const res = await fetchWithTimeout(
        current,
        {
          headers: { "User-Agent": "GEO-AEO-Tracker/1.0" },
          cache: "no-store",
          redirect: "manual",
        },
        15_000,
      );
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return { ok: false, text: "", status: res.status };
        current = new URL(loc, current).toString();
        continue;
      }
      const text = res.ok ? await readCapped(res) : "";
      return { ok: res.ok, text, status: res.status };
    }
    return { ok: false, text: "", status: 0 }; // too many redirects
  } catch {
    return { ok: false, text: "", status: 0 };
  }
}

export async function POST(req: NextRequest) {
  try {
    const { url } = bodySchema.parse(await req.json());
    // SSRF guard: reject internal/reserved targets before any server-side fetch.
    const target = await assertPublicHttpUrl(url);
    const checks: Check[] = [];

    // ── Fetch the page ─────────────────────────────────
    const pageRes = await tryFetch(url);
    if (!pageRes.ok) {
      return NextResponse.json(
        { error: `页面获取失败（${pageRes.status}）` },
        { status: 400 },
      );
    }
    const html = pageRes.text;
    const plain = stripHtml(html);

    // ── Parallel fetches ───────────────────────────────
    const [llmsRes, llmsFullRes, robotsRes, sitemapRes] = await Promise.all([
      tryFetch(`${target.origin}/llms.txt`),
      tryFetch(`${target.origin}/llms-full.txt`),
      tryFetch(`${target.origin}/robots.txt`),
      tryFetch(`${target.origin}/sitemap.xml`),
    ]);

    // ═══════════════════════════════════════════════════
    // CATEGORY: DISCOVERY
    // ═══════════════════════════════════════════════════

    const llms = inspectDiscovery(llmsRes);
    checks.push({ id: "llms_txt", label: "llms.txt", category: "discovery", ...llms });
    checks.push({ id: "llms_full_txt", label: "llms-full.txt", category: "discovery", ...inspectDiscovery(llmsFullRes) });

    // 3. robots.txt - AI crawler access for this page's path
    // Per RFC 9309 a 4xx robots.txt means "no restrictions"; a 5xx or network
    // failure leaves access unknown, so we report it instead of guessing.
    const robotsMissing = robotsRes.status >= 400 && robotsRes.status < 500;
    const robotsReadable = robotsRes.ok || robotsMissing;
    const robotsGroups = robotsRes.ok ? parseRobots(robotsRes.text) : [];
    const pagePath = `${target.pathname}${target.search}`;
    const blockedCrawlers = AI_CRAWLERS.filter(
      (c) => robotsReadable && !isAllowed(robotsGroups, c.token, pagePath),
    );
    const blockedAnswer = blockedCrawlers.filter((c) => c.purpose === "answers");
    const blockedTraining = blockedCrawlers.filter(
      (c) => c.purpose === "training",
    );
    const answerCrawlerCount = AI_CRAWLERS.filter(
      (c) => c.purpose === "answers",
    ).length;
    checks.push({
      id: "robots_ai_access",
      label: "AI 爬虫访问权限（robots.txt）",
      category: "discovery",
      // Only answer-engine crawlers decide whether this page can appear in AI
      // answers; blocking training-only crawlers is a legitimate opt-out.
      pass: robotsReadable && blockedAnswer.length === 0,
      value: !robotsReadable
        ? `读取失败（${robotsRes.status || "网络错误"}）`
        : blockedAnswer.length > 0
          ? `${answerCrawlerCount} 个答案引擎爬虫中有 ${blockedAnswer.length} 个被阻止`
          : robotsMissing
            ? "无 robots.txt（全部允许）"
            : "允许所有答案引擎爬虫访问",
      detail: !robotsReadable
        ? `读取 ${target.origin}/robots.txt 失败。爬虫会将访问失败的 robots.txt 视为禁止抓取，请优先修复此问题。`
        : [
            blockedAnswer.length > 0
              ? `${pagePath} 阻止了以下爬虫：${blockedAnswer.map((c) => `${c.token} (${c.powers})`).join(", ")}。此页面将不会出现在这些引擎的回答中。`
              : robotsMissing
                ? "未找到 robots.txt，所有 AI 爬虫均可抓取此页面。"
                : `所有答案引擎爬虫（ChatGPT、Perplexity、Claude、Google、Copilot）均可抓取 ${pagePath}。`,
            blockedTraining.length > 0
              ? `已阻止仅用于训练的爬虫（不影响 AI 回答）：${blockedTraining.map((c) => c.token).join(", ")}。`
              : "",
          ]
            .filter(Boolean)
            .join(" "),
    });

    // 4. Sitemap
    checks.push({ id: "sitemap", label: "XML 网站地图", category: "discovery", ...inspectDiscovery(sitemapRes, true) });

    // ═══════════════════════════════════════════════════
    // CATEGORY: STRUCTURE
    // ═══════════════════════════════════════════════════

    // 5. JSON-LD Structured Data
    const jsonLdBlocks =
      html.match(
        /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
      ) ?? [];
    const schemaTypes = jsonLdTypes(jsonLdBlocks);
    checks.push({
      id: "json_ld",
      label: "JSON-LD 结构化数据",
      category: "structure",
      pass: schemaTypes.length > 0,
      value:
        jsonLdBlocks.length > 0
          ? `${jsonLdBlocks.length} 个数据块（${schemaTypes.length} 个类型）`
          : "未找到",
      detail:
        schemaTypes.length > 0
          ? `结构化数据类型：${[...new Set(schemaTypes)].join(", ")}`
          : "未解析到有效类型。请检查 JSON-LD 语法，并为实际内容声明 @type。",
    });

    // 6. FAQ Schema
    const hasFaqSchema = schemaTypes.some((t) => /(?:^|[\/#])FAQPage$/i.test(t));
    const hasFaqHtml =
      /<details|<summary|class="faq"|id="faq"|class="accordion"/i.test(html);
    checks.push({
      id: "faq_schema",
      label: "常见问题 / 问答结构化数据",
      category: "structure",
      pass: hasFaqSchema,
      value: hasFaqSchema
        ? "已包含结构化数据"
        : hasFaqHtml
          ? "仅有 HTML（无结构化数据）"
          : "缺失",
      detail: hasFaqSchema
        ? "已找到 FAQPage 结构化数据，AI 模型可提取问答对。"
        : hasFaqHtml
          ? "已找到类似常见问题的 HTML 元素，但缺少 FAQPage 结构化标记。请添加 JSON-LD FAQPage 结构化数据。"
          : "未检测到 FAQPage 结构化标记；如页面有真实问答，可为其添加对应标记。",
    });

    // 7. Open Graph Tags
    const ogTags =
      html.match(/<meta[^>]*property=["']og:[^"']*["'][^>]*>/gi) ?? [];
    const ogTitle = /og:title/i.test(html);
    const ogDesc = /og:description/i.test(html);
    const ogImage = /og:image/i.test(html);
    const ogComplete = ogTitle && ogDesc && ogImage;
    checks.push({
      id: "open_graph",
      label: "Open Graph 标签",
      category: "structure",
      pass: ogComplete,
      value: `${ogTags.length} 个标签${ogComplete ? "（完整）" : ""}`,
      detail: ogComplete
        ? "已包含 og:title、og:description 和 og:image。"
        : `缺少：${[!ogTitle && "og:title", !ogDesc && "og:description", !ogImage && "og:image"].filter(Boolean).join(", ")}。OG 标签有助于 AI 工具预览和引用您的内容。`,
    });

    // 8. Meta Description
    const metaDescMatch = html.match(
      /<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i,
    );
    const metaDesc = metaDescMatch?.[1] ?? "";
    const metaDescOk = metaDesc.length >= 50 && metaDesc.length <= 300;
    checks.push({
      id: "meta_description",
      label: "Meta 描述",
      category: "structure",
      pass: metaDescOk,
      value: metaDesc ? `${metaDesc.length} 个字符` : "缺失",
      detail: metaDesc
        ? metaDescOk
          ? `长度合适（${metaDesc.length} 个字符）：“${metaDesc.slice(0, 100)}…”`
          : `长度为 ${metaDesc.length} 个字符，${metaDesc.length < 50 ? "过短" : "过长"}。建议保持在 50–160 个字符。`
        : "未找到 Meta 描述。AI 工具会将其用作内容摘要。",
    });

    // 9. Canonical Tag
    const hasCanonical = /<link[^>]*rel=["']canonical["']/i.test(html);
    checks.push({
      id: "canonical",
      label: "规范网址标签（Canonical）",
      category: "structure",
      pass: hasCanonical,
      value: hasCanonical ? "已找到" : "缺失",
      detail: hasCanonical
        ? "已找到规范网址标签，有助于避免重复内容问题。"
        : "缺少规范网址标签。请添加此标签，确保 AI 模型引用正确的 URL。",
    });

    // ═══════════════════════════════════════════════════
    // CATEGORY: CONTENT
    // ═══════════════════════════════════════════════════

    // 10. BLUF / Direct-Answer Style
    const firstChunkLen = Math.max(plain.length * 0.2, 400);
    const firstChunk = plain.slice(0, Math.floor(firstChunkLen));
    const bulletCount = (html.match(/<li\b/gi) ?? []).length;
    const hasDirectAnswer =
      /\b(in short|tl;dr|summary|key takeaways|bottom line|the answer is|here('?s| is) (what|how|why))\b/i.test(
        firstChunk,
      );
    const blufScore = Math.min(
      1,
      (Number(hasDirectAnswer) +
        Number(bulletCount > 3) +
        Number(firstChunk.length > 100)) /
        2,
    );
    checks.push({
      id: "bluf_style",
      label: "结论先行 / 直接回答风格",
      category: "content",
      pass: blufScore >= 0.5,
      value: `${Math.round(blufScore * 100)}%`,
      detail: hasDirectAnswer
        ? "内容以直接回答开篇，有利于获得 AI 引用。"
        : "内容开篇缺少明确的直接回答。请采用结论先行（BLUF）的表述。",
    });

    // 11. Heading Hierarchy
    const h1Count = (html.match(/<h1[\s>]/gi) ?? []).length;
    const h2Count = (html.match(/<h2[\s>]/gi) ?? []).length;
    const h3Count = (html.match(/<h3[\s>]/gi) ?? []).length;
    const headingOk = h1Count === 1 && h2Count >= 2;
    checks.push({
      id: "heading_hierarchy",
      label: "标题层级",
      category: "content",
      pass: headingOk,
      value: `H1:${h1Count} H2:${h2Count} H3:${h3Count}`,
      detail:
        h1Count === 0
          ? "未找到 H1 标签。每个页面应且仅应有一个 H1。"
          : h1Count > 1
            ? `已找到 ${h1Count} 个 H1 标签，请仅保留一个。AI 模型会将 H1 用作主要主题信号。`
            : h2Count < 2
              ? "仅有一个 H2 或没有 H2。请用 H2 子标题将内容划分为便于浏览的章节。"
              : "标题层级良好：一个 H1 搭配多个 H2/H3 子标题。",
    });

    // 12. Content Length
    const wordCount = plain.split(/\s+/).filter(Boolean).length;
    const contentLengthOk = wordCount >= 300;
    checks.push({
      id: "content_length",
      label: "内容深度",
      category: "content",
      pass: contentLengthOk,
      value: `${wordCount.toLocaleString()} 个词`,
      detail: contentLengthOk
        ? wordCount > 2000
          ? "内容全面，适合获得深入的 AI 引用。"
          : "内容长度充足，适合 AI 提取回答。"
        : "内容较单薄。AI 模型更倾向于引用超过 300 个词的页面，请补充实质性内容。",
    });

    // 13. Internal Links
    const internalLinkPattern = new RegExp(
      `<a[^>]*href=["'](?:https?://(?:www\\.)?${target.hostname.replace(/\./g, "\\.")})?/[^"']*["']`,
      "gi",
    );
    const internalLinks = (html.match(internalLinkPattern) ?? []).length;
    const internalLinkOk = internalLinks >= 3;
    checks.push({
      id: "internal_links",
      label: "内部链接",
      category: "content",
      pass: internalLinkOk,
      value: `${internalLinks} 个链接`,
      detail: internalLinkOk
        ? "内部链接良好，有助于 AI 模型发现相关内容。"
        : "内部链接较少。请添加至少 3 个与上下文相关的内部链接，帮助 AI 模型理解内容之间的联系。",
    });

    // ═══════════════════════════════════════════════════
    // CATEGORY: TECHNICAL
    // ═══════════════════════════════════════════════════

    // 14. HTTPS
    const isHttps = target.protocol === "https:";
    checks.push({
      id: "https",
      label: "HTTPS",
      category: "technical",
      pass: isHttps,
      value: isHttps ? "是" : "否",
      detail: isHttps
        ? "网站使用 HTTPS，这是建立信任信号的必要条件。"
        : "网站未使用 HTTPS。这会降低可信度和被 AI 引用的可能性。",
    });

    // 15. Page Size
    const pageSizeKb = Math.round(html.length / 1024);
    const pageSizeOk = pageSizeKb < 500;
    checks.push({
      id: "page_size",
      label: "页面大小",
      category: "technical",
      pass: pageSizeOk,
      value: `${pageSizeKb} KB`,
      detail: pageSizeOk
        ? "页面大小合理，有利于快速加载。"
        : "页面较大（超过 500 KB）。过大的页面可能导致 AI 爬虫超时。",
    });

    // 16. Language Tag
    const langMatch = html.match(/<html[^>]*lang=["']([^"']+)["']/i);
    const hasLang = !!langMatch;
    checks.push({
      id: "lang_tag",
      label: "语言属性",
      category: "technical",
      pass: hasLang,
      value: hasLang ? langMatch![1] : "缺失",
      detail: hasLang
        ? `语言已设为“${langMatch![1]}”，有助于 AI 模型提供语言正确的结果。`
        : '<html> 缺少 lang 属性。请添加 lang="en"（或网站实际语言），帮助 AI 识别内容语言。',
    });

    // ═══════════════════════════════════════════════════
    // CATEGORY: RENDERING (SSR)
    // LLM bots cannot execute JavaScript — if a page
    // relies on client-side rendering, bots see a blank page.
    // ═══════════════════════════════════════════════════

    // 17. Client-Side Rendering Detection
    // Check if the page has very little text relative to HTML size,
    // combined with signals of JS frameworks that render client-side.
    const csrFrameworkSignals = [
      {
        name: "React CSR",
        pattern: /<div\s+id=["'](root|app|__next)["'][^>]*>\s*<\/div>/i,
      },
      {
        name: "Vue CSR",
        pattern: /<div\s+id=["'](app|__vue_app__)["'][^>]*>\s*<\/div>/i,
      },
      { name: "Angular", pattern: /<app-root[^>]*>\s*<\/app-root>/i },
      { name: "Svelte", pattern: /<div\s+id=["']svelte["'][^>]*>\s*<\/div>/i },
    ];
    const detectedCsrFrameworks = csrFrameworkSignals
      .filter((s) => s.pattern.test(html))
      .map((s) => s.name);
    // A page with SSR should have substantial text content even without JS
    const textToHtmlRatio = plain.length / Math.max(html.length, 1);
    const hasMinimalContent = plain.length < 200 && html.length > 2000;
    const likelyCsr =
      detectedCsrFrameworks.length > 0 &&
      (hasMinimalContent || textToHtmlRatio < 0.02);
    // Also check for __NEXT_DATA__ (Next.js SSR marker) or data-reactroot (React SSR)
    const hasNextData = /__NEXT_DATA__/i.test(html);
    const hasReactRoot = /data-reactroot/i.test(html);
    const hasSsrMarkers = hasNextData || hasReactRoot;
    const csrCheckPass = !likelyCsr || hasSsrMarkers;
    checks.push({
      id: "csr_detection",
      label: "客户端渲染",
      category: "rendering",
      pass: csrCheckPass,
      value: likelyCsr
        ? hasSsrMarkers
          ? "检测到 CSR，同时存在 SSR 标记"
          : `疑似 CSR（${detectedCsrFrameworks.join(", ")}）`
        : "服务端渲染",
      detail:
        likelyCsr && !hasSsrMarkers
          ? `检测到 ${detectedCsrFrameworks.join(", ")}，服务端渲染的文本很少（${plain.length} 个字符，文本占比 ${(textToHtmlRatio * 100).toFixed(1)}%）。GPTBot、ClaudeBot 和 PerplexityBot 等大模型爬虫不执行 JavaScript，因此只能看到空白页面。请使用 SSR 或 SSG。`
          : likelyCsr && hasSsrMarkers
            ? `检测到框架（${detectedCsrFrameworks.join(", ")}），同时找到 SSR 标记（${[hasNextData && "__NEXT_DATA__", hasReactRoot && "data-reactroot"].filter(Boolean).join(", ")}）。内容看起来已在服务端渲染。`
            : `页面内容已在服务端渲染（${plain.length.toLocaleString()} 个文本字符，文本占比 ${(textToHtmlRatio * 100).toFixed(1)}%）。大模型爬虫可以读取这些内容。`,
    });

    // 18. Noscript Fallback
    const hasNoscript = /<noscript[\s>]/i.test(html);
    const noscriptContent =
      html.match(/<noscript[^>]*>([\s\S]*?)<\/noscript>/i)?.[1] ?? "";
    const noscriptHasContent = stripHtml(noscriptContent).length > 20;
    checks.push({
      id: "noscript_fallback",
      label: "Noscript 后备内容",
      category: "rendering",
      pass: hasNoscript && noscriptHasContent,
      value: hasNoscript
        ? noscriptHasContent
          ? "包含内容"
          : "为空或内容极少"
        : "缺失",
      detail:
        hasNoscript && noscriptHasContent
          ? "表现良好：<noscript> 标签包含有意义的后备内容，不执行 JS 的爬虫仍可获取背景信息。"
          : hasNoscript
            ? "已包含 <noscript> 标签，但内容极少。请为未启用 JS 的环境添加有意义的后备提示或链接。"
            : "未找到 <noscript> 标签。请添加此标签及后备内容，帮助不运行 JS 的大模型爬虫和其他爬虫理解页面。",
    });

    // 19. JavaScript Bundle Weight
    const scriptTags =
      html.match(/<script[^>]*src=["'][^"']+["'][^>]*>/gi) ?? [];
    const inlineScripts =
      html.match(/<script(?![^>]*src=)[\s\S]*?<\/script>/gi) ?? [];
    const totalInlineScriptSize = inlineScripts.reduce(
      (sum, s) => sum + s.length,
      0,
    );
    const externalScriptCount = scriptTags.length;
    // Heuristic: more than 15 external scripts or massive inline JS suggests heavy client-side app
    const jsHeavy = externalScriptCount > 15 || totalInlineScriptSize > 100_000;
    checks.push({
      id: "js_bundle_weight",
      label: "JavaScript 体量",
      category: "rendering",
      pass: !jsHeavy,
      value: `${externalScriptCount} 个外部脚本，${Math.round(totalInlineScriptSize / 1024)} KB 内联脚本`,
      detail: jsHeavy
        ? `检测到较大的 JS 体量：${externalScriptCount} 个外部脚本和 ${Math.round(totalInlineScriptSize / 1024)} KB 内联 JS。JavaScript 体量较大的页面可能依赖 CSR，导致大模型爬虫超时或只看到部分内容。请考虑减少 JS 或实现 SSR。`
        : `JS 体量合理：${externalScriptCount} 个外部脚本，${Math.round(totalInlineScriptSize / 1024)} KB 内联脚本，预计不会阻碍大模型爬虫抓取。`,
    });

    // 20. Server-Rendered Content Quality
    // Even if a page passes CSR checks, we want to ensure the server-rendered HTML
    // contains enough meaningful content for bots to extract value from.
    const serverContentLen = plain.length;
    const hasSemanticHtml = /<(article|main|section)[\s>]/i.test(html);
    const hasDataAttributes = /data-(testid|cy|component)/i.test(html);
    const serverContentOk =
      serverContentLen > 500 && (hasSemanticHtml || !hasDataAttributes);
    checks.push({
      id: "server_content_quality",
      label: "服务端渲染内容质量",
      category: "rendering",
      pass: serverContentOk,
      value: serverContentOk
        ? `${serverContentLen.toLocaleString()} 个字符`
        : `仅 ${serverContentLen} 个字符`,
      detail: serverContentOk
        ? `服务端渲染的 HTML 包含 ${serverContentLen.toLocaleString()} 个字符的文本内容${hasSemanticHtml ? "，并使用了语义化 HTML 元素（article/main/section）" : ""}。大模型爬虫可从中提取有意义的信息。`
        : serverContentLen <= 500
          ? `服务端渲染的文本极少（${serverContentLen} 个字符）。大模型爬虫看到的是未执行 JavaScript 的初始 HTML，请确保关键内容在服务端渲染，而非通过 JS 注入。`
          : "服务端渲染的 HTML 缺少语义结构。请使用 <article>、<main> 或 <section> 元素，帮助爬虫识别关键内容区域。",
    });

    // ── Compute score ──────────────────────────────────
    const passed = checks.filter((c) => c.pass).length;
    const score = Math.round((passed / checks.length) * 100);

    // Legacy compat
    const schemaMentions =
      jsonLdBlocks.length + (html.match(/schema\.org/gi) ?? []).length;

    const checkSources: Record<string, string> = {
      llms_txt: `${target.origin}/llms.txt`,
      llms_full_txt: `${target.origin}/llms-full.txt`,
      robots_ai_access: `${target.origin}/robots.txt`,
      sitemap: `${target.origin}/sitemap.xml`,
    };
    const checksWithSources = checks.map((check) => ({
      ...check,
      sourceUrl: checkSources[check.id] ?? url,
    }));
    return NextResponse.json({
      url,
      score,
      checks: checksWithSources,
      llmsTxtPresent: llms.pass,
      schemaMentions,
      blufDensity: blufScore,
      pass: {
        llmsTxt: llms.pass,
        schema: schemaMentions > 0,
        bluf: blufScore >= 0.5,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知错误";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
