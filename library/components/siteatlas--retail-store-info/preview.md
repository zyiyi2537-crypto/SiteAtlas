# 门店信息

## 用途

用于门店、餐饮网点或服务地点信息展示。卡片以营业时间和地址为重点，电话号码可直接拨打。

## 预览

由 `ci/component-real-previews.mjs` 以虚构示例数据真实渲染截图（`library/previews/real/`），示例数据非真实客户内容。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| heading | string | 是 | 区块标题 |
| stores | array | 是 | 1 至 6 个门店 |
| stores[].name | string | 是 | 门店名称 |
| stores[].address | string | 是 | 地址 |
| stores[].hours | string | 是 | 营业时间 |
| stores[].phone | string | 否 | 电话号码；提供后显示拨号链接 |
| note | string | 否 | 标题旁的补充说明 |

## 集成

将区块配置加入 Payload 集合的 blocks 字段。每个门店独立提供名称、地址、营业时间和可选电话；数据为空数组时保留标题区域。

## 来源

本站原创实现；仅借鉴库内已有通用版式模式（hero/网格/列表/引言墙），未复制任何上游代码、文案或版式细节。
