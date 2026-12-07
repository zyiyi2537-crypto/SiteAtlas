#!/usr/bin/env bash
# LANFENG pilot site — one-command deployment for the Aliyun server.
# Idempotent: safe to re-run (rebuilds the image, recreates containers,
# keeps the Mongo volume and the generated .env secret).
#
# Usage:  cd pilot/deploy && ./deploy.sh
set -u
cd "$(dirname "$0")"

fail() { echo "PREFLIGHT FAILED: $1" >&2; echo "Fix the item above and re-run ./deploy.sh — nothing was changed by the failed check." >&2; exit 1; }

echo "== Preflight =="
# 1. Docker present and daemon reachable.
command -v docker >/dev/null 2>&1 || fail "docker is not installed. Install Docker Engine first (see README)."
docker info >/dev/null 2>&1 || fail "docker daemon is not reachable (not running, or current user lacks permission — try: sudo usermod -aG docker \$USER, then re-login)."
# 2. Docker Compose v2 present.
docker compose version >/dev/null 2>&1 || fail "'docker compose' (v2) is not available. Install the compose plugin."
# 3. Disk space: image build + Mongo volume need headroom.
FREE_GB=$(df -Pk . | awk 'NR==2 {printf "%d", $4/1024/1024}')
[ "${FREE_GB:-0}" -ge 5 ] || fail "less than 5 GB free disk on this filesystem (${FREE_GB:-?} GB). Free space and re-run."
echo "disk: ${FREE_GB} GB free (need >= 5)"
# 4. Port 3310 free or already owned by our own container.
if (command -v ss >/dev/null 2>&1 && ss -ltn | grep -q '127.0.0.1:3310') || (command -v netstat >/dev/null 2>&1 && netstat -ltn 2>/dev/null | grep -q '127.0.0.1:3310'); then
  if docker ps --format '{{.Names}} {{.Ports}}' | grep -q '^lanfeng-site .*127.0.0.1:3310'; then
    echo "port 3310: held by the existing lanfeng-site container (will be recreated)"
  else
    fail "port 127.0.0.1:3310 is already in use by something else. Free it, or change the host port in docker-compose.yml and nginx-lanfeng.conf consistently."
  fi
else
  echo "port 3310: free"
fi
# 5. Site source present (committed by the pilot packaging step).
[ -f site/package.json ] || fail "site/ source tree is missing — run this from the pilot branch after 'git pull' (the bundle ships the built candidate source in pilot/deploy/site/)."

echo "== Secrets =="
if [ ! -f .env ]; then
  SECRET=$( (openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n') )
  printf 'PAYLOAD_SECRET=%s\n' "$SECRET" > .env
  chmod 600 .env
  echo ".env created with a fresh PAYLOAD_SECRET (kept across re-runs)"
else
  echo ".env exists — keeping the existing PAYLOAD_SECRET"
fi

echo "== Build & start =="
docker compose build || fail "image build failed — see the docker output above."
docker compose up -d || fail "'docker compose up' failed — see the docker output above."

echo "== Health check =="
for i in $(seq 1 40); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 5 http://127.0.0.1:3310/ 2>/dev/null || echo 000)
  case "$CODE" in
    200|301|302|307|308) echo "site responds on http://127.0.0.1:3310/ (HTTP $CODE)"; break ;;
  esac
  if [ "$i" = "40" ]; then
    echo "Site did not respond within ~200s. Container logs:" >&2
    docker compose logs --tail 50 site >&2 || true
    exit 1
  fi
  sleep 5
done

docker compose ps
cat <<'EOF'

== Next step: expose the site through nginx ==
The site now runs on http://127.0.0.1:3310/ (localhost only).
To serve it publicly, add the reverse-proxy snippet in
pilot/deploy/nginx-lanfeng.conf to your nginx config — it assumes the
subdomain lanfeng.atcode.asia (create the DNS A record first, and issue
a certificate for it), or adapt the path-based variant in the same file.
Then:  nginx -t && systemctl reload nginx
EOF
