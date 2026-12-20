# SiteAtlas Next 迁移：阶段4 批次4A「生产切换准备」

**状态：阶段4 批次4A 准备完成、4A2/4A3 必修修复+复评完成、4A4 首页品牌 slogan 恢复+复评完成（2026-12-20）；未切生产；截图评审门维持通过（34/34 项 ≥8.5，见 4A3、4A4 节）。4B 仍须 CI run 成功、artifact 与待切 commit 一致并校验 sha256、且用户明确确认切换窗口后方可切生产。**

**4B 切换前置门：**

- 官网 9 页与控制台 8 个视图的桌面、移动截图，每项最终评分均须达到 **≥ 8.5/10**；或用户明确豁免未达标项并记录。
- GitHub Actions run 成功，CI artifact 必须与待切 commit 一致，并完成 sha256 校验。
- 用户明确确认切换窗口后，方可执行生产切换。
- 截图评审门已于 4A3 通过（34/34 ≥8.5）；CI artifact 一致性与用户切换窗口确认仍为 4B 前置条件。

## 一、生产只读核查（2026-12-20 05:36 CST）

本节记录只读 SSH 核查结果；本批未对生产主机执行修改。

| 项目 | 已核实现状 |
|---|---|
| 服务器资源 | 阿里云实例 RAM 1.8 GiB，available 1.0 GiB；磁盘 40 GiB、available 9.7 GiB，已用 75%；swap 5 GiB。服务器永不编译、不安装依赖。 |
| atcode 主站 Nginx | `/etc/nginx/conf.d/atcode.conf`：80 端口负责 ACME 与 301；443 的 root 为 `/var/www/atcode-official`；`client_max_body_size 8m` 配置在 server 级；`^~ /console`、`^~ /api/`、`^~ /sites/`、`= /healthz` 反代至 `127.0.0.1:3330`，`X-Forwarded-For` 覆盖为 `$remote_addr`；`location /` 使用 `try_files =404`；静态后缀缓存 7 天；`= /index.html` 为 no-cache；安全头含 `nosniff` 与 `Referrer-Policy`。 |
| 主站证书 | `/etc/letsencrypt/live/atcode.asia/`；到期日 2027-01-24；`certbot-renew.timer` 正在运行。4B 不更换证书。 |
| 独立 vhost | `lanfeng.conf` 独立反代至 `3310`，使用独立证书；`wildcard.conf` 负责 `*.atcode.asia`，反代至 `3330`，使用通配证书。两者均独立于主站配置，切换时绝不触碰。 |
| 控制台容器 | `siteatlas-console` 为 healthy，监听 `127.0.0.1:3330`；`/healthz` 返回 200；atcode 与 lanfeng 首页均返回 200。 |
| 官网文件与更新机制 | 现行官网目录为 `/var/www/atcode-official`。repo 中有 `autoupdate.sh`，但服务器未安装该脚本，也没有旧官网 autoupdate timer；当前实际更新方式为手动同步。 |
| 文件所有权 | `/var/www` 与 `/etc/nginx/conf.d` 为 root 所有；`/var/www/atcode-official` 为 `koda` 所有。 |
| koda 权限边界 | `koda` 的 sudo NOPASSWD 仅包括 nginx、systemctl、certbot、tailscale、journalctl、tail、docker。`/opt/siteatlas` 是 root 所有的 pilot 分支 checkout；本批脚本不依赖该目录。 |
| 当前站点状态 | atcode 与 lanfeng 首页返回 200；控制台容器健康。 |

**与早期假设的出入：**

- 旧官网服务器上没有 autoupdate timer；repo 中存在脚本不代表生产主机已安装或启用。
- `client_max_body_size 8m` 位于现行 atcode 的 server 级配置，而非仅某个 location。
- lanfeng 使用独立证书，不是复用 wildcard 证书。
- 4B 不在服务器构建，也不在服务器安装任何依赖；artifact 由执行者在 VM 下载并 scp 到服务器。

## 二、切换设计

### 目录布局

一次性由 root 创建目录并交给 `koda:koda`，之后 koda 通过部署脚本管理 release 与软链：

```text
/var/www/atcode-web/
├── releases/
│   ├── <UTC时间戳>-<短sha或unknown>/
│   └── ...
├── current -> releases/<当前版本>
├── conf/
│   ├── nginx-atcode-next.conf
│   └── nginx-atcode-legacy.conf
├── active-server.conf -> conf/<next|legacy>
└── .deploy.lock
```

新静态站点的 Nginx root 为 `/var/www/atcode-web/current`。每个 release 是 CI tarball 解包后的不可变版本目录；部署会校验关键产物，再原子切换 `current`。`active-server.conf` 决定 include 的 next 或 legacy server 配置。`.deploy.lock` 由部署与回滚脚本共同使用，防止并行切换。

### include 包装、软链切换与权限取舍

root 在 `/etc/nginx/conf.d/atcode.conf` 留存带时间戳的原文件备份，并将该文件替换为唯一一行：

```nginx
include /var/www/atcode-web/active-server.conf;
```

初始时 `active-server.conf` 指向 `conf/nginx-atcode-legacy.conf`。root 执行 `nginx -t`、reload，并对照切换前响应逐项验证；初始行为与切换前一致。完成一次性初始化后，koda 可用一条部署或回滚命令原子替换软链、执行 `sudo nginx -t`、reload 与健康检查。

**已知安全取舍：**`active-server.conf` 位于 koda 可写目录，koda 因此能够改变被 Nginx include 的配置。此做法不扩大 koda 现有有效权限：koda 已有 `sudo docker`、`sudo systemctl` 与 `sudo nginx` 权限。仍将其记录为已知取舍，不视为无风险。

**备选方案：**每次切换均由 root 替换 `/etc/nginx/conf.d/atcode.conf` 中的配置文件或其软链，并由 root 执行 `nginx -t` 与 reload；不让 Nginx include koda 可写目录。该方案权限边界更清楚，但每次切换需要 root 介入。

### 路由表（旧站到新版）

| 请求路径/功能 | 旧站现状 | 新版设计 |
|---|---|---|
| `/` 与官网页面 | root `/var/www/atcode-official`，旧页面以 `try_files =404` 处理缺失路径 | root `/var/www/atcode-web/current`；首页及 `out` 中 8 个子页由静态文件提供，共 9 页 |
| `/<slug>.html` | 旧 `.html` 页面路径 | 301 到 `/<slug>/`；例如 `/capabilities.html` → `/capabilities/` |
| `/console` | `^~ /console` 反代 `127.0.0.1:3330` | 301 到 `/console/` |
| `/console/site-admin` | 由控制台后端处理 | 301 到 `/console/site-admin/` |
| `/console/`、`/console/site-admin/` | 控制台由容器提供 | 新版静态入口由 `current` 提供 |
| `/console/preview/…` | 由控制台后端处理 | `^~` 反代 `127.0.0.1:3330` |
| `/api/…` | `^~ /api/` 反代 `127.0.0.1:3330` | 保持反代至 `127.0.0.1:3330` |
| `/sites/<slug>/admin` | `^~ /sites/` 反代至控制台 | 302 到 `/console/site-admin/?slug=<slug>` |
| `/sites/…`（其余） | `^~ /sites/` 反代至 `127.0.0.1:3330` | 保持反代至 `127.0.0.1:3330` |
| `/healthz` | `= /healthz` 反代至 `127.0.0.1:3330` | 保持反代至 `127.0.0.1:3330` |
| `/_next/static/…` | 不适用 | 新版构建资源，immutable 长缓存 |
| HTML 与 RSC `.txt` | 旧版 `/index.html` no-cache，其余旧缓存规则见现行配置 | no-cache |
| 不存在路径 | `try_files =404` | 404，不回退首页 |

`/console/preview/`、`/api/`、`/sites/` 与 `/healthz` 的后端仍是现有 `127.0.0.1:3330`，不重启、不更换控制台容器。`/sites/<slug>/admin` 的跳转只保留 slug 参数，不保留原请求中的其他 query 参数。

### 缓存、安全头与静态文件

- 新配置为 `/_next/static/` 增加 immutable 长缓存；HTML 与 RSC `.txt` 使用 no-cache。
- 新配置新增 gzip 与 `X-Frame-Options`；原有 `nosniff`、`Referrer-Policy` 按新配置保留。以本批实际 nginx conf 为准逐项评审。
- 新产物补齐 `web/public/robots.txt` 与 `web/public/sitemap.xml`。
- 旧根目录中的 `app.js`、`brand.js`、`styles.css` 不会自动复制到新 root。切换后这些旧根路径若未包含在新版产物中会返回 404；新版页面应引用其自身构建资源。切换窗口内已经打开的旧页面若继续请求旧 `app.js` 等资源，可能 404；刷新页面后将使用新版 HTML 与资源。

## 三、本批产出文件清单

| 文件/产物 | 作用 |
|---|---|
| `.github/workflows/web-build.yml`（阶段4并行产出） | CI 构建 `web/out`，打包 `siteatlas-web-<sha>.tar.gz`，包根为 `out` 内容，并生成 `.sha256`；上传 GitHub artifact。 |
| `official-site/deploy/nginx-atcode-next.conf` | 新版 Nginx vhost 配置，root 指向 release current，包含新版路由、缓存与安全头设计。 |
| `official-site/deploy/nginx-atcode-legacy.conf` | 现行生产 atcode Nginx 配置逐字原样副本，用作初始 include 与快速回滚；不包含 lanfeng/wildcard 配置。 |
| `web/public/robots.txt`、`web/public/sitemap.xml` | 新站 robots 与 sitemap 源文件；构建后包含在 `web/out` 和 CI tarball 内。 |
| `components/site-footer.tsx` | 全站统一页脚组件，统一各页面的页脚内容与样式。 |
| `src/code-generator.js`、`src/delivery-service.js` | 生成站移动导航、hero 与 marquee 的修复说明；已修正生成站对应样式与结构。已发布客户站需重新生成才会应用这些修复。 |
| `ops/deploy-web.sh` | 校验并解包已有 tarball、同步 nginx conf；支持 `--stage-only`、原子切换、健康检查、失败自动恢复与旧 release 清理。 |
| `ops/rollback-web.sh` | 切换至 legacy、次新 release 或指定 release；执行 nginx 检查、reload、健康检查，失败时恢复操作前软链。 |

`nginx-atcode-legacy.conf` 应与核查到的现行 `/etc/nginx/conf.d/atcode.conf` 逐字一致；上线前由评审对原文件与该文件执行 `diff -u`。本批不改变 lanfeng、wildcard 或其证书配置。GitHub artifact 需要鉴权，服务器不保存 GitHub token；4B 由执行者在 VM 下载后 scp tarball 与 sha256 文件到服务器。

## 四、本地验证结果（执行者实测）

### 路由实测表

实测环境为本地编译的 nginx 1.27.3 与真实控制台后端（使用临时数据）。新配置只调整端口、root 与代理端口以适配本地环境；51 项断言全部通过。另以 legacy 配置在本地同样起服，旧站返回 200。

| 环境/路径或断言 | 实测结果 |
|---|---|
| 官网首页与 8 个子页 | 9 页均返回 200。 |
| 官网无尾斜杠路径 | 均按预期 301。 |
| 8 个 `.html` 路径与 `/index.html` | 均 301，并保留 query。 |
| `/console`、`/console/site-admin` | 均 301 到补尾斜杠路径，并保留 query。 |
| `/console/`、`/console/site-admin/` | 静态入口均返回 200。 |
| 未知 console 路径 | 返回 404。 |
| `/api/auth/me` | 未登录返回 401。 |
| `/healthz` | 返回 200。 |
| `/console/preview/` | 未登录返回 401，确认请求已反代至真实控制台后端。 |
| `/sites/<slug>/admin` 与 `/sites/<slug>/admin/` | 均 302 到 `/console/site-admin/?slug=<slug>`。 |
| `/sites/` 下其余路径（包括 `.css`） | 反代至后端并返回 404。 |
| 未知官网路径 | 返回 404，响应 body 不等于首页内容。 |
| `robots.txt`、`sitemap.xml`、`favicon`、RSC `.txt` | 均返回 200。 |
| `hero.mp4` Range 请求 | 返回 206。 |
| `/_next` js/css 资源 | 存在资源返回 200，缺失资源返回 404。 |
| HTML 与 RSC `.txt` 缓存 | 均为 no-cache。 |
| `/_next/static` 缓存 | 带 immutable。 |
| 安全头 | 配置的安全头均存在。 |
| CSS gzip | 请求返回 gzip 压缩内容。 |
| legacy 配置 | 本地同样成功起服，旧站首页返回 200。 |

### 部署与回滚脚本实测

| 用例 | 实测结果/日志摘要 |
|---|---|
| `--stage-only` | 成功完成 staging；未切换软链、未 reload。 |
| 正常部署与健康检查 | 全流程成功：sha256 校验、解包、关键文件校验、软链切换、`nginx -t`、reload、五项健康检查均通过。 |
| 首轮实测发现的问题 | 捕获并修复两个 bug：bash 子串语法错误、将 `Location` 绝对 URL 误判为不匹配。修复前流程触发自动回滚至 legacy，并验证旧站返回 200。 |
| `rollback-web.sh legacy` | 成功切回 legacy。 |
| `rollback-web.sh <release>` | 成功切回指定 release 对应的 next 配置。 |
| flock 并发锁拒绝第二个进程 | 未单独实测；代码路径存在。 |
| `KEEP_RELEASES` 清理并保留 current | 未单独实测；代码路径存在。 |
| sha256 错误拒绝部署 | 未单独实测；代码路径存在。 |
| 缺关键文件拒绝部署 | 未单独实测；代码路径存在。 |

### CI 等价命令实测

| 项目 | 实测结果 |
|---|---|
| 干净副本安装依赖 | `npm ci` 成功，安装 82 个包。 |
| TypeScript 检查 | `npx tsc --noEmit` 全绿。 |
| 构建 | `npm run build` 全绿。 |
| `web/out` 产物校验 | 15 个文件校验通过；`_next/static` 含 27 个 js 与 1 个 css 文件。 |
| tarball 根目录结构 | 校验通过，包根为 `out` 的内容。`sitemap.xml` 位于 tarball 内，不在 artifact 下载目录根目录。 |
| `.sha256` | 校验通过。 |
| GitHub Actions 本体 | 待本批推送后触发验证；4B 前须确认 run 成功，且 artifact 所属 commit 与待切 commit 一致。 |

### 截图评审分数

以下评分为首轮与第三轮（最终）分数。评审门要求桌面与移动端每一项最终分数均 ≥8.5。

#### 官网页面

| 页面 | 桌面首轮 → 最终 | 移动首轮 → 最终 | 最终结论 |
|---|---:|---:|---|
| 首页 | 8.6 → 8.8 | 8.1 → 8.7 | 通过。 |
| 能力 | 8.7 → 8.5 | 8.5 → 8.8 | 通过。 |
| 风格 | 8.8 → 8.6 | 9.1 → 9.1 | 通过。 |
| 行业 | 8.4 → 8.7 | 8.7 → 8.6 | 通过。 |
| 流程 | 8.5 → 8.3 | 8.8 → 8.2 | 未通过：流程卡留白。 |
| 对比 | 7.3 → 8.7 | 7.2 → 8.4 | 未通过：对比页移动信息密度。 |
| 服务包 | 8.4 → 8.6 | 8.6 → 8.7 | 通过。 |
| FAQ | 8.3 → 8.4 | 8.6 → 8.8 | 未通过：FAQ 边框。 |
| GEO | 8.2 → 8.2 | 8.4 → 8.3 | 未通过：GEO 标题口径与移动信息密度。 |

#### 控制台视图

| 视图 | 桌面首轮 → 最终 | 移动首轮 → 最终 | 最终结论 |
|---|---:|---:|---|
| login | 9.1 → 9.1 | 9.1 → 9.1 | 通过。 |
| dashboard | 8.6 → 8.4 | 8.1 → 8.7 | 未通过：桌面端下一步状态。 |
| materials | 8.0 → 8.2 | 7.9 → 8.3 | 未通过：前置区。 |
| generate | 7.5 → 8.1 | 6.8 → 8.5 | 未通过：桌面端预览优先级与预览内边距。 |
| publish | 8.2 → 8.8 | 8.3 → 8.6 | 通过。 |
| geo | 8.8 → 8.7 | 7.7 → 8.2 | 未通过：移动端信息密度。 |
| seo | 8.6 → 8.8 | 8.2 → 8.3 | 未通过：移动端信息密度。 |
| site-admin | 7.9 → 8.3 | 7.3 → 8.6 | 未通过：桌面端状态歧义。 |

第二轮移动端 GEO 曾报 4.0 分并指出叠印；执行者核对截图后确认属于误报，图面干净。

#### 三轮必修修复概要

- 全站统一页脚。
- 对比页改为静态封面，文案去绝对化。
- 统一 GEO 口径。
- 调整首页移动端构图。
- 控制台调整资料清单折叠、生成页重排、确认状态、门禁去重、到期口径、账本与 SEO 收敛。
- 修复生成站移动导航、hero 与 marquee。

#### 最终轮剩余必修项

- 流程卡留白。
- FAQ 边框。
- GEO 标题口径。
- 对比页与 GEO 页移动端信息密度。
- dashboard 下一步状态。
- materials 前置区。
- generate 预览优先级与预览内边距。
- site-admin 状态歧义。
- geo 与 seo 移动端信息密度。

**评审结论：截图评审门未通过。完成以上剩余必修并复评通过，或由用户明确豁免未达标项并记录之前，4B 不得切生产。**

#### 批次4A2 两轮修复与复评（2026-12-20）

第一轮按上列剩余必修逐项修复（流程卡留白、FAQ 边框、GEO 标题口径与移动密度、对比文案、dashboard 下一步状态、materials 前置区、generate 预览优先级、site-admin 状态歧义、console geo/seo 移动密度），复截 stage4e-* 全量复评：原 13 项未达标中 7 项过门（流程桌面8.9/移动8.9、对比移动8.6、GEO官网桌面8.7、dashboard桌面8.6、seo移动8.6、geo控制台移动第二轮8.7），仍未过及新扣分项进入第二轮（能力桌面间距与 GEO 文案、FAQ 手风琴容器、GEO 官网指标释义位置与配置入口、materials 保存栏与对齐、生成站 hero 内边距、generate 移动预览宽度、seo Sitemap 发布后核验口径、site-admin 查看门禁主操作、项目 tab 残字、publish 健康指标密度）。

第二轮复截 stage4f-* 全量复评最终分数：

| 组 | 分数 |
|---|---|
| 官网桌面 | 首页8.3、能力8.7、风格8.9、行业8.7、流程8.6、对比8.9、服务包8.7、FAQ8.6、GEO8.5 |
| 官网移动 | 首页8.3、能力8.9、风格9.1、行业8.6、流程8.9、对比8.7、服务包8.8、FAQ8.7、GEO8.6 |
| 控制台桌面 | login9.2、dashboard8.6、materials8.0、generate8.6、publish8.9、geo8.7、seo8.8、site-admin8.5 |
| 控制台移动 | login9.1、dashboard8.6、materials8.2、generate8.3、publish8.8、geo8.7、seo8.5、site-admin8.6 |

**4A2 后剩余未达标（5 项）与必修：**

- 首页桌面8.3/移动8.3：首屏与三步流程补首次公开发布须开通托管披露（副标题与第03步文案，移动加服务包链接）；桌面控制台预览图清晰度（局部高清素材）；移动能力卡图标-标题间距收至20–24px。
- materials 桌面8.0/移动8.2：底部吸附保存栏在全页截图中遮挡字段（实际视口复核：栏固定底部、内容可滚至栏上方，属全页截图合成问题为主，滚至末尾时上传按钮下沿仍被栏压住）；「品牌与联系」与「图片素材」之间约112px异常留白收回24px，底栏避让放滚动内容末尾。首个输入框实测桌面y=698、移动y=442（原882/885）。
- generate 移动8.3：预览画面约y=779，须压缩项目摘要、放大查看移至标题右侧、页面选择与设备切换同行，目标预览起点≤600px；去掉生成卡内重复确认提示。

生成站 hero 贴边根因已修：delivery 渲染用 `.sp-hero-grid` 而 themeCss 只给 `.sp-hero-inner` 内边距，现已补齐（已发布客户站需重新生成生效）。tsc+build 全绿，delivery 测试14/14，移动375横滚全0。

**评审结论（4A2）：截图评审门仍未通过（29/34 项 ≥8.5）。完成上述 5 项必修并复评通过，或由用户明确豁免并记录之前，4B 不得切生产。**

#### 批次4A3 剩余 5 项修复与复评（2026-12-20）

按 4A2 剩余必修逐项修复（设计/代码/评审均 gpt-6.3-astra + reasoning max，截图 stage4h-*/stage4i-*）：

- 首页：首屏副标题改为「上传材料，AI 生成可预览的网站；预览不等于上线，首次公开发布前需开通托管服务」，三步流程第 03 步改为「开通托管后发布」并同口径披露，移动首屏加「查看服务包」链接；桌面控制台预览图展示宽收至 960px；移动能力卡图标-标题间距收至约 20px。
- materials：「品牌与联系→图片素材」112px 异常留白收回约 24px；滚动内容末尾底部避让改为 5rem+安全区，保存底栏含 safe-area 内边距；实际视口滚到底实测上传按钮完整位于保存栏上方（桌面净空约 69px、移动约 45px）。
- generate 移动：项目摘要与共用项目壳移动端收紧、放大查看移至预览标题右侧、页面选择与设备切换同行、去重复确认提示；预览起点实测 y=567px（目标 ≤600px，桌面布局不变）。
- 防回归抽查发现生成站 hero 主标题在桌面预览 iframe 内因 reveal 动画 opacity 卡 0 不可见（stage4f 既有缺陷）：reveal 改为 fail-visible（内容默认可见，滚动进入时才播放入场动画），重新生成后主标题完整可见；已发布客户站需重新生成生效。

复评分数（stage4h，generate 桌面为修复后 stage4i）：首页桌面 8.6、首页移动 8.7、materials 桌面 8.8、materials 移动 8.6、generate 移动 8.6；抽查能力桌面 8.7、能力移动 8.9、generate 桌面 8.6，均无必修项。tsc+build 全绿，移动 375 横滚全 0。

**评审结论（4A3）：截图评审门通过，34/34 项 ≥8.5。4B 切换仍须 CI run 成功、artifact 与待切 commit 一致并校验 sha256，且用户明确确认切换窗口；本批未切生产。**

#### 批次4A4 首页品牌 slogan 恢复与复评（2026-12-20）

品牌 slogan「给材料，AI 建站，你确认上线」由用户于 2026-12-18 亲自确定，不可改写。4A3 为补充托管披露，将首页 hero 主标语改为「给材料，AI 建站，预览后再发布。」，并将勾选要点由「确认后发布」改为「开通托管后发布」。本批按阶段2 基线恢复 hero 主标语「给材料，AI 建站，你确认上线」，仅「上线」蓝色高亮，其余使用正文色。

**托管披露保留在非 slogan 位置：**

- hero 副标题：「上传材料，AI 生成可预览的网站；预览不等于上线，首次公开发布前需开通托管服务。」
- hero 勾选要点：保留「开通托管后发布」。
- 移动端：保留「查看服务包」链接。
- 能力卡：保留「托管与询盘」。
- 三步流程第 03 步：标题保留「开通托管后发布」，描述补入「由你确认后再发布」，保留用户确认动作。

**全站核对：** 对 `web/` 全目录执行 `grep` 核对，`capabilities`、`styles`、`industries`、`process`、`compare`、`packages`、`faq` 七页底部 CTA 与页脚 slogan 均为原样，未改动。`compare` 页 `metadata.description` 中的 slogan 变体「给材料，AI 生成完整网站，你确认后上线」对齐为「给材料，AI 建站，你确认上线。首次公开发布前需开通托管服务。」

**执行与验证：** 设计、文案、代码、评审均使用 `gpt-6.3-astra`（reasoning max）。`tsc` + `build` 全绿；移动端横向滚动为 0，hero 文案实测为恢复后的品牌 slogan。

**首页带图复评：**

| 评审项 | 截图 | 视口宽度 | 复评分数 | 必修项 |
| --- | --- | ---: | ---: | --- |
| 首页桌面 | `stage4j-site-home-desktop.png` | 1280 | 8.7 | 无 |
| 首页移动 | `stage4j-site-home-mobile.png` | 375 | 8.6 | 无 |

**结论：** 首页桌面、移动复评均 ≥8.5，无必修项；品牌 slogan 与托管披露共存，不会误导用户认为「确认即免费上线」。截图评审门维持通过（34/34 项 ≥8.5），本批仅更新首页两项复评分数，其余 32 项沿用 4A3 结论。**未切生产。** 4B 仍须 CI run 成功、artifact 与待切 commit 一致并校验 sha256、且用户明确确认切换窗口后方可切生产。

## 五、4B 执行步骤

以下命令是切换准备流程，不表示已执行。`<...>` 为执行者应替换的实际值。所有步骤按顺序执行；任一验证不符合期望即停止，不继续切流。**截图评审门已于 4A3 通过（34/34 ≥8.5）；开始 4B 前仍须核对 CI artifact 一致性并取得用户切换窗口确认。**

### 0. 核对前置门

- **执行者：VM/评审者与用户；不登录生产主机。**
- 确认官网 9 页与控制台 8 个视图的桌面、移动截图每项最终评分均 ≥8.5；如有未达标项，须先完成必修并复评通过，或由用户明确豁免并记录。
- 确认 GitHub Actions run 成功、artifact 的 commit SHA 等于待切 commit、artifact sha256 校验通过。
- 用户明确确认切换窗口。
- **验证命令/期望：**人工核对本文件第四节实测表（含 4A3 复评 34/34）、GitHub Actions run 与 commit、artifact 校验结果及用户确认记录；各项均明确通过。
- **失败处置：**任一项未通过，不开始 4B；完成修复、复评或取得并记录用户豁免后，重新核对 artifact 与其他前置条件。

### 1. VM 下载 artifact、校验并 scp

- **执行者：VM 上的 koda/发布执行者；此步不在生产服务器下载 GitHub artifact。**
- 在有 GitHub artifact 读取权限的 VM 上准备仓库、run 与目标 commit：

```bash
export REPO_DIR='<本地仓库目录>'
export REPO='<组织/仓库>'
export RUN_ID='<对应 CI run ID>'
export SHA='<待切 commit 的完整 SHA>'
export SERVER='koda@<服务器地址>'
export WORK_DIR="$HOME/siteatlas-4b-$SHA"
mkdir -p "$WORK_DIR"
```

- 使用已认证的 GitHub CLI 下载对应 artifact；下载目录中应有 tarball 与 `.sha256` 文件：

```bash
gh run download "$RUN_ID" --repo "$REPO" --name "siteatlas-web-$SHA" --dir "$WORK_DIR"
find "$WORK_DIR" -maxdepth 1 -type f -print
```

- **期望：**下载目录包含 `siteatlas-web-$SHA.tar.gz` 与其 `.sha256` 文件；`sitemap.xml` 位于 tarball 内，不要求出现在下载目录根目录；CI run 对应 commit 与 `$SHA` 相同。
- 校验 artifact 文件名与摘要：

```bash
export TARBALL="$WORK_DIR/siteatlas-web-$SHA.tar.gz"
test -s "$TARBALL"
sha256sum -c "$TARBALL.sha256"
export SHA256="$(awk 'NR==1 {print $1}' "$TARBALL.sha256")"
test "${#SHA256}" -eq 64
tar -tzf "$TARBALL" | rg '(^|/)sitemap\.xml$'
```

- **期望：**`sha256sum -c` 输出 `OK`；tarball 内含 `sitemap.xml`；校验对象正是待切 commit 的 tarball。
- 将 tarball、摘要、两个脚本与两个 nginx conf 传至 koda 家目录。服务器不保存 GitHub token：

```bash
ssh "$SERVER" 'mkdir -p /home/koda/siteatlas-4b'
scp "$TARBALL" "$TARBALL.sha256" \
  "$REPO_DIR/ops/deploy-web.sh" \
  "$REPO_DIR/ops/rollback-web.sh" \
  "$REPO_DIR/official-site/deploy/nginx-atcode-next.conf" \
  "$REPO_DIR/official-site/deploy/nginx-atcode-legacy.conf" \
  "$SERVER:/home/koda/siteatlas-4b/"
```

- **期望：**文件完整到达 `/home/koda/siteatlas-4b/`；服务器上不放 token，不在服务器编译或安装依赖。
- **失败处置：**校验或传输失败时停止；重新下载/传输并再次校验，不继续 root 初始化或切流。

### 2. root 一次性初始化目录与 include 包装

- **执行者：生产服务器 root。**
- **需要 root 的原因：**创建并设置 `/var/www/atcode-web` 所有权、备份并写入 root 所有的 `/etc/nginx/conf.d/atcode.conf`、执行 Nginx 配置检查及 reload。只操作 atcode 主站，不触碰 lanfeng/wildcard 配置。
- 创建部署目录并最小化授予 koda 对该专用目录的管理权：

```bash
install -d -o koda -g koda -m 0755 /var/www/atcode-web
install -d -o koda -g koda -m 0755 /var/www/atcode-web/releases
install -d -o koda -g koda -m 0755 /var/www/atcode-web/conf
chown -R koda:koda /var/www/atcode-web
```

- **期望：**目录及其内容由 `koda:koda` 管理；不改变 `/var/www/atcode-official`、`/etc/nginx/conf.d` 或 `/opt/siteatlas` 的所有权。
- 将已评审的两份配置先装入部署目录，并初始指向 legacy：

```bash
install -o koda -g koda -m 0644 \
  /home/koda/siteatlas-4b/nginx-atcode-next.conf \
  /var/www/atcode-web/conf/nginx-atcode-next.conf
install -o koda -g koda -m 0644 \
  /home/koda/siteatlas-4b/nginx-atcode-legacy.conf \
  /var/www/atcode-web/conf/nginx-atcode-legacy.conf
ln -sfnT conf/nginx-atcode-legacy.conf /var/www/atcode-web/active-server.conf
```

- **期望：**active 目标为 `conf/nginx-atcode-legacy.conf`；legacy 文件已与现行配置逐字比对。
- 备份现行 atcode 配置，替换为一行 include，检查并 reload：

```bash
BACKUP="/etc/nginx/conf.d/atcode.conf.pre-siteatlas-$(date -u +%Y%m%dT%H%M%SZ)"
cp -a /etc/nginx/conf.d/atcode.conf "$BACKUP"
printf '%s\n' 'include /var/www/atcode-web/active-server.conf;' \
  > /etc/nginx/conf.d/atcode.conf
nginx -t
systemctl reload nginx
```

- **期望：**备份文件存在；`nginx -t` 成功；reload 成功。此时 active 为 legacy，行为应等价于切换前。
- 逐项验证旧站与独立 vhost。`<客户子域>` 替换为已核实可用的真实客户子域；每条命令检查状态码：

```bash
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' https://atcode.asia/
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' https://atcode.asia/console
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' https://atcode.asia/api/auth/me
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' https://atcode.asia/healthz
curl -sS --resolve lanfeng.atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' https://lanfeng.atcode.asia/
curl -sS --resolve <客户子域>:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' https://<客户子域>/
```

- **期望：**atcode 首页、`/healthz`、lanfeng 与客户子域为 200；`/console` 与 `/api/auth/me` 响应应与切换前一致（API 未登录可为 401）。证书与独立 vhost 不变。
- **失败处置：**停止后续步骤。root 将 `/etc/nginx/conf.d/atcode.conf` 恢复为 `$BACKUP`，执行 `nginx -t` 与 reload；逐项重新验证。不得继续 staging 或切流。

### 3. koda 预 staging

- **执行者：生产服务器 koda；不使用 sudo，不改软链、不 reload。**
- 在服务器执行：

```bash
cd /home/koda/siteatlas-4b
chmod 0755 deploy-web.sh rollback-web.sh
sha256sum -c siteatlas-web-<SHA>.tar.gz.sha256
ATCODE_CONF_SRC=. ./deploy-web.sh \
  ./siteatlas-web-<SHA>.tar.gz <SHA256> --stage-only
```

- **期望：**脚本校验 sha256、解包并校验 `index.html`、两个 console HTML、`404.html`、`hero.mp4`、`robots.txt` 与非空 `_next/static`；同步配置。输出 stage-only 完成及下一步切换命令。`current`、`active-server.conf` 不变，未执行 nginx test/reload。
- 核对 staged release 内容与链接：

```bash
find /var/www/atcode-web/releases -mindepth 1 -maxdepth 2 -type f -print | sort
readlink /var/www/atcode-web/current || true
readlink /var/www/atcode-web/active-server.conf
```

- **期望：**新 release 内容完整；active 仍指向 legacy；current 仍为原值或尚不存在。
- **失败处置：**停止切换；保留日志和 staging 目录供排查。修复 tarball 或配置后重新校验；不要手工改链接。

### 4. koda 正式部署

- **执行者：生产服务器 koda；脚本仅通过既有 sudo 权限执行 nginx 检查与 reload。**
- 一条命令完成 staging、切换、检查与健康验证：

```bash
cd /home/koda/siteatlas-4b
ATCODE_CONF_SRC=. ./deploy-web.sh \
  ./siteatlas-web-<SHA>.tar.gz <SHA256>
```

- **期望：**日志显示新版 `/` 为 200 且包含 `给材料`、`/console/` 200、`/healthz` 200、`/api/auth/me` 为 200 或 401、`/capabilities.html` 301 且 Location 为 `https://atcode.asia/capabilities/`。脚本兼容相对或绝对形式的 Location；本步骤期望值写为绝对 URL。脚本打印版本目录及 current/active 目标。
- **失败处置：**脚本应自动恢复切换前软链；按退出码与日志确认回滚结果。若恢复或旧站健康检查失败，停止操作并联系 root；不要重复切流。

### 5. 切换后全量验证

- **执行者：VM/发布执行者与 koda；仅执行只读请求。**
- 官网 9 页按固定 URL 清单逐页请求，均应为 200。该清单独立于 artifact 下载目录；`sitemap.xml` 位于 tarball 内，不从下载目录直接读取：

```bash
for URL in \
  'https://atcode.asia/' \
  'https://atcode.asia/capabilities/' \
  'https://atcode.asia/style/' \
  'https://atcode.asia/industry/' \
  'https://atcode.asia/process/' \
  'https://atcode.asia/compare/' \
  'https://atcode.asia/service-packages/' \
  'https://atcode.asia/faq/' \
  'https://atcode.asia/geo/'
do
  curl -fsS --max-time 10 -o /dev/null -w '%{http_code} %{url_effective}\n' "$URL"
done
```

- **期望：**固定清单中的 9 个官网 URL 均返回 200；逐页记录状态码与最终 URL。
- 旧 `.html` 路径重定向：

```bash
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -D - \
  https://atcode.asia/capabilities.html
```

- **期望：**301，`Location: https://atcode.asia/capabilities/`。部署脚本已兼容相对或绝对 URL Location。
- 控制台登录、预览、admin 跳转、API 与健康检查：使用切换窗口确认的测试 slug；登录凭据仅由执行者在交互环境安全输入，不写入命令历史或文档。

```bash
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code} %{redirect_url}\n' \
  https://atcode.asia/console
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code} %{redirect_url}\n' \
  https://atcode.asia/console/site-admin
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://atcode.asia/console/
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://atcode.asia/console/preview/<测试路径>
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code} %{redirect_url}\n' \
  'https://atcode.asia/sites/<测试slug>/admin?test=1'
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  'https://atcode.asia/console/site-admin/?slug=<测试slug>'
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://atcode.asia/api/auth/me
curl -fsS --resolve atcode.asia:443:127.0.0.1 https://atcode.asia/healthz
```

- **期望：**`/console` 与 `/console/site-admin` 为 301 到尾斜杠路径；console 登录可用；预览与 site-admin 页面可访问；`/sites/<slug>/admin` 为 302 到带 `slug` 的 site-admin URL；API 未登录可为 401；healthz 为 200。完成登录后，再验证需要会话的预览/admin 行为。
- **期望：**lanfeng 与至少一个真实客户 wildcard 子域仍返回切换前预期结果；证书 subject/issuer/到期时间与切换前记录一致：

```bash
curl -sS --resolve lanfeng.atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://lanfeng.atcode.asia/
curl -sS --resolve <客户子域>:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://<客户子域>/
echo | openssl s_client -connect 127.0.0.1:443 -servername atcode.asia 2>/dev/null |
  openssl x509 -noout -subject -issuer -enddate -fingerprint -sha256
```

- **失败处置：**任何官网、console、api、健康检查、lanfeng、wildcard 或证书验证不符合预期，立即进入回滚步骤，不在生产临时改 Nginx 配置。

### 6. 4B 当场回滚演练（必须执行）

- **执行者：生产服务器 koda；此演练必须在 4B 当场完成，不得省略。**
- 切回 legacy：

```bash
cd /home/koda/siteatlas-4b
./rollback-web.sh legacy
```

- **期望：**active 指向 legacy；脚本验证首页 200、`/healthz` 200、`/console` 为 200/301/302；官网恢复为旧站。确认 lanfeng/wildcard 仍正常。
- 演练完成后再部署回同一个经校验的新版 artifact：

```bash
ATCODE_CONF_SRC=. ./deploy-web.sh \
  ./siteatlas-web-<SHA>.tar.gz <SHA256>
```

- **期望：**新版五项健康检查再次通过；current 指向新 release、active 指向 next；重新抽查首页、旧 `.html` 301、console 与 API。
- **失败处置：**任一演练步骤失败，停止继续验证，执行 `./rollback-web.sh legacy`；如脚本不能恢复，由 root 按 `/etc/nginx/conf.d/atcode.conf` 备份及 nginx 配置恢复流程处理。

### 7. 收尾

- **执行者：koda 与发布执行者。**
- 保留 `/var/www/atcode-official` 旧根目录作为回滚参考；保持观察期并记录错误率、页面、API、console 与资源响应。
- **期望：**旧根目录不删除；部署 release 按 `KEEP_RELEASES` 默认保留最近 5 个，并始终保留 current 指向版本。
- 旧前端下线、旧目录清理、删除旧资源及其他重构另批处理，不属于 4B。
- **失败处置：**观察期发现回归，执行回滚速查；不在 4B 清理旧站或改动独立 vhost。

## 六、风险与遗留

1. **截图评审门已通过（4A3，34/34 ≥8.5）：**4B 前置条件只剩 CI artifact 与待切 commit 一致（含 sha256 校验）与用户明确确认切换窗口；两项未齐前不得切生产。
2. **生成站移动样式：**生成站移动导航、hero 与 marquee 的样式已修复；已发布客户站需重新生成，修复才会生效。
3. **可写 include 目录：**active-server.conf 位于 koda 可写目录，koda 可修改 Nginx include 配置；现有 sudo docker/systemctl/nginx 权限已具备同等有效能力。备选为每次由 root 换 `/etc/nginx/conf.d` 配置。
4. **Artifact 拉取：**GitHub artifact 无公开拉取通道；服务器不放 token。4B 必须由有权限的 VM 下载、校验 sha256，再 scp tarball、脚本与配置；本批推送后还须确认 GitHub Actions run 成功且 artifact 与待切 commit 一致。
5. **www 与 apex 重复内容：**需确认 `www` 与 apex 的 DNS/vhost/规范 URL 行为；本批不假定其自动重定向或已解决重复内容。
6. **控制台未知路径：**新版静态站点不存在路径返回 404，不回退首页；确认这不会遮蔽应由控制台处理的路径。
7. **slug 跳转 query：**`/sites/<slug>/admin` 跳转只保留 slug，原 query 中除 slug 外的参数会丢弃。
8. **证书续期：**atcode 证书到期日为 2027-01-24，依赖正在运行的 `certbot-renew.timer`；4B 不更换证书，仍需后续监控续期。
9. **磁盘与 release：**磁盘已用 75%、available 9.7 GiB。新产物约 4.4 MB；脚本成功后保留最近 5 个 release 且永不删除 current。`KEEP_RELEASES` 清理行为本批未单独实测。需继续关注日志、旧文件与磁盘增长。
10. **旧 `.html` 外链：**由 301 迁移至新路径；上线后抽查外链涉及的全部旧 `.html` 路径。
11. **已打开旧页面：**切换窗口中已打开的旧页面可能继续请求旧根目录 `app.js`、`brand.js`、`styles.css` 等资源，在新 root 下返回 404；刷新页面后应加载新版 HTML 与构建资源。
12. **独立服务不变：**lanfeng、wildcard、控制台容器与证书不得被主站切换脚本修改；4B 必须进行独立域名回归验证。

## 七、回滚速查

koda 在生产服务器执行一条命令切回 legacy：

```bash
cd /home/koda/siteatlas-4b
./rollback-web.sh legacy
```

验证命令：

```bash
curl -fsS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://atcode.asia/
curl -fsS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://atcode.asia/healthz
curl -sS --resolve atcode.asia:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' \
  https://atcode.asia/console
readlink /var/www/atcode-web/active-server.conf
readlink /var/www/atcode-web/current || true
```

期望首页与 `/healthz` 为 200，`/console` 为 200/301/302，active 指向 `conf/nginx-atcode-legacy.conf`。legacy 回滚不修改 current。

## 八、4B 执行记录（2026-12-20 12:24–12:33 CST，生产已切换新版）

- 用户 12:24 截图确认 root 一次性命令成功：四项 200 + `SITEATLAS-STEP2-OK`，备份 `atcode.conf.pre-siteatlas-20261220T042352Z`。
- 预 staging 成功（release `20261220T042501Z-8d9e7345fbe4`，active 仍 legacy，旧站 200）。
- 首次正式部署健康检查失败并自动回滚（线上保持旧站 200）：`/capabilities.html` 返回 200 而非 301。根因两层：(1) nginx reload 后旧 worker 短暂继续应答，健康检查打到旧 worker；(2) 随后手动修复权限后确认 tarball 内文件为 0750/0640、nginx worker 用户读不到，页面实际 404，健康检查因新旧 worker 混合应答而误判通过。
- 修复（随本记录提交）：deploy/rollback 健康检查加 15 次重试等待 reload 生效；新增新版专有路由 `/capabilities/` 200 检查（旧站该路径 404，可区分新旧）；deploy 解包后 `chmod -R a+rX` 统一只读权限。
- 修复后部署成功（release `20261220T042847Z-8d9e7345fbe4`），外部验证：官网 9 页（/、/capabilities/、/styles/、/industries/、/process/、/compare/、/packages/、/faq/、/geo/）全 200，首页含 slogan、服务包价格待定、GEO 演示数据标注；9 个旧 .html 全 301 到新路由；/console 301→/console/ 200，/console/site-admin/ 200，/healthz 200，/api/auth/me 未登录 401；lanfeng 200；wildcard 证书 SAN `*.atcode.asia` 有效至 2027-03-19，随机子域 404（无此站点，符合预期）。
- 控制台真实流程抽查：测试账号 `koda-test-20261220@atcode.asia`（公司名标注「Koda切换验证测试账号（勿用）」）注册 201、/api/auth/me 200、/api/projects 200、再次登录 200。发布成功路径本次未验（需建项目+材料+生成+视觉门，非低成本抽查）。
- 回滚演练当场完成：`./rollback-web.sh legacy` 成功，外部验证旧站 /、/capabilities.html、/console、/healthz、lanfeng 全 200；再 deploy 同一 tarball 切回新版（release `20261220T043242Z-8d9e7345fbe4`，健康检查首轮打到旧 worker 失败、重试通过，证明重试必要），外部复验 9 页+控制台全通过。
- 最终线上：新版，active=`conf/nginx-atcode-next.conf`，current=`releases/20261220T043242Z-8d9e7345fbe4`（commit 8d9e734，tarball sha256 6901168c…d447）。旧目录 `/var/www/atcode-official` 保留未清理。回滚方法见 §七一条命令。
- 生产截图：hidden_files/next-migration/shots/prod-{home,console}-{desktop,mobile}.png（VM 外部浏览器代理不通，用与生产相同 commit 的 web/out 本地起服务拍摄，产物一致）。
