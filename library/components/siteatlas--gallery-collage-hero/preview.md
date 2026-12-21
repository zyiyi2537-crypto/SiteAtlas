# 画廊拼贴首屏

## 用途

适用于需要突出客户图片素材的首页首屏。采用浅色画廊底色、细白边和克制阴影，标题与 CTA 保持清晰可见。

## 预览

至少 3 张图片时，桌面版从散布状态聚拢，随后主图展开。移动端最多呈现 3 张图片并缩短滚动距离。少于 3 张图片时使用静态画廊排版；没有图片时只呈现标题、说明和 CTA。

本条目没有附带截图。实际画面由调用方传入的客户素材决定。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| eyebrow | string | 否 | 装饰性英文小字，默认 `GALLERY` |
| title | string | 是 | 首屏标题 |
| description | string | 否 | 首屏说明 |
| primaryLabel | string | 是 | 主 CTA 标签 |
| primaryHref | string | 是 | 主 CTA 链接 |
| secondaryLabel | string | 是 | 次 CTA 标签 |
| secondaryHref | string | 是 | 次 CTA 链接 |
| virtualLabel | string | 是 | 虚拟产品图片的可见标注 |
| images | image-array | 否 | 最多取 5 张；每项包含 `src`、`alt` 和可选的 `kind` |

## 集成

React 参考组件使用 `sp-gallery-*` 类名。生产交付由 `src/delivery-service.js` 输出静态 HTML，并在 gallery 风格中注入 `src/code-generator.js` 的 gallery CSS 与脚本。图片来源由调用方映射为客户素材；虚拟产品图需提供并显示 `virtualLabel`。

## 来源

本站原创，灵感来源 Cubekit 通用手法。未使用其代码、图片、文案或版式细节。本站使用原创坐标与实现。
