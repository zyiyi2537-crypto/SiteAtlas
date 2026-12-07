# MagicuiMeteorsHero（magicui--meteors-hero）

## 用途

流星动效首屏（MagicUI）：深色底 + 随机流星划过 + 居中大标题/说明/按钮，适合科技感强的产品首屏。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目把 MagicUI 的 Meteors 动效组件（客户端组件，随机位置在浏览器端生成）嵌入深色首屏块：上游靠消费方 Tailwind 主题提供 `animate-meteor` 关键帧，目标模板无此定义，故关键帧以内嵌 `<style>` 随组件自带，渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| heading | text | 是 | 首屏大标题 | 短文本 |
| description | textarea | 否 | 标题下说明 | 多行文本，可空 |
| link | group | 否 | 行动按钮（label + href） | 可空；label 与 href 齐全才渲染 |
| meteorCount | number | 否 | 流星数量 | 0–60，默认 20 |

## 集成

Payload layout 块（slug: magicuiMeteorsHero），客户端组件（'use client'）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 MagicuiMeteorsHeroBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：magicuidesign/magicui @ 2ef6969696aa8ddea19dbaf9a77536285e318694
- 路径：apps/www/registry/magicui/meteors.tsx（转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
