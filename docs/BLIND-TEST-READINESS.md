# 陌生人盲测就绪度（2026-12-22，burn round 3 worker D）

> 结论先行：**API 旅程已可无人干预跑通（本地 stub 门禁证据等级），真实陌生人盲测仍差外部条件**——真实模型/视觉门禁在生产环境的配置状态、询盘通知通道、账号清理路径、定价/开通门语义，均不是 harness 能证明的。本文件区分「harness 已证明」「harness 不能证明」「真人进场前 P0」。

## 1. Harness

`scripts/blind-test-harness.mjs`（零依赖，Node 24）：fresh account 全旅程 over console HTTP API，逐步计时，干预日志，cleanup（unpublish → 站点 404 → logout；本地模式删临时数据目录）。

旅程：healthz/console → register → create project → completeness 缺口显式 → 上传产品图 → materials → generate（job 轮询，记录 visualReview/deliveryReview/modelCopy 三门禁状态与全部 checks）→ 鉴权 preview 五页 → [探针] 未确认 publish 拒绝 → confirm → publish → 公开站五页+材料标记 → [探针] 无 consent 询盘拒绝 → 公开询盘 → leads → [探针] 跨租户 404 → 站点后台 draft 编辑不触线上 → [探针] agent 提案 pending 不直达线上 → 后台 regenerate→confirm→republish → health/audit。

三种模式与证据等级（报告内 `evidenceGrade` 字段强制标注，禁止混用）：

| 模式 | 门禁 | 证据等级 | 证明什么 | 不证明什么 |
|---|---|---|---|---|
| `--mode stub`（默认） | 本地 stub 模型（证据回显）+ stub 视觉（恒 pass） | `STUB_GATES` | 旅程接线、门禁强制、租户隔离、询盘/后台/重发布闭环 | 真实模型文案质量、真实视觉评审判断 |
| `--mode nogates` | 无模型/视觉配置 | `NO_GATES_FAIL_CLOSED` | publish fail-closed 且给出明确门禁原因、站点保持离线 | — |
| `--mode external --base URL` | 目标环境真实门禁 | `EXTERNAL_REAL_GATES` | 该环境真实旅程 | 生产域名默认拒绝（`*.atcode.asia` 需 `BLIND_ALLOW_PROD=1` 显式放行）；无账号删除 API，cleanup 后账号残留并记为干预 |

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

## 3. 真人盲测协议（建议，待运营者批准后执行）

- 对象：1 名从未见过产品的人（非同事客户、非 KGU 客户），自带一家真实小企业的材料（或运营者给的脱敏材料包），全程录屏+计时，运营者只观察不提示；卡住超过 5 分钟记一次干预并注明卡点原文。
- 任务卡（只给目标不给步骤）：① 注册并建站到预览；② 确认并发布，打开公开站；③ 用另一台设备提交询盘并在后台找到它；④ 在站点后台改一处内容并重新发布；⑤ 说出价格/开通状态是什么意思（测 S0 语义理解）。
- 记录：每步开始/结束时间、干预次数与原因、失败原文截图、主观评分（1–5）与一句原话。结果回填本文件并同步 dashboard 证据包。
- 清理：盲测后 unpublish；账号残留问题见 P0-3。

## 4. 真人进场前 P0 缺口（harness 不能证明的）

| # | 缺口 | 为什么阻塞盲测 | 谁能关 |
|---|---|---|---|
| P0-1 | 生产门禁配置外部不可验证（burn5 C 实测 2026-12-22：只读探针 `scripts/prod-readiness-probe.mjs` 对生产 14 pass/0 fail/10 unverifiable——线上 `/healthz` 无 gates，模型/视觉/rubric/通知/GEO presence 均观察不到；代码侧已补 healthz gates 布尔值+rubric 透传，见 `docs/PROD-READINESS.md`，未部署） | 若生产门禁 not_configured，陌生人 publish 必被拦，盲测测的是配置不是产品 | 合并+部署本分支后重跑 `npm run probe:prod`，gates 十项变 pass/fail 实测才算关 |
| P0-2 | 询盘通知通道已实现（burn4 A 接口 + burn6 C SMTP transport，2026-12-22）：notification outbox（`src/notification-outbox.js`）入队/重试退避/幂等/诚实 not_configured；`NOTIFY_WEBHOOK_URL`（或旧 `MAIL_WEBHOOK_URL`）优先投递，否则 `SMTP_HOST`+`SMTP_FROM`（可选 `SMTP_PORT` 默认 587/465、`SMTP_USER`+`SMTP_PASS`、`SMTP_SECURE=true` 隐式 TLS，默认强制 STARTTLS，明文仅 `SMTP_ALLOW_PLAINTEXT=1` 显式放行且不推荐）经 `src/smtp-transport.js` 真投递，凭据只走 env、不落盘不进日志，失败以 typed code（如 `smtp_auth_failed`）进 outbox 重试；本地 fake SMTP server 测试覆盖 STARTTLS/隐式 TLS/AUTH PLAIN+LOGIN/拒明文。生产尚未配置任何通道凭据，未实测真实邮箱投递 | 通道未配置时客户仍无邮件通知，只有控制台通知 + outbox 排队记录；闭环体验仍断在运营者选通道并配置这一步 | 运营者选通道并在服务器 env 配置（SMTP 凭据待用户提供，不经 chat），配置后实测一封真实邮件再关 |
| P0-3 | 账号/组织删除 API 已建（burn4 A，2026-12-22）：`GET /api/account/export`（导出优先）→ `POST /api/account/delete`（密码+DELETE 确认；owner 删整组织含文件/slug 墓碑/无 PII 审计，member 仅删自己）；web console 发布页有注销入口。未部署生产前盲测 cleanup 仍需等合并部署 | 合并部署后 external 盲测可自助 cleanup，不再残留 | 合并+部署（本轮不 merge/deploy） |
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
- 负向探针补充候选：材料变更后旧确认失效、honeypot、多值询盘字段完整保留、材料不足时指引可行动性——本轮 harness 已含未确认发布/consent/跨租户/agent 不直达/门禁未配置五探针，其余列入下一轮。
