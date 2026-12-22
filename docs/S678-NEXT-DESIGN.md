# S6/S7/S8 下一轮设计（组织级月报 + 单站成本自动归集）

> 来源：gpt-6.3-astra reasoning_effort=max 设计调用（2026-12-22 burn 轮），基于 burn/prd-s678 已实现代码。未实现，仅作下一轮施工图；硬约束不变：GEO demo 标注、价格待定、草稿不代发、无样本 null。

我会先核对现有项目级月报、事件存储、generation 流水线和路由的实际落点，再给出两项可直接拆任务实现的设计；本轮只读，不改代码、不跑测试。我先定位这些能力对应的文件和现有持久化格式，重点确认是否已有项目报告冻结路由、`metricEvents` 写入点及生成任务可用的 token/账单元数据。下面按现有的 `monthlyReport`、`freezeMonthlyReport` 和 `computeCommercialMetrics` 约定设计。你贴出的材料没有路由与 generation runner 代码，所以下面的 URL 是建议接口名，接入时沿用现有鉴权和路由前缀。

## A. 组织级月报

### 1. 组成方式与冻结关系

项目级 `monthlyReport` 继续负责生成单站报告和现有冻结快照。组织报告负责汇总同月的项目报告，并保存它实际引用的项目快照。

- 组织预览读取已冻结的项目报告；缺少项目报告时，从现有项目、询盘、任务、订单、S5 健康历史和 GEO 镜像生成临时报告。预览不写存储。
- 组织冻结时，先为当月尚未冻结的项目报告调用现有 `freezeMonthlyReport`，再汇总并冻结组织报告。
- 组织报告保存每个项目报告的 `projectId`、`snapshotId`、`contentHash`，同时保存用于展示和核对的项目汇总副本。
- 子项目冻结失败时不创建组织快照。已成功创建的项目快照保留；重试时复用它们。
- 项目报告和组织报告各自按月幂等。组织快照键是 `(orgId, month)`，重复冻结返回已有快照。
- 不自动冻结上月项目报告。环比使用当月项目报告中已有的 `comparison` 数据，避免为上月补造当时的项目状态或健康状态。
- 组织草稿只供查看和导出；冻结只保存快照，不触发邮件、短信或其他代发动作。

建议组织快照保留最近 36 个月，和项目报告保留期对齐。组织快照自身包含项目汇总副本，因此即使后续子项目快照被清理，已冻结的组织报告仍可展示。

### 2. 函数签名

```js
export function monthlyReportForOrg({
  org,
  projectReports = [],
  month,
  generatedAt,
} = {});

export function freezeOrgMonthlyReport(store, report, { at } = {});

export function appendHealthMonthlySnapshot(project, healthCheck, {
  checkId,
  at,
} = {});

export function healthSnapshotForMonth(project, month, { asOf } = {});
```

`projectReports` 的元素建议为：

```js
{
  projectId,
  projectCreatedAt,
  report,        // 当月 siteatlas-monthly-report-v1
  snapshotId,    // 尚未冻结时为 null
  contentHash,   // 尚未冻结时为 null
  frozen: true,
}
```

`monthlyReportForOrg` 是纯汇总函数，不写存储。它只接收经过组织归属筛选的项目报告；路由层负责确认所有项目都属于当前 `orgId`。

### 3. 组织报告结构

```js
{
  format: "siteatlas-org-monthly-report-v1",
  org: { id, name },
  month: "YYYY-MM",
  timezone: "Asia/Shanghai",
  generatedAt,
  frozen: false,

  sample: {
    projectCount: 0,
    projectReportsIncluded: 0,
    projectReportsMissing: 0,
    commonSampleProjects: 0,
  },

  projects: [
    {
      projectId,
      projectName,
      slug,
      snapshotId: null,
      contentHash: null,
      inquiries: { total, latestAt },
      generation: { jobsInMonth, succeeded, failed },
      hosting: {
        published,
        health: { status, checkedAt },
      },
      geo: {
        status: "connected" | "demo" | "not_connected",
        demo: false,
        source,
      },
    },
  ],

  inquiries: {
    total: null,
    byCountryRegion: {},
    latestAt: null,
  },

  generation: {
    jobsInMonth: null,
    succeeded: null,
    failed: null,
  },

  hosting: {
    publishedProjects: 0,
    unpublishedProjects: 0,
    health: {
      byStatus: {},
      observedProjects: 0,
      unknownProjects: 0,
    },
  },

  geo: {
    statusCounts: {
      connected: 0,
      demo: 0,
      not_connected: 0,
    },
    real: {
      brandMentions: null,
      citations: null,
      queries: null,
    },
    demoProjects: [],
  },

  comparison: {
    previousMonth: "YYYY-MM",
    definition: "同一组已知存在于上月月初的项目",
    commonSampleProjects: 0,
    inquiries: {
      current: null,
      previous: null,
      delta: null,
      deltaPct: null,
    },
    generationSucceeded: {
      current: null,
      previous: null,
    },
  },

  sourceSnapshots: [
    { projectId, snapshotId, contentHash },
  ],
}
```

无任何纳入项目时，询盘和生成汇总为 `null`，不是 `0`。项目存在且该月没有询盘或任务时，项目报告中的计数为真实的 `0`。

### 4. 共同样本环比

对每个项目，读取当月项目报告的：

- `comparison.previousMonth`
- `comparison.inquiries.current` 和 `previous`
- `comparison.generationSucceeded.current` 和 `previous`

只有 `previousMonth` 与组织报告目标月份的前一个月一致，且项目创建时间早于上月北京时间月初的项目，进入共同样本。新建项目仍计入当月组织总数，但不进入环比样本。

组织环比的当前值和上月值都只汇总这组项目。共同样本数为 `0` 时，`current`、`previous`、`delta`、`deltaPct` 都是 `null`。有共同样本而上月值为 `0` 时，计数和 `delta` 是实数，`deltaPct` 是 `null`，沿用项目级的零分母规则。

若项目可能转移组织，而 `project.orgId` 没有历史记录，就不能精确还原其上月组织归属。若产品允许转移，建议增加带 `effectiveAt` 的归属历史，并让无法确认归属的旧月份退出共同样本；不要从当前归属推造历史归属。

### 5. S5 健康历史

建议在项目记录上增加按北京时间月份保存的 S5 快照：

```js
project.healthMonthlySnapshots = [
  {
    month: "YYYY-MM",
    checkId: "hc_...",
    checkedAt: "ISO-8601",
    status: "沿用现有 S5 状态值",
    latencyMs: null,
    source: "s5",
  },
];
```

每次真实 S5 检查完成后，按 `checkId` 幂等写入；同一个月有多次检查时，保留 `checkedAt` 最新的一次作为该月快照。只保存必要状态字段，不保存凭据、完整请求或响应正文。

生成项目月报时，只选目标月内且不晚于 `generatedAt` 的检查。没有月内检查时报告 `unknown`，不能用本月实时检查回填过去月份。旧的 `project.health` 仍可兼容：仅当它有合法 `checkedAt` 且属于目标月份时，作为单次历史观察使用。旧记录没有历史时间时不回填。

组织健康汇总按 S5 原始状态值计数；没有已知状态的项目计入 `unknownProjects`。不要猜测 S5 状态名称或把缺失数据归类为健康。

### 6. 路由

建议路由：

| 路由 | 行为 |
|---|---|
| `GET /api/orgs/:orgId/monthly-reports/:month/preview` | 返回组织草稿。无写入，不代发。已有项目冻结报告优先复用，缺少时返回临时项目报告。 |
| `POST /api/orgs/:orgId/monthly-reports/:month/freeze` | 冻结缺少的当月项目报告，然后冻结组织报告。请求重复时返回已有快照。 |
| `GET /api/orgs/:orgId/monthly-reports/:month` | 只读取组织冻结快照；不存在时返回明确的未冻结状态。 |

所有路由按登录用户的组织权限筛选项目。冻结接口遇到缺失项目报告或项目生成失败时返回错误和缺失项目计数，不保存不完整的组织冻结快照。

## B. generation 自动归集模型调用成本

### 1. 事件结构

自动采集沿用 `type: "model_cost"`，新增来源、调用身份和账单状态字段。`costCny` 对自动事件可缺省；缺省代表尚无可用的人民币实账金额，不代表零成本。

```js
{
  id: "mce_...",
  type: "model_cost",
  projectId: "project-id",
  at: "ISO-8601",

  origin: "generation",
  source: "generation_provider_usage",
  provider: "provider-name",
  model: "model-name",

  jobId: "job-id",
  callId: "call-id",
  providerRequestId: null,
  dedupeKey: "generation:<jobId>:<callId>",

  tokens: 1234,
  usage: {
    inputTokens: 900,
    outputTokens: 334,
    cachedInputTokens: null,
  },

  billingStatus: "price_pending",
  // 只有取得真实人民币账单金额时才写：
  // costCny: 0.1234
}
```

`tokens` 可来自 provider 明确返回的总 token 数；总数缺失但输入、输出都有效时，可以相加。只有部分 token 字段时保留已知字段，不写虚构总数。provider 没有返回 usage 时不写零 token 事件。

自动采集在没有真实账单金额时只记 token、provider/model 和来源，`costCny` 字段直接省略。不得查默认单价或按 token 估价。若 provider 返回其他币种的真实账单金额，可保存原始币种和来源；没有明确汇率及结算规则时不换算进 `costCny`，也不进入人民币单站成本。

### 2. generation 接入与幂等

建议分成事件构造、唯一写入和 outbox 刷新：

```js
export function modelCostEventFromGenerationUsage({
  projectId,
  jobId,
  callId,
  providerRequestId,
  provider,
  model,
  usage,
  billedAmount,
  billedCurrency,
  at,
});

export function recordGenerationModelCost(store, event);

export async function flushGenerationUsageOutbox({
  jobStore,
  metricEventStore,
});
```

接入步骤：

1. 每次实际发起 provider 请求前生成 `callId`，并持久化到 generation job。
2. 重试若会再次发起实际模型请求，就生成新的 `callId`；同一响应或 outbox 重放继续使用原 `callId`。
3. 结束响应后立即保存 usage 到可恢复的 outbox，再调用 `recordGenerationModelCost`。
4. 以 `dedupeKey = generation:<jobId>:<callId>` 设置唯一约束。已存在时返回已有事件；不能重复累加 token 或成本。
5. event store 写入成功后标记 outbox 已完成。进程在写入后、标记前崩溃时，重放由唯一约束消重。
6. 流式调用只在收到 provider 最终 usage 数据时记录。失败响应若带真实 usage 也可记录；没有 usage 就不造事件。

若 job 与 metric event store 支持事务，outbox 写入和 job 更新放在同一事务。若没有共享事务，outbox 必须持久化且可重放。外部 provider 已处理请求但进程在收到并保存 usage 前崩溃的情况无法凭空恢复 token；保留未归集状态或缺口计数，不伪造数据。

### 3. 管理员账单共存

现有管理员接口的契约保持不变：管理员录入 `model_cost` 时仍要求合法的 `costCny`。内部 generation usage 走单独的校验和写入函数，不通过管理员输入校验来允许“无金额账单”。

管理员事件增加可选关联字段：

```js
{
  type: "model_cost",
  projectId,
  costCny,
  tokens,
  source: "admin_bill",
  origin: "admin",
  idempotencyKey: null,
  relatedUsageEventIds: [],
  billingRef: null,
}
```

共存规则：

- 自动 token-only 事件不进入成本金额求和，也不进入 `sitesWithCost` 分母。
- 管理员录入的真实账单继续计入单站成本。
- 自动事件有 provider 实际人民币成本、管理员随后又录入覆盖相同调用的账单时，管理员记录通过 `relatedUsageEventIds` 标记被覆盖事件；成本计算只计一次。
- 管理员请求重试可用可选 `idempotencyKey` 去重。历史管理员事件没有该字段时保留为独立记录，不按内容相同自动合并，避免误删两张合法账单。

### 4. `computeCommercialMetrics` 调整

保留 `costPerSite` 的现有口径：只汇总带真实 `costCny` 的客户项目，分母是带账单事件的不同客户项目数。token-only 项目不会被当作零成本项目。

建议增加：

```js
sample.billedCostEvents
sample.generationUsageEvents
sample.sitesWithTokenUsage
totalGenerationTokens
```

`costEvents` 维持当前“`model_cost` 事件数”的含义以兼容旧消费者；新字段 `billedCostEvents` 单独表示有真实账单金额的事件数。`costNote` 明确说明 token-only usage 不计入人民币成本。累计 token 无样本时为 `null`；有明确 token 使用且总数为零时才是 `0`。

金额聚合必须用严格数值校验，跳过缺省、`null`、空字符串和非有限值，不能用 `Number(null)` 把缺账单转成零。

### 5. 自动归集路由

模型调用归集是 generation 内部写入，不增加面向客户的写入路由。管理员继续使用现有管理员事件录入路由；只增加可选幂等和账单关联字段。组织或项目的成本查询仍从现有商业指标读取，分别显示真实账单覆盖和 token 使用覆盖。

## 迁移兼容

- 项目级 `monthlyReport` 与 `freezeMonthlyReport` 的 v1 格式保持可读；不重算或改写已有冻结内容及其 hash。
- 新增独立的组织报告存储，建议使用 `orgMonthlyReports`，按 `(orgId, month)` 查找和幂等。若使用共享数组，36 个月清理按组织分别执行。
- 旧项目没有 S5 月度历史时保持 unknown；迁移不把当前 `project.health` 伪装成过去的检查。
- 旧 `model_cost` 事件没有 `origin`、`dedupeKey` 时视为历史管理员事件，现有 `costCny` 继续按原规则计算。新自动事件允许缺少 `costCny`。
- 不按旧事件内容生成并合并 dedupe key；相同金额可能对应多次真实账单。
- GEO 汇总保留每站 `demo`、`source` 和原说明。演示项目只进 `demoProjects`，不计入真实 GEO 数值汇总。

## 测试清单

以下是实现时应补的测试，本轮不写或运行测试。

**组织月报与冻结**

- 组织报告只纳入该组织的项目，其他组织项目不泄漏。
- 多项目询盘、国家地区、任务成功与失败数正确累加。
- 空组织的累计数是 `null`；有项目但没有记录时计数是 `0`。
- 新建项目进入当月总数但退出共同样本。
- 相同共同样本计算两个月询盘和成功任务数；没有共同项目时环比字段为 `null`。
- 上月计数为零时 `delta` 正确、`deltaPct` 为 `null`。
- 项目报告的 `previousMonth` 不匹配时，该项目退出环比并体现覆盖缺口。
- 预览不写项目或组织快照，也不触发发送。
- 组织冻结复用已有项目快照；重复冻结返回同一个组织快照。
- 子项目冻结部分失败时不写组织快照；重试能复用已成功的子项目快照。
- 组织冻结保存项目快照 ID 和 hash，报告副本不会因后续项目数据变化而改变。
- 冻结和清理按组织隔离，不会因一个组织的保留上限删除另一个组织的报告。

**S5 健康与 GEO**

- S5 同一 `checkId` 重放只保留一条观察。
- 同月多次检查选择时间较新的检查；未来检查不会进入较早的报告。
- 目标月没有检查时为 `unknown`；不能借用当前月或相邻月份检查。
- 已冻结项目报告不随后续 S5 检查改写。
- GEO 演示数据保持 `demo: true` 和演示来源说明，不进入真实 GEO 汇总。
- GEO 未接通时计入 `not_connected`，缺失数值不补零。

**模型成本事件**

- provider 返回总 token、输入加输出 token、部分 token 和无 usage 四种情况均符合规则。
- 价格待定时事件只有 token 和来源信息，没有 `costCny: 0`。
- 只有真实人民币账单金额进入 `costPerSite`；其他币种不会被自动换算。
- 同一个 `jobId + callId` 重放只产生一个事件；两个实际模型请求使用不同 `callId` 并分别计入。
- outbox 在事件写入前后崩溃重放不会重复累计。
- 流式最终 chunk 的 usage 被记录；没有最终 usage 时不补零。
- 管理员原有无关账单录入仍通过；缺少 `costCny` 的管理员请求仍被拒绝。
- 自动 token-only 事件不改变 `costPerSite` 和 `sitesWithCost`。
- 管理员账单关联并覆盖自动账单后，人民币成本只计一次。
- 无客户 usage 样本时 token 汇总为 `null`；无真实账单时单站成本仍为 `null`。