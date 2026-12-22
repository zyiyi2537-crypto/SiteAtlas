# SiteAtlas backup (ops, audit 2026-12-17)

Daily backup of the production server state that cannot be rebuilt from git:

- `/var/lib/siteatlas-console` (console `db.json`, generated/published sites,
  `official-inquiries.jsonl`)
- `/var/lib/siteatlas-official` (legacy inquiries JSONL)
- Lanfeng MongoDB via `mongodump --archive --gzip` in the `lanfeng-mongo`
  container
- `/etc/nginx/nginx.conf` + `/etc/nginx/conf.d/`
- Deploy env files under `/opt/siteatlas` (contents only inside the
  root-only archive; logs/manifest list paths, never values)
- `MANIFEST.txt`: container/image list, `df`, env file paths

Destination: `/var/backups/siteatlas/siteatlas-YYYYMMDD-HHMMSS.tar.gz`
(dir `0700`, archive `0600`, plus `.sha256`), rotation keeps the newest 7.

**Same-disk only until offsite is configured.** This protects against
accidental deletion/corruption, not disk or host loss. The offsite
copy is implemented (env-reserved S3/OSS, client-side AES-256-GCM,
manifest-last commit marker, local restore drill — see
`ops/OFFSITE-BACKUP.md`) and `siteatlas-backup.sh` already calls it
after packing; it stays honestly `pending` until the owner fills
`/etc/siteatlas/offsite-backup.env` (0600, server only). Partial
config or upload failure fails the backup run; the local archive is
always kept. Drill without credentials: `npm run backup:drill`.

## Install (server)

```bash
install -m 0755 ops/backup/siteatlas-backup.sh /usr/local/sbin/
install -m 0644 ops/backup/siteatlas-backup.service /etc/systemd/system/
install -m 0644 ops/backup/siteatlas-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now siteatlas-backup.timer
systemctl start siteatlas-backup.service   # run once now
systemctl list-timers siteatlas-backup.timer
```

## Restore sketch

```bash
tar -tzf /var/backups/siteatlas/siteatlas-<stamp>.tar.gz   # inspect first
# console: stop siteatlas-console, restore var/lib/siteatlas-console
#   (owner uid/gid 1000 = www on host = node in container, dir 0700, db.json 0600)
# mongo:   docker exec -i lanfeng-mongo mongorestore --archive --gzip --drop < lanfeng-mongodump.archive.gz
# nginx:   restore confs, nginx -t, systemctl reload nginx
# env:     restore env-files/* back under /opt/siteatlas, mode 0600
```

## Docker log rotation (deferred, audit 2026-12-17)

`/etc/docker/daemon.json` currently only sets registry mirrors; containers
use unbounded `json-file` logs. Setting

```json
"log-driver": "json-file",
"log-opts": { "max-size": "10m", "max-file": "3" }
```

only takes effect for newly created containers and applying it needs a
docker daemon restart, which restarts every container (console, Lanfeng,
mongo) — not done during the audit fix to avoid downtime alongside a
concurrent deploy. Apply it in a planned window, or pass
`--log-opt max-size=10m --log-opt max-file=3` when recreating each
container. Existing log files are not truncated by either change.
