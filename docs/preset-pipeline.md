# 风格预设生产线（2026-12-21 batch1）

用户拍板：按推荐接提示词库建预设生产线，风格画廊做进控制台。

## 管线

1. 索引同步：superdesign-prompts（CC0）+ awesome-web-prompts（MIT）索引镜像到
   `library/prompt-sources/`（manifest.json 记 commit/LICENSE/条目数；全量镜像本地
   gitignored，不依赖上游在线）。拒绝源：liyupi（CC BY-NC）、ohmiler（无许可证）、
   Origin UI / Meraki UI（无可核 LICENSE），一字不进管线。
2. 筛选打分：按中小企业行业（制造/贸易/设备/家居建材/品牌展览/科技服务）适配、
   与现有预设差异、共享 themeCss 工程适配、移动端四项打分（gpt-6.3-astra+max）。
3. 改写规格：中文化+行业化+衡图浅色约束，剔第三方字体/图片/代码，产出自有规格。
4. 生成：预设 = 配色（console/server.mjs 权威）+ 主题变体 CSS
   （src/code-generator.js presetVariantCss，body class sp-preset-<value>）+
   taxonomy 映射（src/delivery-service.js）绑定库内组件。
5. 评审：每预设真生成测试站，桌面+移动截图评审 ≥8.5 才上架。
6. 上架：控制台风格画廊（行业筛选+真实渲染预览图 web/public/style-previews/）
   + 官网风格页同步。

## Batch1 五预设（评审分 桌面/移动）

| value | 名称 | 主行业 | 来源规格 | 评审 |
|---|---|---|---|---|
| clay | 暖陶拱窗 | 家居建材 | superdesign loam-warm-earthy（CC0） | 8.7/8.8 |
| catalog | 黑白型录 | 贸易 | superdesign swiss-grid（CC0） | 8.7/8.6 |
| nameplate | 明黄铭牌 | 设备 | superdesign lumina-saas（CC0） | 8.9/8.8 |
| frost | 雾紫轻透 | 科技服务 | superdesign prism-frosted（CC0） | 8.8/8.8 |
| vista | 空间画册 | 品牌展览 | DexZane spatial-closet 方向（MIT） | 8.7/8.6 |

备选：freight（物流航线）、precision（精密器物），启用条件见评审记录。

## 组件源补充

Tailark / Launch UI / Kokonut UI（全 MIT）精选 9 件入 library/（43 件总），
web 侧真装 Tailark FAQ（官网风格页在用）+ Kokonut AI Prompt/Bento（组件体系内）。
台账：library/SOURCES.md、web/SOURCES.md §9。

## 新增预设 checklist

规格改写 → server 配色 → presetVariantCss → taxonomy 映射 → web/lib/console.ts
（industries+preview）→ ai-ops 名称映射 → 生成测试站截图评审 ≥8.5 →
预览图入 web/public/style-previews/ → 官网风格页同步 → 测试 → 部署验证。
