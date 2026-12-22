# 模型成本归集与站点地址（slug）决策（2026-12-22，burn round3 B）

## 1. 成本归集：三条路径同一纪律

此前只有生成任务（`processJob`）归集模型用量；GEO 文章草稿与站点助手
（运营助手 NL 指令 + 批量导入整理）的模型调用没有归集，单站成本因此
系统性漏记。本轮三条路径统一：

| 路径 | origin | scope | outbox |
|---|---|---|---|
| 生成任务 | `generation` | jobId | `job.usageOutbox`（不变） |
| GEO 文章草稿（5 平台并行） | `geo_draft` | 每请求 `geo_*` scopeId | `db.modelUsageOutbox` |
| 站点助手聊天 / 导入整理 | `site_agent` | 每请求 `agent_*` scopeId | `db.modelUsageOutbox` |

纪律（与生成路径完全一致，`src/commercial-metrics.js` 通用化）：

- 每次真实 provider 尝试（含 fallback 重试）在请求前把 `callId` 落盘
  outbox（`started`）；provider 返回 usage 后先落盘（`pending`）再刷入
  `metricEvents` 的 `model_cost` 事件。崩溃重放靠
  `dedupeKey = <origin>:<scopeId>:<callId>` + dedupe tombstone ledger
  幂等，绝不重复计数。
- 只记 token：`billingStatus: "price_pending"`，价格待定，不从 token
  换算人民币。`costCny` 只来自真实账单（管理员录入，或运营方验证过
  计费契约后开启 `MODEL_USAGE_COST_TRUSTED=1` 的 provider 计费金额）。
- provider 未返回 usage → `no_usage`；崩溃/provider 出错时 `started`
  未完成 → `uncollected`，并落一条去重的 `model_usage_gap` 披露事件
  （`usage_gap:<origin>:<scopeId>:<callId>`，只计数、不记 token/成本；
  指标 `uncollectedModelUsageAttempts(ByOrigin)`）。两者都如实披露，
  从不补零、从不估算。事件带 `operationKind`
  （`generation` / `geo_article_drafts` / `site_agent_chat` /
  `site_agent_import_clustering`）区分同 origin 的不同操作。
- 指标分账：`tokensByOrigin {generation, geo_draft, site_agent}`、
  `totalModelTokens`、`sample.modelUsageEvents(ByOrigin)`；
  `totalGenerationTokens` / `generationUsageEvents` 保持原义（只算
  generation），旧消费者不被误导。token-only 事件不进入单站成本
  分子/分母。
- 管理员账单 `relatedUsageEventIds` 可覆盖任一自动归集事件
  （generation / GEO / 助手），每条至多被一张账单覆盖，防重复计费。
- API 响应披露：GEO 草稿与助手接口返回 `modelUsage`
  （calls / recordedEvents / totalTokens / 缺口计数 / price_pending）。

残余缺口（如实）：视觉评审等其他模型调用不在本轮范围；outbox 终态
条目超过 2000 条时最旧先裁剪（metric 事件与 tombstone 仍是持久记录）。

## 2. Slug 修改：未发布可改 + 旧地址永久保留

决策：**允许修改，但只在未发布状态；旧 slug 永久保留给同一项目。**
已发布时锁定并在控制台如实说明原因（不是假装可改）。

理由：slug 同时是子域名 `<slug>.atcode.asia`、路径 `/sites/<slug>/`、
后台 `/sites/<slug>/admin`、询盘接口（写进已生成 HTML）与
canonical/sitemap。已发布时改名会让线上地址、搜索引擎收录与客户
分享链接全部失效，且已发布文件目录以 slug 命名——在没有原子迁移
（含回滚目录、SEO 工件、外部引用）的情况下强行改名不安全。故：

- **已发布**：锁定。`PATCH` 返回 409；`publicProject.slugLocked=true`
  + `slugLockReason`，Next 控制台与旧控制台发布页都显示锁定说明，
  不提供假输入框。路径：先取消发布 → 改名 → 重新生成/确认 → 发布。
- **未发布（含曾发布后取消）**：可改。唯一性校验覆盖所有项目的当前
  slug **与历史 slug**；保留词统一（`lanfeng/mail/ftp/ns1/ns2` 等
  host 保留名不可被任何项目占用——此前可占用但子域名永不路由）。
  生成中不可改（409）。
- **旧地址永不释放**：改名把旧 slug 写入 `project.slugHistory`
  （含时间/操作者/是否曾发布），其他租户永远不能创建或改名占用，
  防旧链接被劫持；站主可改回自己的历史 slug。
- **旧链接行为**：公开路径 `/sites/<旧>/...` 与旧子域名 301 到当前
  地址（仅已发布时）；后台旧地址对站主直接解析到同一项目（不跳转，
  不向未登录探测者泄露新 slug；其他组织仍 404）；询盘 POST 旧 slug
  直接投递同一租户（POST 永不重定向，缓存旧页面的表单继续可用）。
- **内容绑定**：`materialsHash` 含 slug，改名自动使已生成/已确认
  版本失效，必须重新生成并确认才能发布——旧 slug 的询盘表单/
  canonical 不可能在新地址上线。
- 控制台入口：发布页「站点地址（slug）」卡片（Next + 旧控制台），
  显示当前地址、历史地址、锁定原因与改名后果。

残余风险（如实）：自定义域名绑定与 slug 无关，不受改名影响；
外部平台（GEO 草稿已发布文章等）里写死的旧 URL 靠 301 兜底，
平台侧不更新则长期依赖跳转。删除项目会把其当前+历史 slug 写入
`db.slugReservations` 墓碑，永不可被其他租户占用。

## 3. 与 astra 评审的取舍记录

本轮先烧 gpt-6.3-astra（max）做设计评审，再落地。采纳：顶层
`db.modelUsageOutbox`、origin/scope/dedupeKey 形态、指标分账、
`operationKind`、`model_usage_gap` 缺口事件、删除墓碑、保留词统一。
两处有意偏离并记录理由：

1. astra 建议「首次发布后永久锁定 slug、不做重定向」。本轮选择
   「已发布锁定；取消发布后可改 + 旧地址永久保留 + 301/别名解析」：
   任务范围本身允许 redirect-safety 路径，且保留+跳转已消除劫持与
   断链风险，同时保留客户改名（品牌变更）的真实需求。代价是长期
   维护跳转，文档已明示。
2. astra 建议存量无标记项目一律锁定（发布历史不可验证）。本轮不
   锁定：别名保留+301 使「曾发布后取消」的存量项目改名同样安全，
   一律锁定会误伤从未发布的存量客户。`everPublishedAt` 自本轮起
   记录，历史 slug 的 `wasPublished` 对存量可能为 false，仅作记录，
   不影响保留/跳转安全性。
3. 管理员账单覆盖自动归集事件时，被覆盖事件的 provider 计费金额
   不再重复计入单站成本（与既有 generation 行为一致，防双计）；
   token 仍如实报告。
