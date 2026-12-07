# TailblocksHero（tailblocks--hero）

## 用途

经典左右分栏首屏（Tailblocks）：左标题 + 说明 + 双按钮，右图片，通用商务版式，适合中小企业官网首页首屏。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 Tailblocks 的 Tailwind v2 时代 React 组件改造为 Payload 块，v2→v4 渲染检查与类名适配记录见 component.json 的 adaptations，渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| heading | text | 是 | 首屏大标题 | 短文本 |
| description | textarea | 否 | 标题下说明 | 多行文本，可空 |
| primaryLink | group | 否 | 主按钮（label + href） | 可空；label 与 href 齐全才渲染 |
| secondaryLink | group | 否 | 次按钮（label + href） | 可空；label 与 href 齐全才渲染 |
| image | upload | 否 | 右侧图片 | Media 集合资源，可空 |

## 集成

Payload layout 块（slug: tailblocksHero）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 TailblocksHeroBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：mertJF/tailblocks @ 34943e63da6a2d45a55a076ea18312a1c1098957
- 路径：src/blocks/hero/light/a.js（转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
