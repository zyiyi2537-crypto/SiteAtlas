# LogoCloudGrid（ducksss--logo-cloud-grid）

## 用途

客户/伙伴 Logo 墙块：标题加 Logo 网格（可带链接），适合合作伙伴与服务客户展示。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。渲染结构：带边框圆角的区块容器，顶部为 eyebrow 标签 + 标题 + 说明，主体按参数表渲染条目网格。样式令牌与官网模板的 shadcn 语义色一致；上游自定义 tracking/frame 令牌未随附（见 component.json 的 adaptations）。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| heading | text | 是 | Logo 墙标题 | 短文本 |
| logos | array | 是 | Logo 条目（logo 图片 / name 名称 / href 链接） | 2..12 条 |

## 集成

Payload layout 块（slug: logoCloudGrid）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 LogoCloudGridBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：Ducksss/payload-components @ fba1bcfbb26c3ca30373b0e5cc2ecf70fc43d5ba
- 路径：payload-components/source/blocks/LogoCloudGrid/（config、Component 与共享字段文件整组收录）
- 许可证：MIT（LICENSE 原文随条目保存）
