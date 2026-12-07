# TailblocksFeatureCards（tailblocks--feature-cards）

## 用途

双列特性卡（Tailblocks）：每卡圆形图标徽 + 标题 + 说明 + 可选链接，两列排布，适合服务/功能介绍区。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 Tailblocks 的 Tailwind v2 时代 React 组件改造为 Payload 块，v2→v4 渲染检查与类名适配记录见 component.json 的 adaptations，渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| features | array | 是 | 特性卡组（title + description + icon + link） | 1–4 张；icon 取 activity / user；link 可空（label 与 href 齐全才渲染） |

## 集成

Payload layout 块（slug: tailblocksFeatureCards）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 TailblocksFeatureCardsBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：mertJF/tailblocks @ 34943e63da6a2d45a55a076ea18312a1c1098957
- 路径：src/blocks/feature/light/d.js（转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
