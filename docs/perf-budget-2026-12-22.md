# 生成站性能预算（burn7，2026-12-22）

生成站（客户官网静态 HTML）的字节预算、LCP 提示与审计。代码：`src/perf-budget.js`，
审计脚本：`scripts/perf-audit.mjs`，测试：`test/perf-budget.test.js`。
设计评审与 diff 评审走 gpt-6.3-astra（streaming，reasoning=max），账本
`docs/burn7-perf-token-ledger.json`，脚本 `scripts/perf-budget-astra.py`。

## 实测基线（main@83461dd，本地生成样本）

| 指标 | modern 等 | clay | gallery（最重） |
|---|---|---|---|
| 每页内联 CSS | 52.4KB / gzip 11.1KB | 59.0KB / 12.3KB | 62.8KB / 13.0KB |
| 整页 HTML（首页） | 58.6KB / gzip 13.2KB | 65.2KB / 14.3KB | 73.3KB / 16.4KB |
| 内联 JS | 1.2KB | 1.2KB | 首页 5.4KB |
| 图片 | 上传上限 2MB/张、20 张/站；无转码、无 srcset、无宽高记录 | 同左 | 同左 |

改造前的问题：hero 主图有 `fetchpriority="high"` 但 head 无 preload；文章封面
eager 无优先级；所有 `<img>` 无 width/height（只靠容器 aspect-ratio 防 CLS）；
部分 lazy 图缺 `decoding="async"`；QA 无任何性能检查；CSS 每页重复内联、
跨页无缓存（5 页站重复传输 gzip 约 44KB，gallery 约 52KB，审计会量化）。

## 预算与分级（`PERF_BUDGET`）

分级原则：**fail 只给我们自己渲染/上传能控制的确定性违规**（重复
fetchpriority、preload 与 LCP 图不一致、lazy 图标 high、CSS 超天花板）；
**存量客户资产能触发的一律 warn**（2MB PNG hero、4032px 相机图），带具体
修复建议进 QA detail 与生成报告 `performance.findings`，绝不阻断发布——
预算不能让已上线站点突然发不了。未知体积/宽高记 warn，不假装通过。

| 规则 | 阈值 | 级别 |
|---|---|---|
| 内联 CSS | >75KB 原始或 >16KB gzip（最重预设 62.8/13.0 之上留余量） | fail |
| 内联 CSS | gzip >13.5KB | warn |
| 整页 HTML | >90KB 或 gzip >20KB（含内联 CSS，勿与 CSS gzip 相加当流量） | warn |
| 内联 JS | >12KB | warn |
| fetchpriority="high" | 每页 >1 张 | fail |
| 非 lazy 图片 | 每页 >1 张 | fail |
| preload | >1 个，或指向非 LCP 图 | fail |
| LCP 图体积 | >500KB | warn |
| 单图体积 | >800KB | warn |
| 非 WebP 且 >300KB | 建议转 WebP（照片类通常省 25–35%） | warn |
| 图片宽 | >2400px warn，>4000px 强 warn（展示位 hero/封面约 1600px、卡片约 1000px） | warn |
| 整页图片已知总字节 | >3MB（含 lazy）/ 首屏非 lazy >800KB | warn |
| 第三方资源 / 网络字体 | 生成站默认零第三方 | warn |
| 新上传单边尺寸 | >6000px 拒绝并提示缩放/WebP（存量文件只 warn） | 上传拒绝 |

## 本轮落地

1. **图片尺寸**：`parseImageDimensions` 零依赖解析 PNG/JPEG/WebP
   （VP8/VP8L/VP8X）文件头；控制台上传时记录 `width/height`（解析不出记
   null，不拒绝），渲染时写入 `<img width height>` 与容器 aspect-ratio
   并存防 CLS（object-fit:cover 仍决定裁切）。delivery 归一化与
   payload-collections 的 cover/banner/favicon 投影都保留
   size/width/height/contentType。
2. **LCP 提示**：每页至多一张 LCP 图（首页 hero / gallery 首图 / 文章详情
   封面）`loading="eager" fetchpriority="high"`；`pageShell` 从渲染出的
   正文里派生同文件同相对路径的
   `<link rel="preload" as="image" fetchpriority="high" type=...>`，
   preload 与 img 不可能指向不同文件或深度。其余图片一律
   `loading="lazy" decoding="async"`。统一走 `imgTag` 一个形状。
3. **CSS 预算**：审计量化每页 CSS 原始/gzip 与跨页重复传输成本；天花板
   挡回归。本轮**不拆外链 CSS**——外链涉及发布/预览/回滚/子域名路径与
   缓存失效，且冷首访多一个 render-blocking 请求、后续页才省；应先用真实
   移动网络测冷首访 vs 第二页，再以内容哈希文件 + 长缓存立项。
4. **审计**：`auditGeneratedSite` 进生成报告 `report.performance` 与控制台
   QA `perf_budget` 检查；`npm run perf:audit -- <站点目录> [--json]
   [--strict]` 对已生成目录按磁盘真实字节 + 文件头尺寸审计，fail 非零
   退出，`--strict` 时 warn 也非零。

## 诚实边界 / 未做

- **没有 WebP 转码、没有 srcset 变体**：零依赖控制台无图片转码器，
  本轮只做预算、标注与建议，不伪造不存在的变体 URL（会 404）。
  根治方案是上传期用 sharp/cwebp 生成 480/960/1600 WebP 变体 +
  srcset/sizes，需评估 1.8GiB 服务器的内存/耗时后单独立项。
- **静态审计 ≠ 真实 LCP**：字节与标记合规不等于 LCP/CLS 达标；
  PRD QA-004 的 Lighthouse 桌面 ≥85 / 移动 ≥70 仍需移动端实测或
  真实用户数据，本审计不冒充。
- **缓存头未核实**：nginx 对 HTML 的 gzip 与图片 Cache-Control 需在
  生产核实（图片文件名含资产 id、内容不变，可长缓存；HTML 应可重验证）。
  本轮未动服务器配置。
- 存量图片无宽高记录：审计 warn 提示重新上传即可补记，不自动回填
  （控制台不读盘猜尺寸进数据库）。
