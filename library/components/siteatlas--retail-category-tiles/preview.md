# 零售分类图块

## 用途

用于呈现零售品类、专题入口或内容分类。首块在宽屏上横向延展，其余图块组成错落的浏览网格。

## 预览

由 `ci/component-real-previews.mjs` 以虚构示例数据真实渲染截图（`library/previews/real/`），示例数据非真实客户内容。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| heading | string | 是 | 区块标题 |
| description | string | 否 | 标题旁的补充说明 |
| tiles | array | 是 | 2 至 8 项；每项包含 name、note、href、image |
| tiles[].name | string | 是 | 图块名称 |
| tiles[].note | string | 否 | 名称下方的简短文字 |
| tiles[].href | string | 否 | 图块链接；提供后整块可点击 |
| tiles[].image | object | 否 | 图片数据，字段为 src、alt、kind |
| virtualLabel | string | 是 | 图片 kind 为 virtual 时显示的标记 |

## 集成

将区块配置加入 Payload 集合的 blocks 字段。图块可以分别提供链接与图片；缺少图片时会根据顺序显示不同的渐变底图。

## 来源

本站原创实现；仅借鉴库内已有通用版式模式（hero/网格/列表/引言墙），未复制任何上游代码、文案或版式细节。
