#!/usr/bin/env bash
set -euo pipefail
umask 022

# SiteAtlas 官网静态产物部署：只解包既有 CI 产物，不编译、不安装依赖。
SCRIPT_PATH="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/$(basename -- "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname -- "$SCRIPT_PATH")"

ATCODE_WEB_BASE="${ATCODE_WEB_BASE:-/var/www/atcode-web}"
NGINX_TEST_CMD="${NGINX_TEST_CMD:-sudo nginx -t}"
NGINX_RELOAD_CMD="${NGINX_RELOAD_CMD:-sudo systemctl reload nginx}"
HEALTH_BASE="${HEALTH_BASE:-https://atcode.asia}"
HEALTH_RESOLVE="${HEALTH_RESOLVE-atcode.asia:443:127.0.0.1}"
HEALTH_MARKER="${HEALTH_MARKER:-给材料}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')" "$*"
}

fail() {
    log "错误：$*" >&2
    exit 1
}

usage() {
    cat >&2 <<'EOF'
用法：deploy-web.sh <tarball路径或https URL> [期望sha256] [--stage-only]
环境变量：ATCODE_WEB_BASE、ATCODE_CONF_SRC、NGINX_TEST_CMD、
NGINX_RELOAD_CMD、HEALTH_BASE、HEALTH_RESOLVE、HEALTH_MARKER、KEEP_RELEASES
EOF
    exit 2
}

[[ $# -ge 1 && $# -le 3 ]] || usage
INPUT_SOURCE="$1"
shift
EXPECTED_SHA=""
STAGE_ONLY=0
while (($#)); do
    case "$1" in
        --stage-only)
            [[ "$STAGE_ONLY" -eq 0 ]] || usage
            STAGE_ONLY=1
            ;;
        *)
            [[ -z "$EXPECTED_SHA" ]] || usage
            EXPECTED_SHA="$1"
            ;;
    esac
    shift
done

[[ "$KEEP_RELEASES" =~ ^[1-9][0-9]*$ ]] || fail "KEEP_RELEASES 必须是大于零的整数。"
if [[ -n "$EXPECTED_SHA" ]]; then
    [[ "$EXPECTED_SHA" =~ ^[[:xdigit:]]{64}$ ]] || fail "期望 sha256 必须是 64 位十六进制字符串。"
    EXPECTED_SHA="${EXPECTED_SHA,,}"
fi

CONF_SRC=""
if [[ ${ATCODE_CONF_SRC+x} ]]; then
    CONF_SRC="$ATCODE_CONF_SRC"
    [[ -n "$CONF_SRC" ]] || fail "ATCODE_CONF_SRC 为空；请指定含两个 nginx 配置文件的目录。"
else
    if [[ -f "$SCRIPT_DIR/nginx-atcode-next.conf" && -f "$SCRIPT_DIR/nginx-atcode-legacy.conf" ]]; then
        CONF_SRC="$SCRIPT_DIR"
    elif [[ -f "$SCRIPT_DIR/../official-site/deploy/nginx-atcode-next.conf" && -f "$SCRIPT_DIR/../official-site/deploy/nginx-atcode-legacy.conf" ]]; then
        CONF_SRC="$SCRIPT_DIR/../official-site/deploy"
    else
        fail "找不到 nginx-atcode-next.conf 与 nginx-atcode-legacy.conf；请将两个文件放在脚本同目录，或用 ATCODE_CONF_SRC 指定目录。4B 可将脚本与两个配置 scp 到同一目录，并设置 ATCODE_CONF_SRC=."
    fi
fi
[[ -f "$CONF_SRC/nginx-atcode-next.conf" ]] || fail "配置文件不存在：$CONF_SRC/nginx-atcode-next.conf"
[[ -f "$CONF_SRC/nginx-atcode-legacy.conf" ]] || fail "配置文件不存在：$CONF_SRC/nginx-atcode-legacy.conf"

for command_name in curl sha256sum tar flock; do
    command -v "$command_name" >/dev/null 2>&1 || fail "缺少命令 $command_name；本脚本不会安装依赖。"
done

mkdir -p "$ATCODE_WEB_BASE/releases" "$ATCODE_WEB_BASE/conf"
LOCK_FILE="$ATCODE_WEB_BASE/.deploy.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
    fail "已有部署或回滚持有锁：$LOCK_FILE"
fi

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/siteatlas-deploy.XXXXXX")"
STAGE_DIR="$ATCODE_WEB_BASE/releases/.tmp-$$"
TARBALL=""
cleanup() {
    if [[ -n "$STAGE_DIR" && -d "$STAGE_DIR" ]]; then
        rm -rf -- "$STAGE_DIR"
    fi
    if [[ -n "$WORK_DIR" && -d "$WORK_DIR" ]]; then
        rm -rf -- "$WORK_DIR"
    fi
}
trap cleanup EXIT

ARTIFACT_NAME="$INPUT_SOURCE"
case "$INPUT_SOURCE" in
    https://*)
        ARTIFACT_NAME="${INPUT_SOURCE##*/}"
        ARTIFACT_NAME="${ARTIFACT_NAME%%\?*}"
        TARBALL="$WORK_DIR/$ARTIFACT_NAME"
        [[ -n "$ARTIFACT_NAME" ]] || fail "URL 未包含产物文件名。"
        log "从 HTTPS 地址下载产物：$INPUT_SOURCE"
        curl -fsSL "$INPUT_SOURCE" -o "$TARBALL" || fail "产物下载失败。"
        ;;
    *)
        TARBALL="$INPUT_SOURCE"
        [[ -f "$TARBALL" ]] || fail "tarball 不存在或不是普通文件：$TARBALL"
        ARTIFACT_NAME="${TARBALL##*/}"
        ;;
esac
[[ -s "$TARBALL" ]] || fail "tarball 为空：$TARBALL"

if [[ -n "$EXPECTED_SHA" ]]; then
    log "校验 tarball sha256。"
    if ! printf '%s  %s\n' "$EXPECTED_SHA" "$TARBALL" | sha256sum -c -; then
        fail "sha256 校验失败。"
    fi
else
    log "未提供期望 sha256；仅检查 tarball 可读。"
fi

SHORT_SHA="unknown"
if [[ "$ARTIFACT_NAME" =~ siteatlas-web-([[:xdigit:]]{7,64})\.tar\.gz$ ]]; then
    SHORT_SHA="${BASH_REMATCH[1]:0:12}"
    SHORT_SHA="${SHORT_SHA,,}"
fi
RELEASE_STAMP="$(date -u '+%Y%m%dT%H%M%SZ')"
RELEASE_NAME="${RELEASE_STAMP}-${SHORT_SHA}"
RELEASE_DIR="$ATCODE_WEB_BASE/releases/$RELEASE_NAME"
if [[ -e "$RELEASE_DIR" ]]; then
    RELEASE_NAME="${RELEASE_STAMP}-${SHORT_SHA}-$$"
    RELEASE_DIR="$ATCODE_WEB_BASE/releases/$RELEASE_NAME"
fi

[[ ! -e "$STAGE_DIR" ]] || fail "临时解包目录已存在：$STAGE_DIR"
mkdir "$STAGE_DIR"

log "检查 tarball 路径。"
tar -tzf "$TARBALL" >"$WORK_DIR/archive.list" || fail "tarball 目录清单读取失败。"
while IFS= read -r member || [[ -n "$member" ]]; do
    normalized="${member#./}"
    case "$normalized" in
        /*|..|../*|*/../*|*/..)
            fail "tarball 含有不安全路径：$member"
            ;;
    esac
done <"$WORK_DIR/archive.list"

log "解包到临时版本目录：$STAGE_DIR"
tar -xzf "$TARBALL" --no-same-owner -C "$STAGE_DIR" || fail "tarball 解包失败。"

for required_file in \
    index.html \
    console/index.html \
    console/site-admin/index.html \
    404.html \
    hero.mp4 \
    robots.txt
do
    [[ -f "$STAGE_DIR/$required_file" ]] || fail "产物缺少关键文件：$required_file"
done
[[ -d "$STAGE_DIR/_next/static" ]] || fail "产物缺少目录：_next/static"
find "$STAGE_DIR/_next/static" -type f -print -quit >"$WORK_DIR/static-file"
[[ -s "$WORK_DIR/static-file" ]] || fail "_next/static 目录中没有静态文件。"

log "关键文件校验通过。"
# tarball 可能带 0750/0640 权限，nginx worker 用户读不到会全站 404；统一放开只读。
chmod -R a+rX "$STAGE_DIR"
mv -- "$STAGE_DIR" "$RELEASE_DIR"
STAGE_DIR=""
log "版本已 staging：$RELEASE_DIR"

sync_conf() {
    local name="$1"
    local source="$CONF_SRC/$name"
    local destination="$ATCODE_WEB_BASE/conf/$name"
    local stamp temp_file

    if [[ -f "$destination" ]] && cmp -s -- "$source" "$destination"; then
        log "配置未变化，不覆盖：$destination"
        return 0
    fi

    stamp="$(date -u '+%Y%m%dT%H%M%SZ')-$$"
    if [[ -e "$destination" ]]; then
        cp -p -- "$destination" "$destination.bak-$stamp"
        log "已备份旧配置：$destination.bak-$stamp"
    fi

    temp_file="$destination.tmp.$$"
    rm -f -- "$temp_file"
    cp -- "$source" "$temp_file"
    chmod 0644 "$temp_file"
    mv -f -- "$temp_file" "$destination"
    log "已同步配置：$destination"
}

sync_conf "nginx-atcode-next.conf"
sync_conf "nginx-atcode-legacy.conf"

if [[ "$STAGE_ONLY" -eq 1 ]]; then
    log "stage-only 完成：未修改 current/active，未执行 nginx -t 或 reload。"
    printf '[%s] 下一步切换命令：%q %q' "$(date '+%Y-%m-%d %H:%M:%S %z')" "$SCRIPT_PATH" "$INPUT_SOURCE"
    if [[ -n "$EXPECTED_SHA" ]]; then
        printf ' %q' "$EXPECTED_SHA"
    fi
    printf '\n'
    exit 0
fi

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

OLD_CURRENT_STATE="$(capture_link "$ATCODE_WEB_BASE/current")"
OLD_ACTIVE_STATE="$(capture_link "$ATCODE_WEB_BASE/active-server.conf")"
OLD_CURRENT_KIND="${OLD_CURRENT_STATE%%$'\t'*}"
OLD_CURRENT_TARGET="${OLD_CURRENT_STATE#*$'\t'}"
OLD_ACTIVE_KIND="${OLD_ACTIVE_STATE%%$'\t'*}"
OLD_ACTIVE_TARGET="${OLD_ACTIVE_STATE#*$'\t'}"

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

CURL_RESOLVE_ARGS=()
if [[ -n "$HEALTH_RESOLVE" ]]; then
    CURL_RESOLVE_ARGS=(--resolve "$HEALTH_RESOLVE")
fi
HEALTH_BASE="${HEALTH_BASE%/}"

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

check_old_health_once() {
    check_status_200 "/" "旧站首页" || return 1
    check_status_200 "/healthz" "旧站 /healthz" || return 1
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
check_old_health() { retry_health check_old_health_once; }

rollback_after_failure() {
    local reason="$1"
    local reload_old="$2"

    log "部署失败，开始恢复切换前软链：$reason"
    if ! restore_link "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$ATCODE_WEB_BASE/current"; then
        log "严重错误：恢复 current 软链失败。"
        return 1
    fi
    if ! restore_link "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" "$ATCODE_WEB_BASE/active-server.conf"; then
        log "严重错误：恢复 active-server.conf 软链失败。"
        return 1
    fi

    if [[ "$reload_old" -eq 1 ]]; then
        if run_nginx_test; then
            if run_nginx_reload; then
                log "切换前配置已重新加载。"
            else
                log "严重错误：切换前配置 reload 失败。"
                return 1
            fi
        else
            log "严重错误：恢复后的 nginx -t 失败；未执行 reload。"
            return 1
        fi
    else
        log "新配置未 reload；已恢复软链，保持当前运行中的旧配置。"
    fi

    if check_old_health; then
        log "自动回滚结果：旧站首页与 /healthz 检查通过。"
    else
        log "自动回滚结果：软链已恢复，但旧站健康检查未全部通过。"
        return 1
    fi
}

log "开始部署 SiteAtlas 官网产物。"
log "部署目录：$ATCODE_WEB_BASE"
log "候选版本：$RELEASE_DIR"

if ! set_link "releases/$RELEASE_NAME" "$ATCODE_WEB_BASE/current"; then
    restore_link "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$ATCODE_WEB_BASE/current" || true
    fail "切换 current 软链失败。"
fi
if ! set_link "conf/nginx-atcode-next.conf" "$ATCODE_WEB_BASE/active-server.conf"; then
    restore_link "$OLD_CURRENT_KIND" "$OLD_CURRENT_TARGET" "$ATCODE_WEB_BASE/current" || true
    restore_link "$OLD_ACTIVE_KIND" "$OLD_ACTIVE_TARGET" "$ATCODE_WEB_BASE/active-server.conf" || true
    fail "切换 active-server.conf 软链失败。"
fi

if ! run_nginx_test; then
    rollback_after_failure "nginx -t 失败" 0 || true
    fail "nginx -t 失败；软链已切回，未执行 reload。"
fi

if ! run_nginx_reload; then
    rollback_after_failure "nginx reload 失败" 1 || true
    fail "nginx reload 失败；已尝试自动回滚。"
fi

if ! check_new_health; then
    rollback_after_failure "新版健康检查失败" 1 || true
    fail "新版健康检查失败；已尝试自动回滚。"
fi

log "新版健康检查摘要：/ 200（标记通过）；/console/ 200；/healthz 200；/api/auth/me 200/401；/capabilities.html 301。"

cleanup_releases() {
    local current_real path name index
    local -a releases=()

    current_real="$(readlink -f -- "$ATCODE_WEB_BASE/current" 2>/dev/null || true)"
    mapfile -t releases < <(
        find "$ATCODE_WEB_BASE/releases" -mindepth 1 -maxdepth 1 -type d ! -name '.tmp-*' -printf '%f\n' |
            LC_ALL=C sort -r
    )

    index=0
    for name in "${releases[@]}"; do
        path="$ATCODE_WEB_BASE/releases/$name"
        if ((index < KEEP_RELEASES)); then
            ((index += 1))
            continue
        fi
        if [[ -n "$current_real" && "$(readlink -f -- "$path" 2>/dev/null || true)" == "$current_real" ]]; then
            log "保留 current 指向版本：$path"
            continue
        fi
        if rm -rf -- "$path"; then
            log "已清理过期版本：$path"
        else
            log "警告：清理过期版本失败：$path"
        fi
        ((index += 1))
    done
}

cleanup_releases

log "部署成功。版本目录：$RELEASE_DIR"
log "current 目标：$(readlink -- "$ATCODE_WEB_BASE/current")"
log "active 目标：$(readlink -- "$ATCODE_WEB_BASE/active-server.conf")"
