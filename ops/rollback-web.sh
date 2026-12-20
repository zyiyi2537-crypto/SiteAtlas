#!/usr/bin/env bash
set -euo pipefail
umask 022

# SiteAtlas 官网回滚：只切换既有 release 与 nginx 配置软链。
ATCODE_WEB_BASE="${ATCODE_WEB_BASE:-/var/www/atcode-web}"
NGINX_TEST_CMD="${NGINX_TEST_CMD:-sudo nginx -t}"
NGINX_RELOAD_CMD="${NGINX_RELOAD_CMD:-sudo systemctl reload nginx}"
HEALTH_BASE="${HEALTH_BASE:-https://atcode.asia}"
HEALTH_RESOLVE="${HEALTH_RESOLVE-atcode.asia:443:127.0.0.1}"
HEALTH_MARKER="${HEALTH_MARKER:-给材料}"

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')" "$*"
}

fail() {
    log "错误：$*" >&2
    exit 1
}

usage() {
    cat >&2 <<'EOF'
用法：rollback-web.sh [legacy|previous|<release目录名>]
也接受 previous/<release目录名>。
环境变量：ATCODE_WEB_BASE、NGINX_TEST_CMD、NGINX_RELOAD_CMD、
HEALTH_BASE、HEALTH_RESOLVE、HEALTH_MARKER
EOF
    exit 2
}

[[ $# -le 1 ]] || usage
TARGET="${1:-legacy}"

for command_name in curl flock; do
    command -v "$command_name" >/dev/null 2>&1 || fail "缺少命令 $command_name；本脚本不会安装依赖。"
done

[[ -d "$ATCODE_WEB_BASE" ]] || fail "部署目录不存在：$ATCODE_WEB_BASE"
[[ -f "$ATCODE_WEB_BASE/conf/nginx-atcode-legacy.conf" ]] || fail "缺少 legacy 配置文件。"
[[ -f "$ATCODE_WEB_BASE/conf/nginx-atcode-next.conf" ]] || fail "缺少 next 配置文件。"

exec 9>"$ATCODE_WEB_BASE/.deploy.lock"
if ! flock -n 9; then
    fail "已有部署或回滚持有锁：$ATCODE_WEB_BASE/.deploy.lock"
fi

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/siteatlas-rollback.XXXXXX")"
cleanup() {
    [[ ! -d "$WORK_DIR" ]] || rm -rf -- "$WORK_DIR"
}
trap cleanup EXIT

CURL_RESOLVE_ARGS=()
if [[ -n "$HEALTH_RESOLVE" ]]; then
    CURL_RESOLVE_ARGS=(--resolve "$HEALTH_RESOLVE")
fi
HEALTH_BASE="${HEALTH_BASE%/}"

capture_link() {
    local path="$1"
    if [[ -L "$path" ]]; then
        printf 'present\t%s\n' "$(readlink -- "$path")"
    elif [[ -e "$path" ]]; then
        fail "预期软链但发现非软链路径：$path"
    else
        printf 'absent\t\n'
    fi
}

set_link() {
    local target="$1"
    local link_path="$2"
    local temp_link="${link_path}.tmp.$$"
    rm -f -- "$temp_link"
    ln -s -- "$target" "$temp_link"
    mv -Tf -- "$temp_link" "$link_path"
}

restore_link() {
    local kind="$1"
    local target="$2"
    local link_path="$3"
    if [[ "$kind" == "present" ]]; then
        set_link "$target" "$link_path"
    else
        rm -f -- "$link_path"
    fi
}

run_nginx_test() {
    log "执行 nginx 配置检查：$NGINX_TEST_CMD"
    bash -c "$NGINX_TEST_CMD"
}

run_nginx_reload() {
    log "执行 nginx reload：$NGINX_RELOAD_CMD"
    bash -c "$NGINX_RELOAD_CMD"
}

check_status_200() {
    local path="$1"
    local label="$2"
    local code
    if ! code="$(curl -fsS --max-time 10 "${CURL_RESOLVE_ARGS[@]}" -o /dev/null -w '%{http_code}' "$HEALTH_BASE$path")"; then
        log "健康检查失败：$label 请求失败。"
        return 1
    fi
    if [[ "$code" != "200" ]]; then
        log "健康检查失败：$label 期望 200，实际 $code。"
        return 1
    fi
    log "健康检查通过：$label 200。"
}

check_new_health_once() {
    local code headers location location_ok

    if ! code="$(curl -fsS --max-time 10 "${CURL_RESOLVE_ARGS[@]}" -o "$WORK_DIR/home.html" -w '%{http_code}' "$HEALTH_BASE/")"; then
        log "健康检查失败：首页请求失败。"
        return 1
    fi
    if [[ "$code" != "200" ]]; then
        log "健康检查失败：首页期望 200，实际 $code。"
        return 1
    fi
    if ! grep -Fq -- "$HEALTH_MARKER" "$WORK_DIR/home.html"; then
        log "健康检查失败：首页未包含标记文本：$HEALTH_MARKER"
        return 1
    fi
    log "健康检查通过：首页 200 且包含指定标记。"

    check_status_200 "/console/" "/console/" || return 1
    check_status_200 "/capabilities/" "/capabilities/（新版专有路由）" || return 1
    check_status_200 "/healthz" "/healthz" || return 1

    if ! code="$(curl -sS --max-time 10 "${CURL_RESOLVE_ARGS[@]}" -o /dev/null -w '%{http_code}' "$HEALTH_BASE/api/auth/me")"; then
        log "健康检查失败：/api/auth/me 请求失败。"
        return 1
    fi
    if [[ "$code" != "200" && "$code" != "401" ]]; then
        log "健康检查失败：/api/auth/me 期望 200 或 401，实际 $code。"
        return 1
    fi
    log "健康检查通过：/api/auth/me $code。"

    headers="$WORK_DIR/capabilities.headers"
    if ! code="$(curl -sS --max-time 10 "${CURL_RESOLVE_ARGS[@]}" -D "$headers" -o /dev/null -w '%{http_code}' "$HEALTH_BASE/capabilities.html")"; then
        log "健康检查失败：/capabilities.html 请求失败。"
        return 1
    fi
    location="$(
        awk '
            {
                key = tolower(substr($0, 1, 9))
                if (key == "location:") {
                    sub(/^[^:]*:[ \t]*/, "")
                    sub(/\r$/, "")
                    print
                    exit
                }
            }
        ' "$headers"
    )"
    location_ok=0
    if [[ "$location" == "/capabilities/" || "$location" =~ ^https?://[^/?#]+/capabilities/$ ]]; then
        location_ok=1
    fi
    if [[ "$code" != "301" || "$location_ok" -ne 1 ]]; then
        log "健康检查失败：/capabilities.html 期望 301 且 Location 路径为 /capabilities/，实际状态 $code、Location: ${location:-<无>}。"
        return 1
    fi
    log "健康检查通过：/capabilities.html 301 到 /capabilities/。"
}

check_legacy_health_once() {
    local code
    check_status_200 "/" "legacy 首页" || return 1
    check_status_200 "/healthz" "legacy /healthz" || return 1

    if ! code="$(curl -sS --max-time 10 "${CURL_RESOLVE_ARGS[@]}" -o /dev/null -w '%{http_code}' "$HEALTH_BASE/console")"; then
        log "健康检查失败：legacy /console 请求失败。"
        return 1
    fi
    case "$code" in
        200|301|302)
            log "健康检查通过：legacy /console $code。"
            ;;
        *)
            log "健康检查失败：legacy /console 期望 200、301 或 302，实际 $code。"
            return 1
            ;;
    esac
}

# nginx reload 后旧 worker 短暂继续应答，健康检查须重试等待新 worker 接管。
retry_health() {
    local fn="$1" attempt
    for attempt in $(seq 1 15); do
        if "$fn"; then return 0; fi
        log "健康检查第 $attempt 次未通过，1 秒后重试（等待 nginx reload 生效）。"
        sleep 1
    done
    return 1
}
check_new_health() { retry_health check_new_health_once; }
check_legacy_health() { retry_health check_legacy_health_once; }

active_is_legacy() {
    [[ "$1" == *nginx-atcode-legacy.conf* ]]
}

rollback_failure_recovery() {
    local old_current_kind="$1"
    local old_current_target="$2"
    local old_active_kind="$3"
    local old_active_target="$4"

    log "候选回滚未通过，恢复操作前的 current 与 active 软链。"
    if ! restore_link "$old_current_kind" "$old_current_target" "$ATCODE_WEB_BASE/current"; then
        log "严重错误：恢复 current 软链失败。"
        return 1
    fi
    if ! restore_link "$old_active_kind" "$old_active_target" "$ATCODE_WEB_BASE/active-server.conf"; then
        log "严重错误：恢复 active-server.conf 软链失败。"
        return 1
    fi

    if run_nginx_test; then
        if ! run_nginx_reload; then
            log "严重错误：恢复操作前配置 reload 失败。"
            return 1
        fi
    else
        log "严重错误：恢复操作前配置 nginx -t 失败；未执行 reload。"
        return 1
    fi

    if active_is_legacy "$old_active_target"; then
        check_legacy_health || return 1
    else
        check_new_health || return 1
    fi
    log "恢复操作前状态成功。"
}

if [[ -L "$ATCODE_WEB_BASE/current" ]]; then
    CURRENT_BEFORE="$(readlink -- "$ATCODE_WEB_BASE/current")"
else
    CURRENT_BEFORE="<不存在>"
fi
if [[ -L "$ATCODE_WEB_BASE/active-server.conf" ]]; then
    ACTIVE_BEFORE="$(readlink -- "$ATCODE_WEB_BASE/active-server.conf")"
else
    ACTIVE_BEFORE="<不存在>"
fi
log "回滚前状态：active=$ACTIVE_BEFORE；current=$CURRENT_BEFORE"

OLD_CURRENT_STATE="$(capture_link "$ATCODE_WEB_BASE/current")"
OLD_ACTIVE_STATE="$(capture_link "$ATCODE_WEB_BASE/active-server.conf")"
OLD_CURRENT_KIND="${OLD_CURRENT_STATE%%$'\t'*}"
OLD_CURRENT_TARGET="${OLD_CURRENT_STATE#*$'\t'}"
OLD_ACTIVE_KIND="${OLD_ACTIVE_STATE%%$'\t'*}"
OLD_ACTIVE_TARGET="${OLD_ACTIVE_STATE#*$'\t'}"

CANDIDATE_CURRENT_KIND="$OLD_CURRENT_KIND"
CANDIDATE_CURRENT_TARGET="$OLD_CURRENT_TARGET"

case "$TARGET" in
    legacy)
        CANDIDATE_ACTIVE_TARGET="conf/nginx-atcode-legacy.conf"
        log "切换 active 到 legacy；current 保持不动。"
        ;;
    previous|previous/*)
        if [[ "$TARGET" == "previous" ]]; then
            CURRENT_NAME=""
            if [[ "$OLD_CURRENT_KIND" == "present" ]]; then
                CURRENT_NAME="${OLD_CURRENT_TARGET##*/}"
            fi
            mapfile -t RELEASE_NAMES < <(
                find "$ATCODE_WEB_BASE/releases" -mindepth 1 -maxdepth 1 -type d ! -name '.tmp-*' -printf '%f\n' |
                    LC_ALL=C sort -r
            )
            CHOSEN_RELEASE=""
            for release_name in "${RELEASE_NAMES[@]}"; do
                if [[ "$release_name" != "$CURRENT_NAME" ]]; then
                    CHOSEN_RELEASE="$release_name"
                    break
                fi
            done
            [[ -n "$CHOSEN_RELEASE" ]] || fail "没有可用的次新 release。"
        else
            CHOSEN_RELEASE="${TARGET#previous/}"
            [[ -n "$CHOSEN_RELEASE" && "$CHOSEN_RELEASE" != */* && "$CHOSEN_RELEASE" != "." && "$CHOSEN_RELEASE" != ".." ]] ||
                fail "previous/<release目录名> 参数无效：$TARGET"
        fi
        [[ -d "$ATCODE_WEB_BASE/releases/$CHOSEN_RELEASE" && ! -L "$ATCODE_WEB_BASE/releases/$CHOSEN_RELEASE" ]] ||
            fail "指定 release 不存在或不是普通目录：$CHOSEN_RELEASE"
        CANDIDATE_CURRENT_KIND="present"
        CANDIDATE_CURRENT_TARGET="releases/$CHOSEN_RELEASE"
        CANDIDATE_ACTIVE_TARGET="conf/nginx-atcode-next.conf"
        log "切换新版 current 到 release：$CHOSEN_RELEASE；active 使用 next。"
        ;;
    *)
        [[ "$TARGET" != */* && "$TARGET" != "." && "$TARGET" != ".." ]] ||
            fail "release 目录名无效：$TARGET"
        [[ -d "$ATCODE_WEB_BASE/releases/$TARGET" && ! -L "$ATCODE_WEB_BASE/releases/$TARGET" ]] ||
            fail "指定 release 不存在或不是普通目录：$TARGET"
        CANDIDATE_CURRENT_KIND="present"
        CANDIDATE_CURRENT_TARGET="releases/$TARGET"
        CANDIDATE_ACTIVE_TARGET="conf/nginx-atcode-next.conf"
        log "切换新版 current 到指定 release：$TARGET；active 使用 next。"
        ;;
esac

if ! set_link "$CANDIDATE_ACTIVE_TARGET" "$ATCODE_WEB_BASE/active-server.conf"; then
    rollback_failure_recovery "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" || true
    fail "设置 active-server.conf 软链失败。"
fi
if [[ "$CANDIDATE_CURRENT_KIND" == "present" ]]; then
    if ! set_link "$CANDIDATE_CURRENT_TARGET" "$ATCODE_WEB_BASE/current"; then
        rollback_failure_recovery "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" || true
        fail "设置 current 软链失败。"
    fi
fi

if ! run_nginx_test; then
    rollback_failure_recovery "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" || true
    fail "候选配置 nginx -t 失败；已尝试恢复操作前状态。"
fi
if ! run_nginx_reload; then
    rollback_failure_recovery "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" || true
    fail "候选配置 reload 失败；已尝试恢复操作前状态。"
fi

if [[ "$CANDIDATE_ACTIVE_TARGET" == "conf/nginx-atcode-legacy.conf" ]]; then
    if ! check_legacy_health; then
        rollback_failure_recovery "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" || true
        fail "legacy 健康检查失败；已尝试恢复操作前状态。"
    fi
else
    if ! check_new_health; then
        rollback_failure_recovery "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" || true
        fail "新版健康检查失败；已尝试恢复操作前状态。"
    fi
fi

log "回滚/版本切换成功。active 目标：$(readlink -- "$ATCODE_WEB_BASE/active-server.conf")"
if [[ -L "$ATCODE_WEB_BASE/current" ]]; then
    log "current 目标：$(readlink -- "$ATCODE_WEB_BASE/current")"
else
    log "current 目标：<不存在>"
fi
