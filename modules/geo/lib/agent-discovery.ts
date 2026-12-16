// Agent discovery layer: robots, sitemap, llms.txt, llms-full.txt and the
// markdown twin. Everything is public only on demo deploys
// (NEXT_PUBLIC_DEMO_ONLY=true). A private self-host stays closed to crawlers.

export const REPO_URL = "https://github.com/danishashko/geo-aeo-tracker";
const REPO_BLOB = `${REPO_URL}/blob/main`;

type Env = Record<string, string | undefined>;

/** True only when NEXT_PUBLIC_DEMO_ONLY is "true" (the public read-only preview). */
export function isDemoDeploy(
  value: string | undefined = process.env.NEXT_PUBLIC_DEMO_ONLY,
): boolean {
  return (value ?? "").trim().toLowerCase() === "true";
}

const LOCAL_ORIGIN = "http://localhost:3000";

/** Adds https:// when there is no scheme, drops trailing slashes, null if unparsable. */
function normalizeOrigin(raw: string): string | null {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
    ? raw
    : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return withScheme.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** NEXT_PUBLIC_SITE_URL, else the Vercel production domain, else localhost. */
export function siteOrigin(env: Env = process.env): string {
  const explicit = (env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  if (explicit) return normalizeOrigin(explicit) ?? LOCAL_ORIGIN;
  const vercel = (env.VERCEL_PROJECT_PRODUCTION_URL ?? "").trim();
  if (vercel)
    return `https://${vercel.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  return LOCAL_ORIGIN;
}

const AI_BOTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "Bingbot",
  "Googlebot",
];

export function robotsTxt(demo: boolean, origin: string): string {
  if (!demo) return "User-agent: *\nDisallow: /\n";
  const groups = [
    "User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\nDisallow: /api/",
    ...AI_BOTS.map((bot) => `User-agent: ${bot}\nAllow: /\nDisallow: /api/`),
  ];
  return `${groups.join("\n\n")}\n\nSitemap: ${origin}/sitemap.xml\n`;
}

export function sitemapUrls(demo: boolean, origin: string): string[] {
  return demo ? [`${origin}/`, `${origin}/demo`] : [];
}

/** Link header for `/` on demo deploys. */
export const LINK_HEADER = [
  '</llms.txt>; rel="llms-txt"',
  '</llms-full.txt>; rel="llms-full-txt"',
  '</sitemap.xml>; rel="sitemap"',
  '</index.md>; rel="alternate"; type="text/markdown"',
  `<${REPO_URL}>; rel="describedby"`,
].join(", ");

/**
 * True when the client prefers markdown: text/markdown is listed with q > 0
 * and its q is at least the q of an explicit text/html entry.
 */
export function wantsMarkdown(accept: string | null | undefined): boolean {
  if (!accept) return false;
  const q = new Map<string, number>();
  for (const part of accept.split(",")) {
    const [type, ...params] = part.trim().toLowerCase().split(";");
    let value = 1;
    for (const p of params) {
      const m = p.trim().match(/^q=([\d.]+)$/);
      if (m) value = Number(m[1]);
    }
    if (type) q.set(type.trim(), Number.isNaN(value) ? 0 : value);
  }
  const md = q.get("text/markdown") ?? 0;
  return md > 0 && md >= (q.get("text/html") ?? 0);
}

const SUMMARY =
  "开源、自托管的 AI 品牌监测平台，通过监测任务追踪 DeepSeek、豆包、元宝、文心一言和千问中的品牌提及与引用。采用 MIT 许可证。";

const FEATURE_TABS: Array<[string, string]> = [
  [
    "Project Settings",
    "品牌资料、监测账户、服务状态、提示词与五平台任务管理",
  ],
  [
    "Prompt Hub",
    "Manage tracking prompts with {brand} injection. Run single or batch across models in parallel",
  ],
  [
    "Responses",
    "Browse AI responses with brand/competitor highlighting, filters, and search",
  ],
  [
    "Visibility Analytics",
    "Score trends over time via Recharts line charts. CSV export",
  ],
  ["Citations", "Domain-grouped citation frequency analysis"],
  [
    "Citation Opportunities",
    "URLs where competitors get cited but you don't, with outreach briefs",
  ],
  [
    "Competitor Battlecards",
    "AI-generated side-by-side competitor analysis with strengths/weaknesses",
  ],
  [
    "AEO Audit",
    "Site readiness check: llms.txt, AI crawler access (robots.txt), Schema.org, BLUF density, heading structure",
  ],
  [
    "SRO Analysis",
    "独立 SEO 内容分析：搜索结果、页面内容、网站背景及分析建议。旧版跨平台采集与批量 SRO 入口已停用，真实五平台执行请使用主监测任务。",
  ],
  ["Documentation", "Searchable 19-section guide covering every feature"],
];

const CAPABILITIES = [
  "通过监测任务执行 DeepSeek、豆包、元宝、文心一言和千问的真实品牌监测",
  "账户与任务分离管理：通过监测服务创建任务，并查看执行状态与真实结果",
  "独立 SEO 内容分析接口保留；旧 SRO 跨平台采集和批量执行入口已停用",
  "Rank Signal: paired A/B tests inside the SRO tab that measure whether one text feature (a number, a named source, a freshness clause) changes which passage a model picks",
  "Visibility scoring (0 to 100): brand mentions, position, frequency, citations, sentiment",
  "Drift alerts: automatic notifications when your score changes significantly",
  "通过主监测任务队列执行提示词，跟踪任务进度、结果和错误",
  "DeepSeek、豆包、元宝、文心一言和千问共用监测服务任务入口",
  "Historical comparison: delta tracking across time periods",
  "Multi-workspace: manage multiple brands/projects independently",
  "Dark/light/system theme with a polished sidebar UI",
  "Mobile-responsive: collapsible sidebar with hamburger menu, adaptive KPI grid, and scrollable model toolbar",
];

const API_ROUTES: Array<[string, string, string, string]> = [
  [
    "POST /api/geo-monitor/jobs",
    "geo-monitor/[...path]",
    "Node.js",
    "通过监测服务创建 DeepSeek、豆包、元宝、文心一言和千问的真实监测任务",
  ],
  [
    "POST /api/analyze",
    "analyze",
    "Node.js",
    "OpenRouter LLM inference, battlecards, niche queries",
  ],
  [
    "POST /api/audit",
    "audit",
    "Node.js",
    "AEO site audit: llms.txt, schema, BLUF, heading checks",
  ],
  [
    "POST /api/sro-analyze",
    "sro-analyze",
    "Node.js",
    "SRO final analysis, synthesizes all data into score + recommendations",
  ],
  [
    "POST /api/serp",
    "serp",
    "Node.js",
    "Bright Data SERP, organic search results for a keyword",
  ],
  [
    "POST /api/site-context",
    "site-context",
    "Node.js",
    "Homepage scrape + context extraction via OpenRouter",
  ],
  [
    "POST /api/unlocker",
    "unlocker",
    "Node.js",
    "Bright Data Web Unlocker, single or batch URL scraping",
  ],
  [
    "POST /api/brightdata-platforms",
    "brightdata-platforms",
    "Node.js",
    "已停用（HTTP 410）；请通过 /api/geo-monitor/jobs 创建主监测任务",
  ],
  [
    "POST /api/bulk-sro",
    "bulk-sro",
    "Node.js",
    "旧批量 SRO 执行已停用（HTTP 410）；五平台监测转主监测任务，独立 SEO 分析接口保留",
  ],
  [
    "POST /api/rank-signal",
    "rank-signal",
    "Node.js",
    "SSE streaming, Rank Signal paired A/B trials for one signal (GET returns signals and allowed judge models)",
  ],
  [
    "GET/PUT/DELETE /api/state",
    "state",
    "Node.js",
    "Cloud KV store proxy, reads/writes to Supabase using service-role key (disabled when cloud not configured)",
  ],
];

const TECH_STACK: Array<[string, string]> = [
  ["Framework", "Next.js 16 + Turbopack"],
  ["Language", "TypeScript (strict)"],
  ["Styling", "Tailwind CSS v4 with `@theme inline`"],
  ["Charts", "Recharts"],
  ["Validation", "Zod"],
  [
    "Storage",
    "IndexedDB (idb-keyval) + localStorage, optional Supabase cloud sync",
  ],
  ["AI 品牌监测", "monitor jobs：DeepSeek、豆包、元宝、文心一言、千问"],
  ["LLM Inference", "OpenRouter（独立内容分析）"],
  ["SERP Data", "Bright Data SERP API"],
  ["Web Scraping", "Bright Data Web Unlocker"],
  ["Deployment", "Vercel"],
];

export function llmsTxt(origin: string): string {
  const routes = API_ROUTES.map(
    ([sig, dir, , purpose]) =>
      `- [${sig}](${REPO_BLOB}/app/api/${dir}/route.ts): ${purpose}`,
  );
  return [
    "# GEO/AEO Tracker",
    "",
    `> ${SUMMARY}`,
    "",
    "## Project",
    "",
    `- [GitHub repository](${REPO_URL}): source code, issues and releases`,
    `- [README](${REPO_BLOB}/README.md): features, architecture, quick start and deployment`,
    `- [AGENTS.md](${REPO_BLOB}/AGENTS.md): instructions for coding agents working in the repository`,
    `- [License](${REPO_BLOB}/LICENSE): MIT`,
    "",
    "## Live demo",
    "",
    `- [Demo dashboard](${origin}/demo): read-only preview with sample data`,
    `- [Full product description](${origin}/llms-full.txt): features, quick start, environment variables, API routes and tech stack`,
    "",
    "## API routes",
    "",
    ...routes,
    "",
    "## Optional",
    "",
    `- [Sitemap](${origin}/sitemap.xml)`,
    "",
  ].join("\n");
}

export function llmsFullTxt(origin: string): string {
  const table = (head: [string, string], rows: Array<[string, string]>) => [
    `| ${head[0]} | ${head[1]} |`,
    "|---|---|",
    ...rows.map(([a, b]) => `| ${a} | ${b} |`),
  ];
  return [
    "# GEO/AEO Tracker",
    "",
    `> ${SUMMARY}`,
    "",
    "GEO/AEO 品牌监测面向营销、SEO 和品牌团队，通过主监测任务向 DeepSeek、豆包、元宝、文心一言和千问提交提示词，收集真实回答并分析品牌提及与引用。平台通过服务端 monitor jobs 执行任务，不使用 Bright Data AI 数据集模拟这五个平台。独立 SEO 内容分析可按需配置其数据服务。软件采用 MIT 许可证。",
    "",
    `Source: ${REPO_URL} (MIT license). Live demo: ${origin}/demo`,
    "",
    "## Why",
    "",
    "用户正通过 DeepSeek、豆包、元宝、文心一言和千问搜索信息与比较产品，持续监测品牌提及和引用有助于了解品牌在 AI 回答中的表现。",
    "",
    "- 自托管监测服务，统一管理账户和任务",
    "- 支持 DeepSeek、豆包、元宝、文心一言和千问",
    "- 采用 MIT 许可证，服务与模型配置由部署方管理",
    "- Local-first by default: IndexedDB + localStorage, no external database",
    "- Optional cloud sync via your own Supabase project (free tier) for multi-device access",
    "",
    "## Features",
    "",
    "Feature tabs:",
    "",
    ...table(["Tab", "What it does"], FEATURE_TABS),
    "",
    "Core capabilities:",
    "",
    ...CAPABILITIES.map((c) => `- ${c}`),
    "",
    "## Quick start",
    "",
    "运行环境：Node.js 20.9+，以及可用的 GEO 监测服务。配置 GEO_MONITOR_URL 和 GEO_MONITOR_JWT_SECRET 后启用真实监测；生产部署还需 GEO_MONITOR_ACCESS_TOKEN。未配置监测服务时显示演示数据。OpenRouter 和独立 SEO 数据服务按需配置。",
    "",
    "```bash",
    "git clone https://github.com/danishashko/geo-aeo-tracker.git",
    "cd geo-aeo-tracker",
    "npm install",
    "cp .env.example .env",
    "npm run dev",
    "```",
    "",
    "打开 http://localhost:3000，在主监测页面检查监测服务状态并创建任务。使用 `npm run build` 和 `npm run lint` 验证应用。",
    "",
    "前端可单独部署，未配置监测服务时展示示例数据。配置可访问的监测服务和服务端认证后即可使用真实监测任务。",
    "",
    "## Environment variables",
    "",
    "- `GEO_MONITOR_URL` 和 `GEO_MONITOR_JWT_SECRET`：监测服务地址和服务端签名密钥，用于真实五平台监测。地址须为有效 HTTP(S) URL。",
    "- `GEO_MONITOR_ACCESS_TOKEN`：生产环境必填的监测访问令牌，通过主监测页面登录使用。密钥和令牌仅由服务端读取。",
    "- `GEO_BROWSER_URL`：浏览器服务地址，用于网页账户授权和状态检查。",
    "- `OPENROUTER_KEY`：可选的独立内容分析服务（`/api/analyze`、`/api/sro-analyze`、`/api/site-context`），模型由 `OPENROUTER_MODEL` 配置。",
    "- `BRIGHT_DATA_KEY`：仅用于保留的独立 SEO 搜索结果和网页内容分析，不控制五平台监测或演示模式。旧 AI 数据集采集入口已停用。启动时的演示模式取决于监测服务配置。",
    "- `BRIGHT_DATA_SERP_ZONE` and `BRIGHT_DATA_UNLOCKER_ZONE`: zone names for the SRO pipeline. They default to `serp_api1` and `web_unlocker1`.",
    "- `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`), `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_CLOUD_STORAGE_ENABLED=true` and `STATE_SYNC_SECRET`: optional Supabase cloud sync. `STATE_SYNC_SECRET` is required when cloud sync is enabled, otherwise `/api/state` rejects every request.",
    "- `NEXT_PUBLIC_DEMO_ONLY=true`: deploys a read-only preview with sample data and no live API calls.",
    "- `NEXT_PUBLIC_SITE_URL`: the public origin of the deployment, used for the sitemap and metadata.",
    "",
    "## API routes",
    "",
    ...table(
      ["Route", "Runtime / Purpose"],
      API_ROUTES.map(([sig, , runtime, purpose]): [string, string] => [
        `\`${sig}\``,
        `${runtime}. ${purpose}`,
      ]),
    ),
    "",
    "All routes include input validation and error handling. Most routes use in-memory caching to minimize API costs.",
    "",
    "## Tech stack",
    "",
    ...table(["Layer", "Technology"], TECH_STACK),
    "",
    "## Links",
    "",
    `- GitHub: ${REPO_URL}`,
    `- README: ${REPO_BLOB}/README.md`,
    `- AGENTS.md: ${REPO_BLOB}/AGENTS.md`,
    `- License (MIT): ${REPO_BLOB}/LICENSE`,
    `- Live demo: ${origin}/demo`,
    "",
  ].join("\n");
}
