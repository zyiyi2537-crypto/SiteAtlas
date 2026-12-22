# Payload collections front-read + caps 可配置（burn5 D）

> 范围：audit + 代码修复，**不部署服务器、不合并**。共享 Payload 仍未部署；
> Lanfeng 前台仍是独立 pilot，本轮把「collections → 前台」接线做进共享的
> delivery/console 代码路径，生成站（及未来共享 Payload 同步）共用同一契约。
> 分支 `burn5/payload-caps`，基线 main@c9bc420。

## 审计结论（改前）

### Caps 12 产品 / 20 图：四层硬编码，改一层静默丢数据
- `console/server.mjs`：`MAX_PRODUCTS=12`、`MAX_ASSETS_PER_PROJECT=20`；
  sanitize 静默 `slice` 截断产品，资产上传显式报错。
- `src/delivery-service.js`：`products.slice(0, 12)` 再截一次。
- `web/components/console/materials.tsx` 两处 `>= 12`；
  `console/public/app.js` 两处 `>= 12`；media limit UI fallback 20。
- 无 env、无 per-project override。只调一层 → 其他层静默截断。

### Front-read 缺口：collections 大半字段到不了前台
- delivery `normalizeProject` 直读 `project.cms`（绕过 console 的
  `cmsMaterialsSummary`），且文章过滤是 `status !== "draft"` ——
  **scheduled（未到期）文章会泄漏到前台**。
- 只取 articles(title/summary/tags)、links、banners(title/subtitle/linkUrl)、
  settings(seoTitle/seoDescription/footerText/icp)。
- columns/tags 集合、article body/slug/columnId/coverAssetId、
  banner assetId 图片、settings seoKeywords/faviconAssetId/
  contactVisibility 全部被丢弃不渲染。

### Payload 侧三方词汇漂移 + 无租户字段
- schema collections = pages/products/cases/forms；
  adapter allowlist = pages/posts/media/categories/forms/globals；
  console CMS = articles/columns/tags/links/banners。无映射表。
- operation data 无 tenantId/projectId，readback 不校验租户；
  共享 Payload 一旦上线，忘写 where 即跨租户混读。
- console 侧 `ownProject/ownProjectBySlug` 已按 orgId 过滤（跨 org 404），
  但无专门测试覆盖 CMS/site-admin/资产跨租户。

## 修复

### 1. Caps 单一真相 `src/site-caps.js`
- 解析顺序：`project.limits.{maxProducts,maxAssets}`（运营/服务端设置）
  > env `SITEATLAS_MAX_PRODUCTS` / `SITEATLAS_MAX_ASSETS_PER_PROJECT`
  > 默认 12/20（无配置行为不变）。逐字段独立，带 `source` 溯源。
- 硬上限 clamp：产品 200、图片 500；非法值（非整数/≤0）回退下一层，
  不让坏 env 打挂生成。计数口径：产品按公开未删除产品数，
  图片按 `project.assets` 全量（含 internal，与上传口径一致）。
- `project.limits` 客户端不可写：`validateProjectFields` 与所有
  materials/content sanitizer 都是字段白名单，从不复制 `limits`
  （测试：建站/PATCH 传 `limits:{maxProducts:999}` 被忽略）。
- 超限显式拒绝，不再静默截断：materials PUT / site-admin draft PUT
  超 cap → 400 明示上限；delivery 存量超 cap → `CAP_EXCEEDED`
  + recovery guidance（删除或联系服务方提上限）。内部 sanitize
  保留 slice 仅作防御兜底，边界已先拒绝。
- API 暴露：`publicProject.limits`、`siteAdminPayload.limits`
  （含 source）；web materials 与 legacy console 从 API 读
  `maxProducts`，12 仅作旧 API 显示 fallback，服务端仍复检。

### 2. Front-read 投影 `src/payload-collections.js`
- `PAYLOAD_COLLECTIONS` canonical 名单：
  pages/products/cases/forms/articles/columns/tags/links/banners/
  media/site-settings。CMS 名保持 1:1（不改 posts/categories）；
  settings 是 per-tenant collection，不是 Payload global（单例不分租户）。
- `buildFrontCollections(project)` 纯函数投影，publish-intent only：
  文章仅 `status=published`（draft/scheduled 排除，修泄漏）；
  columns/links/banners 仅 visible 且保 sort；tags 全量；
  settings 白名单字段（agentConfig 永不投影）；
  cover/banner/favicon 仅解析本站 public + plain filename 资产，
  internal/外站 asset id → null。
- 每 doc stamp `tenantId=orgId`（无 orgId 时 projectId 为边界）/
  `projectId`/`siteSlug`；`filterTenantDocs` 读过滤 fail-closed，
  `assertTenantDoc` 写抛错。
- delivery 改用投影渲染：banner 图（virtual 带「虚拟产品仅供浏览」）、
  article cover/column/body 展开/columns chips、head keywords meta +
  favicon；evidence 新增 articleBody/column/tag/bannerSubtitle/
  seoKeywords 角色并进 section evidence ids。
- `contactVisibility` 在产物层生效：contactLines、contact facts、
  meta description、plan hasContact 全过滤，隐藏渠道不出现在任何
  静态页。显式 `false` 才隐藏，缺失默认可见（与 console
  `sanitizeCmsSettings` 默认 true 一致；astra 建议的 fail-closed
  会让存量站联系方式无故消失，未采纳，理由记此）。
- 发布 hash 覆盖：`materialsHash` 本就含 cms 全量 + assets，
  新渲染字段全部源于 cms/assets，确认绑定不失效。

### 3. Schema + adapter 租户契约
- `planPayloadSchema`：每 collection 必填 `tenantId`/`projectId`
  (+`siteSlug`)；新增 `cmsCollections` 与 `allCollections` 并集；
  globals 只剩 navigation（移除 siteSettings global）；
  `rules.tenantScoped=true`。strategy `collections` 列表不变，
  旧消费者契约不破。
- adapter allowlist = `PAYLOAD_COLLECTIONS`（旧 posts/categories/
  globals 拒绝）；新增 `upsert_cms` operation type。
- `createDraft` 与 HTTP backend `apply` 必须带可信 tenant 上下文
  `{tenantId, projectId}`，无则 `TENANT_SCOPE_MISMATCH` 拒绝，
  不提供无租户兼容开关。operation data 可省略 stamp（注入），
  stamp 与可信上下文不一致拒绝；readback 校验 tenant 字段。
  身份来自服务端记录（`src/server.js`/`orchestrator.js` 从 run
  构造并覆盖 client input），不来自 operation data。
- `computePayloadRequestHash` 含 tenantId/projectId，
  server expected hash 与 receipt 同口径。

## 测试
- 新增 `test/payload-caps-tenant.test.js`（10 个）：caps 解析/
  clamp/回退、front 投影泄漏面、tenant guards、manifest 三方一致、
  adapter 无 tenant/外 stamp/旧 collection 拒绝、HTTP readback
  外租户拒绝、delivery 渲染 + 隐藏邮箱全站不出现、15 产品
  raised-cap 保留 / 默认 cap `CAP_EXCEEDED`、console 跨 org
  project/materials/assets/site-admin/CMS 读写删全 404、
  env cap 3/2 显式拒绝 + 客户端 limits 被忽略。
- `test/core.test.js` adapter/backend 用例更新为带 tenant 契约
  （含请求体 stamp 断言）。
- 回归：delivery/cms-admin/cms-burn4/console/security/site-ops/
  agent-api/console-p0/p1 通过；core 4 个 Docker sandbox 用例因
  root 环境失败，stash 验证 main 同样失败（既有，非本轮）。
  web `tsc` 未跑（worktree 无 web node_modules），改动为可选字段
  + 数字读取，合并前需在有工具链环境补跑。

## Astra 评审（gpt-6.3-astra max，streaming）
- 设计评审一次（9,300 tokens）；diff 评审一次（7,708 tokens）
  模型自称无工具未给结论，未采信为通过——其点名的核查项
  （sitemap/SEO 出口、globals 消费者、hash 两端）已人工核：
  sitemap 为固定路径不含文章、schema globals 无消费者、
  server/adapter hash 同含 tenant。token 记录见
  `docs/burn5-payload-token-ledger.json`（relay usage 原样，
  合计 17,008 tokens）。
- 采纳：scheduled 泄漏全入口修复、租户上下文可信来源、settings
  白名单、超限显式拒绝、collection canonical 命名、settings
  非 global、无租户 adapter 拒绝、跨 project（同 org）隔离测试。
- 未采纳：contactVisibility 缺失 fail-closed（理由见上）。

## 仍未做（诚实状态）
- 共享 Payload 未部署：本轮是代码契约 + 测试，不是服务器接入；
  Payload access control 仍需部署时按 tenantId/projectId 定域。
- Lanfeng pilot 前台未改（独立分支/部署面）；它读 collections
  需在 pilot 分支接 `buildFrontCollections` 或等共享 Payload。
- 文章详情页/栏目页路由未建：body 以 home 卡片展开呈现，
  slug 已投影保留给未来路由。
- caps 硬上限 200/500 未经存储/构建耗时校准，运营提上限前应实测。
