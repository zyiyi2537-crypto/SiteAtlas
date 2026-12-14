#!/usr/bin/env bash
# LANFENG pilot site — one-time auto-deploy setup (run as root / sudo).
#
# After this, the server checks GitHub every 5 minutes and deploys new
# commits on the pilot branch by itself; no manual git pull ever again.
#
# Usage:  sudo bash pilot/deploy/autodeploy-setup.sh [repo-path]
# Idempotent: safe to re-run. Never modifies existing nginx vhosts or
# other sites; the Lanfeng vhost is added only if absent and only kept
# if `nginx -t` passes.
set -u

BRANCH="pilot/lanfeng-rerun2-2026-12-08"
DOMAIN="lanfeng.atcode.asia"
CONF="/etc/lanfeng-autodeploy.conf"
STATE_DIR="/var/lib/lanfeng-autodeploy"
LOG_FILE="/var/log/lanfeng-autodeploy.log"

say()  { echo "$*"; }
warn() { echo "⚠ $*" >&2; }

if [ "$(id -u)" != "0" ]; then
  warn "请用 root 或 sudo 运行：sudo bash pilot/deploy/autodeploy-setup.sh [仓库路径]"
  exit 1
fi

# --- 1. locate the repo ------------------------------------------------------
REPO_DIR="${1:-}"
is_repo() { [ -d "$1/.git" ] && [ -f "$1/pilot/deploy/autodeploy.sh" ]; }
if [ -n "$REPO_DIR" ]; then
  REPO_DIR="$(cd "$REPO_DIR" 2>/dev/null && pwd || echo "$REPO_DIR")"
  if ! is_repo "$REPO_DIR"; then
    warn "$REPO_DIR 不是含 pilot/deploy/autodeploy.sh 的 git 仓库。"
    warn "先在服务器上拉到 pilot 分支，或把正确的仓库路径作为参数传入。"
    exit 1
  fi
else
  # If setup is run from inside the repo, prefer that checkout.
  SCRIPT_REPO="$(cd "$(dirname "$0")/../.." 2>/dev/null && pwd || echo "")"
  if [ -n "$SCRIPT_REPO" ] && is_repo "$SCRIPT_REPO"; then
    REPO_DIR="$SCRIPT_REPO"
  else
    FOUND=""
    for base in "${SUDO_USER:+/home/$SUDO_USER}" /root /home /opt /srv /var/www; do
      [ -n "$base" ] && [ -d "$base" ] || continue
      while IFS= read -r d; do
        if is_repo "$d"; then FOUND="$FOUND
$d"; fi
      done <<EOF
$(find "$base" -maxdepth 3 -type d \( -iname 'SiteAtlas' -o -iname 'SitePilot' -o -iname 'siteatlas' -o -iname 'sitepilot' \) 2>/dev/null)
EOF
    done
    FOUND="$(echo "$FOUND" | sed '/^$/d' | sort -u)"
    COUNT="$(echo "$FOUND" | grep -c . || true)"
    if [ "$COUNT" = "1" ]; then
      REPO_DIR="$FOUND"
    elif [ "$COUNT" -gt 1 ]; then
      warn "找到多个候选仓库，请把要用的路径作为参数传入："
      echo "$FOUND" >&2
      exit 1
    else
      warn "没找到 SiteAtlas 仓库。请先克隆/拉取 pilot 分支，然后："
      warn "  sudo bash <仓库>/pilot/deploy/autodeploy-setup.sh <仓库路径>"
      exit 1
    fi
  fi
fi
DEPLOY_DIR="$REPO_DIR/pilot/deploy"
OWNER="$(stat -c '%U' "$REPO_DIR" 2>/dev/null || echo root)"
say "仓库：$REPO_DIR（属主 $OWNER）"

# --- 2. preflight report -----------------------------------------------------
say ""
say "== 环境检查 =="
DOCKER_OK=0
if command -v docker >/dev/null 2>&1; then
  if docker compose version >/dev/null 2>&1; then
    DOCKER_OK=1; say "✓ docker + compose v2 已安装"
  else
    warn "docker 已装但 compose v2 插件缺失。安装提示（Alibaba Cloud Linux 3 / RHEL 系）："
    warn "  dnf install -y docker-compose-plugin（需 Docker CE 仓库）"
  fi
else
  warn "docker 未安装，站点暂时起不来（定时任务会先装好，装完 docker 后自动部署）。"
  warn "安装提示（Alibaba Cloud Linux 3 / RHEL 系，Docker CE 官方仓库）："
  warn "  dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo"
  warn "  dnf install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin"
  warn "  systemctl enable --now docker"
fi

NGINX_OK=0; NGINX_INCLUDE=""
if command -v nginx >/dev/null 2>&1; then
  NGINX_OK=1
  if [ -d /etc/nginx/conf.d ] && grep -Eqs 'include[[:space:]]+[^;]*conf\.d/\*\.conf' /etc/nginx/nginx.conf; then
    NGINX_INCLUDE="/etc/nginx/conf.d"
  elif [ -d /etc/nginx/sites-enabled ]; then
    NGINX_INCLUDE="/etc/nginx/sites-enabled"
  elif [ -d /etc/nginx/conf.d ]; then
    NGINX_INCLUDE="/etc/nginx/conf.d"
    warn "nginx.conf 里没确认到 conf.d 的 include，先按 conf.d 放；若站点不生效请检查 nginx 布局。"
  fi
  say "✓ nginx 已安装（vhost 目录：${NGINX_INCLUDE:-未识别，需手动}）"
else
  warn "nginx 未安装：站点只能在本机 127.0.0.1:3310 访问，装好 nginx 后重跑本脚本即可接上。"
fi

CERTBOT_OK=0
if command -v certbot >/dev/null 2>&1; then
  CERTBOT_OK=1; say "✓ certbot 已安装"
else
  warn "certbot 未安装：HTTPS 证书需手动发（命令见最后汇总）。"
  warn "安装提示：dnf install -y certbot python3-certbot-nginx（可能需要 EPEL 仓库）"
fi

# --- 3. config + state + log ---------------------------------------------------
mkdir -p "$STATE_DIR"
touch "$LOG_FILE"
if [ "$OWNER" != "root" ]; then
  chown "$OWNER" "$STATE_DIR" "$LOG_FILE" 2>/dev/null || true
  # watcher runs as repo owner; give it docker access via group
  if getent group docker >/dev/null 2>&1; then
    usermod -aG docker "$OWNER" 2>/dev/null || true
  fi
fi
cat > "$CONF" <<EOF
# Lanfeng autodeploy config — written by autodeploy-setup.sh
REPO_DIR="$REPO_DIR"
BRANCH="$BRANCH"
DEPLOY_SUBDIR="pilot/deploy"
HEALTH_URL="http://127.0.0.1:3310/"
EOF
chmod 644 "$CONF"
say "✓ 配置写入 $CONF"

# --- 4. timer (systemd, cron fallback) -----------------------------------------
TIMER_KIND=""
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  SUPP_GROUPS=""
  getent group docker >/dev/null 2>&1 && SUPP_GROUPS="SupplementaryGroups=docker"
  cat > /etc/systemd/system/lanfeng-autodeploy.service <<EOF
[Unit]
Description=Lanfeng pilot site auto-pull deploy
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$OWNER
$SUPP_GROUPS
ExecStart=/bin/bash $DEPLOY_DIR/autodeploy.sh
EOF
  cat > /etc/systemd/system/lanfeng-autodeploy.timer <<EOF
[Unit]
Description=Check for Lanfeng pilot site updates every 5 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
RandomizedDelaySec=20s
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now lanfeng-autodeploy.timer >/dev/null 2>&1 \
    && TIMER_KIND="systemd" \
    || warn "systemd timer 启用失败，改用 cron。"
fi
if [ -z "$TIMER_KIND" ]; then
  cat > /etc/cron.d/lanfeng-autodeploy <<EOF
# Lanfeng pilot site auto-pull deploy (every 5 minutes)
*/5 * * * * $OWNER /bin/bash $DEPLOY_DIR/autodeploy.sh >/dev/null 2>&1
EOF
  chmod 644 /etc/cron.d/lanfeng-autodeploy
  TIMER_KIND="cron"
fi
say "✓ 定时检查已安装（$TIMER_KIND，每 5 分钟）"

# --- 5. first deploy now ---------------------------------------------------------
say ""
say "== 立即执行第一次部署 =="
DEPLOY_RC=0
if [ "$OWNER" != "root" ] && command -v runuser >/dev/null 2>&1; then
  runuser -u "$OWNER" -- /bin/bash "$DEPLOY_DIR/autodeploy.sh" || DEPLOY_RC=$?
else
  /bin/bash "$DEPLOY_DIR/autodeploy.sh" || DEPLOY_RC=$?
fi
if [ "$DEPLOY_RC" != "0" ]; then
  warn "第一次部署未成功（退出码 $DEPLOY_RC），日志尾部："
  tail -n 30 "$LOG_FILE" >&2 2>/dev/null || true
  warn "修好原因后不用重跑 setup：定时任务会自动重试（同一提交最多 3 次）；"
  warn "或手动触发：systemctl start lanfeng-autodeploy.service"
fi

# --- 6. nginx vhost (only if absent; guarded by nginx -t) -----------------------
NGINX_CONF_INSTALLED=0
if [ "$NGINX_OK" = "1" ] && [ -n "$NGINX_INCLUDE" ]; then
  TARGET="$NGINX_INCLUDE/lanfeng.conf"
  if [ -f "$TARGET" ]; then
    NGINX_CONF_INSTALLED=1
    say "✓ nginx vhost 已存在（$TARGET），不动它"
  elif grep -rqs "server_name[[:space:]]\+$DOMAIN" /etc/nginx/ 2>/dev/null; then
    NGINX_CONF_INSTALLED=1
    say "✓ nginx 里已有 $DOMAIN 的 server_name 配置，不重复添加"
  else
    cp "$DEPLOY_DIR/nginx-lanfeng.conf" "$TARGET"
    if nginx -t >/dev/null 2>&1; then
      NGINX_CONF_INSTALLED=1
      if systemctl reload nginx >/dev/null 2>&1 || nginx -s reload >/dev/null 2>&1; then
        say "✓ nginx vhost 已安装并 reload（$TARGET），现有站点未动"
      else
        warn "vhost 已安装但 nginx reload 失败，请手动：nginx -t && systemctl reload nginx"
      fi
    else
      rm -f "$TARGET"
      warn "nginx -t 未通过，已撤下刚放的 vhost，现有配置原样未动。报错："
      nginx -t 2>&1 | tail -n 5 >&2 || true
    fi
  fi
fi

# --- 7. certificate (attempt once) ------------------------------------------------
CERT_DONE=0
if [ -d "/etc/letsencrypt/live/$DOMAIN" ]; then
  CERT_DONE=1
  say "✓ $DOMAIN 证书已存在"
elif [ "$CERTBOT_OK" = "1" ] && [ "$NGINX_CONF_INSTALLED" = "1" ]; then
  if [ -f "$STATE_DIR/certbot-attempted" ]; then
    warn "certbot 之前已尝试过一次，不自动重试。手动命令：certbot --nginx -d $DOMAIN"
  elif getent hosts "$DOMAIN" >/dev/null 2>&1; then
    say "== 申请 HTTPS 证书（certbot）=="
    touch "$STATE_DIR/certbot-attempted"
    if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos \
         --register-unsafely-without-email --redirect; then
      CERT_DONE=1
      nginx -t >/dev/null 2>&1 && (systemctl reload nginx >/dev/null 2>&1 || nginx -s reload >/dev/null 2>&1) || true
      say "✓ 证书已签发（certbot 自动续期；可用 certbot renew --dry-run 验证）"
    else
      warn "certbot 签发失败（见上方输出）。修好后手动跑：certbot --nginx -d $DOMAIN"
    fi
  else
    warn "$DOMAIN 还解析不到，跳过证书。DNS 生效后手动跑：certbot --nginx -d $DOMAIN"
  fi
fi

# --- 8. summary ---------------------------------------------------------------------
say ""
say "== 完成汇总 =="
if [ "$CERT_DONE" = "1" ]; then
  say "站点地址：https://$DOMAIN"
else
  say "站点地址：http://$DOMAIN（证书未就绪时先用 http；本机检查 http://127.0.0.1:3310/）"
fi
say "自动部署：每 5 分钟检查 $BRANCH，有新提交自动拉取部署，你不用再手动 pull。"
if [ "$TIMER_KIND" = "systemd" ]; then
  say "查看定时器：systemctl status lanfeng-autodeploy.timer"
  say "手动触发一次：systemctl start lanfeng-autodeploy.service"
  say "停用自动部署：systemctl disable --now lanfeng-autodeploy.timer"
else
  say "查看定时任务：cat /etc/cron.d/lanfeng-autodeploy"
  say "停用自动部署：rm /etc/cron.d/lanfeng-autodeploy"
fi
say "部署日志：$LOG_FILE"
if [ "$DOCKER_OK" != "1" ]; then
  warn "还差 docker：按上面提示装好并 systemctl enable --now docker，之后 5 分钟内自动部署。"
fi
if [ "$CERT_DONE" != "1" ]; then
  warn "还差 HTTPS 证书：certbot --nginx -d $DOMAIN（没装 certbot 先按上面提示装）。"
fi
say ""
say "⚠ 重要：站点起来后立刻打开 https://$DOMAIN/admin 创建第一个管理员账号，"
say "   避免被别人抢先注册；询盘提交在后台 Form Submissions 里看。"
say "回滚：cd $DEPLOY_DIR && docker compose down（数据卷保留）；"
say "      删 vhost：rm ${NGINX_INCLUDE:-/etc/nginx/conf.d}/lanfeng.conf && nginx -t && systemctl reload nginx"
