# SiteAtlas 官网（atcode.asia）

全自动托管建站的官方网站。主路径是客户自助：所有「开始建站 / 登录」
入口都指向控制台 `/console`（注册 → 创建项目 → 上传材料 → 系统自动生成 →
预览确认 → 一键发布到平台地址 → 控制台自助运营 + 询盘收件箱
（自有域名/独立后台/GEO 报告等未上线能力在页面上标注「即将推出」）），创始人不人工执行交付。
页面底部的留言表单只是次要的「咨询」区，不再是留资获客主路径；
旧版「留下需求，我们联系你」的定位已被控制台自助闭环取代。

刻意做轻：纯静态 HTML/CSS/JS（无构建、无框架）+ 一个零依赖 Node
咨询端点（`POST /api/inquiry`，字段与旧版兼容），跑在 1.8 GiB 的
阿里云服务器上与子站共存。控制台本体在仓库 `console/`（另一工作线），
部署时需把 `/console` 路由到控制台服务，官网只负责入口与文案。

## 结构

```
official-site/
  public/            静态文件（nginx 直接服务）
    index.html       首页总览：hero + 各专页摘要入口（不重复全文）
    capabilities.html 能力 / styles.html 风格 / industries.html 行业 / process.html 流程
    compare.html     对比+演示站+规矩 / packages.html 服务包（价格待定）
    faq.html         常见问题 + 咨询表单 / geo.html GEO 可见度（演示数据标注）
    styles.css       全部样式（地图/图册视觉：坐标网格 + 蓝图面板）
    app.js           表单提交与反馈
    favicon.svg robots.txt sitemap.xml
  server/
    inquiry-server.mjs   咨询端点（兼容旧留资字段），零依赖，只绑 127.0.0.1:3320
  deploy/
    nginx-atcode.conf          atcode.asia + www 的 vhost（HTTP，certbot 就绪）
    siteatlas-inquiry.service  systemd unit 模板（setup.sh 填路径）
    setup.sh                   服务器上一次性运行（幂等）
    autoupdate.sh              每 5 分钟 git pull ff-only + 同步（timer 驱动）
```

## 文案规矩（证据红线）

- 不写具体价格：服务包只写结构（建站包 / 托管年费 / GEO），价格统一
  标注「价格待定，开通前在控制台确认」；主 CTA 是进控制台自助开始，
  不是留资等联系，文案不得承诺人工跟进交付
- 不编造客户、案例、数字、认证；岚峰是虚构试点，**不得**作为客户案例出现
- 不提雇主（KGU/空谷）与内部归属
- 客户面只讲交付物与效果，不讲模块与实现

## 服务器部署（一次性）

在服务器上（root），仓库已在 `/opt/siteatlas`、pilot 分支：

```bash
cd /opt/siteatlas && git pull
bash official-site/deploy/setup.sh /opt/siteatlas
```

setup.sh 会：同步静态文件到 `/var/www/atcode-official`；安装并启动
`siteatlas-inquiry` 服务；把 nginx 的 404 占位换成官网 vhost
（`nginx -t` 守卫 + 失败回滚，不动 lanfeng.conf）；装 5 分钟自动更新
timer（与 lanfeng watcher 共用仓库时互斥，不会同时 git pull）。

启用 HTTPS（DNS 已指向本机时）：

```bash
certbot --nginx -d atcode.asia -d www.atcode.asia
```

或 `RUN_CERTBOT=1 bash official-site/deploy/setup.sh /opt/siteatlas`。
certbot 改过的 live vhost，setup.sh / autoupdate 都不会再覆盖。

## 咨询留言在哪看

每条咨询留言一行 JSON，追加写入（先落盘再返回成功）：

```bash
tail -f /var/lib/siteatlas-official/inquiries.jsonl
```

字段：`ts, company, contactPerson, contact, need(website|geo|both|unsure),
message, ip, ua`。v1 不发邮件（无 SMTP 凭据）；要通知时再加。

防刷：蜜罐字段、单 IP 5 次/10 分钟限流、请求体与字段长度上限、
服务端校验、同意勾选必填。端点只绑 127.0.0.1，外部只能经 nginx 的
`POST /api/inquiry` 到达。

## 更新

改 `public/` 或 `server/` 后推送 pilot 分支，服务器 timer 5 分钟内
自动拉取同步；server 代码变更会自动重启留资服务。nginx 模板变更
只记日志不自动应用（live vhost 由 certbot 管理），需人工确认。

## 本地预览

```bash
cd official-site
STATIC_DIR=$PWD/public INQUIRY_DATA_FILE=/tmp/inquiries.jsonl node server/inquiry-server.mjs
# 打开 http://127.0.0.1:3320/
```
