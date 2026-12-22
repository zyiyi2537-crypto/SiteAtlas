# 零售活动主视觉

## 用途

用于零售品牌的活动入口或季节性专题首屏。左右分栏呈现标题、行动链接与主视觉，适合短标题和一段简短说明。

## 预览

由 `ci/component-real-previews.mjs` 以虚构示例数据真实渲染截图（`library/previews/real/`），示例数据非真实客户内容。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| eyebrow | string | 否 | 标题上方的短标签 |
| title | string | 是 | 主标题 |
| description | string | 否 | 补充说明 |
| primaryLabel | string | 是 | 主按钮文字 |
| primaryHref | string | 是 | 主按钮链接 |
| secondaryLabel | string | 否 | 次级链接文字 |
| secondaryHref | string | 否 | 次级链接地址；与文字同时提供时显示 |
| badge | string | 否 | 叠放在主视觉上的贴纸文字 |
| image | object | 否 | 图片数据，字段为 src、alt、kind |
| virtualLabel | string | 是 | 图片 kind 为 virtual 时显示的标记 |

## 集成

将区块配置加入 Payload 集合的 blocks 字段。传入标题、按钮文字和链接；不使用图片时会显示渐变装饰底图。

## 来源

本站原创实现；仅借鉴库内已有通用版式模式（hero/网格/列表/引言墙），未复制任何上游代码、文案或版式细节。
