# burn9 材料中心补 history/factory 输入（2026-12-23）

分支 `burn9/materials-ui`，基线 main `49e29f5`。未 push/merge/deploy。

## 缺陷证据

- 2026-12-23 生产 external 盲测两轮：生成时 `materials.history/factory`
  缺失 → about / factory-quality 页 pending 占位 → visualReview failed，
  publish 无法完成。
- API 侧 `sanitizeMaterials`（console/server.mjs ~1751）已白名单
  `history{intro,founded,milestones[],team[]}` 与
  `factory{intro,location,processes[],equipment[],qualityChecks[],certifications[]}`，
  completeness/checklist/recovery 已提示补这两项。
- 但旧 console `console/public/app.js` 材料中心表单没有 history/factory
  任何字段——客户按指引无处可填；且 `saveMaterials` 的 payload 不带这两组，
  保存一次材料就会把两组在服务端清空（sanitize 默认空），pending 永远消不掉。
- Next 版 `web/components/console/materials.tsx` 已有对应表单（burn round3），
  本次补的是旧 console，并沿用其诚实文案口径。

## 改动

### console/public/app.js

材料中心新增两个区块（与现有 `details.card.mat-section` + `form-grid`
风格一致，移动端 form-grid 单列、`minmax(0,1fr)` 不溢出，回填全部 `esc()`）：

- 「公司历程」`data-mat-section="history"`：创立时间（input）、历程简介
  （textarea）、里程碑（每行「年份 事项」，上限 20）、团队（每行「姓名 岗位」，
  上限 20）。
- 「工厂与品质」`data-mat-section="factory"`：所在地（input）、简介
  （textarea）、生产工艺/服务流程（12）、设备（12）、质量检测/质检方式（12）、
  资质认证（8），均每行一条。

行格式（helpers 在 `burn9-materials-helpers` 标记间，纯函数可测）：

- 可选 ` — 说明` 后缀承载 description，对象数组回填/保存往返不丢数据。
- 团队行尾 `（不公开）` = `visibility:"internal"`，回填保留标记，
  不会静默变公开；文案明示填写即视为同意公开，未同意加标记。
- 回填时折叠描述中的换行：原始换行会把一条 internal 成员拆成
  一条公开 + 一条内部（astra diff 评审高严重度，已修并加测试）。
- 里程碑年份只认四位年份/年月/区间（`2018 年`、`2019-2021`），
  「5S 管理上线」类数字开头标题不误判；无年份行按纯事项保存。
- 已知行格式局限：名称本身含 ` — `、姓名含空格（如英文名）会按约定拆分；
  这是单行文本格式的固有歧义，字段提示已给出格式。

诚实文案：只填真实经历、平台不会替您编造；无自有工厂的服务型企业
明确引导填服务流程/交付方式/质检方法、所在地填实际办公地点，
不要编造工厂；认证只填已实际取得、勿填证书编号、平台不核验；
留空会显示待补充且生成可能无法通过检查（不放松视觉门）。

`saveMaterials` payload 新增 `history`/`factory` 两组，保存不再清空。

### scripts/blind-test-harness.mjs

- 材料包补真实感 history/factory（虚构盲测标注不变：盲测示例、
  example.com、盲测路；`certifications: []` 不编造资质）。
- submit materials 后断言 completeness 不再报
  `company_history`/`factory_quality`。
- pending 指引探针保留，改为显式剥离两组构造部分材料
  （delete history/factory → 断言 gap/checklist/recovery 提示 →
  部分填充 → 恢复完整包）。
- preview 步骤新增断言：about 含创立年份且无「公司历史与团队资料待补充」，
  factory-quality 含工艺且无「工厂与质量资料待补充」
  （注：页面 CSS 常驻 pending 选择器，故断言具体文案而非 Pending 字样）。

### test/console-materials-history-factory-ui.test.js（新增）

字段存在性/保存读取/esc 回填、诚实文案、行格式往返（含 internal
标记、多行描述折叠、数字标题、上限、空白不编造）、真实执行
`saveMaterials`（vm 抽取 + FormData/api 桩）断言 payload 组装、
HTTP 往返保存后 pending gap 清除且 internal 可见性保留。
internal 成员不进公开渲染由既有
`test/console-factory-history-form.test.js` 覆盖。

## 测试（本地实跑）

- `node --test test/console-materials-history-factory-ui.test.js`：5/5。
- 相关：`console-factory-history-form` + `blind-test-harness` 测试全绿
  （三文件合计 11/11）。
- `node scripts/blind-test-harness.mjs --mode stub`：28/28 PASS，
  verdict journey-complete（stub 视觉门，非真实 visualReview）。

## astra 评审与 token

gpt-6.3-astra max streaming diff-review 1 次（首次调用被服务重启打断、
无 ledger 落盘，是否计费未知；重试成功）。评审提出：多行描述拆分
internal 成员（高，已修）、行格式歧义（中，年份误判已修，其余为
格式固有局限并记录）、测试未真跑 saveMaterials（已补）、internal
公开预览覆盖（既有测试覆盖）。转义/移动端/视觉门/价格/GEO 未发现问题。
用量见 `docs/burn9-materials-token-ledger.json`：
prompt 10236 / completion 25992（reasoning 24096）/ total 36228。

## 未验证

- 生产 external 复跑待集成部署后（本分支未 push/merge/deploy）；
  真实 visualReview 是否因 pending 消除而通过，需部署后 external 旅程验证。
- 真人盲测未做；旧 console 表单未做真机/浏览器目视（仅源码与逻辑测试）。
- 价格待定、GEO demo 标注、视觉门均未触碰。
