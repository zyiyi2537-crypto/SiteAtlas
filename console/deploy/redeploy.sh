#!/bin/sh
# Redeploy SiteAtlas console + visual-review service on the Aliyun
# server (run as root). Secrets live ONLY in
# /etc/siteatlas/console.env (0600, root) and are passed via
# --env-file; they are never in images, repo, or logs.
# Env file keys: MODEL_API_URL, MODEL_API_KEY, MODEL_NAME,
# VISUAL_REVIEW_URL=http://visual-review:3340/review,
# VISUAL_REVIEW_TOKEN, VISUAL_REVIEW_MODEL (optional),
# FALLBACK_MODEL_API_URL/KEY/NAME + FALLBACK_VISUAL_REVIEW_MODEL
# (optional failover relay; absent = primary only).
# GEO (optional, absent = labelled demo data): GEO_API_KEY (or
# UNICORN_GEO_API_KEY), GEO_WORKSPACE_ID (or UNICORN_GEO_WORKSPACE),
# GEO_POINTS_QUOTA (default 4800). Keys only in the env file, never
# in repo/chat/browser.
set -eu
CONSOLE_IMAGE="${CONSOLE_IMAGE:-ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-console:latest}"
VISUAL_IMAGE="${VISUAL_IMAGE:-ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-visual-review:latest}"
ENV_FILE=/etc/siteatlas/console.env
NETWORK=siteatlas-net

docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create "$NETWORK" >/dev/null
docker pull "$CONSOLE_IMAGE"
docker pull "$VISUAL_IMAGE"

docker rm -f siteatlas-visual-review 2>/dev/null || true
docker rm -f siteatlas-console 2>/dev/null || true

if [ -f "$ENV_FILE" ]; then
  chmod 600 "$ENV_FILE"
  docker run -d --name siteatlas-visual-review --restart unless-stopped \
    --network "$NETWORK" --network-alias visual-review \
    --env-file "$ENV_FILE" \
    "$VISUAL_IMAGE"
  docker run -d --name siteatlas-console --restart unless-stopped \
    --network "$NETWORK" \
    -p 127.0.0.1:3330:3330 \
    -v /var/lib/siteatlas-console:/data \
    --env-file "$ENV_FILE" \
    "$CONSOLE_IMAGE"
else
  echo "WARN: $ENV_FILE missing; model/visual gates will be not_configured" >&2
  docker run -d --name siteatlas-visual-review --restart unless-stopped \
    --network "$NETWORK" --network-alias visual-review \
    "$VISUAL_IMAGE"
  docker run -d --name siteatlas-console --restart unless-stopped \
    --network "$NETWORK" \
    -p 127.0.0.1:3330:3330 \
    -v /var/lib/siteatlas-console:/data \
    "$CONSOLE_IMAGE"
fi

for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if curl -fsS http://127.0.0.1:3330/healthz >/dev/null 2>&1 \
    && docker exec siteatlas-visual-review node -e "fetch('http://127.0.0.1:3340/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    echo "console + visual-review healthy"
    exit 0
  fi
  sleep 2
done
echo "health check FAILED" >&2
docker logs --tail 50 siteatlas-console >&2 || true
docker logs --tail 50 siteatlas-visual-review >&2 || true
exit 1
