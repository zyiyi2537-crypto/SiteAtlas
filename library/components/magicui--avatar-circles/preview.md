# MagicuiAvatarCircles（magicui--avatar-circles）

## 用途

头像叠排（MagicUI）：一排圆形头像互相叠压，尾部可带「+N」人数徽标，适合社会证明（用户数、团队、社区规模）场景。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 MagicUI 的 AvatarCircles 组件改造为 Payload 块：头像由远程 URL 改为 Media 上传、经模板 Media 组件渲染，渲染结构见 Component.tsx。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| avatars | array | 是 | 头像组（image + profileUrl） | 至少 1 个；profileUrl 可空（空则不带链接） |
| numPeople | number | 否 | 尾部「+N」徽标人数 | ≥ 0；0 或空不渲染 |

## 集成

Payload layout 块（slug: magicuiAvatarCircles）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 MagicuiAvatarCirclesBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：magicuidesign/magicui @ 2ef6969696aa8ddea19dbaf9a77536285e318694
- 路径：apps/www/registry/magicui/avatar-circles.tsx（转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
