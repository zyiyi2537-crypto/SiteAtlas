# FormBlock（payload-website--form）

## 用途

表单块：渲染 Payload 表单构建器定义的表单（联系/询价），字段子组件齐全（文本、邮箱、选择、国家/州、文本域等）。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| form | relationship | 是 | 引用的表单定义（表单构建器插件） | Forms 集合单选 |
| enableIntro | checkbox | 否 | 表单上方是否显示引言 | true | false |
| introContent | richText | 否 | 引言内容（enableIntro 时） | 富文本 |

## 集成

Pages layout 块（slug: formBlock），依赖模板表单构建器插件与 fields 子组件目录（已整目录收录）。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/blocks/Form/Component.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
