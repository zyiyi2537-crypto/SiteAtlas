# 陌生人盲测就绪度（2026-12-22，burn round 3 worker D）

> 结论先行：**API 旅程已可无人干预跑通（本地 stub 门禁证据等级），真实陌生人盲测仍差外部条件**——真实模型/视觉门禁在生产环境的配置状态、询盘通知通道、账号清理路径、定价/开通门语义，均不是 harness 能证明的。本文件区分「harness 已证明」「harness 不能证明」「真人进场前 P0」。

## 1. Harness

`scripts/blind-test-harness.mjs`（零依赖，Node 24）：fresh account 全旅程 over console HTTP API，逐步计时，干预日志，cleanup（unpublish → 站点 404 → logout；本地模式删临时数据目录）。

旅程：healthz/console → register → create project → completeness 缺口显式 → [探针] 材料不足指引可行动 → 上传产品图 → materials → generate（job 轮询，记录 visualReview/deliveryReview/modelCopy 三门禁状态与全部 checks）→ 鉴权 preview 五页 → [探针] 未确认 publish 拒绝 → confirm → [探针] 材料变更后旧确认失效（含非 draft 字段变更）→ regenerate→re-confirm → publish → 公开站五页+材料标记 → [探针] 无 consent 询盘拒绝 → 公开询盘 → leads → [探针] honeypot 静默丢弃 → [探针] 多值询盘字段完整保留 → [探针] 跨租户 404 → 站点后台 draft 编辑不触线上 → [探针] agent 提案 pending 不直达线上 → 后台 regenerate→confirm→republish → health/audit。honeypot/多值探针需要已发布站点，nogates 模式记 `notApplicable`，不算通过。

三种模式与证据等级（报告内 `evidenceGrade` 字段强制标注，禁止混用）：

| 模式 | 门禁 | 证据等级 | 证明什么 | 不证明什么 |
|---|---|---|---|---|
| `--mode stub`（默认） | 本地 stub 模型（证据回显）+ stub 视觉（恒 pass） | `STUB_GATES` | 旅程接线、门禁强制、租户隔离、询盘/后台/重发布闭环 | 真实模型文案质量、真实视觉评审判断 |
| `--mode nogates` | 无模型/视觉配置 | `NO_GATES_FAIL_CLOSED` | publish fail-closed 且给出明确门禁原因、站点保持离线 | — |
| `--mode external --base URL` | 目标环境真实门禁 | `EXTERNAL_REAL_GATES` | 该环境真实旅程 | 生产域名默认拒绝（`*.atcode.asia` 需 `BLIND_ALLOW_PROD=1` 显式放行）；cleanup 用账号删除 API 删新鲜组织+跨租户组织，删除失败记 residual-account 干预 |

输出 `<out>/blind-test-report.json` + `.md`：逐步 status/ms、gateStates、interventions、cleanup 结果、verdict。退出码 0/1。套件内 `test/blind-test-harness.test.js` 跑 stub+nogates 两模式守回归。

## 2. 本地实跑结果（2026-12-22，main@47f81ec 工作树，未碰生产）

| 模式 | verdict | 步数 | 总步时 | 干预 | cleanup |
|---|---|---|---|---|---|
| stub | `journey-complete` | 19/19 pass | 870ms | 无 | unpublish 200、站点 404、logout 200、临时目录已删 |
| nogates | `blocked-by-gates-as-designed` | 11/11 pass | 383ms | 无 | 同上 |

关键步时（stub）：register 99ms、generate→ready 216ms（stub 模型）、publish 18ms、后台 regenerate→republish 230ms。注意：这是本地 stub 的机器时间，**不是陌生人完成时间**——真人耗时主要在备料、理解界面、确认预览，harness 不测。

nogates 门禁状态实测：`visualReview: not_configured`、`modelCopy: not_configured`、`deliveryReview: passed`；publish 409 带「发布门禁未满足」原因，站点保持 404。fail-closed 行为与 PRD §2.1 人工门禁/失败不污染稳定态一致。

### Harness 开发中实测到的真实行为（非缺陷记录，是证据）

1. **重复文案守卫真的会拦**：stub 把同一证据回显进 heroLede+aboutIntro 时，generate 两次被拒（near-duplicate / identical long paragraphs），recovery 指引给出结构化原因与改法（round1 repetition-failure + round2 console-recovery 的产物）。真实模型若写出跨页重复文案，陌生人会看到这条指引——指引文案是否看得懂，属真人盲测观察项。
2. **数字证据校验真的会拦**：标记含数字且被 slot 截断成无源数字时，文案被拒（`number "392" is not present in cited evidence`）。证据红线在生成链上是硬的。
3. 上述两条说明 stub 证据等级下，**校验层是真实代码**，只有模型与视觉判断是 stub。

### burn8 四探针实跑（2026-12-23，基线 main@0466d1f，本地 stub/nogates，未碰生产）

| 模式 | verdict | 步数 | 总步时 | 干预 | cleanup |
|---|---|---|---|---|---|
| stub | `journey-complete` | 28/28 pass | 1541ms | 无 | unpublish 200、站点 404、logout 200、临时目录已删 |
| nogates | `blocked-by-gates-as-designed` | 18/18 pass | 866ms | 无 | 同上；honeypot/多值记 `notApplicable`（无已发布站点，不算通过） |

探针先于修复实跑，暴露三个真实缺陷（修复后两模式全绿，`test/blind-test-harness.test.js` 断言四探针按模式 pass/notApplicable；四探针为必过步（required），失败即 verdict 失败，不藏在绿 verdict 后）：

1. **材料不足指引可行动**：pass（无需修复）。新鲜项目 required gaps 为 company_intro/contact/products（公司名注册预填），每条映射到 checklist missing 项且 hint 含具体动作（如「在下方『产品与服务』逐项添加」；gap code `products` 与 checklist code `product_list` 命名空间不同，探针显式映射），recovery `fill_required_materials` 覆盖全部 required gaps。只证明 API 指引结构可行动，真人是否看得懂仍属盲测观察项。
2. **材料变更后旧确认失效**：主路径 pass（改 intro 经 draft 同步置 `invalidated`，publish/re-confirm 均 409 带原因）；**缺陷**：非 draft 字段（`brand.primaryColor`，进 version hash 但不镜像 draft）变更后 review 仍显示 `confirmed`，只靠 publish hash 拦截。修复：materials PUT handler 在 draft 同步后显式 `invalidateConfirmation`（hash 未变时 no-op，不放松门禁）。
3. **honeypot**：**缺陷**：客户站询盘 `/api/sites/:slug/inquiry` 无 honeypot 处理，填 `websiteUrl` 的机器人提交建了 lead（201）。修复：与官网询盘同一契约静默丢弃（JSON 200 / 浏览器 redirect received，不建 lead 不通知）。**剩余缺口**：生成表单（`src/delivery-service.js` inquiryForm）尚未发出隐藏 honeypot 字段，本探针只证明服务端丢弃逻辑，不证明面向访客的表单已启用反机器人陷阱；表单字段待生成侧补齐。
4. **多值询盘字段完整保留**：**缺陷**：console 站询盘 `readBody` 用 `Object.fromEntries` 只保留重复 form key 的最后一个值（`productLine` 两值只剩一值），JSON 数组值被 `str()` 清空；生成 Payload 路由早已 join，console 路径未同步。修复：`readBody` 增加 `multiValueKeys` 选项，仅询盘 `productLine` 重复 key 按 `", "` 顺序 join，扁平 JSON 字符串数组同义 join；其他字段/endpoint 语义不变。

astra max 设计评审（动手前）与 diff 评审（提交前）均已采纳：required gap 集合锁定、409 断言原因、honeypot 正向控制、仅 productLine 多值 join、nogates 不适用标注、探针名收窄至实际覆盖。证据等级不变：以上仍是 `STUB_GATES` / `NO_GATES_FAIL_CLOSED`，stub 不等于真人盲测，human 盲测仍未做；价格待定（S0 只能观察困惑）、GEO demo 标注不变。

### 生产真实门禁实跑（2026-12-23，external 对 https://atcode.asia，部署 sha-4dca5fd，集成负责人执行）

证据等级 `EXTERNAL_REAL_GATES`，verdict **failed**（11 pass / 7 fail / 1 probe-fail，19 步为四探针合入前的 harness 版本）。如实记录，不因本地 stub 全绿而升级结论：

- **generate 50.7s 后失败**：`visualReview=failed`，`modelCopy/deliveryReview=passed`，其余 checks 全 pass。失败原因原样为 JSON `[[{"page":"about","labelKey":"companyDetailsPending","fieldPath":"materials.history"}],[{"page":"factory-quality","labelKey":"factoryPending","fieldPath":"materials.factory"}]]`——材料通过 completeness（requiredComplete），但缺 history/factory 使关于/工厂页 Pending 占位被真实视觉门拦截，且失败指引对客户不可读（原始 JSON）。连锁：confirm/publish/公开站/询盘/admin regenerate（61.9s 同样失败）全断。**这是当前陌生人旅程在生产真实门禁下的头号阻塞**：按 completeness 指引备齐「必填」材料仍生成失败。
- **console page 步 HTTP 301**：`/console` 无尾斜杠被 nginx 重定向，harness 不跟随。已修：harness 用 `/console/`。
- **cleanup residual-account**：当时 harness 未用已部署的账号删除 API。已修：cleanup 用 `POST /api/account/delete`（显式 skipExport）删新鲜组织+跨租户组织，失败记干预；本地两模式实测 200，生产复跑待验证。
- 本轮已做的产品侧最小修复（`console/server.mjs`，不放松门禁）：completeness 新增 `company_history`/`factory_quality` **推荐**缺口 + checklist 可行动 hint（生成前即可见，不再只靠失败 job 学习）；视觉门失败 note 把 pending JSON 翻译成人话行动指引。harness 新增必过探针「pending-placeholder materials surfaced in guidance」覆盖此场景（修复前实测 fail、修复后两模式 pass）。
- **仍待集成负责人决策（口径一致性，本分支不擅自定）**：history/factory 到底是「可选、Pending 诚实呈现即可发布」还是「生成前必填」？现状是 completeness 不要求、视觉门却拦截，两头不一致。应改文件视决策而定：若必填——`console/server.mjs` completeness 改 required + console UI 材料表单入口核实；若可选——视觉评审服务/rubric（`src/visual-review.js` 口径与评审服务 message）不得仅因诚实 Pending 判 fail。决策前，生产陌生人旅程仍可能在此步失败，dashboard 分母不变。

## 3. 真人盲测协议（建议，待运营者批准后执行）

- 对象：1 名从未见过产品的人（非同事客户、非 KGU 客户），自带一家真实小企业的材料（或运营者给的脱敏材料包），全程录屏+计时，运营者只观察不提示；卡住超过 5 分钟记一次干预并注明卡点原文。
- 任务卡（只给目标不给步骤）：① 注册并建站到预览；② 确认并发布，打开公开站；③ 用另一台设备提交询盘并在后台找到它；④ 在站点后台改一处内容并重新发布；⑤ 说出价格/开通状态是什么意思（测 S0 语义理解）。
- 记录：每步开始/结束时间、干预次数与原因、失败原文截图、主观评分（1–5）与一句原话。结果回填本文件并同步 dashboard 证据包。
- 清理：盲测后 unpublish + 账号删除 API 注销（harness cleanup 已自动化，见 §2 生产实跑小节）。

## 4. 真人进场前 P0 缺口（harness 不能证明的）

| # | 缺口 | 为什么阻塞盲测 | 谁能关 |
|---|---|---|---|
| P0-1 | 生产门禁配置外部不可验证（burn5 C 实测 2026-12-22：只读探针 `scripts/prod-readiness-probe.mjs` 对生产 14 pass/0 fail/10 unverifiable——线上 `/healthz` 无 gates，模型/视觉/rubric/通知/GEO presence 均观察不到；代码侧已补 healthz gates 布尔值+rubric 透传，见 `docs/PROD-READINESS.md`，未部署） | 若生产门禁 not_configured，陌生人 publish 必被拦，盲测测的是配置不是产品 | 合并+部署本分支后重跑 `npm run probe:prod`，gates 十项变 pass/fail 实测才算关 |
| P0-2 | 询盘通知通道已实现（burn4 A 接口 + burn6 C SMTP transport，2026-12-22）：notification outbox（`src/notification-outbox.js`）入队/重试退避/幂等/诚实 not_configured；`NOTIFY_WEBHOOK_URL`（或旧 `MAIL_WEBHOOK_URL`）优先投递，否则 `SMTP_HOST`+`SMTP_FROM`（可选 `SMTP_PORT` 默认 587/465、`SMTP_USER`+`SMTP_PASS`、`SMTP_SECURE=true` 隐式 TLS，默认强制 STARTTLS，明文仅 `SMTP_ALLOW_PLAINTEXT=1` 显式放行且不推荐）经 `src/smtp-transport.js` 真投递，凭据只走 env、不落盘不进日志，失败以 typed code（如 `smtp_auth_failed`）进 outbox 重试；本地 fake SMTP server 测试覆盖 STARTTLS/隐式 TLS/AUTH PLAIN+LOGIN/拒明文。生产尚未配置任何通道凭据，未实测真实邮箱投递 | 通道未配置时客户仍无邮件通知，只有控制台通知 + outbox 排队记录；闭环体验仍断在运营者选通道并配置这一步 | 运营者选通道并在服务器 env 配置（SMTP 凭据待用户提供，不经 chat），配置后实测一封真实邮件再关 |
| P0-3 | 账号/组织删除 API 已建（burn4 A，2026-12-22）：`GET /api/account/export`（导出优先）→ `POST /api/account/delete`（密码+DELETE 确认；owner 删整组织含文件/slug 墓碑/无 PII 审计，member 仅删自己）；web console 发布页有注销入口。已部署生产（2026-12-23 external 实跑确认删除 API 在线）；harness cleanup 已改用它删新鲜组织+跨租户组织，本地 stub/nogates 实测 accountDeleted/strangerDeleted 200 | external 盲测可自助 cleanup，不再残留（删除失败记 residual-account 干预） | 已关（生产复跑验证待下一次 external） |
| P0-4 | 定价待定 + 注册订单 `activationGate: pending_confirmation`、价格「待定/开通后确认」 | 陌生人无法理解付费/开通语义，S0 无法盲测通过，只能观察困惑点 | 运营者定价决策（已明确后置） |
| P0-5 | UI 旅程未被 API harness 覆盖（console SPA、移动端、预设风格选择、材料上传格式） | API 通 ≠ 界面通；历史教训是界面层反复出问题 | 真人盲测本身 + 移动端截图评审 |
| P0-6 | GEO 真实同步待独角兽 key/workspace/档位（现 demo 标注） | S6 只能测 demo 标注是否诚实，不能测真实监测 | 运营者提供凭据（不经 chat） |

P1：材料格式（PDF/DOCX 摄取不在 V0 验收内，PRJ-002）、产品上限 12/图片 20 的陌生人感知、共享 Payload 未部署（后台为共享多租户实现，与 PRD O-12 Payload 形态有差，见 traceability delta）。

## 5. 就绪判定

- **受控盲测（运营者在场、邀请制）**：可开始，前提 P0-1 先核实生产门禁。
- **公开自助（陌生人无干预）**：未就绪。P0-2/P0-4 是产品决策未闭环，不是工程问题；无真实陌生客户完成记录前，dashboard 分母不变。

## 6. Astra 设计评审采纳项（gpt-6.3-astra max，2026-12-22）

- **API harness ≠ 陌生人可用性测试**：脚本代操作只能证明 API/状态机；真人盲测必须用参与者实际面对的入口，harness 只负责建环境、采集服务端事件、清理。
- 干预分级：H0 无干预 / H1 产品内自助指引 / H2 harness 自动重试 / H3 测试人员提示 / H4 管理员操作或代操作。H3/H4 记为受助，不得合并为「流程完成」。
- 失败双字段：`failure_class`（产品阻塞/环境/外部依赖/预期拒绝）与 `user_blocked` 分开记录；fail-closed 拒绝是正确行为，但配置阻塞仍是上线准备阻塞。
- 报告 manifest 须含 target SHA、环境标记、stub 标记、门禁 provider/provenance；harness 报告已含 manifest（targetSha/node/stub/environment）。
- 负向探针补充候选：材料变更后旧确认失效、honeypot、多值询盘字段完整保留、材料不足时指引可行动性——本轮 harness 已含未确认发布/consent/跨租户/agent 不直达/门禁未配置五探针，其余列入下一轮。**（2026-12-23 burn8 已实现四候选探针，实跑结果与暴露缺陷见 §2 burn8 小节；honeypot 生成表单字段为剩余缺口。）**
