# 引言墙

## 用途

用于展陈项目、艺术出版或文化机构页面，展示评论、访谈摘录或参与者引言。错落的纸色卡片让长短不同的文字都保持舒展。

## 预览

由 `ci/component-real-previews.mjs` 以虚构示例数据真实渲染截图（`library/previews/real/`），示例数据非真实客户内容。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| heading | string | 是 | 区块标题 |
| description | string | 否 | 标题说明 |
| quotes | array | 是 | 1 至 6 条引言 |
| quotes[].quote | string | 是 | 引言内容 |
| quotes[].attribution | string | 是 | 署名 |
| quotes[].role | string | 否 | 署名补充信息 |

## 集成

将区块配置加入 Payload 集合的 blocks 字段。按阅读顺序传入引言与署名；列表为空时只展示标题和说明区域。

## 来源

本站原创实现；仅借鉴库内已有通用版式模式（hero/网格/列表/引言墙），未复制任何上游代码、文案或版式细节。
