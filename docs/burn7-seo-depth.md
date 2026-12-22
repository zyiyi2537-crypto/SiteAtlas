# burn7 SEO 审计深度（2026-12-22）

基线 main@83461dd，分支 `burn7/seo-depth`。设计经 gpt-6.3-astra
（reasoning max，流式）评审，token 账本
`docs/burn7-seo-depth-token-ledger.json`，调用脚本
`scripts/seo-depth-astra.py`（design / review 两档）。

## 四块深度

### 1. 结构化数据 JSON-LD（Article / Organization）
- `parsePageSeo` 展开全部节点（数组 / `@graph` 递归，`@type` 数组），
  逐节点校验：`@context` 为 schema.org、Organization `name` 必填 /
  `url` 绝对地址、Article `headline` 必填、日期可解析、
  author/publisher 有 name、image 绝对地址。问题清单在
  `structuredData.issues[]`，`quality: absent|invalid|issues|ok`。
- 新检查 `structured-data-article`：文章页（`/articles/<slug>` 或
  og:type=article）缺 Article 节点 warn、字段不完整 warn、无法解析
  fail；无文章页 pass（不适用，不逼客户编文章）。
- 草稿：Organization 只草拟首页（不再每页重复）；Article 草稿
  headline 取本页 H1（不剥公司后缀）、publisher 取客户资料公司名、
  image 只用绝对 og:image、mainEntityOfPage 用 canonical/正式地址、
  日期只用页面已有的 `article:published_time` / `<time datetime>`
  （通用 updatedAt 不冒充发布日期），作者未知就省略。
- 控制台清洗白名单放行 Article 字段（类型/日期/URL 深校验，
  author/publisher 只留 {@type,name,url}）；`pageMeta.structuredData`
  单节点保持旧对象形状、多节点存数组，旧草稿不被清空。
- 发布注入（`applySeoMetaToHtml` 移入 `src/seo-artifacts.js` 并导出）：
  按 `@type` 合并补缺，已有客户 JSON-LD 永不覆盖、同类型不重复、
  重复发布幂等；`<` 做 `\u003c` 转义防 script 逃逸。

### 2. hreflang zh/en
- 站点是单语言（project.language zh/en 二选一，无双语路由）：
  无 alternates 且未配置双语地址时检查 pass 并明说单语言无需
  hreflang，绝不编造英文版地址。
- 客户可在 SEO 设置配置真实双语地址
  `alternateLocales=[{lang,baseUrl}]`（PUT /seo/config，非法条目
  丢弃不猜）；配置后审计要求每页声明 alternates，草稿按
  baseUrl+路径生成 zh/en 清单（含自引用），确认后发布注入
  `<link rel="alternate" hreflang>` 并替换旧集合。
- 已有 alternates 时深查：BCP47 代码合法、href 绝对、同代码不
  重复、含自引用（与 html lang 同语言族且指向本页）、审计集内
  互指 reciprocal、配置语言齐全；x-default 可选，缺失不扣分。
  硬错误（非法代码/相对 href/重复/缺自引用）fail，其余 warn。

### 3. 图片 alt 深度
- 逐图分类 `pages[].images[]`（src/alt/issues）：missing-attr
  （无 alt 属性）、empty-alt（显式空 alt，装饰图正确形态，单独
  报告不计缺失）、generic（「图片」/image 等通用词）、
  filename-like、too-long（>125 字）、duplicate-alt（不同图片
  共用同一 alt；同 src 重复如 logo 不误报）、keyword-stuffing。
- 检查状态：缺失占比过半 fail，缺失或弱 alt warn，仅空 alt pass
  并在 detail 中提示内容图需补写。
- 草稿：missing / generic / filename-like 且文件名有意义时草拟
  文件名 alt；空 alt 不草拟（装饰判断归客户），真实描述 alt
  永不覆盖。

### 4. 内链建议（draft-only）
- 建图分析 `audit.internalLinking`：孤儿页、点击深度（BFS 自
  首页）、断链（目标不在审计页集，明说可能未纳入审计，不冒充
  404）、锚点指向不存在的页面内 id、弱锚文本（点击这里/空锚）、
  indegree。相对链接按页面路径正确解析（裸相对 `about` 从
  `/articles/x` 解析为 `/articles/about`）。
- 建议规则生成：孤儿/不可达/深度≥4 页，优先同栏目/文章总览、
  其次首页为来源，锚文本用目标页 H1/标题原文，每目标一条、
  每来源上限 3、总量上限 20。
- `suggestFixes` 转 `field=internalLink` 草稿 op；客户确认后只
  存 `seo.linkSuggestions` 待编辑清单并明示「未自动插入正文，
  发布不会自动生效」，不进 materialsHash、不改发布 HTML、不
  假装审计问题已修复。UI 在一键修复区展示待编辑清单。

## 兼容与诚实边界
- 健康单语言站仍 100 分（新检查 N/A pass）；空 alt 语义变更已
  同步更新旧测试并注明。
- 未做（P1）：sitemap 内 xhtml:link hreflang alternates、
  noindex/状态码可索引性检查、内链建议一键插入正文（需正文
  编辑接入，当前 draft-only 是刻意边界）。
- 排名数据仍 not_connected，不估算。
