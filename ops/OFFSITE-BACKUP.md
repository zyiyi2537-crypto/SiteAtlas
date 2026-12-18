# Offsite backup options (needs user choice/credentials)
Current: daily same-disk backup /var/backups/siteatlas keep 7 (timer live).
Options: (1) Aliyun OSS bucket + ossutil sync (needs AK/SK via Secure Vault);
(2) rsync to user's laptop via Tailscale (laptop often off - unreliable);
(3) GitHub private repo for db.json+published (size/secrets caution, encrypt first);
(4) rclone to any S3-compatible storage. Recommended: OSS same-region, lifecycle 30d.
Until chosen, monitor alerts on missing/stale local backup.
