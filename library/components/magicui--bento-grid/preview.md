# MagicuiBentoGrid（magicui--bento-grid）

## 用途

便当盒特性网格（MagicUI）：大小不一的卡片拼贴展示产品特性，每卡带图标、标题、说明、可选背景图与链接，适合科技产品的功能展示区。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 MagicUI 的 BentoGrid/BentoCard 改造为 Payload 块：卡片改为 CMS 特性数组，图标改为 lucide-react 选项（上游 @radix-ui/react-icons 不在模板依赖集内），背景改为可选 Media 图片层，渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| features | array | 是 | 特性卡组（name + description + icon + image + href + cta + span） | 1–5 张；icon 取 bell / calendar / file-text / globe / share-2；span 取 standard（1 列）/ wide（2 列）；href 与 cta 齐全才渲染链接 |

## 集成

Payload layout 块（slug: magicuiBentoGrid）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 MagicuiBentoGridBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：magicuidesign/magicui @ 2ef6969696aa8ddea19dbaf9a77536285e318694
- 路径：apps/www/registry/magicui/bento-grid.tsx（转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
