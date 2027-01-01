# SiteAtlas 客户控制台（全自动托管 MVP）

客户自助、创始人不手工执行：注册开通（S0）→ 提交材料（S1）→ 自动生成
（S2/S3）→ 预览确认 → 一键发布（S4）→ 托管与自助运营（S5）→ 询盘收件箱
→ GEO 报告（S6，未开通时诚实空状态）。

零依赖 Node 24（`node:http`），适配 1.8 GiB 服务器。生成走交付核心
`src/delivery-service.js` 的 `runDeliveryPipeline`（证据 → 规划 →
组件库 → 模型文案 → 交付评审 → QA），控制台负责账号、材料、任务、
预览确认、发布门禁与回滚。

无通配 DNS 的路由约定：

| 路径 | 内容 |
| --- | --- |
| `/console`、`/console/*` | 控制台 SPA（毛玻璃圆角 UI，中文） |
| `/console/preview/<projectId>/<page>` | 登录态站点预览（桌面/移动切换在控制台内） |
| `/api/*` | 控制台 API + 公开询盘接口 |
| `/sites/<slug>/`、`/about`、`/products`、`/factory-quality`、`/contact` | 已发布客户站点 |
| `/sites/<slug>/admin` | 每站后台（中文）：草稿编辑、产品图片、生成/确认/发布、询盘收件箱、运营助手、操作记录；未登录跳控制台登录（带 `next` 回跳），其他组织/不存在的 slug 一律 404 |
| `/sites/<slug>/assets/<file>` | 已发布站点图片 |
| `/healthz` | 健康检查：`ok` 只代表控制台存活；`gates.*` 回门禁配置 presence 布尔值（视觉评审 url/token+服务 rubric 透传、模型主/备、交付评审、通知通道、GEO、域名路由），零密钥材料，供 `npm run probe:prod` 外部核实（见 `docs/PROD-READINESS.md`） |

## 运行

```bash
# 本地（仓库根目录）
PORT=3330 CONSOLE_DATA_DIR=./console-data node console/server.mjs
# 打开 http://127.0.0.1:3330/console

# Docker（构建上下文必须是仓库根目录，镜像内含 src/ 交付核心）
docker build -f console/Dockerfile -t siteatlas-console .
docker run -d --name siteatlas-console \
  -p 127.0.0.1:3330:3330 \
  -v /var/lib/siteatlas-console:/data \
  siteatlas-console
```

生产重部署用 `console/deploy/redeploy.sh`（root 运行）：密钥只存
服务器 `/etc/siteatlas/console.env`（0600），经 `--env-file` 注入，
不进镜像/仓库/日志；无此文件时模型/视觉门禁为 `not_configured`。

nginx 把 `/console`、`/api/`、`/sites/` 与 `/healthz` 反代到
`127.0.0.1:3330`，官网静态站继续占 `/`；注意透传
`X-Forwarded-Proto`（决定会话 Cookie 的 `Secure` 标记），且
`X-Real-IP`/`X-Forwarded-For` 必须由 nginx 覆写为 `$remote_addr`
（绝不透传/追加客户端自带值，否则限流可被伪造 IP 绕过；控制台
只信任 `X-Real-IP` 或 XFF 最后一项）。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3330` | 监听端口（`0` = 随机端口，启动日志打印实际端口） |
| `HOST` | `0.0.0.0` | 监听地址 |
| `CONSOLE_DATA_DIR` | `./console-data` | 数据目录（见下） |
| `SESSION_SECRET` | — | 已移除（2026-12-17 审计修复）：会话是随机令牌、仅存 SHA-256 哈希，`db.json` 不再持久化任何密钥材料，设置此变量会被忽略 |
| `VISUAL_REVIEW_URL` | 未配置 | 视觉评审服务地址；未配置时生成报告如实记录 `not_configured`，不视为通过，且发布被拦截 |
| `MODEL_API_URL` | 未配置 | OpenAI 兼容模型接口（base 或完整 `/chat/completions` 地址）；与下两项任一缺失则模型文案为 `not_configured`，发布被拦截 |
| `MODEL_API_KEY` | 未配置 | 模型接口密钥；仅作 Authorization 头发送，绝不落盘/打日志 |
| `MODEL_NAME` | 未配置 | 模型名称 |
| `MODEL_TIMEOUT_MS` | `120000` | 模型请求超时（1000–300000） |
| `VISUAL_REVIEW_TOKEN` | — | 视觉评审服务的 Bearer 令牌（生产必填；服务无令牌时拒绝评审） |
| `VISUAL_REVIEW_TIMEOUT_MS` | `240000` | 视觉评审请求超时（15000–300000；含截图与视觉模型调用） |
| `VISUAL_REVIEW_MODEL` | `gpt-6.3-astra` | 视觉评审服务使用的视觉模型（与 `MODEL_API_URL`/`MODEL_API_KEY` 共用接口） |
| `ADMIN_EMAILS` | 未配置 | 管理员邮箱白名单（逗号分隔）：组件反馈评审队列（`/api/admin/component-feedback`）与续费确认（`/api/admin/renewals/:orgId/confirm`）仅管理员可用；未配置时如实返回 403，不对客户开放 |
| `CUSTOM_DOMAIN_TARGET` | `atcode.asia` | 自定义域名 CNAME 指向目标 |
| `CUSTOM_DOMAIN_ROUTING_ENABLED` | 未配置 | `1` 表示自定义域名路由+HTTPS 证书已由运维开启，TXT 验证通过后状态才为「已开通」；否则如实停留在「已验证，待开通」 |
| `SMTP_HOST` / `SMTP_FROM` | 未配置 | 邮件通道（询盘通知、密码重置）：两者齐备才启用 SMTP 发信；未配置时邮件进 outbox 如实标记未发送，绝不假装已发 |
| `SMTP_PORT` / `SMTP_SECURE` | `587` / 未配置 | `465`+`SMTP_SECURE=true` 为隐式 TLS；默认 587 STARTTLS 必需；明文仅 `SMTP_ALLOW_PLAINTEXT=1` 显式允许 |
| `SMTP_USER` / `SMTP_PASS` | 未配置 | SMTP 认证（阿里云邮件推送：用户名=发信地址，密码=控制台设置的 SMTP 密码）；仅经服务器 env-file 注入，绝不进仓库/日志 |
| `NOTIFY_WEBHOOK_URL` | 未配置 | 通知 webhook（优先于 SMTP）；旧名 `MAIL_WEBHOOK_URL` 兼容 |

邮件通道推荐阿里云邮件推送（DirectMail）：个人实名可开通、支持 SMTP，
每主账户共 2000 封免费（每天最多免费 200 封），超出 2 元/千封。
开通步骤：阿里云控制台开通邮件推送 → 新建发信域名（如 `mail.atcode.asia`）
→ 按控制台给出的记录在 DNSPod 添加 TXT/SPF/DKIM/DMARC/MX/CNAME 并验证
→ 创建发信地址（如 `noreply@mail.atcode.asia`）并设置 SMTP 密码与回信地址
→ 服务器 env-file 写入 `SMTP_HOST=smtpdm.aliyun.com`、`SMTP_PORT=465`、
`SMTP_SECURE=true`、`SMTP_USER=SMTP_FROM=发信地址`、`SMTP_PASS=SMTP 密码`
→ 重启 console 后用密码重置/询盘各发一封验证送达。腾讯云 SES 自
2026-03-02 起新开通的个人实名账号不再支持 SMTP 发信（仅 API/控制台），
与现有 SMTP 链路不兼容，不推荐。

## 每站后台（共享多租户服务，非 Payload）

生产机只有 1.8 GiB 内存，每站一个 Payload 实例不可行；每站后台是
共享控制台服务上的独立站点级界面 `/sites/<slug>/admin`，用现有
控制台账号登录，按组织做租户隔离（跨组织 404），所有变更接口要求
CSRF。每个项目在 `db.json` 内带结构化站点内容：

```
project.siteContent = {
  draft, draftRevision,          // 草稿（materials 镜像草稿供生成）
  published, publishedRevision,  // 已发布快照（发布时记录，含图片清单）
  proposals: [...],              // 运营助手提案，待客户确认
  audit: [{at, actor, action, fields, source}],  // 内容变更可追溯
}
```

旧项目在启动/首次使用时从 materials/assets 自动迁移（已发布站点以
当时材料记为已发布快照；旧版本哈希在输入未变时自动重绑，不强制
重新生成已确认版本）。可编辑：首页主标题/介绍、关于我们介绍、
联系方式、公司/品牌/卖点/目标客户/禁止内容、产品（名称/介绍/
规格/图片）。产品图片分真实/虚拟：虚拟图（素材或占位）在生成前台
带清晰标注「虚拟产品仅供浏览」，在后台上传真实照片替换并重新
发布后标注消失。**保存草稿永不影响线上站点**：草稿只镜像到
materials 供生成，线上 HTML 与图片只在「生成预览 → 客户确认 →
三道门禁全过 → 发布」时原子换入；草稿专属上传的图片不对外公开，
已发布快照中的图片不能从草稿侧删除。回滚同时换回已发布内容快照。

运营助手只拟草稿、永不发布：`POST .../admin/agent {instruction}`
生成待确认提案（配置了 `MODEL_*` 时用模型拟定并做数字/价格/认证/
禁止内容安全校验，校验不过或未配置模型时走确定性安全整理：只
重组现有事实或应用指令中客户明示的文案，缺材料标记
`needsMaterial`，绝不编造价格/认证/数字；助手也不能把虚拟图改标
为真实图）。客户确认提案才写入草稿，拒绝即丢弃；提案基于的草稿
版本已变更时确认会被 409 拦截、需重新拟定。发布仍必须走生成 →
预览 → 确认 → 门禁全流程。

CMS 后台与助手队列（burn4，全部草稿侧）：

- **批量操作 + 撤销**：`POST .../admin/cms/:collection/bulk`
  （文章 delete/status/column/tags-add/tags-remove，栏目/链接/横幅
  delete/visible，标签 delete）整批校验、整批执行；单条增删改与
  批量操作都记入操作历史（最近 30 条，`GET .../cms/operations`），
  `POST .../cms/undo {operationId}` 按快照恢复。条目在操作后又被
  修改、slug/标签名被重新占用、栏目/标签被新内容引用时撤销返回
  409，绝不覆盖新修改；标签删除级联解除的文章标签一并恢复。
- **文章定时（草稿）**：`status:"scheduled"` + `scheduledAt`，不进
  发布意图摘要。**没有后台定时器，不会自动上线**：
  `POST .../cms/articles/release-due` 把到期文章设为待发布（可撤销），
  之后仍走生成 → 确认 → 发布。payload `scheduling.autoPublishConnected`
  恒为 `false` 并带说明。
- **媒体库**：`GET .../admin/assets` 返回每张图的使用引用
  （产品/横幅/封面/favicon/已发布快照）、未使用筛选与名额汇总；
  `PATCH .../assets/:id` 改 alt/可见范围（真实/虚拟类型属来源记录，
  不能直接改）；上传按 SHA-256 返回 `duplicateOf` 重复提示（不拒绝）；
  `POST .../assets/bulk-delete` 整批校验（有引用整批不删并列出拦截
  原因），文件删除不可恢复、无回收站。CDN/转码未接通，图片按原图
  保存与发布（`media.cdnConnected:false`）。
- **审批队列与任务历史**：提案同时绑定草稿版本与 CMS 哈希，任一
  变更即过期——`GET .../approvals?state=&limit=&offset=` 返回
  `stale/staleReason/canConfirm`，确认过期提案 409 拦截（不再覆盖
  新 CMS 修改），撤销同样校验确认后的 CMS 哈希。
  `POST .../agent/proposals/bulk-reject {ids|staleOnly}` 可批量拒绝；
  **不支持批量确认**（确认一份后版本变化，其余逐份核对）。
  `GET .../agent/tasks` 为轻量任务历史（上限 200 条，自本功能上线
  起记录，更早仅回填现存最近 50 份提案）。
- **Agent 配置生效**：`enabled` 默认开、所有者显式关闭后新的提案
  拟定与确认返回 403（拒绝与直接编辑不受影响；旧版装饰性默认
  `false` 无 `configuredAt` 标记时按未配置处理，不误锁存量站点）；
  语气/长期指令进入模型提示，禁止话题做短语拦截（非语义保证）。
  `autoDraft` 主动拟稿未接通后台定时任务，payload/UI 如实标注。
- **能力状态**：payload `capabilities` 明示 Payload 同步未接通
  （当前为草稿镜像）、调度 manual_only、媒体 CDN/转码未接通、
  审批 single_stage、访问量未接通，UI 按此文案展示，不冒充完整后台。

## 数据布局（`CONSOLE_DATA_DIR`）

```
db.json                    用户/组织/订单权益/项目/任务/询盘/会话（原子写：临时文件+rename）
assets/<projectId>/        客户上传图片（PNG/JPG/WebP，魔数校验，≤2MB，≤20 张）
generated/<projectId>/     生成的 5 页静态 HTML（预览来源）
published/<slug>/          已发布站点文件（/sites/<slug>/ 来源）
published/<slug>.previous/ 上一发布版本（回滚目标，发布时原子换入）
official-inquiries.jsonl   官网询盘（兼容既有官网，逐行 JSON）
```

密码用异步 scrypt（`node:crypto`，上限 128 位，未知用户走 dummy
哈希防时序枚举，登录按邮箱失败限流）哈希；`db.json` 以 0600
权限原子写；控制台/API 响应带 CSP 与 `X-Frame-Options: DENY`
（预览页为 SAMEORIGIN 以便控制台内嵌）；生成先写暂存目录、QA
全过才换入预览，确认/发布绑定生成版本哈希，材料变更后必须
重新生成确认；视觉评审仅明确 `pass===true` 才算通过（畸形响应
fail-closed，`not_configured` 策略不变）。会话 Cookie `HttpOnly` +
`SameSite=Lax`（HTTPS 时加 `Secure`）；所有变更接口要求
`x-csrf-token`（登录/注册/`/api/auth/me` 返回）；认证与询盘接口限流；
项目按组织隔离，跨组织访问一律 404。

## API 一览

认证：`POST /api/auth/register {email,password,companyName}`（同时创建
组织与订单/权益记录：服务包结构、`priceStatus:"待定/开通后确认"`、
激活门标记，无假支付）、`POST /api/auth/login`、`POST /api/auth/logout`、
`GET /api/auth/me`。

项目：`GET/POST /api/projects`、`GET/PATCH/DELETE /api/projects/:id`
（slug 全局唯一并校验，含历史 slug 保留与 host 保留词，语言 zh/en，
颜色 `#rrggbb` 校验；未发布可改 slug，旧地址永久保留并 301 跳转，
已发布锁定并如实说明，见 `docs/cost-attribution-and-slug.md`）。
模型用量归集覆盖生成 / GEO 草稿 / 站点助手三条路径（token-only、
`price_pending`，价格待定不换算人民币），同见该文档。

材料：`PUT /api/projects/:id/materials`（公司/品牌/产品≤12/目标客户/
卖点/禁止内容，按 `docs/CUSTOMER-MATERIALS-CHECKLIST.md` 分类）、
`GET /api/projects/:id/completeness`（别名 `gaps`，返回明确缺口清单）、
`POST/GET/DELETE /api/projects/:id/assets[/:assetId]`（base64 JSON 上传）。

生成：`POST /api/projects/:id/generate`（202，异步任务
queued→evidence→planning→components→generating→review→qa→ready/failed，
含时间戳与日志）、`GET /api/projects/:id/generate`、`GET /api/jobs/:id`。
交付流水线生成 5 页静态 HTML，任务报告含证据条数/引用、所用组件与
组件库版本、交付评审与模型文案状态；文案只来自客户材料，缺项渲染
Pending 面板；QA 门禁：站内链接、询盘表单、每页 title/meta、跨页整段
重复、材料外价格/认证词、客户禁止内容、视觉评审（未配置如实记录）。
失败给出可操作原因，可修正材料后重试。

确认与发布：`POST /api/projects/:id/confirm {comment?}`、
`POST /api/projects/:id/reject {comment 必填}`、
`POST /api/projects/:id/publish`（必须已确认，且视觉评审、交付评审、
模型文案三道门禁全部实际通过——任一 `not_configured`/未通过都以 409
拦截并说明原因，预览确认不受影响；发布原子换入并保留上一版本；
开通站点后台账号记录 `{username: 客户邮箱, role: "site-admin",
provisionedAt}`）、`POST /api/projects/:id/rollback`（回滚到上一发布
版本，再次回滚可换回）、`POST /api/projects/:id/unpublish`（同时删除
上一版本）、`GET /api/projects/:id/health`（已发布文件 + 最近询盘）。

每站后台：`GET /api/sites/:slug/admin`（草稿/已发布快照/提案/
审计/询盘/图片一次返回）、`PUT /api/sites/:slug/admin/draft {content}`、
`POST /api/sites/:slug/admin/assets`（上传，`kind: real|virtual`）、
`POST /api/sites/:slug/admin/products/:productId/image`（已有
`assetId` 或新上传 `dataBase64` + `kind`，只改草稿）、
`GET /api/sites/:slug/admin/leads|audit`、
`POST /api/sites/:slug/admin/agent {instruction}`、
`POST /api/sites/:slug/admin/agent/proposals/:id/confirm|reject`、
`POST /api/sites/:slug/admin/generate|confirm|publish|rollback|unpublish`
（委托既有项目接口，同一交付流水线与 fail-closed 发布门禁）。
项目接口的 `publicProject` 带 `siteAdminUrl` 与 `siteContent` 摘要
（草稿/已发布版本、是否有未发布修改、待确认提案数）。材料接口
`products[].imageKind` 与 `materials.pages.{homeHeroTitle,
homeHeroIntro,aboutIntro}` 为后台字段的生成侧镜像；旧客户端不带
这些字段时保留草稿既有值（换图时按新图素材类型更新）。

询盘与 GEO：`POST /api/sites/:slug/inquiry`（公开，表单或 JSON；
字段 company/contactPerson/email/countryRegion/productLine/message/
consent，浏览器提交 303 回原页带 `?inquiry=received|error`）、
`GET /api/projects/:id/leads`（本组织）、
`GET /api/projects/:id/geo`（当前返回
`{status:"not_connected", reason:"独角兽GEO API key 未配置"}`，
不造假数据）、`POST /api/inquiry`（官网询盘兼容：company/
contactPerson/contact/need/message/consent + 蜜罐 `websiteUrl`，
追加 JSONL）。

## 证据红线

生成文案只来自客户提交的材料并做 HTML 转义；缺材料 = Pending 面板；
不编造价格、认证、案例、照片（无图时是设计的待补充占位）。QA 门禁
会拦截材料中不存在的价格/认证表述与客户声明的禁止内容。

## 已知缺口（诚实清单）

- **GEO 未接通**：独角兽 GEO API key 未配置，接口与 UI 都是空状态，
  无任何示例/估算数据。接入时按镜像优先原则拉到本地再分析。
- **视觉评审/模型文案未配置时不能发布**：`VISUAL_REVIEW_URL` 或
  `MODEL_API_URL`/`MODEL_API_KEY`/`MODEL_NAME` 未设置时对应门禁为
  `not_configured` 并写入任务报告，不冒充通过；可预览确认，发布被
  409 拦截并说明缺哪项。视觉评审配置后评审失败会使生成任务失败。
- **无在线支付**：订单/权益与激活门已记录（价格待定/开通后确认），
  激活门当前不拦截自助生成与发布；定价与支付方式决策后在此收口。
- **每站后台是共享服务、非独立 Payload**：`/sites/<slug>/admin`
  已上线（草稿/已发布快照、产品与图片、询盘、助手提案、审计），
  但登录仍是控制台组织账号——没有每站独立密码/角色/多成员权限；
  可编辑范围是结构化字段（5 页结构由交付流水线决定），不是自由
  页面编辑器。发布时记录的 `siteAdmin` 仍是开通记录（用户名=客户
  邮箱），与后台登录为同一账号。
- **运营助手能力有限**：无模型配置时只能做确定性整理（字段明示
  修改、卖点去重、简介首句补首页介绍等）并标记待补充材料；有模型
  时提案仍受安全校验与客户确认约束，助手永远不能发布。提案保留
  最近 50 条、任务历史最近 200 条、CMS 操作历史最近 30 条、审计保留最近 300 条。
- **单实例**：JSON 文件存储 + 进程内任务队列与限流，适合当前单机
  部署；多实例前需换数据库与外部队列。
- **自定义域名未做**：当前发布地址为 `/sites/<slug>/`；客户自有域名
  绑定（DNS/SSL）不在本 MVP 内。

## 测试

```bash
node --check console/server.mjs
node --test test/console.test.js
```

测试以临时数据目录在随机端口启动真实服务，覆盖：注册→登录→建项目
→材料→上传图片→生成轮询→预览→确认→发布→公开站点 5 页→询盘→收件箱、
租户隔离、未登录 401、CSRF 403、完整度缺口、官网询盘兼容与蜜罐、
英文站缺材料 Pending 且不编造；每站后台覆盖未登录跳登录/跨租户
404、草稿编辑不影响线上、虚拟图标注→真实图替换去标注、助手提案
（确定性与模型两种）确认/拒绝与待补充材料、审计记录、门禁发布
记录已发布快照、回滚换回快照、草稿图片不公开、已发布图片防删。
