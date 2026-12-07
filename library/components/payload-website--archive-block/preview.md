# ArchiveBlock（payload-website--archive-block）

## 用途

内容归档列表块：按集合或手工选文展示文章卡片列表，带可选引言。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| introContent | richText | 否 | 列表上方引言富文本 | 可空 |
| populateBy | select | 是 | 取数方式 | collection | selection |
| relationTo | select | 否 | 归档的集合 | posts |
| categories | relationship | 否 | 按分类过滤（populateBy=collection 时） | Categories 多选 |
| limit | number | 否 | 最多展示条数 | 正整数，默认 10 |
| selectedDocs | relationship | 否 | 手工选文（populateBy=selection 时） | Posts 多选 |

## 集成

Pages layout 块（slug: archive），模板 RenderBlocks 原生渲染。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/blocks/ArchiveBlock/Component.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
