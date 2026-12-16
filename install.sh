#!/bin/bash
# One-time: install Tailscale from bundled official static tarball
# (tailscale.com unreachable from this Aliyun server), create restricted
# koda user for Koda SSH access. Idempotent.
set -e
cd "$(dirname "$0")"
rm -rf x && mkdir x && tar xzf tailscale.tgz -C x --strip-components=1
install -m 0755 x/tailscale x/tailscaled /usr/local/bin/
mkdir -p /var/lib/tailscale /var/run/tailscale
cat > /etc/systemd/system/tailscaled.service <<'UNIT'
[Unit]
Description=Tailscale node agent
After=network-pre.target
Wants=network-pre.target
[Service]
ExecStart=/usr/local/bin/tailscaled --state=/var/lib/tailscale/tailscaled.state --socket=/var/run/tailscale/tailscaled.sock --port=41641
ExecStopPost=/usr/local/bin/tailscaled --cleanup
Restart=on-failure
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now tailscaled
# restricted user for Koda
id koda >/dev/null 2>&1 || useradd -m -s /bin/bash koda
usermod -aG docker koda || true
install -d -m 700 -o koda -g koda /home/koda/.ssh
grep -qxF 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBgkdSunIpwAYwlKQj1LGk/41KSwDAimJJ9qusxD1cva hatch' /home/koda/.ssh/authorized_keys 2>/dev/null || echo 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBgkdSunIpwAYwlKQj1LGk/41KSwDAimJJ9qusxD1cva hatch' >> /home/koda/.ssh/authorized_keys
chmod 600 /home/koda/.ssh/authorized_keys; chown koda:koda /home/koda/.ssh/authorized_keys
cat > /etc/sudoers.d/koda <<'SUDO'
koda ALL=(root) NOPASSWD: /usr/sbin/nginx, /bin/systemctl, /usr/bin/systemctl, /usr/bin/certbot, /usr/local/bin/tailscale, /usr/bin/journalctl, /usr/bin/tail, /usr/bin/docker
SUDO
chmod 440 /etc/sudoers.d/koda
echo "=== installed. Now run: tailscale up ==="
echo "Open the printed URL in a browser logged into your Tailscale account."
