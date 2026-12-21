# Next 迁移阶段 3 功能清单

对照旧控制台 `console/public/app.js`（2722 行）与 `console/public/site-admin.js`（1498 行）逐项核对。后端 `console/server.mjs` 零改动。未迁项如实列为未迁，不以占位冒充完成。

## 批次 3A：控制台外壳 + 认证 + 项目总览（2026-12-20）

- [x] 控制台外壳 shell：侧栏导航（项目总览/通知/组织成员/服务包）、毛玻璃顶栏、面包屑、通知铃铛未读数、组织名/邮箱、退出登录、返回官网、移动端抽屉导航（旧 shellHtml/bindShell 行 146-241）
- [x] 认证：登录 / 注册（含公司名、身份声明）/ 忘记密码 / 重置密码（`?reset=<token>` 表单，替代旧 prompt），API `/api/auth/{login,register,forgot,reset,logout,me}`（旧 renderAuth 行 242-350、boot 行 2701-2722）
- [x] safeNextPath 跳转逻辑（旧行 328-332 移植，只允许站内相对路径）
- [x] 项目总览 dashboard：问候/组织名、统计卡、下一步引导（nextStepFor/stepsHtml 移植）、项目列表（状态徽标/风格/更新时间）、空状态（旧 renderDashboard 行 491-683）
- [x] 新建项目表单：名称/网站标识/语言 + 7 张风格预设卡（含迷你预览，旧 stylePresetCards 行 41-77），`POST /api/projects`
- [x] 权益订单卡 orderCard（旧行 351-401）：站点数/生成次数/到期等用量
- [x] 通知视图：`GET /api/notifications` 列表与未读标记、「全部标为已读」`POST /api/notifications/read`
- [x] 组织成员视图：`GET/POST/DELETE /api/org/members`（owner 邀请/移除，非 owner 只读）+ 权益 `GET /api/org/entitlement`
- [x] SKU 选择视图：`GET /api/skus`、`POST /api/org/sku-selection`，价格为 null 显示「待定」，不发起支付（旧 renderSku 行 2608-2692）
- [x] URL 状态设计：`/console` SPA 内 state + query 同步（`?view=notifications|members|sku`、`?project=<id>&tab=<tab>`），静态导出不用动态路由，popstate 同步
- [x] 项目详情占位视图（显示项目名/状态 + 返回总览）——仅占位，详情各 tab 未迁，见 3B

验证：`npx tsc --noEmit` + `npm run build` 全绿；本地真实后端（临时数据目录）+ 静态导出产物代理 `/api` 的 Playwright E2E 走通注册→总览→建项目（选风格预设）→列表出现→通知/成员/SKU 视图→退出→忘记密码→再登录，桌面 1280 与移动 375（无横滚）截图存档。

## 批次 3B1：项目工作区（材料中心 + 生成与预览，2026-12-20）

- [x] 项目工作区框架：项目头（状态徽标/完整度/站点后台外链 `/sites/<slug>/admin`/返回列表）、stepsHtml 步骤条、7 tab 导航（材料中心/生成与预览/发布与托管/询盘/GEO 报告/SEO 优化/服务器规格）与 URL query 同步（旧 renderProject 行 820-884、openProject/refreshProject 行 684-706）
- [x] gapsHtml 缺口清单：完整度进度、必填/建议缺口、客户资料清单分组与状态 chip（旧行 707-819）
- [x] 材料中心：公司信息/目标客户与卖点/产品与服务（产品编辑器增删、规格增删、关联图片选择）/品牌与联系+7 风格预设切换、保存（`PUT /api/projects/:id/materials`）、保存并生成、图片素材上传（2 MB/base64）与删除（旧 renderMaterials 行 885-1202）
- [x] 生成与预览：发起/重新生成、任务轮询（JOB_LABEL/JOB_PROGRESS、流水线、交付报告、日志、发布门禁检查）、thinking-orbs 生成等待、失败原因与重试、五页预览切换+桌面/移动 iframe（`/console/preview/`）、确认/退回评审（旧 renderGenerate 行 1398-1548、jobHtml/pollJob/submitReview 行 1203-1397；healthHtml 属发布 tab，见 3B2）
- [x] 服务器规格 tab 复用 3A SkuPanel（价格待定）

验证：`npx tsc --noEmit` + `npm run build` 全绿；本地真实后端（临时数据目录）+ 静态导出代理 `/api` 的 Playwright E2E 走通注册→建项目→填材料（含加产品/规格）→保存→上传图片→关联产品→保存（完整度 100%）→生成（无模型 key 时后端确定性生成 ready，模型文案/视觉评审 not_configured 如实显示）→预览首页/产品页+移动设备切换→确认→退回（空原因拦截）→保存并生成→删图；另有一次生成失败（交付评审证据不足）UI 如实呈现错误与重试。桌面 1280 与移动 375（无横滚）截图存档。

## 批次 3B2：项目工作区剩余 tab（发布/询盘/GEO/SEO，2026-12-20）

- [x] 发布与托管：审核状态/发布时间/访问地址（safeSiteUrl）、发布门禁三项与说明、上一版本提示、站点后台链接与站点管理员、发布/重新发布/回滚/取消发布（二次确认，旧版无确认框为本批补强；未确认时禁用+去预览确认）、站点健康（healthHtml 全语义，files 三形态）、自定义域名绑定/DNS 记录/验证/解绑（二次确认）、数据导出 JSON 下载、月度报告（GEO/SEO 两分支文案）、续费申请（1/3/6/12 个月，无价格）（旧 renderPublish 行 1549-1809、healthHtml 行 1500-1548、safeSiteUrl 行 1491-1499）
- [x] 询盘：统计（已加载/最近提交）、七列表格、空状态旧文案、打开即标通知已读（旧 renderLeads 行 1810-1872；旧版无状态流转，未发明）
- [x] GEO 报告：演示 banner（如实标注「演示数据/接口预留，开通前不收费、不承诺排名」）、KPI 四卡、提及/引用趋势 SVG、平台表、竞品份额、引用来源、情感环形图、监测问题表、监测配置（六平台）、文章草稿（生成/复制，只出草稿不代发）、月度报告、积分账本（旧 renderGeo 行 1873-2276 + GEO_PLATFORMS；config/sync 响应优先 normalize overview，修复旧逻辑清空账本/KPI 的问题）
- [x] SEO 优化：健康分环、通过/待优化/需修复计数、检查结果（fail 优先排序+修复建议）、逐页表、目标关键词、修复预览 diff→确认应用到草稿/取消、内容检查、Search Console 未接入 banner 不编造排名（旧 renderSeo 行 2277-2607）
- [x] project.tsx 接线四 tab，删除占位卡

验证：`npx tsc --noEmit` + `npm run build` 全绿；本地真实后端（临时数据目录）+ 静态导出代理 `/api`、`/console/preview`、`/sites` 的 Playwright E2E 走通注册→建项目→材料（必填完整）→生成 ready（交付评审通过，视觉评审/模型文案 not_configured 如实显示）→确认→发布 tab 二次确认后实际发布被门禁拦截并原样显示原因（本地无 VISUAL_REVIEW_URL/模型配置，未能验证发布成功与站点 URL 打开）→域名绑定/验证（未通过如实）/解绑→月报→导出下载→续费申请待确认→询盘空状态（询盘接口因未发布返回 404，未能造询盘验证列表有数据态）→GEO 演示标注/配置保存/同步/5 篇草稿/月报/账本不被清空→SEO 审计 68 分 19 项/关键词/33 项修复预览并应用到草稿/内容检查 75 分。桌面 1280 与移动 375（四 tab 横滚溢出 0px）截图存档 shots/stage3b2-*。

## 批次 3C1：site-admin 站点后台上半（外壳+工作台+内容集合+媒体+样式，2026-12-20）

新页 `web/app/console/site-admin/page.tsx`（slug 走 `?slug=<slug>`，静态导出无动态路由；阶段 4 nginx 将 `/sites/<slug>/admin` 重写到此页，本批未改 nginx，旧 URL 仍由后端直服旧页兼容）。控制台项目头「站点后台」与发布 tab 链接改指新页（发布 tab 仍展示旧地址文案并注明兼容）。后端 `handleSiteAdmin` 零改动，API `/api/sites/<slug>/admin/**` 契约不变；后台不要求已发布（`ownProjectBySlug` 只验登录与组织归属），未发布态全功能可用，发布动作保留草稿→生成→确认→门禁纪律。未登录/站点不存在如实显示后端错误（「请先登录」/「站点不存在」）并给前往登录（带 next）/返回控制台入口。

- [x] 外壳与多标签页：侧栏 5 组 19 视图入口（分组折叠、询盘/提案 badge、站点名/slug、当前用户角色、返回控制台）、毛玻璃顶栏（发布状态点/草稿与已发布版本/预览/已发布时查看站点）、tabs 打开/关闭（工作台钉住、活动 tab 自动滚入可视区）、移动抽屉导航、toast、受控草稿状态（等价旧 collectDraft/saveDraft，切视图不丢未保存编辑）、publishFlow 发布流程条四步+pollJob 轮询（旧行 1-320、1142-1231）
- [x] dashboard 工作台：5 统计卡、发布流程、待办事项、访问统计未接入如实标注+最近询盘、最近操作（旧行 321-379）
- [x] content 内容管理：页面编辑/产品（产品卡、规格、图片类型与上传替换、虚拟图「虚拟产品仅供浏览」标注）/文章 tab，保存草稿 `PUT /draft`（旧行 380-452）
- [x] columns 栏目、tags 标签、links 友链、banners 横幅、articles 文章（collection 通用 CRUD：列表/分页/新增/编辑/删除确认、资产选择、显示/隐藏 pill，`POST|PUT|DELETE /cms/<collection>[/<id>]`，旧行 453-585）
- [x] style 风格管理：7 张风格预设卡+当前风格标记，应用 `PUT /style`（旧行 586-611）
- [x] media 媒体库：上传（类型/可见范围/来源/许可证/权利确认，`POST /assets`）、分类筛选、虚拟图标注、删除确认（被引用后端 409 原样显示）、分页（旧行 612-664）
- [x] leads 询盘管理、approvals 审批管理（3C2 已迁，见下）
- [x] agent AI 助手、agent-config 助手配置（3C2 已迁）
- [x] stats 统计、settings 设置、audit 日志审计（3C2 已迁）
- [x] model 内容模型、dict 数据字典（3C2 已迁）
- [x] members 成员、permissions 权限（3C2 已迁）

验证：`npx tsc --noEmit` + `npm run build` 全绿（新增 `/console/site-admin` 静态路由）；本地真实后端（临时 `CONSOLE_DATA_DIR`）+ 静态导出代理 `/api`、`/sites`、`/console/preview` 的 Playwright E2E 走通未登录错误卡→注册→建项目→材料→生成 ready→确认→项目头链接进新后台→工作台渲染（19 导航入口）→发布被视觉评审/模型文案门禁拦截原样显示→内容改首页主标题存草稿（API 回读一致）→产品规格名保留→文章/栏目/标签创建→媒体上传虚拟图（标注在）→横幅创建（选资产）→风格应用→占位视图如实标注+旧入口→tabs 关闭→站点不存在错误卡。桌面 1280 与移动 375（工作台/内容/媒体/风格横滚溢出 0px）截图存档 shots/stage3c1-*。gpt-6.3-astra 评审桌面 8.2/移动 7.5，必须修项（规格 label/name 兼容、移动统计双列、活动 tab 滚入）已修并复跑 E2E。未验证：发布成功态（本地无视觉评审/模型配置，门禁拦截为预期）、已发布站点后台的查看站点/回滚、产品图片上传替换与媒体删除的实际点击（代码按旧契约，未在 E2E 点）。

## 批次 3C2：site-admin 站点后台下半（剩余 11 视图，2026-12-20）

新文件 `web/components/console/site-admin-views2.tsx`（leads/agent/approvals/stats/agent-config + proposalCard）与 `site-admin-views3.tsx`（settings/audit/model/dict/members/permissions）；外壳删除 PlaceholderView，19 视图全部真渲染，无占位。后端零改动，写操作走旧 `/api/sites/<slug>/admin/**` 与 `/api/org/members` 契约。

- [x] leads 询盘管理：状态筛选 seg+计数、搜索、分页 10、七列表格、详情展开（mailTo/状态历史）、跟进状态+备注保存 `POST /leads/<id>/status`（旧行 665-720）
- [x] agent AI 助手：指令提案 `POST /agent`、批量导入（图片/资料文件+粘贴文本，中文文件选择、类型/2MB 校验）`POST /agent/import`、批量操作六 preset `POST /agent/batch`、提案卡（diff 修改前/后标签、导入预览表卡片化可编辑+保存 `PUT .../import-items`、确认/拒绝/撤销，确认只写草稿纪律文案照旧；确认/拒绝补二次确认框，旧版无，为补强）（旧行 721-814）
- [x] approvals 审批管理：待审批提案卡+已处理表格分页 10（旧行 815-836）
- [x] stats AI 统计：5 卡（访问量「未接入」如实）、询盘/提案分布 meter、内容与生成明细（含生成额度条件行），数字全来自后端 stats/本地集合兜底，不编造（旧行 837-882）
- [x] agent-config Agent 配置：enabled/autoDraft/语气/禁止话题/长期指令，requireApproval 固定开启不可关闭，`PUT /cms/agent-config`（旧行 883-902）
- [x] settings 系统配置：站点信息 dl、SEO/页脚/ICP/favicon/联系方式显示，canManageSettings 只读态，`PUT /cms/settings`（旧行 903-940）
- [x] audit 日志审计：搜索（操作人/操作/来源/字段）、分页 15、五列表格（旧行 941-954）
- [x] model 数据模型 / dict 数据字典：旧版即只读说明（SCHEMA 11 组 / 枚举 9 组全量照抄），无增删、无 key 字段，未发明 CRUD（旧行 955-1084；dict 风格组 corporate 标题沿新版 STYLE_PRESETS「集团动态」，旧 PRESETS 为「企业官网」）
- [x] members 用户管理：邀请成员（初始密码不回显）`POST /api/org/members`、成员表、移除确认 `DELETE /api/org/members/<id>`、仅所有者提示（旧行 1085-1108）
- [x] permissions 权限配置：我的账号、角色权限对照 8 行、AI 助手尾注（旧行 1109-1141）

验证：`npx tsc --noEmit` + `npm run build` 全绿；本地真实后端（临时 `CONSOLE_DATA_DIR`）+ 静态导出代理 Playwright E2E：注册→建项目→材料→生成 ready→确认→进后台逐一打开 11 视图真渲染并实际操作——询盘（本地未发布无访客询盘，临时数据目录种子 1 条后测详情/状态改已回复+备注保存）、agent 指令出提案（本地无模型，后端「安全整理」如实呈现）+粘贴文本批量导入出预览表、approvals 确认 1/拒绝 1、stats 真实数字、agent-config 与 settings 改后保存并 API 回读一致、audit 21 条+搜索、model/dict 只读渲染、members 邀请后移除、permissions 渲染。桌面 1280 与移动 375（11 视图横滚溢出全 0px，表格容器内横滚带「可左右滑动」提示）截图 shots/stage3c2-*。gpt-6.3-astra+max 评审桌面 8.1/移动 6.6，必修（移动提案卡标题挤压、pill 换行、文件选择英文、diff 前后标签）已修并复跑 E2E；评审第 5 项「已处理提案摘要仍含待确认时态」为后端 summary 原文，旧版同，未改前端数据。未验证：真实模型提案（本地无模型配置）、已发布站点访客询盘全链路、非 owner 成员登录后的只读态实际点击。

## 阶段 3 全量核对（2026-12-20，3C2 完成时）

对照旧 `app.js` 全部 render 函数（shell/auth/dashboard/project/materials/generate/publish/leads/geo/seo/sku + 通知/成员）与 `site-admin.js` VIEWS 19 视图逐项核对：3A/3B1/3B2/3C1/3C2 清单已覆盖全部视图与动作，无未迁功能项、无占位视图。遗留为阶段 4 事项：生产 nginx 路由切换（`/sites/<slug>/admin` 重写新页）、旧前端下线与回滚演练；及各批验证段落中如实标注的本地未验证项（发布成功态、真实模型、已发布站点链路等）。

## 阶段 4 批次 4A：生产切换准备（2026-12-20，只准备未切生产）

详见 `docs/next-migration-stage4.md`（生产只读核查、切换设计、本地实测、4B 步骤、风险）。

- [x] 生产只读核查：atcode vhost/root/证书、lanfeng 与 wildcard 独立 vhost、控制台容器 healthy、磁盘 avail 9.7G/内存 available 1.0Gi、旧官网无 autoupdate timer（手动同步）、koda 权限边界
- [x] CI `.github/workflows/web-build.yml`：npm ci + tsc + next build + 产物校验 + tar.gz/sha256 artifact；本地干净副本等价命令全绿（Actions 本体待推送触发确认）
- [x] nginx 新配置 `official-site/deploy/nginx-atcode-next.conf` + 回滚配置 `nginx-atcode-legacy.conf`（现行生产逐字）；本地编译 nginx + 真实后端 51 项路由断言全过（9 页/.html 301/console/site-admin/preview/api/sites admin 302/404 不回退/缓存与安全头/gzip）
- [x] 部署/回滚脚本 `ops/deploy-web.sh`、`ops/rollback-web.sh`：版本目录+current/active 软链、nginx -t+reload、健康检查、失败自动回滚；本地全周期实测通过（首轮抓到 bash 子串与 Location 绝对 URL 两 bug 已修）
- [x] robots.txt/sitemap.xml 补齐（web/public/）；全站统一页脚组件；生成站移动导航/hero/marquee 修复
- [x] 截图评审门 ≥8.5：批次4A3 修复剩余 5 项（首页托管披露/预览图/能力卡间距、materials 留白与底栏避让、generate 移动预览 y=567px）并复评，首页桌面8.6/移动8.7、materials桌面8.8/移动8.6、generate移动8.6，抽查能力8.7/8.9、generate桌面8.6；**评审门通过 34/34**，4B 仍须 CI artifact 一致+用户确认切换窗口
- [ ] 阶段 4B：生产切换（root 一次性 include 包装 + koda 一条命令部署）、回滚演练、旧前端下线
