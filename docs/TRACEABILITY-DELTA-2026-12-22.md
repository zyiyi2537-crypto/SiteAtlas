# PRD Traceability Delta（2026-12-18 基线 → 2026-12-22，main@47f81ec）

> 范围：burn round1（generator-sync / repetition-failure / visual-review / prd-s678）+ round2（console-recovery / org-report-cost / inner-composer / qa-motion）合并后的产品面追溯刷新。基线取 2026-12-18 末 main（b862339）；此后 77 个提交、231 文件、+71,332/−1,680 行（含 Next 迁移与官网，不全是产品功能）。
>
> 两层台账边界（不变）：`docs/TRACEABILITY.md` = 交付核心 41 条（PRD Draft 1.4 §12，2026-12-06 台账 41/41 verified），本 delta **不改动**该台账结论；本文件追溯 PRD v2.0 的 S0–S8 产品面与模块需求标签。PRD v2.0 正文状态标签多停留在 2026-12-07，与代码现状的偏差在下表逐段标明——**标签过期 ≠ 功能缺失，也 ≠ 已验收**。

## S0–S8 逐段 delta

| 段 | PRD v2.0 标签（12-07） | 12-18 基线 | rounds1–2 后证据（12-22） | 诚实状态 | 仍缺 |
|---|---|---|---|---|---|
| S0 下单/签约 | 待建 | console 注册/组织/订单/权益已在（价格待定） | SKU 目录与选择、订单 activationGate、权益同步（s678 续约侧）；harness 实测 register 返回价格「待定/开通后确认」、`pending_confirmation` | 部分实现（无支付是用户决定） | 定价、支付、开通门语义对陌生人可理解性 |
| S1 资料与证据 | 已实现（交付侧）/待整合（检索侧） | materials/assets/completeness 在线 | factory/history 资料摄取（round2 inner-composer，47f81ec 测试守）；completeness 缺口显式（harness 实测） | 已实现（console 形态） | PDF/DOCX 摄取不在 V0 验收；检索侧仍为词法 TF-IDF 形态，与 R-7 混合检索标签有差 |
| S2 内容规划 | 已实现/待整合 | delivery pipeline 规划+组件绑定 | 内页系统通用化 pagehead/anchorbar/fact/ledger/disclosure（9a47d47）；预设风格画廊（12-21） | 已实现 | 规划质量无陌生人样本 |
| S3 构建交付 | 已实现（41/41） | generate+三门禁+preview/confirm | 重复降低+结构化失败指引（round1）、console recovery 渲染+重复警告（round2 7f2485a）、视觉 rubric v2+移动全页+hero 帧差门禁（9300b49）、hero 动效 producer+视觉校准 harness（0a50397）；harness 实测重复/数字守卫真实拦截 | 已实现（stub 证据等级下全链通） | 真实模型/视觉质量样本；visual-review 镜像更新待办 |
| S4 上线 | 待建（目标态）；人工流程 | 子域发布+wildcard 证书（12-19） | publish fail-closed 门禁、confirm 绑定版本、rollback 原子交换（既有测试+harness 实测）；module events ready/assets（D-I2/D-I3 有实现） | 已实现（共享托管形态，非客户服务器一键部署） | O-5 真实服务器首跑证明；feat/main generator merge |
| S5 托管/代运维 | 待建（目标态） | 站点后台+agent 提案、health | 商业指标成本/人工捕获、生成 token 成本归集（9ce877d）；后台 draft/agent/审计闭环 harness 实测 | 部分实现 | 异地备份目的地、邮件通道、产品 12/图片 20 上限、共享 Payload 未部署（O-12 形态差） |
| S6 GEO 监测与写稿 | 监测待整合；写稿待建 | GEO console demo 标注、SEO 审计 | 缺失语义归一、自有域名、冻结报告（96244cb）；G-18 草稿（既有）；awaiting-sync 缺口标注 | 部分实现（demo 封顶） | 独角兽真实同步（key/workspace/档位）；代发后置（G-17，用户决定） |
| S7 月报 | 报告引擎待整合；编排待建 | 项目级月报+冻结 | 组织月报编排（round2，含幂等重放先于校验 c85bce1）、北京时间+冻结、截断标记、health as-of 诚实 | 已实现（编排层） | 真实 GEO 数据进月报（依赖 S6 真实同步）；月报交付通道（邮件） |
| S8 年费续约 | 待建 | 续约队列雏形 | 取消/拒绝/提醒+权益同步、精确过期边界、cohort 优先级、续约条款证据（96244cb/b297f4f）；admin renewals 队列 | 部分实现 | 支付/定价；提醒触达通道 |

## 模块需求标签过期清单（PRD 正文应回写，本轮只登记不改正文）

- §2 流程表 S4/S5「待建（目标态）」已过期：共享托管形态已上线运行，但与目标态（客户服务器一键部署）不是一回事，回写时必须区分形态，不得直接标「已实现」掩盖 O-5 首跑未做。
- §2 S6「写稿：待建」过期（G-18 已实现夹具级）；S7「月报编排待建」过期（G-16 编排已落地）；S8「待建」过期（部分实现）。
- §6 G-16「月报编排[待建]」过期；G-3/G-4/G-6–G-15 大量「待整合（源仓库已实现）」与 console GEO 实现的关系需逐条核对后回写——console 是自研轻量形态，不是 geo-monitor 整合形态，**不得把源仓库标签平移到 console 实现上**。
- §7 O-12「每站 Payload CMS 后台」与现行共享多租户后台形态有差：功能面（draft/agent 提案/审计/确认发布）已对齐，部署形态未对齐。Lanfeng 前台未读新 collections 仍是已知缺口。
- §4.4 C-5 组件库计数（34 条，12-07）已过期（预设/组件多次扩充），回写需重新盘点，本轮未盘。

## 测试证据面（12-22 盘点）

- `test/` 54 个测试文件、约 458 个 `test(` 声明（grep 计数，含子测试差异，仅作规模参考）。
- 12-18 后新增/改动测试文件 25 个，含 repetition-recovery、visual-rubric、frame-diff、qa-motion、visual-calibration、inner-composer、org-report-cost、console-recovery-ui、s678-surfaces、generator-sync。
- 本轮新增 `test/blind-test-harness.test.js`（2 测试）+ `scripts/blind-test-harness.mjs`，本地实跑见 `docs/BLIND-TEST-READINESS.md`。
- 未在本轮跑全量套件（worker 范围外）；全量绿/红状态以 CI 与合并记录为准，本文件不宣称全量通过。

## 不变项（防涨分）

- 无真实陌生客户完成记录；公开定价待定；GEO demo 标注；无在线支付；KGU 客户不触碰。
- 41 条台账 verified 是交付核心内部验证，不等于产品可公开售卖——分母定义见 dashboard 证据包。
