# 展览索引

## 用途

用于美术馆、艺术空间或文化机构的展览档案入口。日期与状态建立清晰索引，宽屏下可配合缩略图浏览。

## 预览

由 `ci/component-real-previews.mjs` 以虚构示例数据真实渲染截图（`library/previews/real/`），示例数据非真实客户内容。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| heading | string | 是 | 区块标题 |
| description | string | 否 | 标题说明 |
| exhibitions | array | 是 | 展览记录列表，可为空 |
| exhibitions[].title | string | 是 | 展览标题 |
| exhibitions[].venue | string | 否 | 展览地点 |
| exhibitions[].dateLabel | string | 是 | 日期显示文字 |
| exhibitions[].status | string | 否 | ongoing、upcoming 或 closed |
| exhibitions[].href | string | 否 | 记录链接；提供后整行可点击 |
| exhibitions[].image | object | 否 | 图片数据，字段为 src、alt、kind |
| virtualLabel | string | 是 | 图片 kind 为 virtual 时显示的标记 |

## 集成

将区块配置加入 Payload 集合的 blocks 字段。日期文字由内容编辑者提供；状态使用 ongoing、upcoming、closed 三种值。

## 来源

本站原创实现；仅借鉴库内已有通用版式模式（hero/网格/列表/引言墙），未复制任何上游代码、文案或版式细节。
