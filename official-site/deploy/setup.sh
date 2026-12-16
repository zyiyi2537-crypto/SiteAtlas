#!/usr/bin/env bash
# SiteAtlas official site — one-time server setup (idempotent).
#
# Run on the Aliyun server as root, from the repo checkout:
#   bash official-site/deploy/setup.sh [/opt/siteatlas]
#
# What it does:
#   1. syncs official-site/public/ -> /var/www/atcode-official
#   2. installs + starts siteatlas-inquiry.service (127.0.0.1:3320)
#   3. installs nginx vhost /etc/nginx/conf.d/atcode.conf, replacing
#      the 404 placeholder (atcode-placeholder.conf) with nginx -t
#      guard + rollback on failure; never touches lanfeng.conf
#   4. writes /etc/siteatlas-official.conf and installs the 5-minute
#      auto-update timer (git pull ff-only + sync; see autoupdate.sh)
#   5. prints how to enable HTTPS with certbot and where leads land
#
# Re-running is safe. It does NOT run certbot automatically (that
# edits the live vhost); set RUN_CERTBOT=1 to attempt it.
set -u

REPO_DIR="${1:-}"
if [ -z "$REPO_DIR" ]; then
  REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
fi
SITE_DIR="$REPO_DIR/official-site"
WEB_ROOT="/var/www/atcode-official"
DATA_DIR="/var/lib/siteatlas-official"
NGINX_CONF_D="/etc/nginx/conf.d"
VHOST="$NGINX_CONF_D/atcode.conf"
PLACEHOLDER="$NGINX_CONF_D/atcode-placeholder.conf"
BRANCH="pilot/lanfeng-rerun2-2026-12-08"

say()  { echo "[setup] $*"; }
warn() { echo "[setup] WARNING: $*" >&2; }
die()  { echo "[setup] ERROR: $*" >&2; exit 1; }

[ "$(id -u)" = "0" ] || die "请用 root 运行（服务器上直接就是 root）。"
[ -d "$SITE_DIR/public" ] || die "找不到 $SITE_DIR/public，确认仓库路径：bash official-site/deploy/setup.sh /opt/siteatlas"
command -v nginx >/dev/null 2>&1 || die "nginx 未安装。"
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || die "宿主机 node 未安装（留资服务需要，docker 里的不算）。先装：dnf install -y nodejs（或用 nodesource 装 Node 20+），再重跑本脚本。"
id www-data >/dev/null 2>&1 || die "www-data 用户不存在，无法以最小权限运行留资服务。"

# --- 1. static files ---------------------------------------------------------
mkdir -p "$WEB_ROOT"
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete "$SITE_DIR/public/" "$WEB_ROOT/"
else
  rm -rf "${WEB_ROOT:?}"/* && cp -a "$SITE_DIR/public/." "$WEB_ROOT/"
fi
chown -R www-data:www-data "$WEB_ROOT" 2>/dev/null || true
say "静态文件已同步到 $WEB_ROOT"

# --- 2. inquiry service ------------------------------------------------------
mkdir -p "$DATA_DIR"
chown www-data:www-data "$DATA_DIR"
touch "$DATA_DIR/inquiries.jsonl"
chown www-data:www-data "$DATA_DIR/inquiries.jsonl"
chmod 640 "$DATA_DIR/inquiries.jsonl"
sed -e "s|__NODE__|$NODE_BIN|g" -e "s|__SERVER_DIR__|$SITE_DIR/server|g" \
  "$SITE_DIR/deploy/siteatlas-inquiry.service" \
  > /etc/systemd/system/siteatlas-inquiry.service
systemctl daemon-reload
systemctl enable siteatlas-inquiry >/dev/null 2>&1 || true
systemctl restart siteatlas-inquiry || die "siteatlas-inquiry 启动失败，看：journalctl -u siteatlas-inquiry -n 50"
sleep 1
if curl -fsS --max-time 5 http://127.0.0.1:3320/healthz >/dev/null 2>&1; then
  say "留资服务已启动（127.0.0.1:3320，healthz 正常）"
else
  warn "留资服务 healthz 未响应，看：journalctl -u siteatlas-inquiry -n 50"
fi

# --- 3. nginx vhost (replace placeholder, guarded) ---------------------------
BACKUP_DIR="/root/nginx-conf-backup-official-$(date +%Y%m%d%H%M%S)"
mkdir -p "$BACKUP_DIR"
[ -f "$VHOST" ] && cp -a "$VHOST" "$BACKUP_DIR/atcode.conf"
[ -f "$PLACEHOLDER" ] && cp -a "$PLACEHOLDER" "$BACKUP_DIR/atcode-placeholder.conf"

# If certbot already added HTTPS to the live vhost, do not clobber it:
# only install the HTTP template when there is no ssl_certificate yet.
if [ -f "$VHOST" ] && grep -q "ssl_certificate" "$VHOST"; then
  say "现有 atcode.conf 已含 HTTPS（certbot 管理），不覆盖。"
else
  cp "$SITE_DIR/deploy/nginx-atcode.conf" "$VHOST"
  rm -f "$PLACEHOLDER"
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx || nginx -s reload
    say "nginx vhost 已安装并 reload（atcode.asia + www -> $WEB_ROOT）"
  else
    warn "nginx -t 失败，回滚到之前的配置。"
    rm -f "$VHOST"
    [ -f "$BACKUP_DIR/atcode.conf" ] && cp -a "$BACKUP_DIR/atcode.conf" "$VHOST"
    [ -f "$BACKUP_DIR/atcode-placeholder.conf" ] && cp -a "$BACKUP_DIR/atcode-placeholder.conf" "$PLACEHOLDER"
    nginx -t && systemctl reload nginx
    die "vhost 安装失败已回滚，旧配置备份在 $BACKUP_DIR"
  fi
fi
say "旧 nginx 配置备份：$BACKUP_DIR"

# --- 4. auto-update timer ----------------------------------------------------
cat > /etc/siteatlas-official.conf <<EOF
REPO_DIR="$REPO_DIR"
BRANCH="$BRANCH"
WEB_ROOT="$WEB_ROOT"
EOF
cat > /etc/systemd/system/siteatlas-official-autoupdate.service <<EOF
[Unit]
Description=SiteAtlas official site auto-update (git pull + sync)
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash $SITE_DIR/deploy/autoupdate.sh
EOF
cat > /etc/systemd/system/siteatlas-official-autoupdate.timer <<'EOF'
[Unit]
Description=Run SiteAtlas official site auto-update every 5 minutes

[Timer]
OnBootSec=3min
OnUnitActiveSec=5min
RandomizedDelaySec=30s

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
if systemctl enable --now siteatlas-official-autoupdate.timer >/dev/null 2>&1; then
  say "自动更新 timer 已启用（每 5 分钟 git pull + 同步官网文件）"
else
  warn "自动更新 timer 启用失败，官网仍可手动更新：cd $REPO_DIR && git pull && bash official-site/deploy/setup.sh"
fi

# --- 5. HTTPS (opt-in) + summary ---------------------------------------------
if [ "${RUN_CERTBOT:-}" = "1" ]; then
  if command -v certbot >/dev/null 2>&1; then
    say "尝试 certbot 签发 HTTPS 证书…"
    certbot --nginx -d atcode.asia -d www.atcode.asia --non-interactive --agree-tos --register-unsafely-without-email \
      || warn "certbot 失败，稍后手动跑：certbot --nginx -d atcode.asia -d www.atcode.asia"
  else
    warn "certbot 未安装，跳过 HTTPS。"
  fi
fi

say "完成。检查："
say "  打开 http://atcode.asia/ 应看到 SiteAtlas 官网"
say "  留资记录在：$DATA_DIR/inquiries.jsonl（tail -f 查看新留资）"
say "  启用 HTTPS：certbot --nginx -d atcode.asia -d www.atcode.asia"
say "  停用自动更新：systemctl disable --now siteatlas-official-autoupdate.timer"
