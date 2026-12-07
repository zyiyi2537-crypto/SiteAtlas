# SiteFooter（payload-website--footer）

## 用途

站点页脚（Global）：CMS 驱动的页脚导航与版权区。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。该组件为固定 Payload 官网模板的原生组成部分，其渲染结构由模板的 RenderBlocks/RenderHero/布局路径决定；参数与结构见下表与源码。后续批次可补截图预览。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| navItems | array | 否 | 页脚导航项组（link 字段） | 0..n 条 |

## 集成

Payload Global（slug: footer），站点级布局组件；含缓存失效 hook（整目录收录）。

## 来源

- 仓库：payloadcms/payload @ 31ba7ee8271998ad7aa8963111764cbacf37b157
- 路径：templates/website/src/Footer/Component.tsx（整目录收录，见 component.json 的 files 清单）
- 许可证：MIT（LICENSE 原文随条目保存）
