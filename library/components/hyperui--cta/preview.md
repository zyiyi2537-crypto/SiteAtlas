# HyperuiCta（hyperui--cta）

## 用途

图文分栏行动号召（HyperUI）：左侧标题 + 说明 + 双按钮 + 小字注脚，右侧圆角图片，适合官网中段或尾部的转化区块。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 HyperUI 整站区块示例的对应 section 转换而来，版式与类名保持上游原样（宽容器、左右两栏），渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| heading | text | 是 | 行动号召标题 | 短文本 |
| description | textarea | 否 | 标题下说明 | 多行文本，可空 |
| primaryLink | group | 否 | 主按钮（label + href） | 可空；label 与 href 齐全才渲染 |
| secondaryLink | group | 否 | 次按钮（label + href） | 可空；label 与 href 齐全才渲染 |
| footnote | text | 否 | 按钮下小字注脚（如免责/试用说明） | 短文本，可空 |
| image | upload | 否 | 右侧图片 | Media 集合资源，可空 |

## 集成

Payload layout 块（slug: hyperuiCta）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 HyperuiCtaBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：markmead/hyperui @ 01d8d6d95a86c2a854d1cec2818bdfd5890b2380
- 路径：public/examples/marketing/ctas/1.html（整站区块示例的对应 section，转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
