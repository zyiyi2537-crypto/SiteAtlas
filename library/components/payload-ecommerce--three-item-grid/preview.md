# ThreeItemGridBlock（payload-ecommerce--three-item-grid）

## 用途

三商品网格块：一大两小的三宫格商品展示，适合零售首页主推商品区。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 电商模板的原生块，渲染结构见源码与参数表。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| products | relationship | 是 | 展示的三个商品 | Products 恰好 3 个 |

## 集成

Payload 电商模板的 Pages layout 块（slug: threeItemGrid）；依赖电商模板的商品卡片组件与 Products 集合。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/ecommerce/src/blocks/ThreeItemGrid/Component.tsx（整目录收录）
- 许可证：MIT（LICENSE 原文随条目保存）
