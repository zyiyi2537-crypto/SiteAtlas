# 生产就绪探针（2026-12-22，burn round 5 worker C）

> 结论先行：**外部可观察面全部通过；生产门禁配置仍不可验证（盲测 P0-1 未关）**——
> 线上 `/healthz` 只回 `{ok, service}`，不带门禁 presence。本轮已把代码侧缺口补上
> （healthz gates 布尔值 + 视觉评审 rubric 透传，见下），但**未部署**（本轮禁止 deploy），
> 部署后重跑探针才能把 P0-1 从 unverifiable 变成 pass/fail 实测。未部署的修复不算已验证。

## 1. 探针

`scripts/prod-readiness-probe.mjs`（`npm run probe:prod`，零依赖 Node）：
只读外部检查——仅 GET/HEAD + TLS 握手，无凭据、无 POST、无生产写（不建账号/项目/询盘）。

覆盖：官网首页/GEO 页、控制台页、lanfeng、http→https 重定向、未知子域名
（通配 DNS/TLS/路由存活且未知 slug 404 fail-closed）、三张证书有效期、
安全头、未授权边界（`/api/auth/me` 401；`/api/platform/metrics` 403=令牌已配 /
503=未配 / 200=泄漏）、`/healthz` 存活 + `gates.*` 门禁 presence
（视觉评审配置/服务健康/rubric 版本对仓库 `VISUAL_RUBRIC_VERSION`、模型文案
主/备、交付评审、通知通道、GEO demo、SITE_DOMAIN、自定义域名路由）。

判定纪律：观察不到 = `unverifiable`，永不算 pass；`/healthz` 的 `ok` 只是控制台
存活，门禁就绪只看 `gates`。退出码 0=无 fail 且无 unverifiable blocker，1=有，2=用法错。
`--out DIR` 写 `prod-readiness-report.json/.md`。TLS 经 `HTTPS_PROXY` CONNECT 隧道
（直连 443 在部分网络会撞代理本身，误报 WRONG_VERSION_NUMBER）。

## 2. 生产实跑（2026-12-22 17:2x +08，未碰生产写）

`node scripts/prod-readiness-probe.mjs` → **verdict: not-ready，pass 14/27，fail 0，
warn 2，unverifiable 11**（exit 1）。

通过（14）：官网/GEO/控制台/lanfeng 均 200 且标记齐；http 301→https；
未知子域名 `probe-*.atcode.asia` 404；TLS 1.2 证书 atcode.asia 剩 33 天
（至 2027-01-24）、lanfeng 剩 83 天（2027-03-16）、通配 `*.atcode.asia` 剩 86 天
（2027-03-19）；`/api/auth/me` 未授权 401；`PLATFORM_ADMIN_TOKEN` 已配置
（metrics 未授权 403）；`/healthz` 200 ok + `Cache-Control: no-store` + HEAD 200。

警告（2）：官网与控制台响应**缺 HSTS**（frame=SAMEORIGIN/nosniff/referrer 齐）。
代码侧已给 `official-site/deploy/nginx-atcode-next.conf`（8 处 add_header 位置全补，
nginx location 定义 add_header 即不继承 server 级）与 `console/deploy/nginx-wildcard.conf`
加 `Strict-Transport-Security: max-age=31536000; includeSubDomains`，随部署生效。

不可验证（11）：线上 healthz 无 `gates` 对象（10 项门禁 presence）且无 `releaseId`
（部署的是哪个 build 外部无法确认）——视觉评审配置/服务/rubric 版本、模型文案主/备、
交付评审、通知通道、GEO、SITE_DOMAIN、自定义域名路由均无法从外部确认。
这正是 P0-1 的实测形态：不是门禁没配，而是**配没配无从得知**。

## 3. 代码侧修复（本分支，未部署）

`console/server.mjs` `/healthz` 增加 `gates`（presence 布尔/枚举，零值/主机/模型名/令牌材料）：

- `visualReview`: url/token presence、`rubricVersionExpected`、以及内部视觉评审
  服务 `/healthz` 的白名单透传（reachable/ok/rubricVersion/chromium/model/token/
  busy/cached）。透传目标仅由运营者设置的 `VISUAL_REVIEW_URL` origin + 固定
  `/healthz` 路径派生，不带 auth、拒重定向、2s 超时、30s 缓存、响应截断+字段白名单；
  评审宕机时 healthz 仍 200（`ok` 仍只代表控制台存活，monitor 不受影响）。
- `modelCopy`: 主/备 provider presence（`providersFromEnv` 判定，与生成链同一口径）。
- `deliveryReview`: 本地管线门禁，无 env 开关。
- `notify`: configured/channel/state（`notificationChannelStatus` 同一口径）。
- `geo`: apiKey/workspace presence + demo 标记；`customDomainRouting.enabled`；
  `siteDomainConfigured`。
- `PLATFORM_ADMIN_TOKEN` presence **不**进 healthz：探针用未授权 metrics 的
  403/503 区分已足够，不必多公开一个布尔。
- 顶层 `releaseId`（`SITEATLAS_RELEASE_ID`，运营者设置如镜像 tag/日期，白名单字符，
  未设为 null）：探针据此确认观察到的部署 build。部署时应设置。
- 透传带 `observedAt`/`ageSeconds`、并发合并（inflight 去重）、URL scheme/userinfo 校验。

回归：`test/prod-readiness.test.js`（4 项：未配如实、透传 rubric+无密钥泄漏含
敌意多余字段白名单、评审宕机 healthz 仍 200 且不挂、探针只读构造）。

## 4. 关 P0-1 的剩余步骤（运营者/部署侧）

1. 合并本分支并部署控制台（+ 确认视觉评审镜像为当前 rubric）。
2. 重跑 `npm run probe:prod -- --out <dir>`：gates 十项应从 unverifiable 变为
   pass/fail 实测；任一 blocker fail（如视觉/模型未配、rubric 过期、通知通道未就绪）
   按报告 detail 修配置后复跑。
3. 探针可挂 monitor 定时跑（只读，exit 1 告警），与 `ops/monitor.sh` 的存活检查互补。

## 5. Astra 设计评审（gpt-6.3-astra max，streaming，2026-12-22）

采纳：HSTS/referrer 检查、healthz no-store 与 HEAD 一致性、TLS 版本下限、
透传 observedAt/ageSeconds + 并发合并 + scheme/userinfo 校验、releaseId 部署标识、
「未部署修复不算生产 pass」三段报告纪律（本文即按此分：生产实测 / 代码修复未部署 /
部署后复跑）。

未采纳（记录分歧）：Astra 建议公开 healthz 只回聚合 `releaseGateStatus`、细粒度
presence（含 token/model/GEO/webhook 布尔）一律隐藏。本轮任务范围明确要求
「gate config presence via safe endpoints」——P0-1 的关法就是外部能逐项确认哪道门禁
没配，聚合状态会把「哪项没配」重新变回不可见。取舍：presence 布尔/枚举公开，
值/主机/模型名/令牌材料零公开，平台令牌 presence 仍不公开（403/503 已足够）。
若将来公开面扩大，可再收敛为聚合状态 + 认证诊断接口。

Astra 盲点提醒（探针不覆盖、勿误读为已证）：healthz 报告配置 ≠ fail-closed 发布
真的被拒（需非生产环境逐门禁失败演练，blind harness nogates 模式已覆盖本地）；
单出口探针不代表所有 DNS/边缘节点一致；未知 slug 404 不证明租户间隔离。
