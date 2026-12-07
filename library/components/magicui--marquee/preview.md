# MagicuiMarquee（magicui--marquee）

## 用途

横向滚动跑马灯（MagicUI）：文本条目无缝循环滚动，可悬停暂停、可反向，适合 Logo 墙、客户名录、卖点条等场景。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 MagicUI 的 Marquee 组件改造为 Payload 块：上游靠消费方 Tailwind 主题提供 `animate-marquee` 关键帧，目标模板无此定义，故关键帧以内嵌 `<style>` 随组件自带，渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| items | array | 是 | 滚动条目组（text） | 至少 1 条；内容重复 4 份循环 |
| pauseOnHover | checkbox | 否 | 悬停时暂停滚动 | 默认开 |
| reverse | checkbox | 否 | 反向滚动 | 默认关 |

## 集成

Payload layout 块（slug: magicuiMarquee）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 MagicuiMarqueeBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：magicuidesign/magicui @ 2ef6969696aa8ddea19dbaf9a77536285e318694
- 路径：apps/www/registry/magicui/marquee.tsx（转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
