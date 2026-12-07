# CallToAction（payload-website--call-to-action）

## 用途

行动号召块：富文本正文加一组链接按钮，引导访客转化。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| richText | richText | 否 | 号召正文 | 富文本 |
| links | array | 否 | 按钮链接组（link 字段：引用或自定义 URL、标签、外观） | 0..n 条 |

## 集成

Pages layout 块（slug: cta），模板 RenderBlocks 原生渲染。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/blocks/CallToAction/Component.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
