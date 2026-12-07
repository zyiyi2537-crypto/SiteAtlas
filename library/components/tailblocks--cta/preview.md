# TailblocksCta（tailblocks--cta）

## 用途

单行行动号召（Tailblocks）：一行标题 + 右侧按钮，极简紧凑，适合页面中段或末尾的轻量转化区块。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 Tailblocks 的 Tailwind v2 时代 React 组件改造为 Payload 块，v2→v4 渲染检查与类名适配记录见 component.json 的 adaptations，渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| heading | text | 是 | 行动号召标题 | 短文本 |
| link | group | 否 | 按钮（label + href） | 可空；label 与 href 齐全才渲染 |

## 集成

Payload layout 块（slug: tailblocksCta）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 TailblocksCtaBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：mertJF/tailblocks @ 34943e63da6a2d45a55a076ea18312a1c1098957
- 路径：src/blocks/cta/light/a.js（转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
