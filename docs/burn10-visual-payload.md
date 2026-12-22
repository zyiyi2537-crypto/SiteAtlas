# burn10 视觉评审截图载荷修复（2026-12-23）

分支 `burn10/visual-payload`，基线 main `b26963c`。只改本工作树，未 push/merge/deploy。

## 生产证据

external 盲测第 5 轮（console sha-b26963c + visual sha-4dca5fd）：材料完整
（history/factory 已补）后 generate 仍 visualReview failed，note 原文：
「视觉评审 overall 5/10 (trust 5, hero 5, hierarchy 5, whitespace 5,
repetition 5, placeholder 5, mobile 5, form 5), deliverable=false,
hero-motion desktop=moving, mobile=moving」，findings 唯一一条：
`{"severity":"medium","route":"/","message":"The screenshot images were not
available to inspect, so the hero layout, site content, mobile rendering,
and inquiry form cannot be verified."}`，screenshots=12。

集成负责人已验证：单张小图与 12 张 1MB 噪声 PNG 经 Jojocode
gpt-6.3-astra `image_url` 均可被模型看见（计数正确），relay 本身支持图片。

## 假设与验证

- 旧载荷形态：12 张全页 PNG，`Page.captureScreenshot` clip scale=1，
  叠加 deviceScaleFactor（desktop 0.5 / mobile 0.75）后桌面约 720px 宽、
  移动约 292px 宽，但高度为整页数千像素；PNG 照片内容字节大，
  旧上限 24MB base64 才 fail。极端长宽比 + 大字节是最可能的被模型侧
  缩放/丢弃原因，模型遂以默认全 5 分敷衍。
- 本地无 Chromium，未能实测旧/新载荷的真实字节与模型可见性；
  假设的最终验证只能是部署后生产复跑（见未验证项）。
- 若部署后仍出现图片不可见，下一步应考虑把超高全页切成
  ≤2400px 高的分段图（tile）而不是继续压 scale——本次按任务
  规定的封顶方案实施，未做分段。

## 改动

`visual-review-service/server.mjs`：

- 模型图改 JPEG（quality 72 起），输出封顶宽 ≤1024、高 ≤2400；
  移动端宽度下限 240px（超高页保可读，高度上限放宽到 4096）；
  hero 首屏图同样 JPEG 封顶（frame A 后立即截取）。
  motion 帧差仍用内部 PNG 三帧，不发模型、不压缩。
- 总载荷预算 6MiB base64（先截 hero、全页预算按 hero 实测字节精确扣除）：超预算按
  tier 重拍降 scale/quality（1.0/q72 → 0.75/q64 → 0.55/q56 →
  0.4/q48），不再直接 fail；最低 tier 仍超 12MiB 硬上限才
  fail-closed（真异常）。
- 评审健全性：verdict findings 明示图片不可见/无法 inspect
  （含 prompt 新增的 `IMAGE_NOT_VISIBLE:` 签名），或全部维度同分
  且无 findings（默认分签名），视为评审基础设施失败：用精简集
  （home 首屏+全页双端、其余页 desktop，共 8 图）在剩余时限内
  重试一次；仍失败返回 502 pass:false，message 明说
  「视觉评审基础设施问题…本次不作质量结论」（区分未重试/仍不可见/
  回复无法解析/调用失败），且不回 scores/overall，默认 5 分不再
  伪装成质量结论。非 JSON 的不可见回复同样触发重试。全部同分但带
  具体可见缺陷 findings 的正常差评、均匀高分无 findings 的干净
  评审不触发重试；「公司身份无法验证」类质量 finding 不误报。
  精简集重试可以给出质量 findings，但**不能放行**：4 个移动页未被
  评审，部分证据不得发布（与采集 manifest 完整性同一规则）；
  重试达标时 pass:false 并明说需完整集复评，真实分数照常报告。
  发布阈值不变
  （overall≥7/trust≥6/每维≥5 及 repetition/placeholder≥7、
  hero/mobile≥6、deliverable、无 high finding）。
- 诊断（非敏感）：响应 `diagnostics` 含每图 bytes/base64Bytes/
  实测宽高（JPEG SOF 解析，非推算值）/format、总载荷、预算、
  captureTier、retries、retryOutcome、reducedEvidence，另有
  `submittedShotManifest` 记录最终送审清单（12 或精简 8）；
  服务日志 `visual_review_payload` / `visual_review_images_unseen`
  事件同字段，不含图片内容/密钥。
- 实测尺寸自校正：若 Chromium clip scale 与 deviceScaleFactor
  合成结果偏离目标输出 >2%，按实测比例修正 clip scale 重截一次，
  封顶以实测像素为准。hero JPEG 在 PNG 三帧之后截取，不扰动
  帧差时序。首调与重试共享请求时限（各自封顶模型预算与剩余时间）。

`src/visual-review.js`：

- prompt 增加图片不可见签名指令（全 5 + `IMAGE_NOT_VISIBLE:` finding）。
  rubric 版本未 bump（评分规则未变；calibration manifest 绑定旧版本，
  改版本号会使既有校准证据失效）。
- 新增 `visualVerdictImagesUnseen(verdict)` 检测器（服务与未来
  checker 路径共用；`createVisualReviewChecker` 本次未加重试）。

## 测试

`test/visual-review-service.test.js` 新增 8 个用例（mock CDP/chat）：

- JPEG q72 参数与 scale 封顶（desktop 全页/hero、mobile 超高保宽下限、
  mobile hero 不放大）、clip scale 与 deviceScaleFactor 合成关系；
- mock CDP 断言 `Page.captureScreenshot` format/quality/clip，
  非 JPEG magic 拒绝；
- 载荷预算超限降 tier 重拍、最低 tier 仍超不抛错；
- 不可见检测器三路（明示不可见 / 全同分无 findings / 全同分带具体
  findings 不误报）与精简集构成（8 图）；
- 不可见重试达标但不放行（12→8 图、真实分数报告、submitted 清单
  8 图）、重试仍不可见（502 基础设施问题、无 scores/overall、
  恰好重试一次）、非 JSON 不可见回复重试后质量差评成立、
  正常 verdict 不重试；检测器另覆盖均匀高分不误报、身份无法验证
  不误报、can't see 命中；尺寸自校正重截一次。

结果：`node --test test/visual-review-service.test.js
test/visual-rubric.test.js` 16/16 通过（工作树无 node_modules，
借主树依赖运行，未入提交）。
`test/visual-review.test.js` 有 1 个基线既有失败
（theme includes .sp-hero-panel），干净基线复现，与本次无关。

## astra 评审

gpt-6.3-astra max streaming 两轮 diff 评审，ledger
`docs/burn10-visual-token-ledger.json`：

- 第一轮（diff-review，20,048 tokens：prompt 9,376 /
  completion 10,672，含 reasoning 9,927）指出：精简集重试可误放行、
  不可见检测误报漏报（均匀高分、身份无法验证、can't see、非 JSON）、
  尺寸/预算非硬上限、时限未贯穿、JPEG 只验 magic 且诊断为推算值、
  hero JPEG 扰动帧差时序、重试结局措辞。以上均已修复（见改动节）：
  精简集不能放行、检测锚定图片措辞、非 JSON 重试、JPEG SOF 实测
  尺寸 + 自校正重截（仍不符 fail-closed）、hero JPEG 移到三帧后、
  首调/重试共享时限、结局四分。
- 第二轮（diff-review-2）流式输出在 131 字符处截断、usage 为 null
  （ledger 如实记录，未估算）；截断前确认精简集禁放行、均匀高分与
  非 JSON 处理成立，并指出预算只查全页图、第二次 JPEG 尺寸不符
  仍被接受——两点已修复（hero 先截精确扣预算；校正后仍不符抛错）。
  第二轮完整结论未取得，不宣称复核通过。
- 保留取舍：移动端 240px 宽下限与 2400px 高封顶冲突时保宽
  （390×6000 页输出 240×3692），按任务「高 ≤2400 左右、移动端
  保持可读」；最低 tier 仍超预算时送审并在 diagnostics 标
  overBudget，12MiB 硬上限才 fail。

## 未验证

- 生产复跑待部署：新载荷在真实 Chromium + relay 下的字节数、
  模型是否能看见并给出非默认分，均未验证；部署后需 external
  盲测复跑确认 visualReview 不再出现图片不可见。
- clip scale 与 deviceScaleFactor 的合成关系按 CDP 语义推定
  （输出 = clip × scale × DSF），本地无 Chromium 实测；
  即使合成关系不同，输出只会更小，不会超封顶，但 hero 图
  清晰度需部署后看 diagnostics 的 width/height 核对。
- `createVisualReviewChecker`（src/server.js 路径）未加不可见重试，
  仅服务路径（console gate 实际使用者）已修复。
