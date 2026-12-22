# Dashboard 再评估证据包（2026-12-22，burn round 3 worker D）

> 用途：为下一次 gpt-6.3-astra max 独立评分准备可核验证据。**本文件不给新分数、不建议涨分**；上轮分数（2026-12-20，astra max）：总体 55%（分母=公开可售 + 全自动 + 陌生人验证），S0–S8 = 65/87/86/76/73/65/12/18/15。评分者应只依据下列证据与封顶规则调整，证据缺失处维持或下调，不得以「代码已写」代替「已验证」。

## 证据分级与封顶规则（建议评分者采用）

| 等级 | 定义 | 封顶含义 |
|---|---|---|
| E0 自述 | 文档/提交信息声称 | 不单独支撑任何涨分 |
| E1 单元/集成测试 | 仓库测试通过（stub 外部依赖） | 支撑「接线正确」，不支撑质量/体验分 |
| E2 本地全链实跑 | harness stub 模式全旅程（真实校验层，stub 模型/视觉） | S1–S5 旅程完整性可计，模型/视觉质量不计 |
| E3 生产实跑 | 生产环境真实门禁全链（运营者账号） | 支撑「可运行」，不支撑陌生人可用性 |
| E4 陌生人完成 | 真实陌生人无干预完成并记录 | 唯一能解除「陌生人验证」分母封顶的证据 |
| demo 标注 | 功能以 demo/待配置状态呈现 | 该段分数封顶于「诚实标注」水平，真实数据接入前不涨 |
| 定价待定 | S0/S8 无价格与支付 | S0/S8 封顶于「流程存在」水平 |

当前最高证据等级：S1–S5 = E2（本轮 harness）+ 历史 E3（12-20 生产 publish 报告，未在本轮复核）；S6 = demo；S7 = E1（编排测试，数据为 demo/夹具）；S8 = E1；全段 E4 = 无。

## 逐段证据清单

### S0（上轮 65）
- 证据：register/org/order/entitlement/SKU 代码与测试（console-sku-geo-checklist、s678-surfaces）；harness 实测 register 返回价格「待定/开通后确认」、`activationGate: pending_confirmation`。
- 缺失：定价、支付、开通语义陌生人理解度。封顶：定价待定。

### S1（87）
- 证据：materials/assets/completeness、factory/history 摄取（9a47d47、47f81ec）；harness 缺口显式+材料提交实测。
- 缺失：PDF/DOCX 摄取、真实客户材料样本（格式混乱/缺图/矛盾材料）。

### S2（86）
- 证据：delivery pipeline 规划、组件库绑定、预设画廊、内页系统通用化（9a47d47、inner-composer 测试）。
- 缺失：规划质量的人评样本；组件库盘点数过期（C-5 仍是 12-07 计数）。

### S3（76）
- 证据：三门禁（visual/delivery/modelCopy）、重复守卫与结构化 recovery（round1+2，harness 实测真实拦截）、视觉 rubric v2/帧差/校准 harness、qa-motion producer。
- 缺失：真实模型文案质量样本、真实视觉评审通过率、visual-review 镜像更新状态、生成耗时（真实模型）分布。

### S4（73）
- 证据：confirm 绑定、publish fail-closed、子域/路径双形态、rollback、module events；harness stub 全链 publish+公开站五页。
- 缺失：生产门禁当前配置复核（本轮未查生产）、O-5 客户服务器一键部署首跑、feat/main generator merge。

### S5（65）
- 证据：站点后台 draft/agent 提案/审计、health、成本/token 归集（9ce877d）、商业指标捕获；harness 后台编辑→重发布实测、agent 提案不直达线上探针。
- 缺失：询盘通知通道、异地备份目的地、共享 Payload 形态、Lanfeng 前台读新 collections、12/20 上限的真实客户影响。

### S6（12）
- 证据：GEO console、缺失语义、自有域名、冻结报告、文章草稿、demo 标注诚实（96244cb、console-geo 测试）。
- 缺失：独角兽真实同步（key/workspace/档位）——**demo 封顶，真实数据前不应涨分**；代发后置为用户决定，不计缺口但计能力边界。

### S7（18）
- 证据：项目月报+组织月报编排、冻结/幂等、北京时间、截断与 as-of 诚实标注（round2 org-report-cost 测试）。
- 缺失：真实 GEO/托管数据进月报、月报交付通道、客户阅读反馈。数据面 demo 封顶同 S6。

### S8（15）
- 证据：续约队列/确认/拒绝/提醒/权益同步、过期边界与 cohort 规则（96244cb、b297f4f、s678-surfaces 测试）。
- 缺失：定价、支付、提醒触达通道、真实续约样本。封顶：定价待定。

## 本轮新增证据（可直接核验）

- `scripts/blind-test-harness.mjs` + `test/blind-test-harness.test.js`（2/2 通过，2026-12-22 本地）。
- harness stub 实跑：19/19 pass、870ms、零干预、cleanup 完整；nogates：11/11、publish fail-closed。细节见 `docs/BLIND-TEST-READINESS.md` §2。
- `docs/TRACEABILITY-DELTA-2026-12-22.md`：S0–S8 delta 与 PRD 标签过期清单。
- 聚焦子集实跑（2026-12-22 本地工作树）：blind-harness + repetition-recovery + inner-composer + org-report-cost + console-recovery-ui + qa-motion 共 49 测试，48 pass；唯一失败 qa-motion 为工作树未装依赖（`playwright-core` module not found），非断言失败——评分时按「未验证」处理，不得按通过计。

## 评分者注意事项

1. rounds1–2 的主要增量在 S3（重复/视觉/recovery）、S6–S8（编排与规则层）、S5（成本归集）；这些多为 E1/E2 证据，**不自动等于段分上涨**——上轮分数已部分计入 12-20 前状态，增量需与上轮证据面比对后判定。
2. 官网/hero/Next 迁移的大量提交（77 提交中占比高）不计入 S0–S8 产品分，除非评分分母包含官网获客面（上轮分母未包含）。
3. 任何段分上调应注明新证据等级；E4 缺失时总体分母封顶逻辑不变。

## Astra 建议的数值化封顶（gpt-6.3-astra max，2026-12-22，供评分者采用）

- 仅代码无测试/运行证据：对应 criterion ≤40/100；有测试无目标 SHA 运行日志：≤60/100。
- 本地 stub E2E：流程编排类 ≤70/100；真实视觉/模型质量类 ≤25/100。
- 真实外部 provider 有 provenance、无陌生人证据：外部集成类 ≤80/100。
- demo-only/缺凭据的真实集成主张 ≤25/100；邮件未接时「实际送达」=0/100（编排逻辑另计）。
- 无陌生人证据总封顶：至少 5 名无关目标 SMB 操作者、≥4 名无 H3/H4 救援完成核心旅程前，readiness 总分 ≤60/100（建议值）。
- 同一 stub run/截图不得重复计作多用户、多 provider、多行业样本。
- 注：astra 本轮对 S0–S5 的分组为推测映射；本包 S 段定义以 PRD v2.0 §2 为准（S0 下单…S8 续约），评分时按 PRD 映射，不按 astra 推测表。
