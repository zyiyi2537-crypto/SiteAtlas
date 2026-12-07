# SiteAtlas 组件库（PRD-SITEATLAS §4.4）

生成客户官网时，页面与组件只能从本库选取**已审查的真实组件**绑定（C-2），不许 AI 在库外自由发明。本目录是组件库的实物：条目、元数据、来源台账与许可证原文。

## 布局

```
library/
  README.md          本文件
  SOURCES.md         C-6 来源台账（由 catalog + component.json 生成，禁止手改；见下）
  catalog.json       机器可读目录：风格分类（styleTaxonomy）+ 条目索引
  components/<id>/   一个条目一个目录，id = <来源 slug>--<组件 slug>
    component.json   C-1 元数据（见下）
    preview.md       预览说明 + 参数文档
    LICENSE          上游许可证原文（保留上游声明）
    files/<目标路径>  组件文件，按其在 Payload website 工程内的目标路径存放
                      （如 files/src/blocks/CallToAction/Component.tsx）
```

代码入口：`src/component-library.js`（加载校验、证据导出、Registry 播种、源解析、绑定报告）。加载时逐项校验：元数据完整、风格标签在分类内、许可证在白名单内、文件齐全且 sha256 与记录一致、预览与 LICENSE 存在、条目已过审、台账与目录一致——任一不符整库拒绝加载。

## component.json 元数据（C-1）

| 字段 | 内容 |
|---|---|
| `id` / `name` / `kind` | 条目标识、组件名（与计划/注册表中的块名一致）、类别 |
| `purpose` | 用途（一句话说清这个组件干什么） |
| `styles` | 风格标签（取自 catalog 的 styleTaxonomy，至少一个） |
| `source` | `repository`、`commit`（完整 40 位 SHA）、`path`（主文件在上游仓库中的路径）、`license` |
| `parameters` | 参数表：`name` / `type` / `required` / `description` / `range`（取值范围） |
| `files` | 文件清单：`targetPath`（工程内目标路径）、`upstreamPath`、`sha256`、`bytes` |
| `integration` | 目标工程、注册方式、依赖说明 |
| `adaptations` | 相对上游的改动记录（无改动为空数组；有改动必须逐条记录） |
| `review` | 审查记录：`status=approved`、`reviewer`、`licenseVerified`、`runsInPayload`、`reviewedAt`、`evidence` |
| `preview` | 预览文件（本批次为结构说明；渲染截图为已知缺口） |

## 门禁（硬规矩）

- **许可门禁（C-6）**：只收允许商用与再分发的许可证——`MIT`、`MIT-0`、`Apache-2.0`、`BSD-2-Clause`、`BSD-3-Clause`、`ISC`、`0BSD`。许可不清或限制商用的不收；核实必须读上游仓库在固定 commit 的 LICENSE 原文，不看 README 声明。
- **过审入库（C-3）**：组件必须能在 Payload 结构里真跑起来（Payload 块形态或模板原生组件），带预览与参数说明、打好风格标签，才算入库。库里没有的先按缺口立项，过审后入库再用，不许先用后补。
- **来源（C-5/C-7）**：组件从开源项目扫描收割，不靠内部从零手写；按风格分组组织，生成时按客户选定的风格从对应组选配。

## 台账再生（SOURCES.md）

```bash
node -e 'import("./src/component-library.js").then(async (m) => { const fs = await import("node:fs"); fs.writeFileSync("library/SOURCES.md", m.renderSourcesLedger(m.loadComponentLibrary(undefined, { checkLedger: false }))); })'
```

新增/修改条目后必须再生台账；`test/component-library.test.js` 会校验台账与目录一致。

## 生成绑定（C-2/C-4）

交付核心经 `libraryEvidence()` 把条目变成 COD-001 形状的冻结证据 → `planComponents` 匹配 → `seedBlockRegistry()` 经 BlockRegistry 的正常审批通道登记为 approved 块 → `composePagePlan` 组计划 → `materializePagePlan` 以 `createLibrarySourceResolver()` 取冻结源生成候选，候选 manifest 与 SOURCES.md 记录每个组件的仓库/commit/路径；构建证明脚本 `ci/component-library-candidate.mjs` 另行产出逐组件绑定报告（条目 id + 许可证 + 文件清单）。组件库内容同时可经内置检索模块索引与检索（见 `test-e2e/` 的组件库 e2e）。
