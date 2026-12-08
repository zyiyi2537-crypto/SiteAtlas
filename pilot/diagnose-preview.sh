#!/usr/bin/env bash
# Diagnostic only: if the product preview did not become ready, run the
# same built worktree manually (with a disposable Mongo sidecar and the
# runtime env Payload requires) and capture exactly what the site does.
# This does not replace or weaken the product preview check; it isolates
# whether the generated site itself can boot and answer requests.
set +e
OUT="${PILOT_OUT_DIR:-/tmp}"
LOG="$OUT/preview-diagnostic.log"
mkdir -p "$OUT"
exec >"$LOG" 2>&1

echo "== preview diagnostic $(date -u +%FT%TZ) =="
if ! grep -q '"aborted": "preview start failed"' "$OUT/results-ci.json" 2>/dev/null; then
  echo "product preview did not fail; diagnostic skipped"
  exit 0
fi

BUILD_ID="$(find /pilot-worktrees -path '*/templates/website/.next/BUILD_ID' -type f 2>/dev/null | head -1)"
if [ -z "$BUILD_ID" ]; then
  echo "FATAL: no templates/website/.next/BUILD_ID under /pilot-worktrees"
  find /pilot-worktrees -maxdepth 4 -type d 2>/dev/null | head -50
  exit 0
fi
WT="${BUILD_ID%/templates/website/.next/BUILD_ID}"
echo "worktree=$WT"
echo "image=${SITEPILOT_SANDBOX_IMAGE:-UNSET}"
echo "-- .next inventory --"
find "$WT/templates/website/.next" -maxdepth 2 -type f | sed "s#^$WT/templates/website/.next/##" | sort | head -100
echo "-- key build files --"
for f in BUILD_ID build-manifest.json react-loadable-manifest.json required-server-files.json prerender-manifest.json routes-manifest.json; do
  if [ -f "$WT/templates/website/.next/$f" ]; then echo "present $f"; else echo "MISSING $f"; fi
done

MONGO_NAME="pilot-diag-mongo-$$"
SITE_NAME="pilot-diag-site-$$"
cleanup() {
  docker rm -f "$SITE_NAME" "$MONGO_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

echo "-- start disposable mongo sidecar --"
docker run -d --name "$MONGO_NAME" --network pilot-preview mongo:7 || exit 0
for i in $(seq 1 30); do
  if docker exec "$MONGO_NAME" mongosh --quiet --eval 'db.runCommand({ping:1}).ok' 2>/dev/null | grep -q '^1$'; then echo "mongo ready"; break; fi
  sleep 2
done

echo "-- start generated site with runtime env supplied --"
docker run -d --name "$SITE_NAME" \
  --network pilot-preview \
  --publish 127.0.0.1:39993:3000 \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 128 --memory 768m --cpus 1 \
  --user "$(id -u):$(id -g)" --workdir /workspace \
  --mount "type=bind,src=$WT,dst=/workspace,readonly" \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m \
  --tmpfs /workspace/templates/website/.next/cache:rw,nosuid,nodev,size=128m \
  --env HOME=/tmp --env CI=1 --env NEXT_TELEMETRY_DISABLED=1 \
  --env DATABASE_URL="mongodb://$MONGO_NAME:27017/lanfeng_diag" \
  --env PAYLOAD_SECRET=ci-diagnostic-only-secret-32chars \
  --env NEXT_PUBLIC_SERVER_URL=http://127.0.0.1:3000 \
  "$SITEPILOT_SANDBOX_IMAGE" \
  pnpm --filter website exec next start --hostname 0.0.0.0 --port 3000

echo "-- readiness probes (up to 120s) --"
ready=""
for i in $(seq 1 60); do
  code="$(curl -s -o /tmp/diag-me.body -D /tmp/diag-me.headers -w '%{http_code}' -m 5 http://127.0.0.1:39993/api/users/me 2>/dev/null || echo 000)"
  echo "probe $i api/users/me -> $code"
  if [ "$code" != "000" ] && [ "$code" != "502" ] && [ "$code" != "503" ]; then ready=1; break; fi
  if ! docker inspect -f '{{.State.Running}}' "$SITE_NAME" 2>/dev/null | grep -q true; then echo "site container exited"; break; fi
  sleep 2
done
echo "ready_flag=${ready:-0}"
echo "-- GET /api/users/me headers --"
cat /tmp/diag-me.headers 2>/dev/null || true
echo "-- GET /api/users/me body (first 2000 bytes) --"
head -c 2000 /tmp/diag-me.body 2>/dev/null || true
echo
echo "-- GET / --"
curl -s -m 10 -D - http://127.0.0.1:39993/ -o /tmp/diag-home.body 2>/dev/null | head -30 || true
head -c 2000 /tmp/diag-home.body 2>/dev/null || true
echo
echo "-- container state --"
docker inspect -f 'status={{.State.Status}} exit={{.State.ExitCode}} error={{.State.Error}} started={{.State.StartedAt}} finished={{.State.FinishedAt}}' "$SITE_NAME" 2>/dev/null || true
echo "-- container logs --"
docker logs "$SITE_NAME" 2>&1 | tail -200 || true
echo "== diagnostic end =="
exit 0
