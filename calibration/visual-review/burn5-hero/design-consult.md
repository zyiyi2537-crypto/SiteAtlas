# Astra design consult (burn5 hero-generation)

Model-vs-model design input only; implementation decisions and acceptance remain local. Usage in token-ledger.json.

## 1. A–E 判断

**A｜修改后保留。** 深色系改双栏是最直接的补强，但不要 7 个预设都复制同一张卡。桌面建议 `max-width:1240px`、左右列 `0.92fr / 1.08fr`、间距 `clamp(40px,5vw,72px)`；右图 `4:3`、最大高 `500px`，实色底、`12px` 圆角，caption 用不透明底色，**不要做玻璃内容卡**。第二张叠图仅在确有第二张客户素材时出现，宽 `22–24%`、最大 `160px`、不旋转；否则宁可留白。

产品图用 `cover` 时可做 `14s linear alternate` 的轻微 Ken Burns：`scale(1.02) → scale(1.06)`，水平位移 `-0.4% → +0.4%`；卡片外层 `overflow:hidden`。透明底产品图用 `contain`，缩放上限降到 `1.025`，避免裁掉产品。AI 图不能伪装成实拍或特定型号照片，卡片内要有清晰、实色底的 **「虚拟产品仅供浏览」** 标签（`12–13px`，不要藏进很小的脚注）。无图但有产品名/规格，就做实色“产品线索引卡”；无产品资料才显示明确的资料待补状态，不要填一张假工厂图。

`eyebrow` 取客户材料里的服务对象或产品线标签；没有就省略。`Pending` 不要放成仿营销文案的 lede，可改成真实状态，如“产品介绍资料待补充”。

**B｜修改，不要三层全开。** 现有 24s 微漂移太慢；但所有预设统一叠渐变、blob、网格也会像科技模板。每个 hero 同时最多两种动效：有真实图时优先动图，背景少动；无图时用符合该预设的线条/光晕运动。技术网格留给 tech、industrial 等合适的风格，不要强塞给 clay、catalog。

以下数值适用于需要网格的变体；`1px` 线、`56px` 间距、`14s` 线性往返，相当于 450ms 移约 `1.8px`。深色线 alpha `5.5%`，浅色线 alpha `6%`，单通道差约 `14–15`，比只挪渐变更有机会稳定超过探针阈值。把它当作低对比结构纹理，而不是为了探针加闪烁：

```css
.sp-hero-banner {
  position: relative;
  isolation: isolate;
  background: var(--hero-bg);
}

.sp-hero-banner::before,
.sp-hero-banner::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
}

.sp-hero-banner::before {
  inset: -6%;
  background:
    radial-gradient(600px 420px at 72% 38%, var(--hero-glow), transparent 70%),
    radial-gradient(340px 280px at 90% 74%, var(--hero-warm), transparent 72%);
  animation: hero-glow 16s ease-in-out infinite alternate;
}

.sp-hero-banner.has-moving-grid::after {
  background-image:
    linear-gradient(to right, var(--hero-grid) 1px, transparent 1px),
    linear-gradient(to bottom, var(--hero-grid) 1px, transparent 1px);
  background-size: 56px 56px;
  animation: hero-grid 14s linear infinite alternate;
}

.sp-hero-layout { position: relative; z-index: 1; }

@keyframes hero-glow {
  from { transform: translate3d(-18px, -4px, 0); }
  to   { transform: translate3d(18px, 4px, 0); }
}
@keyframes hero-grid {
  from { background-position: 0 0; }
  to   { background-position: 56px 0; }
}

@media (prefers-reduced-motion: reduce) {
  .sp-hero-banner::before,
  .sp-hero-banner::after,
  .sp-hero-media img {
    animation: none !important;
    transition: none !important;
  }
}
```

深色 `--hero-glow` 取 primary 的 `12–16%` alpha，暖色第二光源 `4–6%`；浅色 primary 光晕 `8–12%`。有图且图已在动时，可关闭网格动画，避免背景和图片争抢注意力。

**C｜保留并改层叠方式。** 浅色主题必须显式覆盖基底伪元素，不只改 `background-color`。避免 `z-index:-1`；用上面的 `isolation:isolate`，背景层 `z-index:0`、内容层 `z-index:1`。浅色底和文字可按预设设变量，例如：

- clay：底 `#F4E9DE`、正文 `#2B211F`、次文 `#62534C`
- catalog：底 `#FAFAF8`、正文 `#151515`、次文 `#595959`
- nameplate：底 `#EEE7D9`、正文 `#27231D`、次文 `#625D54`
- frost：底 `#F4F1FA`、正文 `#2D2639`、次文 `#5B5367`
- vista：底 `#F5F5F1`、正文 `#1F2321`、次文 `#555A57`

普通文字与背景对比度至少 `4.5:1`。ghost CTA 用明确深色文字和 `1px` 边框；footer/图注也用次文字色变量，不要靠 `opacity:.45` 把字压灰。focus ring 至少 `2px`，同样要有足够对比。

**D｜保留，但改移动端顺序和尺寸。** catalog 桌面标题用 `clamp(40px,5.5vw,64px)`，行高 `0.98–1.05`，字距约 `-0.03em`；frost 用 `clamp(42px,5vw,62px)`，移动端降到 `clamp(36px,9.5vw,40px)`。vista 桌面 `21/9`、最大高 `42vh` 可以保留；移动端改 `16/10`、最大高 `210px`，并把内容顺序改成“标题/lede/CTA/规格/图片”。最好调整 DOM 顺序，不只靠 CSS `order`，让读屏顺序也正确。

移动端基础值可从这里起步：

```css
@media (max-width: 640px) {
  .sp-hero-layout { display: flex; flex-direction: column; padding: 18px 16px 24px; }
  .sp-hero-title  { font-size: clamp(36px, 10vw, 40px); line-height: 1.04; }
  .sp-hero-actions {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px; margin-top: 16px;
  }
  .sp-hero-actions a { min-height: 48px; padding: 8px 10px; font-size: 14px; }
  .sp-hero-media { margin-top: 16px; aspect-ratio: 16 / 10; max-height: 210px; }
}
```

双 CTA 保持并排，标签允许换行但不截断。图放在 CTA 后，spec strip 也放在 CTA 后，保证内容变长时优先保住首屏 CTA；标题文案应从客户材料中做适配，不要靠把字号缩到难读来塞版面。

**E｜修改：不要做“计数器”，做规格条。** 只显示客户材料里确有的 `1–3` 项规格，原样保留数值和单位；不加 `+`、排名、递增动画或未经提供的结论。样式用 `1px` 分隔线、上内距 `10–12px`，标签 `12px`、值 `15–16px`，实色/透明底即可。没有数字规格就不渲染“数字 counters”；没有任何规格则省略。规格很多时，hero 只取最相关的两项，完整内容放到真实存在的产品区链接里。

## 2. 另外三项最值得做的动作

1. **做证据字段映射，而不是套通用文案。** 给公司名、产品名、服务对象、卖点、规格、图片来源分别记录来源；标题和 lede 只能从有来源的字段组装。删掉“首页”这类空 eyebrow，缺资料时显示真实待补状态，而不是补写推测性优势。
2. **建立素材优先级和裁切规则。** 优先用客户上传的产品/场景图，按主体位置选 `cover` 或 `contain`，主体离边至少留 `6–8%` 安全区；没有图就用产品索引卡。AI 图须标明“虚拟产品仅供浏览”，并避免让图看起来像客户真实工厂、型号或案例。
3. **用真实页面做首屏验收。** 对 390×844 和 1440×1000，分别测有图、无图、长标题、无规格四种组合；自动断言两个 CTA 的 `bottom < 844px`、按钮高度 `≥48px`、文字对比度达标。帧差探针在多个动画相位采样，但不要用隐藏元素、闪烁或专门制造噪点来“过测”。

## 3. 13 个预设的 hero 性格

- **modern**：深海军蓝不对称双栏，单张产品图和一处蓝色柔光，卡片圆角约 `12px`。
- **industrial**：石墨底、`4–6px` 方角和稀疏刻度线；只标材料中真实存在的规格，不画假尺寸标记。
- **tech**：最适合用 `56px` 网格慢移和冷色光晕，产品视觉做模块化裁切，不再堆 HUD 装饰。
- **classic**：深底配衬线标题、暖白正文和一条黄铜色细线；不用霓虹网格。
- **retail**：商品图占视觉主位，CTA 更显眼；不展示客户未提供的价格、库存或折扣。
- **minimal**：近黑纯底、宽留白、单一柔光；不叠第二图卡和网格。
- **corporate**：稳重海军蓝、左对齐、清晰服务对象短语，平整实色信息区，少装饰。
- **clay**：暖陶底和宋体标题，以纸感留白和暖色细线建立层级，不用科技网格。
- **catalog**：黑白目录排版、严格基线和规则分隔，产品名/规格像目录条目，不做渐变大光斑。
- **nameplate**：铭牌式实色面板、细刻线、紧凑标签；不用虚构序列号或认证章。
- **frost**：居中标题和紫雾光晕；雾在背景，内容卡仍是实色，不做大面积磨砂玻璃。
- **vista**：桌面以宽幅图做编辑式主视觉并配清楚 caption；移动端先露标题和 CTA，再露图。
- **gallery**：保留已单独实现的拼贴，不改现有 hero。

## 4. 风险清单

- **三层动效全开**：容易变成“蓝色渐变 + 网格 + 光斑”的通用科技模板；每页控制在两种同时运动。
- **缩放到 1→1.12**：会明显裁切产品、像轮播广告；尤其 `contain` 产品图不应大幅缩放。
- **叠角小卡逢图必加**：重复、遮主体，也容易显得像套版；必须有第二张真实相关素材才加。
- **把规格做成大数字 counters**：很像编造 KPI；事实字段要逐项可追溯。
- **AI 图配真实产品名但标签很小**：容易让人误以为是实物照片；标签要可读，且不要把虚拟图描述成实际型号。
- **为帧差阈值加闪烁、抖动、噪点或短周期扫光**：会廉价、惹人烦，也会在 `prefers-reduced-motion` 下出问题。用真实媒体轻移或合适的低对比结构纹理，不要把帧差探针当设计目标。
