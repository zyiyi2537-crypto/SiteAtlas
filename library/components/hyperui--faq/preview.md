# HyperuiFaq（hyperui--faq）

## 用途

常见问题折叠列表（HyperUI）：原生 `<details>` 披露条目 + 箭头图标，无需 JavaScript，适合官网 FAQ 区。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 HyperUI 整站区块示例的对应区块转换而来，版式与类名保持上游原样（浅灰条目卡、首条默认展开），渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| items | array | 是 | 问答条目组（question + answer） | 至少 1 条；首条默认展开 |

## 集成

Payload layout 块（slug: hyperuiFaq）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 HyperuiFaqBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：markmead/hyperui @ 01d8d6d95a86c2a854d1cec2818bdfd5890b2380
- 路径：public/examples/marketing/faqs/1.html（整站区块示例的对应区块，转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
