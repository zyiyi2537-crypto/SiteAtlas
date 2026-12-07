# HighImpactHero（payload-website--hero-high-impact）

## 用途

高冲击首屏：大标题富文本 + 链接组 + 全幅媒体背景/主图，适合品牌与产品发布页首屏。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| hero.type | select | 是 | 首屏类型 | highImpact |
| hero.richText | richText | 否 | 首屏标题与正文 | 富文本 |
| hero.links | array | 否 | 首屏按钮链接组 | 0..n 条 |
| hero.media | upload | 否 | 首屏媒体（图/视频） | Media 集合资源 |

## 集成

Pages/Posts 的 hero 组字段（heros/config.ts 共享配置，已收录）+ RenderHero 按 type 分发渲染。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/heros/HighImpact/index.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
