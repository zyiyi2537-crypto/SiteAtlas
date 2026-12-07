# LandwindFeatureList（landwind--feature-list）

## 用途

特性清单区（Landwind）：标题 + 说明 + 对勾清单 + 配图（可左右互换），适合传统行业介绍产品能力与服务条目。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 Landwind 整站模板的对应区块转换而来，版式与类名保持上游原样（浅色底、规整栅格），渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| heading | text | 是 | 区块标题 | 短文本 |
| description | textarea | 否 | 标题下说明 | 多行文本，可空 |
| items | array | 否 | 对勾清单条目（text） | 至少 1 条（填写时） |
| footnote | textarea | 否 | 清单下方补充说明 | 多行文本，可空 |
| image | upload | 否 | 配图（大屏显示） | Media 集合资源，可空 |
| imagePosition | select | 否 | 配图位置 | right（默认） | left |

## 集成

Payload layout 块（slug: landwindFeatureList）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 LandwindFeatureListBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：themesberg/landwind @ f8be851cc8b4b44ff9d842ca8f5149d7911af88c
- 路径：index.html（整站模板的对应 section，转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
