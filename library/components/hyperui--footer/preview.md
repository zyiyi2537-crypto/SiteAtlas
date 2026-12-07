# HyperuiFooter（hyperui--footer）

## 用途

居中页脚（HyperUI）：品牌名 + 居中导航 + 社交图标排 + 版权行，适合放在页面末尾的简洁型页脚区块。

## 预览

预览形式：**结构说明**（本批次未附渲染截图，属已知缺口）。本条目由 HyperUI 整站区块示例的对应 footer 转换而来，版式与类名保持上游原样（白底、上边框、居中排布），渲染结构见 Component.tsx。上游的品牌字标 SVG 已按 batch 1 先例剔除，改为品牌名文本字段。

## 参数

| 参数 | 类型 | 必填 | 说明 | 取值范围 |
|---|---|---|---|---|
| brandName | text | 是 | 品牌名（文本呈现，链接到首页） | 短文本 |
| navItems | array | 否 | 页脚导航组（label + href） | 可空 |
| socials | array | 否 | 社交链接组（network + href） | network 取 facebook / instagram / twitter / github |
| copyrightText | text | 否 | 版权行文本 | 短文本，可空 |

## 集成

Payload layout 块（slug: hyperuiFooter）。注册方式：Pages 集合 layout 字段加入本块 config，RenderBlocks 按 slug 映射到 HyperuiFooterBlock 渲染器（构建证明工作流自动完成并记录）。

## 来源

- 仓库：markmead/hyperui @ 01d8d6d95a86c2a854d1cec2818bdfd5890b2380
- 路径：public/examples/marketing/footers/2.html（整站区块示例的对应 footer，转换记录见 component.json 的 adaptations）
- 许可证：MIT（LICENSE 原文随条目保存）
