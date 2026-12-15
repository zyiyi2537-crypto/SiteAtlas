# SiteAtlas 官网（atcode.asia）

获客 + 留资的官方网站。刻意做轻：纯静态 HTML/CSS/JS（无构建、无框架）+
一个零依赖 Node 留资端点，跑在 1.8 GiB 的阿里云服务器上与子站共存。

## 结构

```
official-site/
  public/            静态文件（nginx 直接服务）
    index.html       单页：hero / 服务 / 怎么做 / 规矩 / FAQ / 留资表单
    styles.css       全部样式（地图/图册视觉：坐标网格 + 蓝图面板）
    app.js           表单提交与反馈
    favicon.svg robots.txt sitemap.xml
  server/
    inquiry-server.mjs   留资端点，零依赖，只绑 127.0.0.1:3320
  deploy/
    nginx-atcode.conf          atcode.asia + www 的 vhost（HTTP，certbot 就绪）
    siteatlas-inquiry.service  systemd unit 模板（setup.sh 填路径）
    setup.sh                   服务器上一次性运行（幂等）
    autoupdate.sh              每 5 分钟 git pull ff-only + 同步（timer 驱动）
```

## 文案规矩（证据红线）

- 不写价格（定价未定，CTA 是留资咨询）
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

## 留资记录在哪看

每条留资一行 JSON，追加写入（先落盘再返回成功）：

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
