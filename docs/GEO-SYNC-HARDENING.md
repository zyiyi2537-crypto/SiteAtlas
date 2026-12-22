# GEO 同步硬化（burn6，fixture 验证）

> 状态：独角兽GEO adapter 仍为**预留**——无真实 API key/workspace/档位，
> 一切数字仍是明确标注的演示数据（`演示数据（未接通独角兽GEO）`）。
> 本轮只硬化同步语义并以 fixture 上游验证，不产生、不冒充真实监测数据。
> 契约来源：`docs/GEO-DATA-PIPELINE.md` §1.1/§2/§4.3（OpenAPI 文档在仓内副本）。

实现：`src/geo-console.js`；测试：`test/geo-sync-hardening.test.js`（24 例，
fixture fetch，零真实请求）。

## 1. 幂等同步

- 同一项目并发同步（双击/重试）共享同一次运行：一次上游拉取、一条账本。
  配置在同步中变更的并发调用串行化，不竞写镜像。
- 积分扣减（live）/预估记录（demo）按
  `(mode, scope, brand, Asia/Shanghai 自然日)` 幂等：当日重复同步只刷新
  镜像、不重复扣减；当日预估上调只补扣差额，下调不退款。账本条目带
  `syncKey` 可审计。
- 镜像带内容指纹 `fingerprint`（不含 `syncedAt`）：数据未变时同步结果
  明确返回 `unchanged: true`，不假装有新数字。
- live 扣减按同步时上游 `GET /platforms` 目录价计算（`pointsBasis:
  catalog/mixed/default` 标注口径），不再只用写死默认价。
- 六个监测数据集全部拉取失败时不扣费（没有监测到任何数据），镜像保留
  上一版并标注 partial。
- 账本截断保留累计 checkpoint，旧扣减条目过期移出也不会让余额回升。
- 上游请求按 scope 全局节拍（默认 60ms 间隔，低于 20 QPS 上限），
  多项目并发同步也不超限；429 只重试一次，`Retry-After` 支持秒数与
  HTTP-date，上限 3 秒。

## 2. 工作区映射 fail-closed

- 数据范围指纹 `scope = sha256(apiKey + ":" + workspace)` 全长
  （geo-monitor 纪律）写入镜像与品牌绑定；密钥本身永不落盘，指纹与
  `brandScope`、`syncKey` 也不回传浏览器（overview/账本/同步响应脱敏）。
  客户改配置不能伪造 `brandScope`，改 `brandId` 自动清除旧绑定。
- key/workspace 变更、key 被移除、或旧镜像无 scope 记录时，
  overview/月报/GEO 月报**扣留旧镜像数字**（`status: scope_mismatch`），
  绝不把其他工作区的数据当当前数据展示；demo 同步拒绝覆盖真实镜像。
- 品牌解析永不猜测：配置的 `brandId` 在上游不存在 → 报错且不按名称改绑；
  同名多品牌 → `GEO_BRAND_AMBIGUOUS`；`brandId` 与品牌名不一致（可能来自
  其他工作区）→ `GEO_BRAND_MISMATCH`；上游行带其他 workspace 标记 →
  `GEO_WORKSPACE_MISMATCH`。名称匹配经 NFKC/大小写/空白归一后仍须全等。
- legacy `geo-mirror/{projectId}.json` 文件：非 demo 文件必须带与当前
  配置一致的 scope 指纹，否则月报忽略该文件（防无映射文件冒充真实数据）。

## 3. 部分同步不擦除好数据

- 数据集拉取失败（`missing`）或成功返回空集（`synced_empty`）时都保留
  上一镜像的非空板块（同 scope+brand）：缺席不是删除（镜像规则 2/4）。
  保留板块标注 `staleDatasets`、`datasetDetails.effective=retained_stale`
  与原同步时间，overview 横幅明示；尝试状态仍记录在 `emptyDatasets`。
- 口碑节选分页（≤100/页）必须整套拉完：总数中途变化、分页不完整或超过
  20000 条上限（文档镜像 cap）→ 整套作废、保留上一镜像（镜像规则 3）。
- 缺失指标不是 0：trend 行缺 mentions 不计样本；口碑分布缺任一组成项
  不归一化编造；竞品份额只用上游报告值，不用 Top-N 集合自造分母；
  引用来源截断前先算未截断总量，截断时自有引用占比为 null。
- 平台提及不再双计：trend 与 rank-positions 是同一批观测，ranks 只贡献
  排名（trend 未报告的平台除外）。

## 4. 共同样本趋势

- 镜像新增逐（日期 × 平台）事实行 `platformTrend`（demo fixture 同步生成）。
- 趋势涨跌只在**共同样本**上计算：按同步窗口（上海日历 30 天）的
  日历中点分前后半段（无窗口记录的旧镜像不可验证 → null），仅两段都有
  数据的平台计入；中途掉线/新加入的平台列入 `excludedPlatforms` 明示。
  无共同平台、每段样本 <3 天、基线为 0、或旧镜像无逐平台行 →
  `trendPct: null` 并给出原因，永不编造百分比。GEO 月报与项目月报同口径。

## 5. 契约测试（vs 仓内 OpenAPI 文档）

- 解析 `docs/GEO-DATA-PIPELINE.md` §2 章节（解析失败即测试失败，不跳过）：
  base URL、端点表、默认 6 平台积分
  （7.2 积分/题/天）与 adapter 实际请求逐项对账；请求只允许已消费的
  只读端点（#2/3/6/7/8/9/10/13），永不 `/press/*`，全 GET。
- 鉴权头 `X-API-Key` 必带、`X-Active-Workspace` 仅配置时带；窗口 30 天；
  `page_size ≤ 100`；响应必须含 `data` 信封否则判坏响应；上游错误
  message 永不回显；429 只重试一次（`Retry-After` 上限 3 秒）。

## 仍待用户（不变）

真实同步开通仍等待：独角兽GEO API key、workspace、账号档位（窗口/配额），
经安全录入提供，密钥不进聊天、不进仓库。开通前 GEO 保持演示标注、
不收费、不承诺排名/引用。
