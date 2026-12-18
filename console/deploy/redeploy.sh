#!/bin/sh
# Redeploy SiteAtlas console on the Aliyun server (run as root).
# Secrets live ONLY in /etc/siteatlas/console.env (0600, root) and are
# passed via --env-file; they are never in the image, repo, or logs.
# Env file keys: MODEL_API_URL, MODEL_API_KEY, MODEL_NAME,
# VISUAL_REVIEW_URL, VISUAL_REVIEW_TOKEN (optional).
set -eu
IMAGE="${CONSOLE_IMAGE:-ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-console:latest}"
ENV_FILE=/etc/siteatlas/console.env
docker pull "$IMAGE"
docker rm -f siteatlas-console 2>/dev/null || true
if [ -f "$ENV_FILE" ]; then
  chmod 600 "$ENV_FILE"
  docker run -d --name siteatlas-console --restart unless-stopped \
    -p 127.0.0.1:3330:3330 \
    -v /var/lib/siteatlas-console:/data \
    --env-file "$ENV_FILE" \
    "$IMAGE"
else
  echo "WARN: $ENV_FILE missing; model/visual gates will be not_configured" >&2
  docker run -d --name siteatlas-console --restart unless-stopped \
    -p 127.0.0.1:3330:3330 \
    -v /var/lib/siteatlas-console:/data \
    "$IMAGE"
fi
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS http://127.0.0.1:3330/healthz >/dev/null 2>&1; then
    echo "console healthy"
    exit 0
  fi
  sleep 2
done
echo "console health check FAILED" >&2
docker logs --tail 50 siteatlas-console >&2 || true
exit 1
