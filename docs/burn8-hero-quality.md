# burn8 hero 质量（worker A）

基线 main `0466d1f`，分支 `burn8/hero`。方法：读 `src/delivery-service.js` hero-home/`heroPanel`、`src/code-generator.js` hero CSS、`test/hero-generation.test.js`，用 `runDeliveryPipeline` 实测生成 4 个变体并检查 hero HTML（本机无 Chromium，未做像素截图——见未验证项）：rich（modern 有图）、sparse（单产品无图无规格）、empty（无产品）、long（clay 浅色、长公司名/长产品名/长规格标签）。

## 发现的问题（证据）

1. **lede 占位感（最高伤害）**：无模型文案时 `heroCandidate` 为空，lede 回退 about 页 kicker「公司介绍与服务对象」作 hero 副标题。rich/sparse/long 三变体全部中招，首屏读起来像占位符。
2. **长文案挤压**：long 变体 counter-label 为整串「五轴联动…虎钳（125mm钳口） · 重复定位精度」，`max-width:16rem` 无收缩/换行保护，3 个 counter 各 wrap 多行撑高 hero；caption 长产品名 span 无 `min-width:0`，与 `flex:none` 的「虚拟产品仅供浏览」标签挤压；`overflow-wrap:anywhere` 只在 ≤480px，481–900px 长标题无保护；eyebrow `letter-spacing:.24em` 长 audience 首句多行散开。
3. **稀疏空洞**：sparse 时 index 卡只有「产品线」+1 行无规格产品名+目录链接，卡高远小于文案列，右侧大面积空渐变；empty 的 Pending 卡同样矮小。
4. **移动端 visual 后置**：≤900px 单列顺序 eyebrow→title→lede→CTA→counters→visual，长标题+counters 把 visual 推到首屏外（CTA 顺序本身正确）。

## 修复

- `src/delivery-service.js`：无 hero 文案时**省略 lede**，不再回退 kicker；不拼接 sellingPoints、不复述 audience、不截 intro 首句（证据红线）。admin `homeHeroIntro`/模型文案仍原文渲染（trim 后判空）。
- `src/code-generator.js` 基础层：title/lede/eyebrow `overflow-wrap:anywhere`（不再只 ≤480px）；eyebrow 字距 .24em→.14em + line-height/max-width；caption `flex-wrap:wrap`，产品名 span `flex:1 1 10rem;min-width:0` 换行，虚拟标签完整保留不裁切；`.sp-counter{flex:1 1 8.5rem;min-width:0}` + label 完整换行（**不做 line-clamp，不截断已供规格**）；index/Pending 卡 `min-height:clamp(11rem,20vw,15rem)` + flex 垂直居中，单行产品时行距/字号加大；移动端 counter 紧凑化（basis 7rem、间距收紧）、index 卡 min-height 降为 `clamp(8.5rem,32vw,11rem)`。
- 未改：视觉门禁阈值、价格待定、GEO demo 标注、默认中文、虚拟标签文案、hero 动效与 reduced-motion 规则（已核：banner/grid/kenburns/sheen/marquee 均在 reduce 列表内）。

## astra 评审（gpt-6.3-astra max streaming，2 次）

- 设计评审（动手前）：排序 lede > 长文案 > 移动端 visual > 稀疏空洞；建议省略 lede、卡片 min-height 居中、overflow-wrap 不截断、移动端 visual 前置于 counters。**采纳 1/2/3**；counter-label 原计划 line-clamp:2，经 astra 指出会截断已供规格证据，改为完整换行。
- **不采纳**：移动端 DOM 重排（visual 前置于 counters）——5 个 preset（clay/catalog/nameplate/frost/vista）各有 hero-grid 定义且 panel 有 display:none/:has 规则，重排回归面大；改为 counter 紧凑化，visual 后置问题部分缓解、未根治，列入未验证/后续。
- diff 评审（提交前）：astra 提 4 条 blocking。已处理：① caption 标题改语义 class `sp-hero-caption-name`（不再依赖 `span:first-child` 结构假设）；② 逐 preset 核 cascade——preset 对 `.sp-hero-index` 只有颜色规则（`presetVariantCss`），与新增 flex/min-height 无冲突，`:has(li:only-child)` 仅放大单行、无 preset 字号规则可压；③ lede 加字符串类型保护。未处理：④ 移动端 visual 先行需结构重排（同上不采纳理由），counter 紧凑化只是缓解，320/375px 下 3 个长 label counter 仍可能折两行——明确接受并列入未验证，需浏览器视觉回归后决定是否重排。
- token 用量：2 次调用 totals prompt 5,128 / completion 28,494（reasoning 26,235）/ total 33,622，明细 `docs/burn8-hero-token-ledger.json`。

## 测试

- `node --test test/hero-generation.test.js test/hero-motion.test.js`：15/15 pass（含新增 3 条：无文案省略 lede、admin heroIntro 原文渲染、长文案/稀疏卡 CSS 守卫）。
- `node --test test/visual-rubric.test.js test/calibration-fixtures.test.js test/inner-composer.test.js`：14/14 pass。
- `node --test test/delivery-service.test.js`：18/18 pass。
- 探针复跑 4 变体：`<p class="sp-hero-lede">` 与「公司介绍与服务对象」在 hero 中均消失。
- 全量测试未跑（只跑 hero/生成相关 + delivery 回归）。

## 仍未验证

- **humanLabel 仍 0/20**（calibration manifest 全 null，未伪造人类标签）；视觉 rubric 校准未推进。
- 无像素截图：本机无 Chromium，320/375/768/900px 实际渲染、长文案下虚拟标签完整可见、移动端首屏构成均未做视觉验收，仅 HTML/CSS 层证据。
- 移动端 visual 仍在 counters 之后（见不采纳理由）。
- 有模型文案（chat 非空）路径未实测，lede 仅验证 admin heroIntro 与无文案两路。

## 补充：稀疏材料 visualReview 失败（生产 sha-4dca5fd 实测）

现象：generate 时 modelCopy/deliveryReview passed，visualReview failed——`materials.history`/`materials.factory` 缺失使 about/factory-quality 页 pending 占位，completeness 未要求这两项，客户看到不可读 JSON 失败信息。

本地复现证据（rich fixture 本就无 history/factory，`runDeliveryPipeline` 实测）：about 页有真实 intro+audience + 一个 companyDetailsPending 面板（3 项「待补充」清单）；**factory-quality 页 = pagehead + 唯一一个 factoryPending 面板（4 项「待补充」）+ CTA**，pending 支配整条核心路由。按 `src/visual-review.js` rubric（placeholder floor 7；「pending/empty UI dominates a core route」→ placeholder ≤4、deliverable=false），**门禁判失败是按设计工作，不是误杀**，不放松阈值。

修复方向判断（三选一结论）：
1. **completeness 硬性前置要求 history/factory：不推荐。** 会把稀疏材料 SMB 挡在生成门外，与 Pending 诚实状态设计冲突；且 completeness 计算在 server/console（`web/components/console/generate.tsx` 读 `project.completeness`），不在本 worker 所有权。
2. **pending 页设计不拖垮视觉门：已基本做到，不再化妆。** burn6 已把 pending 做成 designed topic ledger；factory 页的问题是整页只有一个 pending 面板，再缩小/美化面板只是骗门。结构性选项（需父级决策、爆炸半径大）：factory 完全无材料时不进导航/不生成该页——`DELIVERY_PAGES` 固定五页，牵动 QA 路由/sitemap/多处测试，并行 burn 中不做。用产品规格填充 factory 页违反既有设计注释（规格/产品图不作工厂证明）且造成跨页重复，不做。
3. **失败指引人话化 + completeness 前置提示：正确方向。** 生成侧其实已有结构化人话指引：成功报告 `report.recovery = pendingRecovery(plan)` 含 companyDetailsPending/factoryPending 的 zh happened/action（点名字段 `materials.history`/`materials.factory`）。客户看到 JSON 说明 visual 失败路径（server/console）没有把 `report.recovery` + visual findings 合并渲染成人话。

本 worker 已修（生成侧）：`deliveryRecovery` 新增 `VISUAL_REVIEW_FAILED` case——传入 `context.pending`（plan.pending）时，人话点名缺失资料组（公司历程与团队/工厂与品质）、给出第一缺项的具体补法与 fieldPath、明确禁止编造填充/要求降门；无 pending 上下文也有人话兜底。测试：`test/repetition-recovery.test.js` 新增用例，22/22 pass（含 hero-generation）。

仍需其他 owner 落地（记录建议）：
- **server/console**：visual 门失败时调用 `deliveryRecovery(error{code:"VISUAL_REVIEW_FAILED"}, {pending: report.plan.pending, findings})` 并渲染 guidance（发生了什么/你需要做/请避免），禁止把 verdict JSON 直出客户。
- **completeness（server 计算）**：gaps 应包含 history/factory 两项并标注后果（「未填则关于/工厂页以待补充呈现，视觉验收可能不通过」），生成前提示但不硬挡；客户确认后可按基础版生成，失败时走上条人话指引。
