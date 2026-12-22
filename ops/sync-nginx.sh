#!/bin/sh
# SiteAtlas nginx config sync (burn8): install repo nginx configs on
# the server idempotently, with backup + `nginx -t` validation and
# rollback on failure. This closes the gap where
# console/deploy/nginx-wildcard.conf (HSTS etc.) was installed by hand
# once and repo changes never reached the server (docs/PROD-READINESS.md
# warn: missing HSTS). The official-site confs are already synced by
# ops/deploy-web.sh and are NOT managed here.
#
# Usage:
#   ops/sync-nginx.sh            sync wildcard conf (default mapping)
#   ops/sync-nginx.sh --restore <backup-path|none>
#                                restore a previous sync's backup
#                                (used by deploy-pull cross-component
#                                rollback); "none" removes the file
#                                that the sync created.
# Env (all overridable for stub tests / non-standard layouts):
#   SITEATLAS_NGINX_SRC        source conf (default repo wildcard conf)
#   SITEATLAS_NGINX_DEST       destination (default /etc/nginx/conf.d/wildcard.conf)
#   NGINX_TEST_CMD             test command executable (default: nginx, args -t)
#   NGINX_RELOAD_CMD           reload command executable (default: nginx, args -s reload)
#                              Commands are exec'd directly, never eval'd.
#                              For sudo/systemctl wrappers point these at
#                              a small wrapper script.
# Stdout result line (machine-readable, deploy-pull parses it):
#   NGINX_SYNC=unchanged
#   NGINX_SYNC=updated backup=<path>
#   NGINX_SYNC=created backup=none
#   NGINX_SYNC=restored
# Exit: 0 synced/unchanged/restored | 1 failed (previous config left
#       in place or restored; if restore itself fails the message
#       says nginx state is UNKNOWN — never a silent success).
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SRC="${SITEATLAS_NGINX_SRC:-$SCRIPT_DIR/../console/deploy/nginx-wildcard.conf}"
DEST="${SITEATLAS_NGINX_DEST:-/etc/nginx/conf.d/wildcard.conf}"
TEST_CMD="${NGINX_TEST_CMD:-nginx}"
RELOAD_CMD="${NGINX_RELOAD_CMD:-nginx}"

# Default nginx invocations need args; wrapper scripts take none.
run_test() {
  if [ "$TEST_CMD" = "nginx" ]; then nginx -t; else "$TEST_CMD"; fi
}
run_reload() {
  if [ "$RELOAD_CMD" = "nginx" ]; then nginx -s reload; else "$RELOAD_CMD"; fi
}

# Atomically put $1 content at $DEST (tmp in same dir + mv).
install_file() {
  # Explicit || return: callers use this in if-contexts where set -e
  # is suppressed, so a failed cp/mv must not read as success.
  _tmp="$DEST.tmp.$$"
  rm -f -- "$_tmp" || return 1
  cp -- "$1" "$_tmp" || return 1
  chmod 0644 "$_tmp" || return 1
  mv -f -- "$_tmp" "$DEST" || return 1
}

# Restore DEST from backup path ($1) or remove it when $1 = none,
# then validate + reload. Returns nonzero if nginx state is unknown.
restore_dest() {
  if [ "$1" = "none" ]; then
    rm -f -- "$DEST" || { echo "sync-nginx: ERROR could not remove $DEST; nginx state UNKNOWN" >&2; return 1; }
  else
    install_file "$1" || { echo "sync-nginx: ERROR could not restore $1 -> $DEST; nginx state UNKNOWN" >&2; return 1; }
  fi
  if ! run_test; then
    echo "sync-nginx: ERROR restored config fails nginx -t; nginx state UNKNOWN, manual intervention required" >&2
    return 1
  fi
  if ! run_reload; then
    echo "sync-nginx: ERROR reload of restored config failed; nginx state UNKNOWN, manual intervention required" >&2
    return 1
  fi
  return 0
}

if [ "${1:-}" = "--restore" ]; then
  BACKUP="${2:-}"
  [ -n "$BACKUP" ] || { echo "usage: sync-nginx.sh --restore <backup-path|none>" >&2; exit 2; }
  if [ "$BACKUP" != "none" ] && [ ! -f "$BACKUP" ]; then
    echo "sync-nginx: backup not found: $BACKUP; nginx state UNKNOWN" >&2
    exit 1
  fi
  if restore_dest "$BACKUP"; then
    echo "NGINX_SYNC=restored"
    exit 0
  fi
  exit 1
fi

[ -f "$SRC" ] || { echo "sync-nginx: source conf not found: $SRC" >&2; exit 1; }
mkdir -p "$(dirname -- "$DEST")"

if [ -f "$DEST" ] && cmp -s -- "$SRC" "$DEST"; then
  echo "sync-nginx: $DEST already matches repo conf (idempotent no-op)"
  echo "NGINX_SYNC=unchanged"
  exit 0
fi

BACKUP="none"
if [ -e "$DEST" ]; then
  BACKUP="$DEST.bak-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  cp -p -- "$DEST" "$BACKUP"
  echo "sync-nginx: backed up previous conf to $BACKUP"
fi

install_file "$SRC"
echo "sync-nginx: installed $SRC -> $DEST"

if ! run_test; then
  echo "sync-nginx: nginx -t FAILED for new conf; restoring previous, no reload of bad conf" >&2
  if restore_dest "$BACKUP"; then
    echo "sync-nginx: previous conf restored and reloaded" >&2
  fi
  exit 1
fi
if ! run_reload; then
  echo "sync-nginx: reload FAILED; restoring previous conf" >&2
  if restore_dest "$BACKUP"; then
    echo "sync-nginx: previous conf restored and reloaded" >&2
  fi
  exit 1
fi

if [ "$BACKUP" = "none" ]; then
  echo "NGINX_SYNC=created backup=none"
else
  echo "NGINX_SYNC=updated backup=$BACKUP"
fi
exit 0
