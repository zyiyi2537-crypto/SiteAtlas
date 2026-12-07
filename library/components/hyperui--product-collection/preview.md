# HyperuiProductCollection（hyperui--product-collection）

## 用途

产品集合网格（HyperUI）：标题 + 说明 + 四列产品卡（图、名称、价格），适合零售/消费品牌的产品展示区。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 HyperUI 整站区块示例的对应 section 转换而来，版式与类名保持上游原样（白底、四列网格、悬停缩放图片），渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| heading | text | 是 | 集合标题 | 短文本 |
| description | textarea | 否 | 标题下说明 | 多行文本，可空 |
| products | array | 是 | 产品组（name + price + image + href） | 至少 1 个；href 可空（空则不渲染为链接） |

## 集成

Payload layout 块（slug: hyperuiProductCollection）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 HyperuiProductCollectionBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：markmead/hyperui @ 01d8d6d95a86c2a854d1cec2818bdfd5890b2380
- 路径：public/examples/marketing/product-collections/1.html（整站区块示例的对应 section，转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
