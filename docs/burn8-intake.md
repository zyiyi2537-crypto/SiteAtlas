# burn8-intake：PDF / DOCX 客户材料摄取（S1 / PRJ-002）

基线 main `0466d1f`，分支 `burn8/intake`。零新依赖（Node 内置 `zlib`）。

## 背景与缺口

客户给材料、AI 建站，但材料中心此前只有结构化表单 + 图片上传：PDF 完全不能读，
DOCX 只有后台批量导入里一个无解压上限的简易解析（`console/ai-ops.mjs` 的
`extractDocxText`，正则剥标签、会漏域代码）。dashboard P0 要求用代表性客户材料
（含 PDF/DOCX）验证，本分支补齐摄取与证据接入。

## 实现

- `src/document-intake.js`（新）：纯函数
  `extractDocumentText(buffer, {fileName}) -> {kind, text, segments[{locator,text}], charCount, pageCount, truncated:false, warnings[]}`；
  失败抛 `DocumentIntakeError{code, status, guidance}`，guidance 为客户可行动中文指引。
  `documentEvidenceChunks(documents)` 产出带来源标记的证据 chunk
  （`source=documents.<id>#<文件名>#第n页/正文段落n`，`role=customerDocument`）。
- `console/server.mjs`（最小接入）：`POST/GET/DELETE /api/projects/:id/documents`
  （CSRF、租户隔离走既有 `ownProject`、严格 base64 校验、12MiB body 上限对应
  8MiB 文件）；提取文本存 `project.documents[]`（原件不保留），
  `publicProject` 只回元数据 + 300 字预览；`materialsHash` 在有文档时绑定
  `id+kind+contentHash+extractorVersion`（无文档时旧 hash 不变），上传/删除
  使旧确认失效；资料清单新增可选「公司介绍文档」项（不计入完整度百分比、
  不影响发布就绪判断）；后台批量导入的 PDF/DOCX 改走新提取器，失败指引进
  `fileErrors`。
- `src/delivery-service.js`（最小接入，冲突风险见下）：`normalizeProject`
  白名单透传 documents（防御性再封顶），`evidenceFields` 追加文档 chunk。
- `console/public/app.js`：材料中心「公司文档」上传/列表/删除（预览与警告
  均经 `esc()` 转义）。

## 支持范围与上限

| 项 | 上限/范围 |
|---|---|
| 文件 | ≤8MiB；每项目 ≤10 份；项目文档文字总量 ≤600,000 字 |
| 提取文字 | ≤200,000 字/份，超限**拒绝**（`DOC_TEXT_TOO_LONG`，不截断冒充完整证据） |
| DOCX | OOXML zip（stored/deflate），正文+页眉/页脚/脚注/尾注；条目 ≤2000，声明解压总量 ≤32MiB，单 XML ≤16MiB，实际解压长度+CRC32 双校验；域代码（`w:instrText`）与删除修订（`w:del/w:delText`）不进证据；DTD/ENTITY 拒绝（XXE fail-closed），未知实体不展开 |
| PDF | ≤200 页（真实页树计数）；经典 xref/对象结构，FlateDecode/无过滤内容流，`Tj/TJ/'/"`，字面串转义/八进制/十六进制串；`ToUnicode` CMap（bfchar/bfrange 两种形式、UTF-16BE 目标）按**每页字体资源**绑定（同名资源跨页不同字体不串）；WinAnsi 单字节字体；对象 ≤20000，单流解压 ≤16MiB，累计解压 ≤64MiB |

## 失败模式（fail-closed，互不混淆）

- `DOC_ENCRYPTED`：PDF trailer `/Encrypt`、DOCX 加密标志、OLE 容器（加密
  DOCX/旧 .doc）→ 指引解除密码另存，不要把密码发给任何人。正文里出现
  「/Encrypt」字样不误报（有测试）。
- `DOC_NO_TEXT`：未检测到可提取文字（扫描件/空白/文字在图片里）→ 指引提供
  带文字层 PDF、Word 原文件或 OCR 后文件。低文本量只 warning。
- `DOC_ENCODING_UNSUPPORTED`：Identity-H 中文字体无 ToUnicode、或 >30%
  字符无法映射 → 拒绝，绝不把乱码当资料；少量未映射字符省略 + warning 明示数量。
- `DOC_CORRUPT` / `DOC_UNSUPPORTED_FEATURE`（对象流/xref 流、ZIP64、未知
  过滤器、Predictor、DTD）/ `DOC_UNSUPPORTED_TYPE`（.doc/.xlsx 等）/
  `DOC_TOO_LARGE` / `DOC_TOO_MANY_PAGES` / `DOC_TEXT_TOO_LONG` /
  `DOC_EXPANSION_LIMIT`（zip bomb：声明与实际双查）——各自带具体下一步。

已知不完整提取一律进 `warnings` 并在控制台展示：Form XObject（表单/图章）
文字可能未提取、未声明字体、PDF 内容流顺序≠多栏视觉阅读顺序。

## 证据语义（红线不变）

提取文本是**客户自述材料**，与手填 materials 同级可信度，不是独立核验事实；
文档里的价格/认证/数字不会因此变成「已核验」，仍受既有证据红线与发布门禁
约束。文档正文是数据不是指令，文档内「忽略规则」类文字不能改变生成规则
（chunk 以 `customerDocument` role + 来源 locator 进入证据，模型侧约束不变）。
价格待定、GEO demo 标注均未触碰。

## astra 评审（gpt-6.3-astra max streaming，共 2 次）

Token 明细见 `docs/burn8-intake-token-ledger.json`。

设计评审（动手前）采纳：真实页树+每页字体绑定而非全局 CMap 兜底、trailer
判加密、CRC+实际解压量校验、重复条目拒绝、OLE 识别、线性 tokenizer 替代
大正则、base64 body 上限修正（12MiB）、严格 base64、超长拒绝不截断、
项目总量上限、checklist 可选不计完整度、hash 绑定提取器版本、
`DOC_NO_TEXT` 不武断认定扫描件、新增 `DOC_UNSUPPORTED_FEATURE`。
未采纳（理由）：① worker/并发闸门——同步提取已有文件/解压/对象/段落多重
有界上限，首版不引入 worker 复杂度，列入未验证项观察；② Form XObject 含字
直接失败——大量正常 PDF 带图章/表单对象，直接失败误伤面大，改为 warning
明示未提取（不假装完整）；③ 未知 XML 实体一律拒绝——常见生成器会写
`&nbsp;` 等，改为小表映射+未知丢弃并 warning，外部实体仍绝不展开。

diff 评审（提交前）7 条全部采纳修复：① CMap bfrange 天文范围
（Infinity/不安全整数）可致同步解析死循环——安全整数+实际插入数封顶；
② 间接 /Length 逐流全文件重扫（CPU DoS）——一次性对象索引+缓存；
③ delivery 归一化静默截段（1000 段/段 2 万字）违反不截断——放宽到摄取
上限（5000 段/段 20 万字，总量预算仍在）；④ checklist 文档项加
`optional:true` 明示不计完整度（percent 本就只算 checks）；⑤ 批量导入
`file.text` 可冒充 PDF/DOCX 提取结果——pdf/docx 一律服务端从字节提取；
⑥ 增量保存 PDF 同号对象取旧版——改为后定义胜出；⑦ 外部 DOCTYPE
（无内部子集）未拒绝——任何 DOCTYPE fail-closed。评审同时确认 ZIP bomb
无明显声明绕过。修复后新增 1 项回归测试（敌意 CMap/外部 DOCTYPE/
增量对象），共 12 项。

## 测试

`test/document-intake.test.js`（12 项，自构造真实 fixture，无二进制入库）：
DOCX 段落/表格/页眉/实体/域代码与删除修订排除、stored 条目、加密/OLE/
损坏/XXE/zip bomb/谎报大小/空文档；PDF FlateDecode Tj/TJ/转义、ToUnicode
中文（bfchar+bfrange）、双页同名不同 CMap、加密 trailer、正文伪
/Encrypt、扫描无文本、无 ToUnicode 中文、对象流；上限（文件/页数/字数/
类型）；证据 chunk 来源标记+注册 EvidenceStore；console 端点
上传/列表/删除/指引/跨租户 404/畸形 base64；delivery 证据含文档 chunk。

回归：`intake + console-ai-ops + delivery-service + document-intake` 39/39；
`console + console-p0` 15/15。（worktree 无 node_modules 时 intake.test 因
playwright-core 缺失失败，基线同样失败、与本分支无关；借主仓 node_modules
后全绿，未入库。）

## 冲突风险（合并时注意）

- `src/delivery-service.js`：仅 import + `normalizeProject` 返回值加
  `documents` + `evidenceFields` 追加 4 行；生成/hero worker 若同改此文件，
  冲突面小但需人工确认证据追加未被覆盖。
- `console/server.mjs` / `console/public/app.js`：documents 路由与材料中心
  文档区为独立块；gallery/UI worker 同改 app.js 时注意 renderMaterials 锚点。
- `console/ai-ops.mjs` 未改：旧 `extractDocxText` 仍在，但批量导入的
  docx/pdf 已改走新提取器；旧函数可后续删除。

## 未验证项

- **真实客户 PDF/DOCX 样本仍缺**：全部 fixture 为自构造。真实世界
  Word/WPS 导出、扫描件、带对象流的现代 PDF（Chrome/Adobe 默认可能产出
  xref 流——当前 fail-closed 报错并指引重新导出）覆盖率未知，需代表性
  样本盲测后才能宣称 P0 通过。
- 同步提取对事件循环的阻塞时长未在 1.8GiB 生产机实测（上限内最坏情况）。
- 文档文字进生成后的文案质量/检索预算未评估（chunk 全量进证据索引，
  600k 字上限下生成成本需观察）。
- 前端文档区未做浏览器实测（仅语法检查+端点测试）；移动端布局未验。
- 导出包（export bundle）未包含 documents 全文；账号删除走项目删除级联，
  文档随 project 记录一并删除（未单独实测）。
