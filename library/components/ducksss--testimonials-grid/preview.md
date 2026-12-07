# TestimonialsGrid（ducksss--testimonials-grid）

## 用途

客户评价网格块：评价卡片（引言、作者、角色、头像）三列网格，适合口碑与客户证言展示。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。渲染结构：带边框圆角的区块容器，顶部为 eyebrow 标签 + 标题 + 说明，主体按参数表渲染条目网格。样式令牌与官网模板的 shadcn 语义色一致；上游自定义 tracking/frame 令牌未随附（见 component.json 的 adaptations）。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| eyebrow | text | 否 | 标题上方小标签 | 短文本，可空 |
| title | text | 是 | 区块标题 | 短文本 |
| description | textarea | 否 | 标题下说明 | 多行文本，可空 |
| testimonials | array | 是 | 评价条目（quote 引言 / author 作者 / role 角色 / avatar 头像） | 1..12 条 |

## 集成

Payload layout 块（slug: testimonialsGrid）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 TestimonialsGridBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：Ducksss/payload-components @ fba1bcfbb26c3ca30373b0e5cc2ecf70fc43d5ba
- 路径：payload-components/source/blocks/TestimonialsGrid/（config、Component 与共享字段文件整组收录）
- 许可证：MIT（LICENSE 原文随条目保存）
