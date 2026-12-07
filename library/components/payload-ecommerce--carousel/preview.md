# CarouselBlock（payload-ecommerce--carousel）

## 用途

商品轮播块：按集合或手工选品横向轮播展示商品卡片，适合零售首页与活动页。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 电商模板的原生块，渲染结构见源码与参数表。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| populateBy | select | 是 | 取数方式 | collection | selection |
| relationTo | select | 否 | 轮播的集合 | products |
| categories | relationship | 否 | 按分类过滤（collection 时） | Categories 多选 |
| limit | number | 否 | 最多展示条数 | 正整数，默认 10 |
| selectedDocs | relationship | 否 | 手工选品（selection 时） | Products 多选 |

## 集成

Payload 电商模板的 Pages layout 块（slug: carousel）；渲染依赖电商模板的商品卡片与价格组件，适用于带 Products 集合的站点。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/ecommerce/src/blocks/Carousel/Component.tsx（整目录收录）
- 许可证：MIT（LICENSE 原文随条目保存）
