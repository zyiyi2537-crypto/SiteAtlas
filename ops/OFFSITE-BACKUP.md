# Offsite backup (env-reserved, encrypted — awaiting owner credentials)

**Honest state (2026-12-22):** the interface is implemented and tested,
but **no offsite destination is configured yet** — that needs the owner's
choice of bucket + credentials, which never enter this repo or chat.
Until then the daily backup is same-disk only
(`/var/backups/siteatlas`, keep 7) and every run logs
`offsite backup pending: not configured`.

## What is implemented

- `src/offsite-backup.js` — pure Node, zero new dependencies:
  - Config from env only (`SITEATLAS_OFFSITE_*`, see
    `ops/offsite-backup.env.example`). Nothing set = honest pending
    (missing variable *names* only, never values). Partially set =
    hard error, so a typo cannot silently keep backups on-disk.
  - Client-side encryption before upload: AES-256-GCM, scrypt
    (N=2^15) key derivation, random salt/IV per archive, envelope
    header bound as GCM AAD (`SATLAS-ENC1`). Streaming file crypto +
    streaming PUT, so archives never need to fit in RAM.
  - Transports: S3-compatible via SigV4 (path-style default,
    virtual-hosted optional) and Aliyun OSS via its native V1
    signature. Endpoint must be https (http only for loopback tests).
  - Object layout: `<prefix>/siteatlas-<stamp>-<ciphertext-sha12>.tar.gz.enc`
    plus `<object>.manifest.json` uploaded **last** as the commit
    marker. The manifest carries only ciphertext digest/size, key id
    and timestamps — no plaintext digest, no secrets. An object
    without a manifest is an interrupted-upload orphan and download
    refuses it unless `--allow-orphan` is explicit.
  - Upload verifies with HEAD; download verifies ciphertext digest
    against the manifest, then GCM-authenticated decryption
    (fail-closed, no half-decrypted plaintext left behind).
    Passphrase rotation: `..._PASSPHRASE_PREVIOUS` keeps old backups
    decryptable; `..._KEY_ID` labels which key an archive used.
  - Retries with backoff on network/5xx; auth/config errors fail fast.
- `scripts/offsite-backup.mjs` — CLI: `status` / `upload <archive>` /
  `download <object-key> <dest>` / `drill`. Reads
  `/etc/siteatlas/offsite-backup.env` (parsed, never shell-evaluated;
  override with `SITEATLAS_OFFSITE_ENV_FILE`), process env wins.
- `ops/backup/siteatlas-backup.sh` calls the CLI after local packing:
  not-configured logs pending (local backup still succeeds), partial
  config or upload failure fails the run so the monitor alerts, local
  archive always kept.
- Tests: `test/offsite-backup.test.js` (fake S3/OSS servers verify
  SigV4 + OSS V1 signatures and that only ciphertext leaves; tamper /
  wrong-passphrase / orphan / traversal cases).

## Local restore drill (no credentials needed)

Proves an archive can actually come back, without touching production:

```bash
npm run backup:drill                                   # synthetic fixture
node scripts/offsite-backup.mjs drill \
  --archive /var/backups/siteatlas/siteatlas-<stamp>.tar.gz \
  --restore-dir /tmp/restore-drill --keep
```

Drill chain: encrypt → decrypt → sha256 identical to the original →
tar entry safety (rejects absolute paths, `..`, hardlinks, escaping
symlinks, special files) → extract into an isolated **empty** dir
(non-empty and production-looking targets refused) → `MANIFEST.txt`
present, console `db.json` parses, mongo dump gzip magic, env files
counted by path only (values never read or reported) → JSON report
with per-file hashes. Any failure exits non-zero.

## Owner setup (when ready — recommended: same-region OSS)

1. Create a private OSS bucket (or any S3-compatible bucket) in the
   same region as the server; set a lifecycle rule (e.g. expire
   `<prefix>/` after 30 days — object and manifest share the prefix,
   so they expire together).
2. Create a least-privilege RAM/IAM key: `PutObject` + `HeadObject`
   on the prefix for the server; add `GetObject` only where restores
   run. No delete permission on the upload key.
3. On the server: `install -m 0600 ops/offsite-backup.env.example
   /etc/siteatlas/offsite-backup.env`, fill values via the secure
   channel, keep an independent copy of the encryption passphrase
   outside the server (password manager) — losing it loses every
   offsite backup, by design.
4. Verify: `node scripts/offsite-backup.mjs status` (configured:true,
   no values shown), run `systemctl start siteatlas-backup.service`,
   confirm the `.enc` + `.manifest.json` objects, then drill-restore
   from a downloaded object into a scratch dir before trusting it.

## Known limits

- Single-PUT upload (no multipart): fine at current archive sizes;
  revisit past ~1-5 GB or if uploads time out. Orphan objects from
  interrupted uploads need periodic cleanup (lifecycle rule covers it).
- No server-side retention enforcement in code — bucket lifecycle is
  the retention policy; local rotation (keep 7) is unchanged.
- Clock skew breaks both SigV4 and OSS V1 signing; keep NTP healthy.
- The drill verifies archive integrity and key files parse; a full
  service-level restore (mongorestore into a scratch mongo, console
  boot against restored db.json) is still a manual exercise.
