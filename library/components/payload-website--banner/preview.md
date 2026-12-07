# Banner（payload-website--banner）

## 用途

通知横幅块：以信息/警告/错误/成功四种语义样式展示一条富文本通知。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| style | select | 是 | 横幅语义样式 | info | warning | error | success |
| content | richText | 是 | 横幅内容 | 富文本 |

## 集成

可嵌于富文本编辑器的内嵌块（inline block），模板原生支持。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/blocks/Banner/Component.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
