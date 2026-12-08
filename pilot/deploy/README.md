# LANFENG OUTDOORS pilot site — Aliyun deployment bundle

This bundle deploys the exact site the LANFENG pilot produced (candidate
`candidate_7c4da316a10d454696813d1997c7acc8`, pinned Payload source commit
`31ba7ee8271998ad7aa8963111764cbacf37b157`) to the Aliyun server as a
Docker Compose stack behind the host's nginx.

**Honest status of the site being deployed:** the pipeline's build and QA
ran end-to-end in GitHub Actions (sandbox build passed; QA links/locale/
responsive/form checks passed; SEO check failed because the pages still
carry scaffold metadata). The agent **content phase never converged**
(MiMo ContentCMS sessions ended without submitting a content model), so
the pages still contain the generator's placeholder copy ("SitePilot
draft", "Content will be replaced with approved customer facts", …).
Deploy this only to *see and share* the pilot's current output — it is
not a finished customer website. See the pilot run log for the full
acceptance report.

## Bundle contents

- `candidate-files/` — the candidate's 7 bound files (the 5 generated
  pages, the binding manifest, SOURCES.md), sha256-verified against the
  candidate's binding record. This is the only candidate-specific part.
- `package-site.sh` — assembles `site/` on the server: sparse-fetches
  the pinned Payload source (commit from
  `sources/payload-website.lock.json`, the same recipe as CI) and
  overlays `candidate-files/` into `templates/website`. Needs network
  access to github.com once. (The full source tree is deliberately not
  committed to git — an earlier packaging attempt produced an ~89 MB
  commit that the push channel rejected.)
- `Dockerfile` — builds the site (`pnpm install --filter website...`,
  `pnpm --filter website build`) into a `node:24` image; runs
  `next start` on port 3000.
- `docker-compose.yml` — `site` (bound to **127.0.0.1:3310 only**) +
  `mongo` (mongo:7, named volume `lanfeng-mongo-data`).
- `deploy.sh` — idempotent one-command deploy with pre-flight checks
  (Phase 4 pattern: docker present, compose v2, ≥5 GB free disk, port
  3310 free or owned by this stack, `site/` present). Creates `.env`
  with a fresh `PAYLOAD_SECRET` on first run and keeps it afterwards.
- `nginx-lanfeng.conf` — reverse-proxy snippet. Variant A (recommended):
  subdomain `lanfeng.atcode.asia` → `127.0.0.1:3310`. Variant B (path
  prefix) is included with its basePath caveat.

## Server-side commands (Aliyun, as the user)

```bash
# 1. Update the checkout (the server already pulls this repo)
cd <SiteAtlas checkout>
git fetch origin
git checkout pilot/lanfeng-2026-12-07
git pull --ff-only

# 2. Assemble the site source, then deploy (pre-flight + build + start + health check)
cd pilot/deploy
./package-site.sh   # one-time: pinned Payload source + candidate overlay -> site/
./deploy.sh

# 3. Wire nginx (Variant A — subdomain)
#    Point DNS for lanfeng.atcode.asia at the server first, then:
sudo cp nginx-lanfeng.conf /etc/nginx/conf.d/lanfeng.conf   # adjust include path to your nginx layout
sudo nginx -t && sudo systemctl reload nginx
#    Issue/renew TLS for the subdomain with your usual cert flow
#    (the existing atcode.asia setup uses certbot-style renewal).

# 4. Verify
curl -s http://127.0.0.1:3310/api/users/me | head -c 200   # expect a JSON response
curl -sI https://lanfeng.atcode.asia/ | head -5            # after nginx + DNS + TLS
```

Re-running `./deploy.sh` is safe: it rebuilds the image, recreates the
containers, and preserves the Mongo volume and `.env` secret.

## Possible blockers

- **Docker not installed / daemon not running** on the server —
  deploy.sh stops at pre-flight with the exact item to fix.
- **Port 3310 already in use** by another service — free it, or change
  the host port in `docker-compose.yml` *and* `nginx-lanfeng.conf`
  consistently.
- **First build takes a while** (pnpm install + Next build of the
  Payload monorepo inside the image; expect several minutes and ~2 GB
  of image/disk churn). Subsequent deploys reuse layer cache.
- **DNS/TLS for the subdomain** are outside this bundle: the A record
  for `lanfeng.atcode.asia` and its certificate must exist before the
  public URL answers.
- **Content is placeholder copy** (see status note above). The inquiry
  form writes to the site's own Payload/Mongo backend; there is no
  email notification (the customer confirmed none exists).
- The server currently pulls the repo via the old `SitePilot` name —
  GitHub redirects it to `SiteAtlas`, so pulls keep working; switching
  the remote URL to the new name is recommended at the next update.
