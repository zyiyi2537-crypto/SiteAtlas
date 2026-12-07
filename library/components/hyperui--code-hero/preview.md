# HyperuiCodeHero（hyperui--code-hero）

## 用途

开发者向首屏（HyperUI）：左侧眉题 + 大标题 + 说明 + 双按钮 + 安装命令条，右侧深色代码面板，适合科技、软件、API 类客户官网首屏。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 HyperUI 整站区块示例的对应 section 转换而来，版式与类名保持上游原样（浅灰底、左右两栏、深色代码窗），渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| eyebrow | text | 否 | 标题上方小字眉题 | 短文本，可空 |
| heading | text | 是 | 首屏大标题 | 短文本 |
| description | textarea | 否 | 标题下说明 | 多行文本，可空 |
| primaryLink | group | 否 | 主按钮（label + href） | 可空；label 与 href 齐全才渲染 |
| secondaryLink | group | 否 | 次按钮（label + href） | 可空；label 与 href 齐全才渲染 |
| installCommand | text | 否 | 安装命令条内容（不含 `$` 前缀） | 单行命令文本，可空 |
| codeLabel | text | 否 | 代码面板顶部标签（如 Node） | 短文本，可空 |
| codeSample | textarea | 否 | 代码面板示例代码（纯文本，无语法高亮） | 多行代码文本，可空 |

## 集成

Payload layout 块（slug: hyperuiCodeHero）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 HyperuiCodeHeroBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：markmead/hyperui @ 01d8d6d95a86c2a854d1cec2818bdfd5890b2380
- 路径：public/examples/marketing/sections/6.html（整站区块示例的对应 section，转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
