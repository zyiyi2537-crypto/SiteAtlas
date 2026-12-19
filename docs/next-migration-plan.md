# 衡图 SiteAtlas · Next.js 迁移方案

阶段 0 定稿 · 分支 `feat/next-migration-20261220` · 基线 `main@d56eee2`

## 方案要点

- 官网与控制台统一使用 Next.js App Router、TypeScript、Tailwind CSS 和 shadcn 组件体系。
- 采用绞杀者架构，按路由逐步替换旧前端，保留现有 Node 后端、数据库、会话和租户隔离机制。
- Next.js 使用静态导出，构建产物为 `web/out/`，线上无 Next.js 运行时。
- 官网保持原有公开 URL，控制台统一使用 `/console`，API 和站点服务继续使用 `/api/`、`/sites/`。
- 阶段 1 完成基础组件、沉浸式首页、登录及项目列表，其余公开页面继续由旧站提供。
- 阶段 2 迁移八个官网子页，阶段 3 按业务流程迁移控制台，阶段 4 完成全量切换与清理。
- CI 执行类型检查和构建，1.8 GiB 服务器只拉取构建产物并通过 nginx 提供服务。
- 官网和控制台分别保留切换开关，回滚时恢复旧 nginx 路由，无需恢复数据库。

## 1. 现状盘点

| 范围 | 当前资产 | 迁移处理 |
| --- | --- | --- |
| 官网 | `official-site/public/` 静态多页 | 按原 URL 逐页替换 |
| 首页 | `d56eee2` 中的 hero2 | 保留全屏视频、文案、CTA、截图与信息层级 |
| 控制台前端 | 旧 `app.js` 及静态资源 | 作为交互和字段契约的核对依据 |
| 控制台后端 | `console/server.mjs` | 保留零依赖 Node 实现及全部业务数据 |
| 身份与权限 | Cookie、Session、CSRF、租户隔离 | 沿用现有后端契约 |
| 部署 | nginx 与 `127.0.0.1:3330` | 保留现有 API 和站点代理 |
| 新前端 | `web/` | 复用已有配置、设计令牌、API 客户端和 MIT 组件 |

现有前端依赖以仓库锁文件为准，核心版本为 Next.js 16.5.3、React 19.3.1、Tailwind CSS 4.3.5、Motion 15.0.3、lucide-react 1.94 和 Base UI 1.10。

已就绪的公共资源包括 `/hero.mp4`、`/hero-poster.jpg`、`/favicon.svg`、`/lanfeng-shot.webp`、`/workbench-shot.webp`。

## 2. 绞杀者架构

```text
浏览器
  └── nginx
      ├── 已迁移页面及 /_next/       → web/out/
      ├── 未迁移官网页面              → official-site/public/
      ├── 未迁移控制台功能            → 旧控制台前端
      ├── /api/                      → 127.0.0.1:3330
      └── /sites/                    → 127.0.0.1:3330
```

- `web/app/` 管理路由、页面和 metadata，默认使用 Server Components 生成静态 HTML。
- 浏览器交互、会话检查、动画和表单使用明确的 Client Component 边界。
- `web/components/ui/` 提供官网与控制台共用的基础组件，业务组件在其上组合。
- `web/components/site-header.tsx` 由根布局统一挂载，控制台路径下自动隐藏。
- `web/lib/api.ts` 是浏览器访问现有后端的统一入口，`web/lib/utils.ts` 提供 `cn()`。
- 保持 `output: "export"`、`trailingSlash: true` 和 `images.unoptimized: true`。
- 不引入 Server Actions、运行时 API Routes、服务端会话读取或依赖 Next.js 图片服务的功能。

## 3. 路由映射

| 对外路径 | 旧页面或服务 | 阶段 1 | 最终归属 |
| --- | --- | --- | --- |
| `/` | index | 新首页 | Next.js |
| `/capabilities` | capabilities | 旧站 | Next.js |
| `/styles` | styles | 旧站 | Next.js |
| `/industries` | industries | 旧站 | Next.js |
| `/process` | process | 旧站 | Next.js |
| `/compare` | compare | 旧站 | Next.js |
| `/packages` | packages | 旧站 | Next.js |
| `/faq` | faq | 旧站 | Next.js |
| `/geo` | geo | 旧站 | Next.js |
| `/console` | 控制台入口 | 新入口试点 | Next.js |
| 控制台其余业务路径 | 旧控制台 | 保留 | 分批迁移 |
| `/api/*` | Node API | 保留 | Node API |
| `/sites/*` | 站点服务 | 保留 | Node 服务 |

已迁移目录由 nginx 统一处理尾斜杠和 `index.html`。旧 URL 及已存在的 `.html` 入口在迁移期间保持可访问。
跨新旧站页面使用原生链接，避免客户端路由向旧静态页面请求 RSC 数据。
阶段 1 的控制台入口仅覆盖登录与项目列表，完整旧控制台入口应在试点期间继续可达。

## 4. 设计与内容基线

- 使用浅色 variant A，背景 `#f5f5f7`、正文 `#1d1d1f`、辅助文字 `#6e6e73`、主色 `#0071e3`、边框 `#d2d2d7`，基础圆角为 `1rem`。
- 毛玻璃用于悬浮顶栏。内容卡采用纯白背景、细边框和充足留白。
- 顶栏高度为 4rem，叠加设备安全区。首页视频延伸至顶栏下方，正文为顶栏预留空间。
- 首屏保留全屏浅色等高线视频，使用 `autoPlay`、`muted`、`loop`、`playsInline` 和 poster。减少动态效果时展示静态海报。
- 首屏眉题为「全自动托管建站」，H1 为「给材料，AI 建站，你确认上线。」，仅高亮「上线」。
- 副文为「上传公司材料，AI 生成完整网站。你预览确认后，一键发布。」
- 主 CTA「开始建站」指向 `/console`，次 CTA「了解运作方式」指向 `/process`。
- 保留「确认后发布」「不编造事实」「自带后台 + AI 助手」，工作台截图注明「示意界面 / 演示站数据」。
- 六项能力涵盖 AI 建站、CMS 后台与 AI 助手、托管与询盘、SEO 优化、GEO、7 种风格预设。
- 前四项标明已上线，GEO 标明演示数据及接口预留，风格数量保持现有事实口径。
- GEO 展示豆包、Kimi、DeepSeek、文心一言、千问、元宝，明确开通前不收费、不承诺排名。
- 岚峰 `lanfeng.atcode.asia` 明确标注虚构演示站。服务包暂不展示价格，不虚构客户、评价或业务数字。

## 5. API 对接面

所有请求使用同源 Cookie，通过现有 `api()` 捕获 CSRF Token，并按后端契约发送 `x-csrf-token` 请求头。

| 方法 | 路径 | 请求与响应 | 页面行为 |
| --- | --- | --- | --- |
| GET | `/api/auth/me` | `{ok,user,csrfToken?}` | 初始化会话，401 展示登录表单 |
| POST | `/api/auth/login` | `{email,password}` | 成功后重新确认会话并加载项目 |
| POST | `/api/auth/register` | 字段待核对旧 `app.js` | 阶段 1 保留旧注册入口 |
| GET | `/api/projects` | `{ok,projects:[{id,name,status,...}]}` | 渲染当前租户的项目列表 |

- 登录字段、错误响应、注册路径及 CSRF 初始化时机均以 `console/server.mjs` 和旧 `app.js` 为准，未确认处标记 `TODO-verify`。
- 会话检查期间展示加载状态。未登录、请求失败、项目为空和项目加载中分别处理。
- 项目请求返回 401 时清空当前项目状态并恢复登录界面，其他错误提供中文提示和重试操作。
- 不将密码、会话凭据和 CSRF Token 写入持久化浏览器存储，不在前端重新实现租户权限判断。
- 状态映射为 `draft` 待完善、`generating` 生成中、`ready` 待审核、`confirmed` 已确认、`rejected` 需修改、`published` 已发布。未知状态展示「状态待确认」。

## 6. 部署与回滚

1. CI 在 `web/` 内按锁文件安装依赖，执行 TypeScript strict 检查和 `next build`。
2. 校验 `out/index.html`、`out/console/index.html`、`out/_next/`、静态资源以及导出的路由数据文件。
3. 将完整 `out/` 打包为按提交版本标识的发布产物，保留上一版本。
4. 服务器拉取产物到独立发布目录，禁止在 1.8 GiB 生产服务器执行依赖安装和前端编译。
5. nginx 为已迁移路由指定新发布目录，保留旧站根目录和旧控制台前端配置。
6. `/api/` 与 `/sites/` 继续代理到 `http://127.0.0.1:3330`，保留原始 URI、Cookie 和必要代理头。
7. 哈希静态资源使用长期缓存，HTML 允许重新验证。禁止将 API、缺失资源或旧路由统一回退到新首页。
8. 执行 `nginx -t`，验证通过后平滑重载，检查首页、登录、项目列表及旧站关键页面。

回滚时分别恢复官网和控制台的旧 nginx 路由，验证配置并平滑重载。保留新旧静态资源以兼容已打开页面，后端及数据保持原状。

## 7. 阶段与验收门槛

| 阶段 | 交付范围 | 通过条件 |
| --- | --- | --- |
| 0 | 盘点、架构、契约、许可证与回滚方案 | 原有资产和路由均有明确归属 |
| 1 | 共用 UI、首页、控制台登录与项目列表 | 静态构建通过，移动端和真实 API 验收通过 |
| 2 | 八个官网子页 | 内容完整、URL 可直达、导航和 metadata 正确 |
| 3 | 注册及控制台其余业务流程 | 按旧功能逐项验证权限、数据和操作结果 |
| 4 | 全量切换与清理 | 新旧功能对齐，完成回滚演练后再移除旧前端 |

阶段 1 验收清单

- [ ] TypeScript strict 检查和 `next build` 成功，静态导出可直接由 nginx 提供服务。
- [ ] 桌面与移动端检查首屏视频、文案、截图、卡片、汉堡菜单和横向溢出。
- [ ] 验证键盘焦点、Escape 关闭菜单、减少动态效果以及视频加载失败时的海报。
- [ ] 验证未登录、登录失败、登录成功、刷新会话、项目为空、生成中和会话失效。
- [ ] 使用不同租户的测试账号核对项目列表隔离，确认旧控制台核心操作仍可用。
- [ ] 核对 GEO、演示站、价格及能力状态的真实性标注。
- [ ] 验证新旧路由共存、静态资源返回、代理和 nginx 回滚。

本批文件覆盖阶段 0 定稿、根布局、官网顶栏和四个共用 UI 组件。阶段 1 的页面、来源台账、运行手册及实际构建联调仍待完成。

## 8. C-6 许可证纪律

客户站组件库仅接收 MIT、Apache、BSD 许可的代码，保留适用的版权声明、许可证文本及 NOTICE 文件。

| 来源 | 引入方式 | 使用位置 |
| --- | --- | --- |
| Motion Primitives（MIT） | CLI 复制 | TextEffect 用于首屏文字，InView 用于卡片入场 |
| Cult UI（MIT） | shadcn `@cult-ui` registry | HaloButton 用于主 CTA，ShiftCard 用于单张能力卡 |
| Libraries.dev（MIT） | npm | BorderBeam 用于截图细边，ThinkingOrb 用于控制台生成状态 |

所有引入项在 `web/SOURCES.md` 登记来源 URL、组件、版本或提交、安装方式、许可证、修改情况和使用位置。
React Bits、Animate UI 的 MIT + Commons Clause 版本以及 Aceternity 的自有许可组件仅作视觉研究，不复制源码或受限素材进入客户站组件库。
新增及升级组件时复核实际分发包与依赖许可证，动画须支持减少动态效果。
