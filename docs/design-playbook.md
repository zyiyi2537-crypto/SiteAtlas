# SiteAtlas 设计手册 — AUX 集团站学到的模式（2026-12-18）

来源：用户指定参考 https://www.auxgroup.com/about.html 的 UI 与动态效果。
本手册只学**模式**（布局节奏、动效语言、信息组织），不复制 AUX 的内容、
图片、logo、品牌色或 trade dress。控制台/官网 UI 仍遵循既定 Apple-like
变体 A（#f5f5f7 / #1d1d1f / #0071e3 玻璃拟态）；AUX 式动态企业风用于
**生成的客户站点**与控制台风格预设「集团动态」。

## 学到的模式

| 模式 | 做法 | SiteAtlas 落点 |
|---|---|---|
| 全幅 Banner Hero | 全宽横幅、EN 眉标 + 大号标题、背景缓慢漂移 | `.sp-hero-banner`：全幅（`margin-inline: calc(50% - 50vw)`）、分层渐变+等高线图案 18s 交替漂移、标题 clamp 2.6–4.9rem |
| 双语/眉标标签 | EN eyebrow + 中文大标题 | `.sp-eyebrow` 字距 0.22em；客户语言决定主标题 |
| 产业/产品线展示卡 | 图文卡、hover 放大 | `.sp-card` hover 上浮 + `.sp-media` scale(1.025)；无照片时为诚实占位，绝不伪造产品图 |
| 数字计数动画 | 规模数字滚动计数 | `.sp-counter` + `data-counter`；**只对有证据的数字**（见下） |
| 全球布局/基地轮播 | 图片卡横向 marquee | `.sp-marquee` 产品线名称跑马灯（纯 CSS、hover 暂停、aria-hidden 重复项） |
| 战略卡 | 图+标题+一句话 | 沿用 BuyerGuide/guide-card 结构 |
| 历史时间线 | 横向滚动年份标记 | `.sp-steps` 流程线生长动画；无历史材料时不渲染时间线（Pending） |
| 使命大字区 | 大字号宣言段 | `.sp-mission` 全幅大字带（文案必须来自客户材料） |
| 新闻卡轮播 | 卡片横滑 | 无新闻材料不渲染；有材料时用 showcase 卡 |
| 段落节奏 | 全幅图带与白底内容交替 | `.sp-band` / `.sp-mission` / banner 与普通 section 交替 |
| 查看更多链接 | 每段出口链接 | `.sp-card-link` |
| 富页脚 | 服务入口+导航+法律行 | 既有三列 footer |
| 滚动触发显现 | reveal 入场 | `[data-reveal]` IntersectionObserver，组内 90ms stagger |

## 动效语言（tokens）

- 缓动：`cubic-bezier(0.22, 1, 0.36, 1)`（`--sp-ease`）
- 时长：微交互 240ms（`--sp-dur-micro`）；reveal 640ms（`--sp-dur-reveal`）；
  计数强调动画 700ms（数值始终为真值，不做中间值插值，避免误导规格）；banner 环境漂移 18s alternate；marquee 36s linear
- Stagger：每项 +90ms，上限 6 项
- **Reduced motion**：`prefers-reduced-motion: reduce` 时全部环境/入场动画关闭，
  内容直接以终态呈现；计数直接显示真值
- **无 JS 安全**：reveal 隐藏态只在 JS 给 `<html>` 加 `.sp-motion` 后存在；
  无 JS / 截图 / 爬虫看到的永远是完整内容
- Banner 媒体：默认 CSS 分层渐变+图案动态（零文件体积）；如需视频，只用
  抽象品牌动态生成素材、带 poster 兜底与 reduced-motion 停播，绝不伪造
  产品实拍/库存影像冒充客户产品

## 绝不迁移（证据红线）

AUX 的体量表达依赖其真实规模，客户没有材料就不能有：

- 规模数字（营收、员工、工厂数、国家数、专利数）——无证据不渲染，
  更不做计数动画。计数器只允许：产品线条数、客户规格里的数值
  （如 150 kg、3 级亮度）。`evidencedCounters()` 是唯一入口。
- Logo 墙 / 客户案例 / 认证墙——无材料不出现
- 历史时间线年份——无材料保持 Pending
- 全球基地地图/列表——只写材料声明的市场（如北美/欧洲进口商）
- 价格、证书、案例——一律不编造（既有红线不变）
- 产品图（用户 2026-12-18 新规）：可 AI 生成，但必须在图上清晰标注
  「虚拟产品仅供浏览」（`.sp-virtual-label` 覆盖层，非小字脚注）
- 公开数据可来自互联网，须记录出处（provenance），不得冒充客户
  自有事实/证书
- 生成站点默认中文，用户明确要求才用英文

## 预设映射

控制台「集团动态」（`corporate`）：服务端权威色板
`#0b4f8a / #f4f7fa / #14212e`，生成器走 business-steady 组件分类 +
动态 banner/counter/marquee 系统；预设卡片预览为动画全幅横幅小样。

## Apple 设计 Skill（2026-12-18 用户批准安装）

两个开源 skill 已装入 `~/workspace/custom-skills/`，作为 SiteAtlas 设计
流程的固定关卡（控制台、官网、客户站、站点后台都适用）：

| Skill | 路径 | 用途 |
|---|---|---|
| apple-design（dickwu/apple-design-skill，MIT） | `~/workspace/custom-skills/apple-design/SKILL.md` | 评审标准：内置 123 页 Apple HIG，审 UI 按无障碍/排版/颜色/布局/组件/Liquid Glass 逐项查，意见引用规范出处；带对比度检查脚本 `scripts/contrast.mjs` |
| apple-liquid-glass（naplesblue/apple-design-skill，MIT） | `~/workspace/custom-skills/apple-liquid-glass/SKILL.md` | 网页落地：tokens.css、组件、页面模板、checklist 自查门 |

流程：做 UI 前读 apple-liquid-glass 的 design-system + tokens；
交付前用 apple-design 按 HIG 评审 + 跑 checklist/对比度检查，
再进既有截图视觉评审门。

**关键纠正（两 skill 一致，覆盖此前「毛玻璃卡片」做法）**：
毛玻璃/Liquid Glass 只用在浮于内容之上的功能层（导航、工具栏、
弹窗、浮动按钮）；内容区卡片用纯白实底 + 发丝线分隔 + 柔和阴影，
不铺玻璃。颜色只做强调（一个蓝），层级靠字重/字号/灰度。
控制台变体 A 配色（#f5f5f7 / #1d1d1f / #6e6e73 / #0071e3）不变，
但玻璃用法按此收窄。边界不变：不用 Apple logo、SF 字体、SF Symbols
或原样布局，只取设计语言。
