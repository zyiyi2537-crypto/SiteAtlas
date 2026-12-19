# Wildcard subdomains — <slug>.atcode.asia (2026-12-19)

DNS: `*.atcode.asia A 116.62.189.63` added by the owner in DNSPod,
verified resolving. Published customer sites are served at
`https://<slug>.atcode.asia/`; the path form
`https://atcode.asia/sites/<slug>/` stays compatible. Site admin and
console stay on the main domain (session cookie).

## Certificates: current state (no DNS credentials on server)

A true `*.atcode.asia` wildcard certificate requires DNS-01
(Let's Encrypt rule); the server's certbot has only webroot/standalone
authenticators and no DNSPod credentials, so a wildcard cert cannot
be issued or auto-renewed yet.

Interim (live): each published slug gets its own HTTP-01 certificate
via the existing webroot authenticator. `site-cert-watcher.timer`
(every 10 min) reads published slugs from the console db.json and
issues missing certs (max 5/run; LE limit is 50/week/domain).
`nginx-wildcard.conf` picks the cert per-SNI via `$ssl_server_name`.
Auto-renewal is already covered by the existing `certbot-renew.timer`
(same as atcode.asia / lanfeng.atcode.asia). A slug whose cert is not
issued yet fails only its own TLS handshake.

## Upgrade to a true wildcard cert (owner action, one hidden input)

Needs a Tencent Cloud API key pair (SecretId/SecretKey) with DNSPod
record permissions for atcode.asia. The owner writes it on the server
root terminal — never in chat. One line, prompts hide input:

```bash
umask 077; mkdir -p /etc/siteatlas; read -rsp "DNSPod SecretId: " I; echo; read -rsp "DNSPod SecretKey: " K; echo; printf 'DNSPOD_SECRET_ID=%s\nDNSPOD_SECRET_KEY=%s\n' "$I" "$K" > /etc/siteatlas/dnspod.env; unset I K; chmod 600 /etc/siteatlas/dnspod.env; ls -l /etc/siteatlas/dnspod.env; echo DNSPOD_WRITTEN
```

Then Koda installs `dns01-dnspod-hook.py` to /usr/local/bin and runs:

```bash
certbot certonly --manual --preferred-challenges dns \
  --manual-auth-hook "/usr/local/bin/dns01-dnspod-hook.py auth" \
  --manual-cleanup-hook "/usr/local/bin/dns01-dnspod-hook.py cleanup" \
  -d atcode.asia -d '*.atcode.asia' \
  --cert-name atcode.asia-wildcard --non-interactive --agree-tos
```

Renewal is then unattended (hooks recorded in renewal config,
certbot-renew.timer). Finally swap the two `ssl_certificate*` lines
in wildcard.conf to the wildcard cert and disable
site-cert-watcher.timer.

## Files

- `nginx-wildcard.conf` → /etc/nginx/conf.d/wildcard.conf
- `site-cert-watcher.py` → /usr/local/bin/ (+ .service/.timer units)
- `dns01-dnspod-hook.py` → /usr/local/bin/ (inactive until creds exist)
