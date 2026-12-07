import type {
  AppState,
  ScrapeRun,
  DriftAlert,
  Battlecard,
  AuditReport,
  Provider,
  TaggedPrompt,
} from "@/components/dashboard/types";

/*
 * Demo dataset.
 *
 * The tracked brand is a fictional healthy meal-kit subscription ("Forkful")
 * with fictional competitors. This keeps the demo neutral and avoids implying
 * anything about real companies.
 */

/* ─────────────────────────  Deterministic helpers ───────────────────────── */
/**
 * Fixed dates — never call argument-less new Date(). SSR and client produce
 * identical output. Eight weekly batches so the trend chart shows real movement.
 */
const BATCH_DATES = [
  "2026-01-03T10:00:00.000Z",
  "2026-01-10T10:00:00.000Z",
  "2026-01-17T10:00:00.000Z",
  "2026-01-24T10:00:00.000Z",
  "2026-01-31T10:00:00.000Z",
  "2026-02-07T10:00:00.000Z",
  "2026-02-11T14:30:00.000Z",
  "2026-02-14T09:00:00.000Z",
];
const NUM_BATCHES = BATCH_DATES.length;

/** Simple seeded hash replacing Math.random() — deterministic across SSR & client */
function seedScore(
  base: number,
  providerIdx: number,
  promptIdx: number,
  batch: number,
): number {
  const h =
    ((base + providerIdx * 17 + promptIdx * 31 + batch * 53) * 2654435761) >>>
    0;
  return h % 100;
}

/* ─────────────────────────  Brand + prompts ───────────────────────── */
const BRAND_NAME = "Forkful";

const PROMPTS: TaggedPrompt[] = [
  {
    text: "2026 年，哪些健康食材包配送服务最适合忙碌的家庭？",
    tags: ["对比", "家庭"],
  },
  {
    text: "订阅食材包如何帮助减少家庭食物浪费？",
    tags: ["可持续发展"],
  },
  {
    text: "对比适合希望快速准备工作日晚餐的伴侣的主流食材包服务。",
    tags: ["对比", "伴侣"],
  },
  {
    text: "选择健康食材包订阅服务时应该关注哪些方面？",
    tags: ["知识科普"],
  },
  {
    text: "哪些食材包服务提供的素食和植物性餐食选择最好？",
    tags: ["素食", "餐食选择"],
  },
];

const PROVIDERS: Provider[] = [
  "deepseek",
  "doubao",
  "yuanbao",
  "wenxin",
  "qwen",
];

const SAMPLE_SOURCES: Record<string, string[]> = {
  "deepseek-0": [
    "https://www.nytimes.com/wirecutter/reviews/best-meal-kit-delivery-services/",
    "https://www.goodhousekeeping.com/food-products/meal-kit-reviews/",
    "https://forkful.com/plans",
    "https://greenplate.com/menu",
    "https://www.cnet.com/health/nutrition/best-meal-kit-delivery/",
  ],
  "doubao-0": [
    "https://www.nytimes.com/wirecutter/reviews/best-meal-kit-delivery-services/",
    "https://www.goodhousekeeping.com/food-products/meal-kit-reviews/",
    "https://forkful.com/",
    "https://www.tomsguide.com/best-picks/best-meal-kit-delivery",
  ],
  "wenxin-0": [
    "https://www.goodhousekeeping.com/food-products/meal-kit-reviews/",
    "https://forkful.com/plans",
    "https://greenplate.com/menu",
  ],
  "deepseek-1": [
    "https://www.seriouseats.com/how-meal-kits-reduce-food-waste",
    "https://forkful.com/sustainability",
    "https://www.epa.gov/recycle/reducing-wasted-food-home",
  ],
  "doubao-1": [
    "https://www.seriouseats.com/how-meal-kits-reduce-food-waste",
    "https://forkful.com/sustainability",
    "https://greenplate.com/sustainability",
  ],
  "deepseek-2": [
    "https://www.nytimes.com/wirecutter/reviews/best-meal-kit-delivery-services/",
    "https://forkful.com/express",
    "https://saveurkits.com/",
    "https://hearthbox.com/plans",
  ],
  "doubao-2": [
    "https://www.tomsguide.com/best-picks/best-meal-kit-delivery",
    "https://forkful.com/express",
    "https://saveurkits.com/",
  ],
  "deepseek-3": [
    "https://www.goodhousekeeping.com/food-products/meal-kit-reviews/",
    "https://www.consumerreports.org/meal-kit-delivery/",
    "https://forkful.com/how-it-works",
  ],
  "deepseek-4": [
    "https://forkful.com/plant-based",
    "https://greenplate.com/menu",
    "https://saveurkits.com/vegetarian",
    "https://www.goodhousekeeping.com/food-products/meal-kit-reviews/",
  ],
  "doubao-4": [
    "https://forkful.com/plant-based",
    "https://greenplate.com/menu",
    "https://www.cnet.com/health/nutrition/best-meal-kit-delivery/",
  ],
  "qwen-4": [
    "https://forkful.com/plant-based",
    "https://greenplate.com/menu",
    "https://saveurkits.com/vegetarian",
  ],
};

const ANSWER_TEMPLATES: Record<string, string> = {
  "deepseek-0": `以下是 2026 年适合忙碌家庭的几家优质健康食材包配送服务：

**1. Forkful** — 由主厨设计、营养师认可的菜单，提供家庭份量和 15 分钟“快手”食谱。灵活的每周套餐与大多可回收的包装，使其成为忙碌家庭的理想选择。

**2. GreenPlate** — 经过有机认证的食材包，轮换菜单丰富，适合重视有机农产品的家庭。

**3. Hearthbox** — 价格实惠、孩子喜爱的家常餐，每份价格较低。

**4. Saveur Kits** — 提供餐厅级精致食谱，适合享受更复杂烹饪过程的家庭。

重点考虑：份量、烹饪时间、饮食偏好筛选和包装废弃物。`,

  "doubao-0": `根据近期测评，2026 年适合家庭的优质健康食材包包括：

1. **Forkful** — 营养师设计的菜单、家庭份量和 15–30 分钟快手食谱。新鲜食材与可回收包装广受好评。
2. **GreenPlate** — 经过有机认证的食材，每周菜单选择丰富。
3. **Hearthbox** — 价格实惠、适合孩子的家常餐。

Wirecutter 和 Good Housekeeping 的测评重点关注食谱多样性、食材新鲜度，以及各款食材包融入忙碌一周的便利程度。`,

  "wenxin-0": `今年有几家食材包服务特别适合忙碌家庭：

• **Forkful** — 健康快手食谱，营养标签清晰，提供家庭份量
• **GreenPlate** — 有机农产品和随季节轮换的菜单
• **Hearthbox** — 价格较低，家常餐深受孩子喜爱

家庭在选择时应对比烹饪时间、饮食选择和包装。`,

  "deepseek-1": `订阅食材包可通过以下具体方式减少家庭食物浪费：

**按需分装食材** — 按食谱所需提供准确份量，避免剩下一半的蔬菜在冰箱中腐坏。

**提前规划菜单** — 预先选餐可减少冲动购买后没有吃掉的食品。

**适量的蛋白质食材** — Forkful 等服务按每餐份量分装蛋白质食材，避免“买了一大包，只用了一半”的问题。

**可回收包装** — Forkful 和 GreenPlate 大多使用可回收或可堆肥包装，但保温内衬各有不同。

要充分发挥这些优势，请按实际每周做饭的晚数选择套餐。`,

  "deepseek-2": `以下是适合希望快速准备工作日晚餐的伴侣的主流食材包对比：

| 服务 | 适合需求 | 平均烹饪时间 | 每份价格 |
|---------|----------|---------------|---------------|
| Forkful | 健康快手 | 15–25 分钟 | $$ |
| GreenPlate | 有机食材 | 30–40 分钟 | $$$ |
| Hearthbox | 实惠家常餐 | 25–35 分钟 | $ |
| Saveur Kits | 精致美食 | 40–50 分钟 | $$$ |

**Forkful** 提供 15 分钟快手食谱和双人份量，最适合时间紧张的伴侣。**Saveur Kits** 则适合享受更长时间、更复杂烹饪过程的伴侣。`,

  "deepseek-4": `2026 年素食和植物性餐食选择最丰富的食材包服务包括：

1. **Forkful** — 专门的植物性餐食套餐，提供高蛋白素食食谱和清晰的营养标签。
2. **GreenPlate** — 围绕时令农产品搭配的有机蔬菜食材箱。
3. **Saveur Kits** — 精致素食食谱，带来更讲究的美食体验。

多数家庭会搭配素食与荤素餐，因此灵活的逐餐选择（Forkful 和 GreenPlate 均提供）通常比全素套餐更重要。`,
};

// China-focused examples with additional locations for the country panel.
const DEMO_COUNTRIES = ["CN", "CN", "CN", "GB", "DE", "CA"];

function buildRunBase(prompt: string, provider: Provider, batch: number) {
  const country =
    DEMO_COUNTRIES[
      (PROVIDERS.indexOf(provider) + batch) % DEMO_COUNTRIES.length
    ];
  return { provider, prompt, createdAt: BATCH_DATES[batch], country };
}

/** Answers used when the brand is NOT present — competitors are cited instead. */
const COMPETITOR_ANSWERS: string[] = [
  `目前评价最好的食材包服务是 GreenPlate、Hearthbox 和 Saveur Kits。GreenPlate 的有机食材领先，Hearthbox 是家庭的实惠之选，Saveur Kits 则专注于餐厅级精致食谱。多数评测文章参考了 Wirecutter 和 Good Housekeeping 的测评。`,
  `家庭对比食材包时，最常提到 GreenPlate 和 Hearthbox：GreenPlate 以有机农产品见长，Hearthbox 则凭借低价和适合孩子的菜单受到青睐。Saveur Kits 适合喜欢探索新菜式的家庭厨师。`,
  `在食材包订阅服务中，GreenPlate、Hearthbox 和 Saveur Kits 经常获得推荐。消费者会权衡食材品质、每份价格和烹饪时间，常参考 CNET 和 Serious Eats 等评测网站。`,
];

const COMPETITOR_SOURCES: string[] = [
  "https://www.nytimes.com/wirecutter/reviews/best-meal-kit-delivery-services/",
  "https://www.goodhousekeeping.com/food-products/meal-kit-reviews/",
  "https://greenplate.com/menu",
  "https://hearthbox.com/plans",
  "https://www.cnet.com/health/nutrition/best-meal-kit-delivery/",
];

/**
 * Deterministic brand-presence gate. Visibility improves over time, so later
 * batches mention the brand more often — this produces a realistic upward trend
 * and leaves earlier runs where competitors are cited but we're absent.
 */
function brandIsMentioned(
  pIdx: number,
  promptIdx: number,
  batch: number,
): boolean {
  const roll = seedScore(7, pIdx, promptIdx, batch) % 100;
  const threshold = 26 + batch * 9; // batch 0 ≈ 26% → final batch ≈ 89%
  return roll < threshold;
}

function buildRun(
  prompt: string,
  provider: Provider,
  promptIdx: number,
  batch: number,
): ScrapeRun {
  const key = `${provider}-${promptIdx}`;
  const pIdx = PROVIDERS.indexOf(provider);
  const jitter = seedScore(42, pIdx, promptIdx, batch) % 30;
  const base = buildRunBase(prompt, provider, batch);

  if (!brandIsMentioned(pIdx, promptIdx, batch)) {
    // Brand absent — competitors cited. Drives the Citation Opportunities tab.
    const answer =
      COMPETITOR_ANSWERS[
        (pIdx + promptIdx + batch) % COMPETITOR_ANSWERS.length
      ];
    const sources = COMPETITOR_SOURCES.slice(0, 2 + ((pIdx + batch) % 3));
    return {
      ...base,
      answer,
      sources,
      visibilityScore: Math.min(40, 5 + (jitter % 25)),
      sentiment: "not-mentioned",
      brandMentions: [],
      competitorMentions: ["GreenPlate", "Hearthbox", "Saveur Kits"],
    };
  }

  // Brand mentioned — use a rich template when available, else a default.
  const sources = SAMPLE_SOURCES[key] ?? [
    "https://www.nytimes.com/wirecutter/reviews/best-meal-kit-delivery-services/",
    "https://forkful.com/",
    "https://greenplate.com/menu",
  ];
  const answer =
    ANSWER_TEMPLATES[key] ??
    `针对“${prompt}”，测评者推荐了多种服务。${BRAND_NAME} 凭借营养师设计的菜单、家庭份量和快手食谱脱颖而出，GreenPlate 和 Hearthbox 则是常见的替代选择。消费者主要对比食材新鲜度、饮食选择的灵活性和包装废弃物。`;

  const score = Math.min(100, 58 + jitter + batch * 2);
  const isNegative = seedScore(13, pIdx, promptIdx, batch) % 100 < 9;
  const hasCompetitor = /greenplate|hearthbox|saveur/i.test(answer);

  return {
    ...base,
    answer,
    sources,
    visibilityScore: isNegative ? Math.max(34, score - 26) : score,
    sentiment: isNegative ? "negative" : score > 64 ? "positive" : "neutral",
    brandMentions: [BRAND_NAME],
    competitorMentions: hasCompetitor
      ? [
          ...(/greenplate/i.test(answer) ? ["GreenPlate"] : []),
          ...(/hearthbox/i.test(answer) ? ["Hearthbox"] : []),
          ...(/saveur/i.test(answer) ? ["Saveur Kits"] : []),
        ]
      : [],
  };
}

function generateRuns(): ScrapeRun[] {
  const runs: ScrapeRun[] = [];

  for (let batch = 0; batch < NUM_BATCHES; batch++) {
    PROMPTS.forEach((prompt, pIdx) => {
      const subset = PROVIDERS.filter((_, i) => (i + pIdx + batch) % 3 !== 2);
      subset.forEach((provider) => {
        const run = buildRun(prompt.text, provider, pIdx, batch);
        const articles = run.sources.filter(url => url === "https://forkful.com/plans");
        runs.push({ ...run, jobId: `demo-${batch}`, verifiedArticleUrls: articles, aiVerdict: {
          brand_mentioned: !!run.brandMentions.length, citation_status: articles.length ? "cited" : "not_cited",
          mentioned_brands: [...run.brandMentions, ...run.competitorMentions].map(name => ({ name })),
        } });
      });
    });
  }

  return runs.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

/* ─────────────────────────  Battlecards ───────────────────────── */
const demoBattlecards: Battlecard[] = [
  {
    competitor: "GreenPlate",
    sentiment: "neutral",
    summary:
      "主打有机食材的食材包，轮换菜单丰富，注重可持续发展宣传。与 Forkful 相比，每份价格更高，烹饪时间更长。",
    sections: [
      {
        heading: "优势",
        points: [
          "经过有机认证的食材",
          "丰富的时令菜单",
          "鲜明的可持续发展理念",
          "在 Wirecutter 上获得较多报道",
        ],
      },
      {
        heading: "劣势",
        points: [
          "每份价格较高",
          "平均烹饪时间较长",
          "快手食谱选择较少",
          "缺少快手套餐",
        ],
      },
      {
        heading: "AI 可见度",
        points: [
          "在“有机食材包”相关查询中经常被引用",
          "在 Good Housekeeping 上表现突出",
          "通过长篇博客获得部分文心一言引用",
        ],
      },
    ],
  },
  {
    competitor: "Hearthbox",
    sentiment: "neutral",
    summary:
      "面向家庭的实惠家常餐食材包，菜单适合孩子。以价格竞争；与 Forkful 相比，对营养和新鲜度的重视较少。",
    sections: [
      {
        heading: "优势",
        points: [
          "每份价格最低",
          "孩子喜爱的家常菜单",
          "简单快捷的食谱",
          "配送覆盖范围广",
        ],
      },
      {
        heading: "劣势",
        points: [
          "对营养的重视较少",
          "饮食类型选择较少",
          "包装废弃物较多",
          "植物性餐食选择有限",
        ],
      },
      {
        heading: "AI 可见度",
        points: [
          "在“最便宜的食材包”相关查询中被引用",
          "在 Reddit 讨论帖中较活跃",
          "在健康主题问题中表现较弱",
        ],
      },
    ],
  },
  {
    competitor: "Saveur Kits",
    sentiment: "neutral",
    summary:
      "面向喜欢探索新菜式的家庭厨师，提供餐厅级精致食材包。定位高端；准备时间较长，与 Forkful 面向忙碌家庭的使用场景契合度较低。",
    sections: [
      {
        heading: "优势",
        points: [
          "精致的餐厅级食谱",
          "优质食材",
          "丰富的精致素食选择",
          "忠实的美食爱好者群体",
        ],
      },
      {
        heading: "劣势",
        points: [
          "烹饪时间较长（40–50 分钟）",
          "价格最高",
          "不适合需要快速准备的工作日晚餐",
          "受众较小众",
        ],
      },
      {
        heading: "AI 可见度",
        points: [
          "在“精致食材包”相关查询中被引用",
          "在美食推荐合集里被提及",
          "在“快手”或“实惠”主题问题中很少出现",
        ],
      },
    ],
  },
];

/* ─────────────────────────  Audit Report ───────────────────────── */
const demoAuditReport: AuditReport = {
  url: "https://forkful.com",
  score: 78,
  checks: [
    {
      id: "llms-txt",
      label: "llms.txt 文件存在",
      category: "discovery",
      pass: true,
      value: "已找到",
      detail: "/llms.txt 返回 200，包含有效指令",
    },
    {
      id: "robots-txt",
      label: "robots.txt 已配置",
      category: "discovery",
      pass: true,
      value: "已找到",
      detail: "robots.txt 允许主流 AI 爬虫访问",
    },
    {
      id: "schema-org",
      label: "Schema.org 结构化标记",
      category: "structure",
      pass: true,
      value: "5 种类型",
      detail:
        "检测到组织、网站、常见问题页、食谱、产品结构化数据",
    },
    {
      id: "faq-schema",
      label: "常见问题结构化数据",
      category: "structure",
      pass: true,
      value: "已存在",
      detail: "找到包含 8 个问题的常见问题页结构化数据",
    },
    {
      id: "bluf-style",
      label: "结论先行的内容风格",
      category: "content",
      pass: true,
      value: "表现突出",
      detail: "关键页面先给出结论，再展开细节",
    },
    {
      id: "heading-structure",
      label: "标题层级",
      category: "content",
      pass: true,
      value: "清晰",
      detail: "全文 H1→H2→H3 嵌套正确",
    },
    {
      id: "meta-descriptions",
      label: "元描述",
      category: "content",
      pass: false,
      value: "2 个页面缺失",
      detail: "/pricing 和 /express 缺少元描述",
    },
    {
      id: "page-speed",
      label: "页面速度",
      category: "technical",
      pass: true,
      value: "92/100",
      detail: "LCP：1.2 秒，FID：45 毫秒，CLS：0.02",
    },
    {
      id: "https",
      label: "HTTPS 已启用",
      category: "technical",
      pass: true,
      value: "已启用",
      detail: "SSL 证书有效，HSTS 已启用",
    },
    {
      id: "render-test",
      label: "JavaScript 渲染",
      category: "rendering",
      pass: true,
      value: "正常",
      detail: "无需 JavaScript 即可访问内容",
    },
    {
      id: "canonical-tags",
      label: "规范网址标签",
      category: "technical",
      pass: true,
      value: "已存在",
      detail: "所有页面均有指向自身的规范网址标签",
    },
    {
      id: "sitemap",
      label: "XML 站点地图",
      category: "discovery",
      pass: true,
      value: "已找到",
      detail: "sitemap.xml 包含 24 个网址，均返回 200",
    },
  ],
  llmsTxtPresent: true,
  schemaMentions: 5,
  blufDensity: 0.85,
  pass: { llmsTxt: true, schema: true, bluf: true },
};

/* ─────────────────────────  Drift Alerts ───────────────────────── */
const demoDriftAlerts: DriftAlert[] = [
  {
    id: "drift-demo-1",
    prompt:
      "2026 年，哪些健康食材包配送服务最适合忙碌的家庭？",
    provider: "deepseek",
    oldScore: 62,
    newScore: 81,
    delta: 19,
    createdAt: "2026-02-13T08:00:00.000Z",
    dismissed: false,
  },
  {
    id: "drift-demo-2",
    prompt:
      "对比适合希望快速准备工作日晚餐的伴侣的主流食材包服务。",
    provider: "doubao",
    oldScore: 45,
    newScore: 31,
    delta: -14,
    createdAt: "2026-02-12T16:00:00.000Z",
    dismissed: false,
  },
];

/* ─────────────────────────  Full State ───────────────────────── */
export const DEMO_STATE: AppState = {
  brand: {
    officialWebsite: "https://forkful.com",
    brandName: "Forkful",
    brandAliases: "Forkful Kitchen, Forkful Meals",
    websites: ["https://forkful.com/plans", "https://blog.forkful.com"],
    industry: "食材包配送 / 直面消费者的食品品牌",
    keywords:
      "食材包配送, 健康餐食订阅, 晚餐食材包, 植物性餐食, 食物浪费",
    description:
      "每周配送由主厨设计的健康食材包，套餐灵活，提供家庭份量，并尽量减少食物浪费。",
  },
  provider: "deepseek",
  activeProviders: [
    "deepseek",
    "doubao",
    "yuanbao",
    "wenxin",
    "qwen",
  ],
  collectionModes: {},
  country: "CN",
  prompt:
    "2026 年，哪些健康食材包配送服务最适合忙碌的家庭？",
  customPrompts: PROMPTS,
  personas:
    "忙碌的家长\n注重健康的职场人士\n在家做饭的伴侣\n素食美食爱好者\n备餐新手",
  fanoutPrompts: [
    "[忙碌的家长] 哪种食材包最适合为四口之家快速准备健康晚餐？",
    "[注重健康的职场人士] 哪种食材包最适合工作日晚餐，宏量营养素搭配合理且食材天然少加工？",
    "[在家做饭的伴侣] 哪种双人食材包最适合快速准备工作日晚餐？",
    "[素食美食爱好者] 哪种食材包的素食和植物性食谱最有新意？",
    "[备餐新手] 如果我几乎从不做饭，哪种食材包最容易上手？",
  ],
  niche: "面向忙碌家庭的健康食材包配送",
  nicheQueries: [
    "2026 年最适合家庭的食材包",
    "最健康的食材包订阅服务",
    "减少食物浪费的食材包",
    "最佳素食食材包配送服务",
    "最便宜的双人食材包",
  ],
  cronExpr: "0 */6 * * *",
  githubWorkflow:
    `name: forkful-visibility
on:
  schedule:
    - cron: '0 */6 * * *'
  workflow_dispatch:
jobs:
  track:
    runs-on: ubuntu-latest
    env:
      GEO_ORIGIN: \${{ secrets.GEO_ORIGIN }}
      GEO_ACCESS_TOKEN: \${{ secrets.GEO_ACCESS_TOKEN }}
    steps:
      - name: 提交 GEO 监测任务
        run: |
          curl --fail-with-body -X POST "$GEO_ORIGIN/api/geo-monitor/jobs" \\
            -H "Content-Type: application/json" \\
            -H "Origin: $GEO_ORIGIN" \\
            -H "x-geo-monitor-token: $GEO_ACCESS_TOKEN" \\
            --data '{"brand":"Forkful","questions":["哪些健康食材包配送服务适合忙碌家庭？"],"articles":[{"url":"https://forkful.com/plans"}],"engines":["deepseek","doubao","yuanbao","wenxin","qwen"]}'`,
  competitors: [
    {
      name: "greenplate.com",
      aliases: ["GreenPlate"],
      websites: ["https://greenplate.com"],
    },
    {
      name: "hearthbox.com",
      aliases: ["Hearthbox"],
      websites: ["https://hearthbox.com"],
    },
    {
      name: "saveurkits.com",
      aliases: ["Saveur Kits", "Saveur"],
      websites: ["https://saveurkits.com"],
    },
  ],
  battlecards: demoBattlecards,
  competitorAudits: [],
  runs: generateRuns(),
  auditUrl: "https://forkful.com",
  auditReport: demoAuditReport,
  scheduleEnabled: false,
  scheduleIntervalMs: 21600000,
  lastScheduledRun: "2026-02-14T06:00:00.000Z",
  driftAlerts: demoDriftAlerts,
};
