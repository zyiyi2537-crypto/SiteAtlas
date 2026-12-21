# SiteAtlas · 第三方组件来源与许可证台账

适用范围：`web/` 官网、控制台及未来复用至客户站的组件体系。

本文件既是第三方组件来源记录，也是 C-6 许可证验收门的一部分。组件可安装、可运行，不等于允许进入客户站或对外分发。

## 1. 准入原则

客户站组件库仅接受以下许可证：

- MIT
- Apache-2.0
- BSD-2-Clause
- BSD-3-Clause

所有引入方式均受此约束，包括 npm 依赖、CLI 复制、registry 安装、手工复制、源码改写及随组件附带的素材。

以下情况不得直接准入：

- 未明确许可证。
- 附加商业使用、模板分发、再销售等限制。
- 仅允许个人使用或非商业使用。
- 上游源码与附带素材使用不同许可证，且素材许可尚未核实。
- 无法追溯上游来源或缺少必要版权声明。

原始许可证、版权声明以及适用的 NOTICE 文件必须保留。不得通过改名、改目录、重写局部实现等方式绕过许可证要求。

## 2. 已引入：Motion Primitives

| 项目 | 记录 |
| --- | --- |
| 来源 | [Motion Primitives](https://motion-primitives.com/) |
| 上游仓库 | [ibelick/motion-primitives](https://github.com/ibelick/motion-primitives) |
| 许可证 | MIT |
| 安装方式 | 通过 CLI 复制组件源码至本地 |
| 本地目录 | `components/motion-primitives/` |
| 动效运行时 | `motion` |
| 更新方式 | 人工比较上游变更，复核许可证后选择性更新 |

### 组件清单

| 组件 | 本地导入路径 | 用途 |
| --- | --- | --- |
| `TextEffect` | `@/components/motion-primitives/text-effect` | 首页 Hero 文案的轻量入场效果 |
| `InView` | `@/components/motion-primitives/in-view` | 首页内容区、能力卡片的视口触发与错峰展示 |

### 使用约束

- 不用动效替代正文。
- 文案在关闭动效后仍须完整可读。
- 不对整页中文正文使用逐字动画。
- 不对同一区域叠加多个持续播放的入场效果。
- 复制到本地的源码视为受维护的第三方来源代码，不得丢失来源记录。

## 3. 已引入：Cult UI

| 项目 | 记录 |
| --- | --- |
| 来源 | [Cult UI](https://www.cult-ui.com/) |
| 上游仓库 | [nolly-studio/cult-ui](https://github.com/nolly-studio/cult-ui) |
| 许可证 | MIT |
| 安装方式 | shadcn CLI，通过 `@cult-ui` registry 复制源码 |
| Registry 配置 | `components.json` 中的 `@cult-ui` |
| 本地目录 | `components/ui/` |
| 相关依赖 | `@base-ui/react`、`motion` 等，以实际依赖清单为准 |
| 更新方式 | 审查 registry 返回的源码、依赖和样式变化后更新 |

### 组件清单

| 组件 | 本地导入路径 | 用途 |
| --- | --- | --- |
| `HaloButton` | `@/components/ui/halo-button` | 首页主要行动按钮，提供克制的交互反馈 |
| `ShiftCard` | `@/components/ui/shift-card` | 首页单张重点能力卡的内容层次与交互 |
| `ShiftCardHeader` | `@/components/ui/shift-card` | `ShiftCard` 配套标题区域 |
| `ShiftCardContent` | `@/components/ui/shift-card` | `ShiftCard` 配套内容区域 |

### 使用约束

- 不将全部普通按钮替换为 `HaloButton`。
- 普通表单按钮、导航按钮、控制台操作优先使用共享 `Button`。
- `ShiftCard` 用作局部视觉重点，不批量覆盖全部内容卡。
- 悬停交互不得成为访问关键信息的唯一方式。
- 移动端必须保留可读内容和可触达的操作。
- Registry 中的其他组件不因已引入上述组件而自动获得准入。

## 4. 已引入：Libraries.dev

| 项目 | 记录 |
| --- | --- |
| 来源 | [Libraries.dev](https://libraries.dev/) |
| 许可证 | MIT，按实际安装的包版本分别核对 |
| 安装方式 | npm 包依赖 |
| 版本依据 | `package.json` 与 `package-lock.json` |
| 更新方式 | 通过受审查的依赖升级提交更新 |

### 组件清单

| npm 包 | 导出组件 | 来源 | 用途 |
| --- | --- | --- | --- |
| `border-beam` | `BorderBeam` | [npm: border-beam](https://www.npmjs.com/package/border-beam) | 首页重点展示区域及控制台登录卡的浅色细边动效 |
| `thinking-orbs` | `ThinkingOrb` | [npm: thinking-orbs](https://www.npmjs.com/package/thinking-orbs) | 控制台项目加载及真实 `generating` 状态反馈 |

### 使用约束

- `BorderBeam` 优先使用浅色主题、细边和低干扰配色。
- 不给普通内容卡批量添加发光边框。
- `ThinkingOrb` 仅用于实际加载或任务进行中状态。
- 不用动画伪造任务进度、完成百分比或成功状态。
- 为动画提供文字状态，确保关闭动效后仍可理解。
- 控制台登录卡在 reduced-motion 模式下直接显示静态卡片。

## 5. 共享基础组件与运行时

以下为当前组件体系的基础设施，不属于上述三家展示型组件来源。

| 来源 | 许可证 | 用途 |
| --- | --- | --- |
| [shadcn/ui](https://ui.shadcn.com/) | MIT | 本地可维护组件体系及组件设计约定 |
| [Radix Primitives](https://www.radix-ui.com/primitives) | MIT | `Slot` 与 `asChild` 组合能力 |
| [Base UI](https://base-ui.com/) | MIT | Cult UI 所需的基础交互组件 |
| [Motion](https://motion.dev/) | MIT | React 动效及 reduced-motion 支持 |
| [Lucide](https://lucide.dev/) | ISC，部分图标另含 MIT 来源 | 界面图标，见下方许可证说明 |
| [Tailwind CSS](https://tailwindcss.com/) | MIT | 原子样式与设计令牌映射 |
| [Class Variance Authority](https://cva.style/) | Apache-2.0 | 组件样式变体 |
| [clsx](https://github.com/lukeed/clsx) | MIT | 条件类名组合 |
| [tailwind-merge](https://github.com/dcastil/tailwind-merge) | MIT | Tailwind 类名冲突处理 |

### Lucide 许可证边界

当前技术基线已安装 `lucide-react`，官网与控制台阶段 1 使用该依赖。

Lucide 的上游许可证包含 ISC，不能将其误记为纯 MIT。ISC 不在当前客户站组件库的 C-6 白名单中，因此：

- 官网、控制台现有依赖与客户站分发清单分开管理。
- `lucide-react` 不因在官网或控制台中使用而自动进入客户站组件库。
- 向客户站复用涉及图标的组件前，必须移除该依赖或替换为符合现有白名单的图标来源。
- 未完成替换与许可证复核前，相关客户站组件不得通过 C-6。
- 不以本台账自行扩大既定许可证白名单。

## 6. 仅供参考：禁止引入客户站组件库

以下来源仅用于研究公开展示的交互思路、视觉节奏和布局方法，不复制其受限实现。

| 来源 | 许可证情况 | 状态 |
| --- | --- | --- |
| [React Bits](https://reactbits.dev/) | MIT + Commons Clause | Reference only，禁止引入 |
| [Animate UI](https://animate-ui.com/) | MIT + Commons Clause | Reference only，禁止引入 |
| [Aceternity UI](https://ui.aceternity.com/) | 自有许可证，包含模板分发限制 | Reference only，禁止引入 |

禁止行为包括但不限于：

- 将上述来源的组件源码复制至本仓库的共享组件目录。
- 通过 npm、CLI 或 registry 安装对应的受限组件实现。
- 复制其着色器、SVG、CSS、动画关键帧或其他受限素材。
- 将受限组件改名、改写后作为自研客户站组件分发。
- 将其打入客户站模板、建站生成产物或供客户再次使用的组件集合。

允许以公开可观察的通用交互概念为参考，独立设计和实现满足 SiteAtlas 需求的组件。

## 7. 来源与版本追溯

### 7.1 npm 依赖

安装版本以锁文件为准，不在本文中维护未经核实的版本号。

在 `web/` 目录执行：

```bash
npm ls --depth=0
npm ls border-beam thinking-orbs motion @base-ui/react lucide-react
```

依赖升级时需要检查：

1. 实际解析版本及新增传递依赖。
2. 包内 `package.json` 的许可证声明。
3. 实际发布包中的 LICENSE、版权及 NOTICE 文件。
4. 新版本是否引入额外商业限制。
5. 是否附带字体、图片、视频或其他许可独立的资源。

### 7.2 CLI 复制的源码

CLI 复制的组件不会完整体现为 npm 依赖，必须另行追踪。

每次新增或更新时，记录：

- 上游项目及组件名称。
- 上游源码 URL 或 registry URL。
- 可获得的上游版本、提交号或文件摘要。
- 本地目标路径。
- 引入时的许可证及必要版权声明。
- 本地修改原因。
- 对应仓库提交号。

当前阶段已知本地路径及来源见第 2、3 节。历史复制组件的具体上游提交号、许可证快照和必要声明须在首次客户站分发前补齐，不虚构版本证据。

不得为追求最新版本而在 CI 中自动重新执行组件复制命令。

## 8. C-6 许可证验收清单

客户站组件准入及发布前逐项检查：

- [ ] 所有直接引入的第三方组件均有明确来源。
- [ ] 所有分发范围内的依赖及传递依赖均已完成许可证核对。
- [ ] 许可证均位于既定白名单。
- [ ] CLI 复制代码具有可追溯的上游版本或源码快照。
- [ ] 原始版权、LICENSE、NOTICE 等必要声明已保留。
- [ ] 已检查组件附带的图片、字体、图标、视频等独立素材许可。
- [ ] 未引入 React Bits、Animate UI、Aceternity UI 的受限实现。
- [ ] 客户站构建产物未包含未经准入的 `lucide-react` 代码或其他非白名单依赖。
- [ ] 锁文件已提交，CI 使用锁定版本安装。
- [ ] 新增来源及许可证变化已同步更新本文。

任一必需项未通过，不得将相关组件纳入客户站发布产物。

本台账用于来源管理，不替代上游许可证原文。

## 9. 预设生产线 batch1（2026-12-21）

提示词库（规格来源，非代码）：superdesigndev/superdesign-prompts @ 6c60906945208df5aa2187f19f8ddfe9b2948aa0（提示词内容 CC0 1.0、代码 MIT）、DexZane/awesome-web-prompts @ d928f491c4c378470b093f3904168e61998596f8（MIT）。索引镜像与台账见 `library/prompt-sources/manifest.json`；规格经中文化/行业化改写后成为自有 DESIGN 规格（docs/preset-pipeline.md），不复制上游代码、图片与文案。liyupi/awesome-vibe-coding-websites（CC BY-NC 非商用）、ohmiler/awesome-frontend-prompts（无许可证）、Origin UI、Meraki UI（无可核 LICENSE）拒绝，未进管线。

组件源（MIT，精选入库 library/，台账 library/SOURCES.md）：

| 源 | commit | 本地路径 | 说明 |
|---|---|---|---|
| tailark/blocks | 8139698115c1341bfd2e3e286c04bb4d8146f472 | `web/components/ui/tailark-faq.tsx`（适配版，已用于官网风格页）；library tailark--faq/footer/cta/features | FAQ 手风琴改原生 details/summary 去依赖，文案 props 化 |
| launch-ui/launch-ui | 9387bec9436335ef9a109a2efe7fbe7631976158 | library launchui--hero/faq/pricing | 精选入库，web 侧按需启用 |
| kokonut-labs/kokonutui | b1a466d34a48777e327280aa21954692776f3cfe | `web/components/ui/kokonut-ai-prompt.tsx`、`kokonut-bento-grid.tsx`、`textarea.tsx`、`web/hooks/use-auto-resize-textarea.ts`；library kokonut--ai-prompt/bento-grid | 上游源码原样复制（文件头保留作者/许可证声明），依赖 @base-ui/react、motion、lucide-react 均为既有依赖 |
