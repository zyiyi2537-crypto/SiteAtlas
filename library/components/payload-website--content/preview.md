# Content（payload-website--content）

## 用途

通用图文内容块：多列排版（1/3、1/2、2/3、全宽）的富文本列，可带链接。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| columns | array | 是 | 内容列组 | 1..n 列 |
| columns[].size | select | 否 | 列宽 | oneThird | half | twoThirds | full |
| columns[].richText | richText | 否 | 列正文 | 富文本 |
| columns[].enableLink | checkbox | 否 | 列尾是否附链接 | true | false |
| columns[].link | link | 否 | 列尾链接（enableLink 时） | 引用或自定义 URL |

## 集成

Pages layout 块（slug: content），模板 RenderBlocks 原生渲染。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/blocks/Content/Component.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
