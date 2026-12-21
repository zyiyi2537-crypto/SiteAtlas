# 画廊拼贴预设（第 13 种，2026-12-21）

用户 2026-12-21 拍板双做 Cubekit 式滚动拼贴：官网首页滚动叙事（ea28ae9）+
客户站风格预设。本预设在预设生产线 batch1（12 种，main 0472181）之后落地，
为第 13 种；所有「12 种」文案同步改 13。

## 预设定稿（gpt-6.3-astra + reasoning max）

- key `gallery`，中文名「画廊拼贴」，suits「展览、品牌与家居文创，图片拼贴滚动聚拢」
- colors `{primary:#705a48, surface:#f5f2ec, text:#252420}`，radius 18，
  industries 品牌展览/家居建材，预览图 `web/public/style-previews/gallery.png`
  （真实生成测试站完成态截图裁切，640×480）
- 首屏：散布倾斜的客户图片随滚动聚拢叠合、主图展开；纯 2D transform +
  sticky，生成站自带 JS/CSS 无外部 CDN；图片只用客户材料，虚拟图带标注；
  <3 张图静态画廊版式，0 张只呈现文案与 CTA；移动端 3 图简化；
  reduced-motion / 无 JS 静态终态可读。

## 原创与台账

灵感来源 Cubekit 通用手法（散布→聚拢→主图展开）；代码、坐标、图片、文案
均为本站原创，未使用其代码/图片/文案/版式细节。组件库条目
`siteatlas--gallery-collage-hero`（kind hero，styles [gallery]，MIT，
source siteatlas/original-components），新 taxonomy `gallery`，
catalog/SOURCES.md 已同步。TSX 为原创参考实现，生产渲染为
delivery-service 静态实现，两者同源设计（条目 review.evidence 如实记录，
未跑 Payload 构建）。

## 全链路改动

- `console/server.mjs` STYLE_PRESETS + AI 助手 style.set 枚举加 gallery
- `web/lib/console.ts` 加卡（控制台新建/材料/site-admin 三处 map 同步 13 张）
- `src/delivery-service.js` taxonomy 映射 gallery→gallery、hero-home 分支、
  首页注入拼贴脚本；`src/code-generator.js` galleryCollageCss/Script +
  presetVariantCss case gallery
- 官网 styles 页 imagePresets 加卡、首页/能力页/styles 页 12→13
- 测试：delivery-service 新增 3 例（绑定/降级/非 gallery 无 markup），
  component-library taxonomy 期望更新

## 验证（2026-12-21）

- 真实生成路径（runDeliveryPipeline）虚构演示站「栖木家居」（材料标注虚构、
  图片标注虚拟），review passed，绑定 siteatlas--gallery-collage-hero
- 截图 hidden_files/next-migration/shots/gallery-{desktop,mobile}-{00-rest,01-mid,02-done}.png，
  横向溢出 0px
- gpt-6.3-max 截图评审三轮：8.2/6.4 → 8.4/8.0 → **桌面 8.8 / 移动 8.6**，
  达部署门 ≥8.5
- 单测 delivery+component-library+console 41/41；web tsc 全绿；
  全量 npm test 190/199，9 例失败为新 worktree 缺根 node_modules
  （playwright-core 未装）与本改动无关

## 部署

基于 main 0472181 分支 feat/gallery-preset-20261221，合并回 main 推送
（console 镜像 CI + 自动部署），web VM 构建 tarball + sha256 →
服务器 /home/koda/siteatlas-4b/ → deploy-web.sh。部署后外部复核：
官网 9 页/控制台/岚峰 200、styles 13 种含画廊拼贴、首页含「从零散材料」
与 13 种、预览图 200。回滚：web rollback-web.sh；console 部署旧镜像 tag。
