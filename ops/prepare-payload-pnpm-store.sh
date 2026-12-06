#!/usr/bin/env bash
set -euo pipefail

runtime_root="${SITEPILOT_RUNTIME_ROOT:-/home/yingyu/agent/SitePilot-runtime}"
source_root="${SITEPILOT_PAYLOAD_SOURCE_ROOT:-$runtime_root/payload-source}"
store_root="${SITEPILOT_PNPM_STORE_ROOT:-$runtime_root/pnpm-store}"
image="${SITEPILOT_SANDBOX_IMAGE:-}"
lock_file="$(dirname "$0")/../sources/payload-website.lock.json"

fail() { printf 'configuration error: %s\n' "$1" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "docker CLI is not installed"
docker info >/dev/null 2>&1 || fail "docker daemon is unavailable to the current user"
test "$(id -u)" -ne 0 || fail "run this as the non-root SitePilot runtime user"
test -d "$source_root/.git" || fail "pinned Payload git source is missing: $source_root"
test -n "$image" || fail "SITEPILOT_SANDBOX_IMAGE must be a reviewed digest-pinned Node and pnpm image"
[[ "$image" =~ @sha256:[0-9a-fA-F]{64}$ ]] || fail "SITEPILOT_SANDBOX_IMAGE must end in @sha256:<64 hex chars>"

expected_commit="$(node --input-type=module -e 'import fs from "node:fs"; console.log(JSON.parse(fs.readFileSync(process.argv[1], "utf8")).commit)' "$lock_file")"
actual_commit="$(git -C "$source_root" rev-parse HEAD 2>/dev/null || true)"
test "$actual_commit" = "$expected_commit" || fail "Payload source HEAD must be $expected_commit (got ${actual_commit:-missing})"
test -z "$(git -C "$source_root" status --porcelain --untracked-files=all)" || fail "Payload source must be clean before warming the store"
test -f "$source_root/pnpm-lock.yaml" || fail "Payload root pnpm lockfile is missing"

expected_pnpm="$(node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")).packageManager||""; const match=/^pnpm@(\d+\.\d+\.\d+)(?:\+.*)?$/.exec(value); if(!match) process.exit(2); console.log(match[1])' "$source_root/package.json")" || fail "Payload root package.json must pin packageManager to an exact pnpm version"
docker_args=(run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 256m --cpus 1 --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,size=32m --env HOME=/tmp)
actual_node="$(docker "${docker_args[@]}" "$image" node --version)"
node_ok="$(node --input-type=module -e 'const m=/^v(\d+)\.(\d+)\.(\d+)$/.exec(process.argv[1]); console.log(m && (+m[1]>24 || (+m[1]===24 && +m[2]>=15)) ? "yes":"no")' "$actual_node")"
test "$node_ok" = yes || fail "sandbox image must provide Node 24.15 or newer (got $actual_node)"
actual_pnpm="$(docker "${docker_args[@]}" "$image" pnpm --version)"
test "$actual_pnpm" = "$expected_pnpm" || fail "sandbox image pnpm $actual_pnpm does not match Payload packageManager $expected_pnpm"

mkdir -p "$store_root"
test -w "$store_root" || fail "pnpm store is not writable by the current runtime user: $store_root"
# The Payload source bind must stay writable: `pnpm fetch` writes the virtual
# store (node_modules/.pnpm) and node_modules/.modules.yaml into the workspace
# even though it never runs install scripts. A readonly bind makes fetch fail
# (Actions runs #1/#2 died here with exit 254). The write is harmless: the
# pinned source's .gitignore excludes node_modules, so the clean-tree checks
# before this step and in PayloadBuildPipeline.prepare() still pass.
docker run --rm --network bridge --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 2g --cpus 2 \
  --user "$(id -u):$(id -g)" --workdir /workspace \
  --mount "type=bind,src=$source_root,dst=/workspace" \
  --mount "type=bind,src=$store_root,dst=/pnpm/store" \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m --env HOME=/tmp --env npm_config_store_dir=/pnpm/store \
  "$image" pnpm fetch --frozen-lockfile --ignore-scripts --store-dir /pnpm/store

lock_hash="$(sha256sum "$source_root/pnpm-lock.yaml" | cut -d' ' -f1)"
SITEPILOT_CACHE_SOURCE_COMMIT="$actual_commit" SITEPILOT_CACHE_LOCK_HASH="$lock_hash" SITEPILOT_CACHE_PNPM_VERSION="$expected_pnpm" SITEPILOT_CACHE_STORE_ROOT="$store_root" node --input-type=module <<'NODE'
import fs from "node:fs";
const manifest = {
  schemaVersion: "sitepilot-pnpm-store-v1",
  sourceCommit: process.env.SITEPILOT_CACHE_SOURCE_COMMIT,
  lockHash: process.env.SITEPILOT_CACHE_LOCK_HASH,
  pnpmVersion: process.env.SITEPILOT_CACHE_PNPM_VERSION,
  warmedAt: new Date().toISOString(),
};
const manifestPath = process.env.SITEPILOT_CACHE_STORE_ROOT + "/.sitepilot-payload-store.json";
const temporaryPath = manifestPath + ".tmp";
fs.writeFileSync(temporaryPath, JSON.stringify(manifest, null, 2) + "\n", { mode: 0o444 });
fs.renameSync(temporaryPath, manifestPath);
NODE

printf 'Payload dependency store is ready for offline builds.\n'
printf 'source_commit=%s\npnpm=%s\nlock_hash=%s\nstore=%s\n' "$actual_commit" "$expected_pnpm" "$lock_hash" "$store_root"
