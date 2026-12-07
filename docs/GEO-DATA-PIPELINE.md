# SiteAtlas GEO 数据管道设计：继承 geo-monitor 的镜像与同步，落到 SiteAtlas

> **已被取代（2026-12-07）**：本文档内容已由《SiteAtlas 产品需求文档 v2.0》（`docs/PRD-SITEATLAS.md`，2026-12-07 用户批准）吸收并取代；本文件保留为设计历史，不再作为现行规格。
> 文档状态：设计稿 v0.2（2026-12-06，集成版——先读 geo-monitor 实现、再回写设计，取代 v0.1 的凭空设计稿）
> 决策来源：产品负责人 2026-12-06 决定——GEO 模块上游定为**独角兽GEO OpenAPI**，数据流按「把所有数据全部拿到本地之后，再在本地进行分析」设计；同日补充指示：geo-monitor 源码里这些功能已经实现，设计必须以现有实现为据，不从白纸开始。本决定落实 [SITEATLAS-MERGE.md](SITEATLAS-MERGE.md) §7 待决策第 2 项，本文档是合并设计 §5（GEO 模块）的数据地基。
> 上游契约来源：独角兽GEO 文档中心《OpenAPI 快速开始》（https://geo-docs.yueyuezi.com/open-api/quick-start ，2026-12-02 更新版，2026-12-06 查阅）。
> 实现依据：geo-monitor 仓库（只读来源，本文引用路径均相对该仓库根目录）。核心文件：`services/geo-monitor/services/monitor-service/monitor_service/unicorn.py`（上游适配）、`.../data_mirror.py`（本地镜像与本地分析）、`.../rotation.py` + `.../budget_allocation.py`（题库轮换与积分预算）、`.../reputation.py`（口碑聚合）、`.../owned_sources.py`（自有信源识别）、`.../workspaces.py`（品牌工作区）、`.../reports.py`（冻结报告）。
> 本文档只做设计，不表示 SiteAtlas 侧已经集成。SitePilot 源码当前尚无 GEO 同步代码；geo-monitor 的实现是合并阶段 1 整体并入、阶段 3 打通接缝的对象（见 §8）。

## 0. 结论先行

1. **上游不是待选型，而是已集成**：geo-monitor 的适配层 `unicorn.py` 写死 `BASE = "https://geo.yueyuezi.com/open-api/v1"`，用的正是独角兽GEO OpenAPI（`X-API-Key` 鉴权、可选 `X-Active-Workspace`、密钥来自环境变量 `UNICORN_GEO_API_KEY`/`UNICORN_GEO_WORKSPACE` 或运营台保存的设置文件）。合并设计 §7 第 2 项因此不是「选哪家」，而是「确认沿用并继承这套已跑通的实现」。
2. **「先落本地、再本地分析」在 geo-monitor 里已经是生产形态**：`data_mirror.py` 是持久化只读副本——180 天聚合回填、最近 7 天对话原文与录屏归档、三天重叠增量、进程间租约、账户钉死、按数据集分区的原子替换；页面/筛选/报告读取全部走本地（其模块注释原文：API handlers never wait for the external analytics API）。SiteAtlas 的管道设计 = 把这套实现整体继承，并只在接缝处（品牌↔项目映射、交付核心取数）做合并工作。
3. **与完整独角兽 API 面的差距只有三处值得讨论**（详见 §3）：发稿 API（Part 3）完全未消费——最大功能缺口，但属钱包扣款，必须先有门禁设计才谈接入；`citations/overview`、`competitors/overview`、`competitors/by-platform` 三个聚合接口未消费——本地镜像可算出同口径且更灵活，**不接**；回放**截图**存证未本地归档（录屏已归档）——小缺口，值得顺手补齐。
4. **本地分析层不是「展示上游聚合」这么简单**：镜像层会在本地用归档原文与历史分区**重算**趋势、排名、口碑、竞品与引用（含自有信源识别与逐题引用明细），上游聚合接口在有镜像时退为回填来源。口径纪律继承 geo-monitor：只聚合上游已标注的提及/情感记录，**绝不用字符串匹配重判**（`reputation.py` 文件头原文：Aggregate only upstream-labelled sentiment records; never classify answer text）。

## 1. 现状盘点：geo-monitor 已经实现了什么

### 1.1 上游适配层（`monitor_service/unicorn.py`）

- **固定主机 + 路径白名单**：`request()` 只允许 `/brands`、`/topics/`、`/platforms` 前缀与 `GET /account/balance`，拒绝 `..` 与 `?`——注意这意味着**发稿 `/press/*` 路径当前被适配层直接拒绝**，接入发稿要先改白名单（见 §3）。
- **密钥与范围**：密钥+工作区保存在服务端设置文件（0600 权限）或环境变量；`scope = sha256(api_key + ":" + workspace)` 作为一切本地存储的命名空间键，换密钥/工作区即换数据范围，天然防串号。单运营者限定：非运营租户一律 403 fail closed。
- **限流与重试**：全局请求节拍 0.07 秒（≈14.3 req/s，压在 20 QPS 上限之下）；GET 遇 429 按 `Retry-After`（上限 3 秒）重试一次；**写操作从不重试**，网络失败时提示「结果未知先刷新、不要重复提交」。
- **错误处理**：上游错误码映射为固定中文文案，不回显上游原始 message（防信息泄漏）；响应必须含 `data` 字段否则 502。
- **持久读缓存**：SQLite 文件 `unicorn.db` 中的 `unicorn_state` KV 表（scope/tenant/brand/key → JSON），`cached()` 提供 TTL 缓存；品牌/话题等管理写操作后主动失效并回写镜像（见 §1.4 的写路径纪律）。

### 1.2 本地镜像（`monitor_service/data_mirror.py`）

存储布局：与适配层共用 `unicorn.db`（SQLite），镜像数据以 **JSON 文档分区**存入 `unicorn_state`，键前缀 `mirror:`；另有两张结构表 `mirror_tasks`（同步任务与下次执行时间）与 `mirror_lease`（单行租约）。这不是全规范化表设计——上游载荷本身是文档形的（口碑概览是复合文档、竞品带嵌套 daily_trend），分区文档 + 原子替换正是 geo-monitor 跑出来的经验，SiteAtlas 沿用（见 §4.1）。

| 镜像键 | 内容 | 写入策略 |
|---|---|---|
| `mirror:brands` / `mirror:platforms` | 品牌列表 / 平台目录（含积分价格） | catalog 任务整体替换 |
| `mirror:topics`（per brand） | 话题与监测计划 | 每轮同步整体替换（带并发保护：不覆盖同步开始后发生的本地写回） |
| `mirror:history`（per brand） | `trend` + `rank-positions` + `competitors` 合并文档（带 from/to） | 增量按自然键合并：ranks 以 (date, platform, topic_id) 为键、新数据胜出、话题被删不擦除已存排名；trend 只替换重叠日；competitors 按实体名合并、daily_trend 按日期拼接、过期日计数被新鲜数据修正 |
| `mirror:mentions` + `mirror:mentions-range` | 口碑节选全量记录 + 已同步区间检查点 | 分页必须**完整拉完一整套**才原子替换（页数/总数变化即整套作废重试）；增量从检查点续拉，只替换检查点之后的部分 |
| `mirror:citations:{day}`（per brand） | 逐日引用来源分区 | 按日拉取 `from=day&to=day`；活跃日（趋势中有快照）逐日维护 |
| `mirror:sentiment:{day}`（per brand） | 逐日口碑概览元数据（词云词、avg_score 等本地算不出的上游标注） | 与引用分区同批维护 |
| `replay:{day}`（per brand） | 当日对话原始明细归档（原文、提及、引用、电商卡片） | 与旧归档按 snapshot 合并，**旧的非空归档不被上游一时空返回覆盖**；话题被删也保留已捕获回答 |
| `mirror:status`（per brand / 全局） | 同步状态：state（pending/syncing/ready/partial/error）、synced_at、error、history_days | 每轮同步前后更新；partial 时 error 列出逐数据集失败原因 |

同步引擎（`DataMirror.run_once`/`loop`）：

- **账户钉死**：每轮先把当前密钥/工作区 scope 钉住，复制一份适配器副本执行整轮，凭据中途变更不污染本轮；租约（90 秒、每次上游请求续租）保证多进程只有一个在同步，租约丢失即中断本轮。
- **品牌同步顺序**（`sync_brand`）：话题 → **先抢回放**（原文保留期只有 7 天，先落最易失的数据；≥3 天前的日期若 24 小时内已归档则跳过）→ trend/rank-positions（首次回填 180 天，增量只重叠最近 3 天）→ competitors → 口碑节选（检查点增量）→ 逐日引用/口碑分区。单项失败收集进 errors，本轮状态记为 `partial` 并把原因写进 status，**不静默**。
- **节奏与退避**：品牌任务成功后 300 秒、目录任务 600 秒再排；出错 60 秒重试；被中断 10 秒后续跑。读路径（`read()`）在返回本地数据的同时顺带触发一次同步请求——用户永远不等上游。
- **录屏本地归档**（`_archive_video`）：签名 URL 只有 1 小时有效，所以同步时顺带把录屏**下载到本地** `replay-media/{brand}/{day}/{snapshot_id}.mp4`：只信任独角兽的 OSS 主机、单文件 ≤256MB、单品牌 ≤2GB、磁盘至少留 1GB；归档状态显式区分 saved/missing/expired/too_large/storage_limit/untrusted/unavailable；读路径剥离一切签名 URL，前端经服务端文件接口播本地归档。**注意：截图存证（`screenshot_url`）没有对应的归档逻辑**——它随 replay 文档存下的只是一条 1 小时即死的签名 URL（见 §3）。

### 1.3 本地分析层（`DataMirror.bundle` + `reputation.py` + `reports.py`）

页面与报告的全部读数由本地计算，数据源只有镜像与归档：

- **可见度**：trend/ranks 以镜像历史为底，再叠加轮换归档的逐题原文观测（`reports.archive_observations`，用本地稳定问题 ID 而非上游 topic ID），按 (日期 × 平台) 去重合并后重算提及率/首位率/前三率/排名分；overview 按话题由 ranks 本地聚合（`topic_overview`）。
- **口碑**：健康分公式与上游一致——`(positive×100 + neutral×50) / total`，但计数来自镜像的逐条节选记录本地聚合，可任意窗口/平台/话题切片；印象词云的词来自上游逐日元数据（`mirror:sentiment:{day}` 的 keyword_cloud），权重用本地节选文本计数、情感倾向取上游标注，两者都不许本地造词判情感；`avg_score` 从上游热力图单元格按量加权合并（本地记录没有分数字段，这是刻意的口径拼接且在代码注释中写明）。
- **竞品**：由归档观测的 mentioned_brands 与镜像 competitors 历史合并重算（含 mention_rate、平台分布、按日趋势）；单话题视图只用逐题归档并显式标注范围限制。
- **引用**：逐日分区 + 归档观测合并，逐条过 `owned_sources.discover_sources` 做自有信源识别（精确 URL 键或已配置域名边界命中才算自有，命中域名规则的引用自动登记为自有文章，上限 500 篇）；`citation_detail_rows` 产出 (问题 × 平台产品) 粒度的品牌出现状态、自有文章被引状态、信源完整度——这是喂给内容流水线的现成结构（见 §7）。
- **诚实口径**：bundle 响应固定带 `scope_note` 与逐项 errors：「未采集不计为未提及」「部分历史接口返回 Top-N 榜单，竞品可能不完整」；报告冻结（`reports.freeze_report`）把窗口数据、观测、对比期与方法论一并封存，缺数据写 warnings 而不是填 0。
- **浏览器侧**只有展示缓存（`lib/client/geo-cache.ts` 的 IndexedDB + `geo-upstream.ts` 的请求去重），按 AGENTS.md 纪律「never the sole copy」；Next 桥（`lib/server/unicorn-routes.ts`）是带 zod schema 的端点白名单，不是任意代理。

### 1.4 监测执行层（`rotation.py` + `budget_allocation.py`）

这是「积分成本如何被管住」的已有答案，SiteAtlas 直接继承其机制：

- **本地题库 + 稳定 ID**：问题在本地题库（400 题量级）以本地 ID 管理，问题原文一字不改；上游话题只是执行载体——轮换准入时才 `POST /brands/{id}/topics` 创建（keyword 为问题前 11 字 + 短 ID 后缀，search_prompt 为问题原文），当日 23:00 前用 `PUT /topics/{id}/monitoring-plan` 停用，原文归档核验无误后 `DELETE /topics/{id}` 删除并进入 24–25 小时额度冷却。本地 ID 与归档使上游话题删了历史也不丢。
- **共享预算分配**：`cost()` 用实时 `/platforms` 价格算单题成本；`_allocation()` 用实时 `/account/balance`（**余额决策永不读镜像**，与 AGENTS.md「live balances/admission stay live」一致）减预留积分与在途预留后，按 `budget_allocation.paced_budget` 做月度节奏控制（整数积分运算），再由 `distribute` 做加权公平分配（每客户先轮一题再按权重补，久未服务者优先）；AI 顾问（`tools/rotation_advisor.py`）只能建议 0.8–1.2 权重，失败自动回落公平分配且显式标注。阻断项（blockers）逐条显式：预算不足、名额不足、存在未确认的上游操作、存在预算外开启的每日计划、21 点后不新建等。
- **预留即成本**：已提交的任务即使失败也不假设上游退款（`usage()` 注释原文），预留额照常占用月度预算。
- **结果不确定不重试**：创建/删除结果不明时进入 `uncertain`/`delete_uncertain` 状态等人工核对，绝不自动重提——与发稿 API「无幂等键」的应对是同一套纪律（见 §6.2）。
- **品牌总开关**：停用先在本地落准入阻断，再取消未提交预留、分批停用上游计划，后台持续核对到确认停止；题库/文章/证据/报告全部保留。
- **判定归属**：独角兽路径下提及/情感标签来自上游返回，本地只聚合（§1.3）；本地 AI 判定（`services/geo-monitor/tools/ai_verifier.py`）服务的是旧版本地采集路径（见 §9），判定模型配置（`GEO_AI_*` / ai-settings）同时被题库导入分析（`tools/question_import.py`）、文章导入分析（`tools/article_import.py`）与轮换顾问复用——这些是「录入辅助」，不是对上游数据的重判。

### 1.5 工作区与报告（`workspaces.py`、`reports.py`）

品牌工作区状态存 Python SQLite（`brand_workspaces` 表，乐观版本号防旧标签页覆盖），浏览器 IndexedDB 只是草稿缓存；移除工作区要求先确认监测已停，删品牌在轮换事务锁内执行并级联清理本地状态。报告中心从镜像冻结生成快照/趋势报告（快照 1 天、趋势 15–180 天），PNG 由 browser 服务渲染——全部只读镜像，生成报告不启动监测、不动预算（`reports.py` 方法论原文）。

## 2. 上游清单与消费对照

Base URL：`https://geo.yueyuezi.com/open-api/v1`；鉴权 `X-API-Key` 或 Bearer；可选 `X-Active-Workspace`；全账号共享 20 QPS，超限 `429 rate_limited` + `Retry-After`；平台数据天级更新。**查询窗口按套餐分级且服务端强制 clamp**：免费 7 天、基础 180 天、专业不限——镜像首次回填深度因此是套餐事实（geo-monitor 的 `HISTORY_DAYS = 180` 正是按基础版窗口定的，见 §5.1 的注意事项）。

成本三类：**免费读**（不扣积分/钱包，只占 QPS 与窗口）；**积分消耗**（发生在上游每日采集时，按 问题 × 平台 × 次 扣积分；读已采集结果不另扣——成本控制点在监测计划与轮换准入，不在读取）；**钱包消耗**（发稿下单按人民币扣钱包，余额不足 `402 insufficient_balance` 且不建单）。

| # | 接口 | 产出 | 节奏 | 成本 | geo-monitor 消费现状（文件） |
|---|---|---|---|---|---|
| 1 | `GET /account/balance` | 钱包余额（分）与可用积分 | 实时 | 免费读 | **已消费**：`rotation.py` 分配/预览时实时读取做预算决策（不入镜像） |
| 2 | `GET /platforms` | 平台全集、展示名、`points`、`points_with_evidence` | 随上下线/调价 | 免费读 | **已消费**：`unicorn.py` 配置校验与计划校验、`rotation.py` 计价、镜像 `mirror:platforms` |
| 3 | `GET /brands`、`GET /brands/{id}` | 品牌列表/详情（`is_active=false` 为冻结） | 变更时 | 免费读 | **已消费**（列表）：镜像 `mirror:brands`、工作区列表；单品牌详情接口未用（列表字段已够） |
| 4 | `GET /brands/{id}/topics` | 话题、监测开关、平台范围 | 变更时 | 免费读 | **已消费**：镜像 `mirror:topics`、轮换盘点 `inventory()`、写前校验 `require_topic`（写操作永不授权自镜像，必须实时拉） |
| 5 | `GET /brands/{id}/overview` | 按话题窗口滚动统计 | 天级 | 免费读 | **部分消费**：无镜像时的回退路径（`unicorn.bundle`）在用；有镜像时由本地 ranks 重算，不调此接口 |
| 6 | `GET /brands/{id}/trend` | (日期 × 平台) 序列 | 天级 | 免费读 | **已消费**：镜像回填/增量来源（`mirror:history.trend`） |
| 7 | `GET /brands/{id}/rank-positions` | (话题 × 平台 × 日期) 最细粒度事实 | 天级 | 免费读 | **已消费**：镜像回填/增量来源（`mirror:history.ranks`） |
| 8 | `GET /brands/{id}/sentiment-overview` | 口碑复合文档（分布/健康分/环比/热力图/词云等） | 天级 | 免费读 | **已消费**：逐日分区 `mirror:sentiment:{day}` 取其本地算不出的标注（词云、avg_score）；品牌级聚合由本地节选重算 |
| 9 | `GET /brands/{id}/sentiment-mentions` | 评价节选明细（分页 ≤100/页） | 天级 | 免费读 | **已消费**：全量分页同步入 `mirror:mentions`（完整拉完才替换） |
| 10 | `GET /brands/{id}/citations`（文档 §5.9） | 窗口内被引页面明细（`is_my_source` 等） | 天级 | 免费读 | **已消费**：逐日分区 `mirror:citations:{day}` |
| 11 | `GET /brands/{id}/citations/overview`（§5.10） | 全时累计引用汇总（4 个计数） | 天级 | 免费读 | **未消费**——见 §3，不接 |
| 12 | `GET /brands/{id}/citations/trend`（§5.11） | (日期 × 来源名) 引用序列 | 天级 | 免费读 | **部分消费**：回退路径在用；镜像路径由逐日分区本地汇总出同一序列 |
| 13 | `GET /brands/{id}/competitors`（§5.12） | 窗口竞品实体（含 14 天 daily_trend） | 天级 | 免费读 | **已消费**：镜像 `mirror:history.competitors` 为历史底，本地再与归档观测合并重算 |
| 14 | `GET /brands/{id}/competitors/summary`（§5.13） | 竞品 KPI（总数/提及总数） | 天级 | 免费读 | **部分消费**：回退路径在用；镜像路径本地重算 |
| 15 | `GET /brands/{id}/competitors/by-platform`（§5.14） | (平台 × 竞品) 提及与排名分 | 天级 | 免费读 | **未消费**——见 §3，不接（本地可算） |
| 16 | `GET /brands/{id}/competitors/overview`（§5.15） | 全时累计竞品汇总（3 个计数） | 天级 | 免费读 | **未消费**——见 §3，不接 |
| 17 | `GET /brands/{id}/crawl-replays?date=`（§5.16） | 当日原始明细：回答原文、提及品牌、引用信源、电商卡片、录屏/截图存证（签名 URL 1 小时有效） | 天级；**仅保留 7 天** | 免费读 | **已消费**：镜像 `archive_replay` 归档 + 录屏下载落盘；轮换用它核验原文与 search_prompt 一致性 |
| 18 | 写：`POST /brands`、`DELETE /brands/{id}`（name_confirm）、`POST /brands/{id}/topics`、`PUT /topics/{id}/monitoring-plan`、`DELETE /topics/{id}` | 品牌/话题/监测计划管理。配额：品牌 免费/基础 1、专业 50；监测计划 免费 10、基础 30、专业 200；超限 `422 quota_exceeded`；删话题额度 24h 后释放；监测频率固定每日 | 显式操作 | 写本身不扣费，但**开启监测即启动每日积分消耗** | **已消费**：`unicorn.py` 路由 + `workspaces.py` 删品牌 + `rotation.py` 轮换全生命周期；全部不重试、写后回写镜像并触发强制同步 |
| 19 | `GET /press/media`（Part 3） | 三类媒体目录（website/wemedia/shortvideo，分页 ≤200）：应付价 `unit_price_cents`（基础/专业版现行 5.5 折）、出稿率/时效、**`geo_platform` AI 收录标记** | 随上游维护 | 免费读 | **未消费**——见 §3，分两步：目录可先行镜像，下单后置 |
| 20 | 写：`POST /press/orders`、`POST /press/shortvideo/orders`（Part 3） | DOCX 发稿 / 短视频图文投稿下单，**立即扣钱包**；**无幂等键，每次成功调用都建新单扣款** | 显式操作 | **钱包消耗** | **未消费**——见 §3、§6.2：先有门禁设计才谈接入 |
| 21 | `GET /press/orders/{order_no}`、`POST /press/orders/batch-query`（Part 3） | 订单与逐项状态（published 带 URL / rejected 带原因 / refunded） | 随发稿进度 | 免费读 | **未消费**——随发稿接入时一并镜像订单状态 |

**积分价格示例**（`GET /platforms` 示例响应，实际以镜像目录为准）：豆包-APP 0.8、文心一言-网页 0.8、千问-APP 0.8、元宝-APP 0.8、Kimi-APP 1.2、DeepSeek-网页 1.8、千问-网页 1.8、豆包-网页 1.8、DeepSeek-APP 1.8、文心一言-APP 1.8、Kimi-网页 1.8、元宝-网页 1.8、小红书点点-APP 15。含存证价 `points_with_evidence`：网页端平台存证另收费（DeepSeek-网页 1.8→3.6、千问-网页 1.8→3.6），APP 端多与基础价相同（存证免费）。存证须在监测计划 `screenshot_platforms` 显式开启，默认不开。平台标识以目录返回的标准值为准（`-web`/`-app` 后缀；无后缀旧标识有兼容映射，`unicorn.py` 与 `data_mirror.py` 各有一份 normalize 表，合并时收敛为一份）。

## 3. 差距分析：哪些没接、值不值得接

| 差距 | 现状与影响 | 结论 |
|---|---|---|
| 发稿目录 `GET /press/media`（#19） | 完全未消费。它是合并设计 §5.3「监测 → 内容」闭环里「匹配目标发布平台」的现成数据源：带真实价格、出稿率与 **AI 收录标记**（这个媒体被哪些 AI 平台收录过），比任何自建媒体库都贴 GEO 场景。读取免费、无副作用 | **值得接（目录先行）**：按 §4.4 镜像目录供内容流水线选媒体；排入阶段 3 末或阶段 4 |
| 发稿下单与订单（#20、#21） | 完全未消费。钱包扣款 + 无幂等键 + 余额不足才拒——误触发就是真金白银。当前 GEO 业务口径是「发布由客户执行」（合并设计 §5.3.2），下单能力不是合并阶段的必需品 | **后置**：阶段 4 产品化时可选立项；接入前必须先落地 §6.2 的确认门禁与本地防重，且适配层路径白名单要显式放行 `/press/` 并单独评审 |
| 累计汇总三接口（#11、#15、#16） | 未消费。它们只给全时累计的几个总数；镜像有逐日分区与实体历史后，本地可算任意窗口的同口径数据（含分平台），严格更强 | **不接**：避免为三个数字引入新的同步面与口径漂移；若将来发现本地历史深度不足以对齐上游累计数，再议 |
| 回放截图存证归档 | 录屏已下载归档（§1.2），截图只有会过期的签名 URL——以截图为存证形态的平台，其证据在同步一小时后实际不可回看，与录屏平台的证据等级不一致 | **值得补**：把 `_archive_video` 的模式扩到图片（更小体积、单独上限），排入阶段 3 的 GEO 打通顺手项；补齐前 UI 须显式标注截图存证未归档，不得假装可回看 |
| 多工作区（`X-Active-Workspace`） | 适配层已支持在配置里带一个工作区，但镜像/轮换都是单账户单工作区运行。若将来要照看受邀加入的客户工作区，需要按工作区分 scope 并行镜像——`scope` 键设计已留了这个接缝 | **不接（留接缝）**：单运营者 + 自有工作区是当前业务事实；出现真实多工作区需求再立项 |
| 品牌详情 `GET /brands/{id}` | 未消费，列表字段已覆盖现有用途 | **不接** |

## 4. 本地镜像设计：继承 geo-monitor 的模型，落到 SiteAtlas 的模块边界

### 4.1 存储形态：沿用「SQLite + 文档分区」，不改造成全规范化表

geo-monitor 的经验证明：上游载荷是文档形的、同步的原子单位是「一个数据集的一次完整拉取」、分析层要在本地做大量重算——KV 文档分区（`unicorn_state` 式）+ 少数结构表（任务、租约、工作区）与这三点都匹配。SiteAtlas **沿用该形态**，不为了「好看」改成全关系表；真正需要关系语义的东西（品牌 ↔ 交付项目 ↔ 仓库范围的映射）按合并设计 §3.4 由**交付核心**持有，不进 GEO 镜像。

### 4.2 归属与进程边界（对 v0.1 草案的修正）

镜像与同步属于 **GEO 模块自己的 Python 服务与其自己的 SQLite 文件**（合并设计 §3.2：GEO 模块 = Next.js Web + Python 任务服务，模块间不直连对方数据库）。交付核心（Node，`node:sqlite` / `src/sqlite-state.js`）**不吸收镜像表**：它通过 GEO 模块的内部接口读 bundle/报告/引用明细，通过共享层映射表关联品牌与项目。同步作业、轮换、报告都留在 GEO 模块内，与合并阶段划分一致（§8）。

### 4.3 实体与键（继承清单）

下表即阶段 1 并入时应原样保留的镜像结构（键名可在并入时统一加 `geo` 命名空间前缀，但语义与替换规则不变）：

- **维度数据**：平台目录（键：目录整体；价格是成本核算的事实来源，目录更新即新价生效，历史成本以轮换 job 的预留记录为准，不回溯改价）；品牌（上游 UUID 为自然键）；话题（上游 UUID；另有本地题库 ID 体系，映射由轮换状态维护，本地 ID 才是历史主键）。
- **事实数据**：`history`（trend 以 (date, platform)、ranks 以 (date, platform, topic_id) 为自然键）；口碑节选（以记录本身为行，无上游 ID，靠完整分页集 + 检查点区间管理）；逐日引用分区（自然键 = 品牌 + 日期，分区内以 source_url + 话题 + 平台识别）；逐日口碑元数据（品牌 + 日期）；回放归档（品牌 + 日期 + snapshot_id，媒体文件以 snapshot_id 落盘）。
- **状态数据**：`mirror:status`（per brand 与账户级）、`mirror:mentions-range` 检查点、`mirror_tasks`（scope/tenant/brand → requested/next_at）、`mirror_lease`。
- **幂等 upsert 总规则**（全部来自现有实现，写成验收条款）：①窗口聚合只合并重叠区、区外已确认数据不动；②新数据缺席 ≠ 删除（话题消失不擦排名、竞品缺席只修正重叠日计数）；③成套数据（口碑分页）不完整绝不替换旧套；④回放归档只增不减（旧非空归档不被空返回覆盖）；⑤每次替换带时间戳且受同步起始时间保护，不覆盖并发的更新写回。

### 4.4 发稿目录镜像（新增，阶段 3 末/4）

`press/media` 三类目录分页拉取（`page_size=200`）入本地目录分区（自然键 = media_type + 资源 id），存应付价、基础/折扣价、出稿率、平均出稿时间、案例链接与 `geo_platforms` 收录标记；刷新节奏：每周全量 + 选媒体界面打开时按需校验。目录是免费读，镜像它不产生任何扣款风险；**订单不入镜像管道**——订单是写侧业务记录，按 §6.2 在 GEO 模块内单独建账。

### 4.5 明确声明

镜像落库后，**一切读取与分析都是本地的**；上游只被两类动作触碰：同步作业的只读拉取，以及运营者显式发起的管理写/下单（且写后必须回写镜像并触发定向强制同步，`unicorn.py` 现有路由已是此纪律）。余额与准入这类**资金决策读实时上游**，是唯一例外，且只发生在写路径上，不发生在展示路径上。

## 5. 同步流程（继承 `data_mirror` 的实际策略）

### 5.1 首次同步（bootstrap）

顺序即 `catalogs()` + 逐品牌 `sync_brand(initial)`：

1. 目录任务：`GET /brands` + `GET /platforms`（2 次调用），落镜像后为每个品牌排品牌任务。
2. 每品牌：话题（1 次）→ **回放抢先**：最近 7 天逐日 `crawl-replays`（≤7 次；上游只保留 7 天，这是全流程唯一有硬截止的数据，任何排队都必须让它先行）→ 历史聚合回填：trend + rank-positions + competitors 各 1 次窗口调用（`from = 今天-179 天`）→ 口碑节选全量分页（页数 = ceil(total/100)，上游 total 上限校验 20000 条）→ 逐日分区：对趋势中有快照的每个活跃日各拉 1 次 citations + 1 次 sentiment-overview。
3. **套餐窗口注意**：回填请求 180 天，但免费版账号会被上游 clamp 到 7 天——镜像会「成功」却只有 7 天历史。geo-monitor 的部署默认跑在有 180 天窗口的套餐上；SiteAtlas 首次同步必须把**实际落库的最早日期**写进 status 并在界面显式呈现（history 的实际 from），不许让 180 天的常量冒充事实。账号套餐等级列入 §10 待确认。

### 5.2 每日增量

上游天级更新，增量按品牌任务滚动执行（成功 300 秒后再排，实际效果是每品牌每天多次轻刷 + 读触发）：聚合只重叠最近 3 天（`start = 今天-2 天`）等新鲜数据落定后修正；回放补拉最近 7 天中未归档或归档已过 24 小时的日期；口碑从检查点续拉；逐日分区只刷重叠窗内的活跃日。冻结品牌（`is_active=false`）上游数据停更：同步任务保留但只做低频校验，不报错、不把冻结误报为同步失败；品牌被删（本地删品牌流程）则连同任务与镜像一并清理（`workspaces.py` 现有行为）。

### 5.3 调用量估算（20 QPS 不是瓶颈，分区数才是）

适配层节拍 ≈14.3 req/s 已压在上限内；真正的成本是**调用次数随活跃天数线性增长的逐日分区**。

| 场景 | 每品牌调用数 | 20 品牌合计 | 说明 |
|---|---|---|---|
| 目录任务 | — | 2/轮 | 全账户共享 |
| 首次同步 | 回放 7 + 聚合 3 + 话题 1 + 口碑分页（180 天量级约 5–20）+ 逐日分区（活跃日 × 2，最多约 360）≈ **380–400** | ≈ 8,000 | 租约串行执行（全账户同一时刻只有一个同步在跑），按节拍下限约 10 分钟纯请求时间，实际随上游延迟 spread 到数小时；期间各品牌状态为 pending/partial，读路径明确标注，**回放归档在第一天内必然完成**（7 天保留期内） |
| 每日增量（每轮） | 话题 1 + 回放 0–3 + 聚合 3 + 口碑增量分页 1–3 + 分区（≤3 天 × 2）≈ **10–16** | 每轮 200–320，全天数轮 ≈ 千次级 | 远低于 20 QPS；瓶颈不存在，节奏由 300 秒任务间隔决定 |

结论：管道规模对 20 品牌 × 30 话题的现实业务量有数量级余量；先到先得的约束只有两个——回放 7 天保留期（靠抢先顺序解决）与首次同步的分区调用量（靠状态显式化解决）。

### 5.4 429 与失败处理（继承）

- 适配层：GET 429 按 `Retry-After`（≤3 秒）重试一次；节拍控制使 429 本就罕见。
- 镜像层：整轮失败 → status=error + 60 秒后重试；单数据集失败 → status=partial + 逐项原因；中断（停机/租约丢失）→ 状态回 pending 并注明「服务恢复后继续」。
- 写路径：从不自动重试；结果不明进入人工核对状态（轮换的 uncertain 系列状态是范式）。

### 5.5 失败可见性（验收条款）

同步状态必须在产品界面可达（geo-monitor 已有 `/brands/{id}/sync` 状态接口与手动强制同步入口，SiteAtlas 保留）；任何分析响应在数据不完整时必须携带逐项 errors 与 scope 说明（`bundle` 现有行为）；报告在数据缺失时写 warnings。**静默用旧数据冒充新鲜、或用空集冒充「未提及」，都是缺陷而非降级**。

## 6. 成本核算与门禁

### 6.1 监测积分（机制已存在，继承 rotation 的预览-阻断-预留链）

- **计价**：单题单日成本 = 其监测平台集合的目录价之和（含存证时用 `points_with_evidence`）。示例（目录示例价）：默认 6 平台（deepseek-web 1.8 + doubao-app 0.8 + wenxin-web 0.8 + kimi-app 1.2 + qianwen-web 1.8 + yuanbao-app 0.8）= **7.2 积分/题/天**；若两个网页平台都开存证则为 3.6+0.8+0.8+1.2+3.6+0.8 = **10.8 积分/题/天**。
- **投影先行**：任何启用/扩大监测的操作（轮换预览/提交、手动建话题、改监测计划）在执行前必须展示：单题成本、预计题数、预计日/月积分、当前实时余额、可用名额与全部 blockers——这正是 `rotation.py` 的 `_preview`/`_allocation` 已输出的字段集，SiteAtlas 的 UI 只许透传不许省略。月投影 = 日成本 × 剩余天数节奏化（paced_budget），且不得超过月度预算、余额与套餐名额（话题配额 免费 10 / 基础 30 / 专业 200）三者的最小约束。
- **余额校验**：提交前实时 `GET /account/balance`（不读镜像）；余额不足或价格缺失（平台下线）直接阻断并说明原因。
- **题库规模 ≠ 日消耗**：400 题题库在 200 上游名额与共享预算下轮换——如日预算 720 积分、单题 7.2 积分，则日准入 100 题、题库约 4 天轮完一遍（`cycle_days` 是现成输出）。对客户承诺的监测频率必须按这个轮换口径表述，不许按「全题库每日」误述。
- **人民币口径**：积分与钱包是两本账。积分的人民币成本（套餐/充值口径）目前不在 API 内，属 §10 待用户给口径；管道内部一切核算只用积分与分（cents），不自创汇率。

### 6.2 发稿钱包门禁（新设计——geo-monitor 没有这条路径，接入前必须先有它）

发稿下单是全系统唯一「点一下就真扣钱且不可幂等重试」的动作，门禁设计如下，**门禁未落地前不接下单接口**：

1. **本地订单账先行**：下单前在 GEO 模块本地建订单记录（业务单号、品牌、稿件、媒体清单、逐项价格快照、总额），状态机 draft → confirmed → submitting → submitted / uncertain；本地业务单号是唯一防重键，同一业务单号永远只允许一次 submitting。
2. **逐单人工确认**：确认界面必须展示媒体清单与逐项 `unit_price_cents`、总额、品牌归属与**实时钱包余额**（下单前现查 `/account/balance`，余额不足直接阻断）；确认动作绑定具体订单内容哈希，内容变了必须重新确认。不做「批量自动下单」「定时下单」。
3. **提交后对账**：超时/断连 → uncertain，**禁止直接重提**；先用 `batch-query` 按已保存的候选订单号对账（提交成功的响应里有 `order_no`，若响应丢失则以账户订单查询核对），确认未建单后才允许人工再次提交——沿用轮换 uncertain 的处理范式。
4. **状态镜像**：已提交订单用 `batch-query`（≤100 单/次）低频轮询状态入本地账，published 的 URL 回流到自有信源登记（与引用核验闭环衔接：发稿产出的文章应被登记为自有文章进入下一轮引用监测，`source_origin=press_auto` 正是上游为此预留的标记）。
5. **默认关闭**：该能力以独立开关上线，开关与密钥同级管理；阶段 4 之前代码可不实现，本文只冻结门禁要求。

## 7. 本地分析层：数据 → 功能映射

| 产品功能 | 依赖的本地数据 | geo-monitor 已有实现（继承点） |
|---|---|---|
| 可见度大盘与趋势（提及率/首位率/前三率/排名分、分平台分话题） | `mirror:history`（trend/ranks）+ 回放/轮换归档观测 | `data_mirror.DataMirror.bundle`（dashboard/visibility 视图）、`topic_overview` |
| 口碑洞察（健康分、正负分布、热力图、负面 Top、印象词云） | `mirror:mentions` + `mirror:sentiment:{day}` | `DataMirror.sentiment`、`reputation.py`（health/topic_sentiment） |
| 引用来源分析（谁在被 AI 引用、自有内容被引情况、来源趋势） | `mirror:citations:{day}` + 归档观测引用 + 自有文章/域名登记 | `bundle` citations 视图、`citation_detail_rows`、`owned_sources.discover_sources` |
| AI 文章写作流水线输入（哪个平台引了什么、哪些问题下自有内容缺席、该往哪写） | `citation_detail_rows` 的 (问题 × 平台) 品牌状态/自有文章状态/信源完整度 + 发稿目录的 AI 收录标记（§4.4 接入后） | 明细结构已存在（`data_mirror.citation_detail_rows`）；写作本身在交付核心内容流水线（合并设计 §5.3.2），按平台引用标注草稿 |
| 竞品跟踪（发现、份额、升降温） | `mirror:history.competitors` + 归档观测 mentioned_brands | `DataMirror.competitors`（含近 7 天 vs 前 7 天的本地重算空间） |
| 证据回看（原文 + 录屏） | `replay:{day}` 归档 + `replay-media/` 本地录屏 | `archive_replay`、`_archive_video`、录屏文件接口（`unicorn.py` replay_video 路由） |
| 冻结客户报告（快照/趋势 PNG，年费交付物） | 窗口 bundle + 归档观测 + 对比期 | `reports.freeze_report` + browser 服务 PNG 渲染 |
| GEO 诊断（网站交付的输入与销售入口） | 对目标品牌建档 + 一轮（或一周期）监测 + 一份冻结快照报告 | 写路径（建品牌/话题）+ 轮换 + 报告三件套已齐；诊断 = 这三者的编排，报告入交付项目证据链（合并设计 §5.3.3） |
| 监测运营（题库、轮换、预算、总开关） | 本地题库/轮换状态 + 实时目录价与余额 | `rotation.py`、`budget_allocation.py`、品牌总开关（§1.4） |

## 8. 与合并阶段的映射（SITEATLAS-MERGE §6）

- **阶段 1（仓库统一）**：geo-monitor 整体并入，`unicorn.py` / `data_mirror.py` / `rotation.py` 等**原样保留、行为不变**；产品级配置清单须收录 GEO 侧密钥项（`UNICORN_GEO_API_KEY`、`UNICORN_GEO_WORKSPACE`、`GEO_AI_*`、`MONITOR_JWT_SECRET`、`MONITOR_ADMIN_TOKEN` 等，只列名不落值）；TRACEABILITY 的 GEO 条目以本文 §1、§7 的已有行为为基线登记。旧 MCP 路径与本地采集路径在此阶段都还活着，不动。
- **阶段 3（GEO 打通）**：管道本身**不需要重建**，工作量在接缝——①交付核心持有品牌↔项目映射，经 GEO 模块内部接口读 bundle/引用明细/报告（不直连 GEO 的 SQLite）；②交付完成时经现有写路径登记自有文章/域名并生成题库草案（问题原文纪律沿用轮换题库）；③诊断编排（建品牌 → 轮换/计划 → 冻结报告 → 报告进项目证据链）；④顺手补齐截图存证归档（§3）。退出条件仍按合并设计 §6.1 的 bundle 干跑。
- **阶段 4（产品化）**：发稿目录镜像可提前到阶段 3 末；发稿下单在 §6.2 门禁落地后单独开关上线；UI 收敛时分析口径（§1.3 的 scope_note/errors/warnings 呈现）必须保留，不得在换皮时丢掉诚实标注。

## 9. 不继承的东西

| 对象 | 处理 | 理由 |
|---|---|---|
| 旧版本地采集路径：browser 服务的平台登录采集、`services/geo-monitor/tools/geo_record.py` 采集器、`tools/ai_verifier.py` 对本地采集回答的判定、`runner.py`/`store.py` 的本地任务队列（monitor.db） | **不带入 SiteAtlas 的 GEO 主路径**；阶段 1 并入时可随仓保留代码，但阶段 3 前必须明确下线或隔离，合并设计 §7 第 6 项的删除建议与此一致 | 平台登录入口在 geo-monitor 自己的主流程里都已关闭；这条路径是封号与运维风险源，且与独角兽数据路径口径不同，混用会污染镜像口径。注意区分：`ai_verifier` 退役的是它的「采集判定」角色，判定模型配置被题库/文章导入分析复用的部分（§1.4）随导入功能保留 |
| 历史 SRO/分析路由（Bright Data / OpenRouter / Gemini 的 `lib/server/*` 与 `app/api/{scrape,serp,audit,...}`） | 不带入 | 与 GEO 主管道无关的附加功能，各自计费、各自故障域，不进产品范围 |
| 演示数据（`/demo`、`lib/demo-data.ts`、mock 验收） | 不带入产品数据面 | 演示不代表真实采集，合并验收须区分 mock/健康/真实监测三类证据（合并设计 §5.4） |
| 浏览器 IndexedDB 作为数据副本的任何扩张 | 维持「只是展示缓存」的现有纪律 | 耐久副本只有服务端镜像一份，口径才不会分叉 |
| geo-monitor 的 Next.js 界面信息架构 | 不整套照搬 | 继承的是服务层行为与口径（§1、§7），UI 在阶段 4 按 SiteAtlas 统一入口重做；重做时 §1.3 的诚实标注是硬约束 |

## 10. 待用户事项（仅此四项）

1. **API Key 与工作区**：首次在 SiteAtlas 环境做真实同步前，需要你的独角兽 API Key（32 位十六进制）与（如有）工作区 ID 通过安全录入提供——geo-monitor 现有部署里已在用的那套即可，密钥不进聊天、不进仓库。
2. **账号套餐等级**：确认独角兽账号当前套餐（免费 7 天 / 基础 180 天 / 专业不限窗口；品牌配额 1/1/50、话题配额 10/30/200）。它决定首次回填深度与可承诺的品牌/题数上限；geo-monitor 的镜像常量按 180 天设计，若实际是免费版，同步状态会显式显示只有 7 天历史，但产品承诺要按 7 天改。
3. **存证媒体落盘政策**：geo-monitor 已把录屏下载归档（单文件 ≤256MB、单品牌 ≤2GB、磁盘保底 1GB）。SiteAtlas 沿用即意味着组合部署要为此留磁盘预算（与合并设计 §7 第 4 项部署目标相关）；同时确认是否按 §3 把截图存证一并归档（截图平台目前实际无耐久证据）。
4. **积分的人民币口径**：年费内核算监测成本需要一个积分→人民币的成本口径（套餐折算或充值价），API 内没有此数据；给出口径前，产品内一切成本展示只用积分与钱包分（cents）两种原生单位。
