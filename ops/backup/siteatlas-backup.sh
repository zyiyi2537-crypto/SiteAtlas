#!/bin/bash
# SiteAtlas daily backup (audit 2026-12-17).
# Contents: console data dir, official inquiries JSONL, Lanfeng MongoDB
# (mongodump via container), nginx confs, deploy env files under /opt/siteatlas.
# Env file *contents* go into the root-only archive; only their paths are
# written to the manifest/log, never their values.
# Destination is on the SAME disk (/var/backups/siteatlas): this protects
# against accidental deletion/corruption, NOT disk/host loss. Offsite copy
# is still TODO (see ops/backup/README.md).
set -uo pipefail

DEST="${SITEATLAS_BACKUP_DEST:-/var/backups/siteatlas}"
KEEP="${SITEATLAS_BACKUP_KEEP:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE="$DEST/siteatlas-$STAMP.tar.gz"
FAIL=0

mkdir -p "$DEST"
chmod 700 "$DEST"

# Single instance only.
exec 9>"$DEST/.backup.lock"
if ! flock -n 9; then
  echo "siteatlas-backup: another run in progress, skipping" >&2
  exit 0
fi

STAGE="$(mktemp -d "$DEST/.stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/var/lib" "$STAGE/etc/nginx" "$STAGE/mongo" "$STAGE/env-files"

log() { echo "siteatlas-backup: $*"; }

# --- manifest (no secret values) ---
{
  echo "backup_time=$(date -Is)"
  echo "hostname=$(hostname)"
  echo "--- docker ps ---"
  docker ps --format '{{.Names}} {{.Image}} {{.Status}}' 2>/dev/null || echo "docker ps failed"
  echo "--- docker images ---"
  docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}' 2>/dev/null || true
  echo "--- df ---"
  df -h / 2>/dev/null || true
  echo "--- deploy env files (paths only) ---"
  find /opt/siteatlas -maxdepth 4 \( -name '.env' -o -name '*.env' \) ! -name '*.example' \
    -printf '%p %s bytes mode=%m\n' 2>/dev/null || true
} > "$STAGE/MANIFEST.txt"

# --- console data (db.json, generated/, published/, official-inquiries.jsonl) ---
if [ -d /var/lib/siteatlas-console ]; then
  cp -a /var/lib/siteatlas-console "$STAGE/var/lib/" || FAIL=1
else
  log "WARN /var/lib/siteatlas-console missing"; FAIL=1
fi

# --- legacy official inquiries JSONL (orphan inquiry service data) ---
if [ -d /var/lib/siteatlas-official ]; then
  cp -a /var/lib/siteatlas-official "$STAGE/var/lib/" || FAIL=1
fi

# --- nginx confs ---
cp -a /etc/nginx/nginx.conf "$STAGE/etc/nginx/" 2>/dev/null || FAIL=1
cp -a /etc/nginx/conf.d "$STAGE/etc/nginx/" 2>/dev/null || FAIL=1

# --- deploy env files (contents into archive only, never logged) ---
while IFS= read -r f; do
  rel="${f#/opt/siteatlas/}"
  mkdir -p "$STAGE/env-files/$(dirname "$rel")"
  cp -a "$f" "$STAGE/env-files/$rel" || FAIL=1
done < <(find /opt/siteatlas -maxdepth 4 \( -name '.env' -o -name '*.env' \) ! -name '*.example' 2>/dev/null)
# Console/DNSPod secrets live in /etc/siteatlas/*.env (0600). Without
# them a restore loses model + DNS credentials (found 2026-12-20 drill).
mkdir -p "$STAGE/etc/siteatlas"
for f in /etc/siteatlas/*.env; do
  [ -f "$f" ] && { cp -a "$f" "$STAGE/etc/siteatlas/" || FAIL=1; }
done

# --- Lanfeng MongoDB via mongodump in container ---
if docker inspect lanfeng-mongo >/dev/null 2>&1; then
  if docker exec lanfeng-mongo mongodump --archive --gzip --quiet \
       > "$STAGE/mongo/lanfeng-mongodump.archive.gz" 2>"$STAGE/mongo/mongodump.log"; then
    log "mongodump ok ($(stat -c%s "$STAGE/mongo/lanfeng-mongodump.archive.gz") bytes)"
  else
    log "WARN mongodump failed, see mongo/mongodump.log in archive"; FAIL=1
  fi
else
  log "WARN lanfeng-mongo container not found"; FAIL=1
fi

# --- pack ---
tar -czf "$ARCHIVE.tmp" -C "$STAGE" . || { log "ERROR tar failed"; exit 1; }
chmod 600 "$ARCHIVE.tmp"
mv "$ARCHIVE.tmp" "$ARCHIVE"
( cd "$DEST" && sha256sum "$(basename "$ARCHIVE")" > "$(basename "$ARCHIVE").sha256" )
chmod 600 "$ARCHIVE.sha256"
log "wrote $ARCHIVE ($(stat -c%s "$ARCHIVE") bytes)"

# --- rotation: keep newest $KEEP archives (+ their .sha256) ---
ls -1t "$DEST"/siteatlas-*.tar.gz 2>/dev/null | tail -n "+$((KEEP + 1))" | while IFS= read -r old; do
  log "rotating out $old"
  rm -f "$old" "$old.sha256"
done

# --- offsite copy (env-reserved, client-side encrypted) ---
# Config: /etc/siteatlas/offsite-backup.env (0600, owner-filled; see
# ops/OFFSITE-BACKUP.md). Exit 3 from the CLI = nothing configured at
# all: honest pending, log it, do not fail the local backup. Partial
# config or an upload failure DOES fail this run so the monitor alerts;
# the local archive above is kept either way.
OFFSITE_CLI="${SITEATLAS_OFFSITE_CLI:-/opt/siteatlas/scripts/offsite-backup.mjs}"
if [ "$FAIL" -ne 0 ]; then
  # Never commit an incomplete archive offsite: a manifest would make
  # it look like a usable backup. Local copy stays for forensics.
  log "offsite upload skipped: local collection already failed"
elif [ -f "$OFFSITE_CLI" ] && command -v node >/dev/null 2>&1; then
  node "$OFFSITE_CLI" upload "$ARCHIVE"
  OFFSITE_RC=$?
  case "$OFFSITE_RC" in
    0) log "offsite upload ok" ;;
    3) log "offsite backup pending: not configured (see ops/OFFSITE-BACKUP.md)" ;;
    *) log "ERROR offsite upload failed (rc=$OFFSITE_RC), local archive kept"; FAIL=1 ;;
  esac
else
  # A missing CLI/node is a deployment fault, not "not configured":
  # fail loudly so the monitor alerts instead of silently staying local.
  log "ERROR offsite CLI not available at $OFFSITE_CLI (or node missing)"
  FAIL=1
fi

exit "$FAIL"
