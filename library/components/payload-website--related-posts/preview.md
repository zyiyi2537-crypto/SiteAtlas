# RelatedPosts（payload-website--related-posts）

## 用途

相关文章组件：在文章页底部以卡片网格展示相关文章列表。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| docs | prop:Post[] | 否 | 相关文章数组（由文章页数据层传入，非 CMS 字段） | Post 文档数组 |
| introContent | prop:richText | 否 | 列表引言（序列化富文本状态） | 可空 |
| className | prop:string | 否 | 外层样式类名 | CSS 类名 |

## 集成

文章（Posts）模板内的展示组件，非 layout 块；由文章页渲染路径调用。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/blocks/RelatedPosts/Component.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
