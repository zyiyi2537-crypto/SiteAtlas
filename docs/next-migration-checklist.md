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

## 批次 3B2：项目详情其余 tab（未迁）

- [ ] 发布 tab：发布/回滚、自定义域名绑定与验证、导出、月报、续费（旧 renderPublish 行 1549-1809、healthHtml 行 1500-1548）——本批为如实占位卡
- [ ] 询盘 tab（旧 renderLeads 行 1810-1877）——本批为如实占位卡
- [ ] GEO tab（旧 renderGeo 行 1878-2276）——本批为如实占位卡
- [ ] SEO tab（旧 renderSeo 行 2277-2607）——本批为如实占位卡

## 批次 3C：site-admin 站点后台（未迁）

旧 `console/public/site-admin.js` 全部视图未迁：

- [ ] 外壳与多标签页（shell/render、多 tab 打开与关闭）
- [ ] dashboard 数据概览
- [ ] content 内容管理（页面/产品/文章 tab）
- [ ] columns 栏目、tags 标签、links 友链、banners 横幅（collection 视图）
- [ ] style 风格、media 媒体库
- [ ] leads 询盘管理、approvals 审批管理
- [ ] agent AI 助手、agent-config 助手配置
- [ ] stats 统计、settings 设置、audit 日志审计
- [ ] model 内容模型、dict 数据字典
- [ ] members 成员、permissions 权限

## 阶段 4（未开始）

- [ ] 生产切换（nginx 路由）、旧前端下线与回滚演练
