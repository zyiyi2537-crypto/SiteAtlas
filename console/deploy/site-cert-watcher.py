#!/usr/bin/env python3
"""Issue per-subdomain HTTP-01 certs for published customer sites.

Runs as root from site-cert-watcher.timer. Reads published slugs from
the console db.json; for each <slug>.atcode.asia without a cert, runs
certbot webroot (same authenticator as atcode.asia/lanfeng, so the
existing certbot-renew.timer auto-renews them). Caps new certs per
run to stay well inside Let's Encrypt rate limits (50/week/domain).
Retire this once a DNS-01 wildcard cert is installed (WILDCARD.md).
"""
import grp
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

DOMAIN = os.environ.get("SITE_DOMAIN", "atcode.asia")
DB_FILE = os.environ.get("CONSOLE_DB", "/var/lib/siteatlas-console/db.json")
LIVE_DIR = "/etc/letsencrypt/live"
# nginx workers load variable certs at handshake and cannot read
# root-only /etc/letsencrypt/live; sync copies here root:nginx.
CERTS_DIR = "/etc/siteatlas-certs"
WEBROOT = "/var/www/acme"
MAX_NEW_PER_RUN = 5
RESERVED = {"console", "api", "sites", "admin", "www", "assets",
            "healthz", "login", "register", "lanfeng", "mail", "ftp",
            "ns1", "ns2"}
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def published_slugs():
    with open(DB_FILE, encoding="utf-8") as fh:
        db = json.load(fh)
    slugs = []
    for project in db.get("projects", []):
        slug = project.get("slug") or ""
        if project.get("publish") and SLUG_RE.match(slug) and slug not in RESERVED:
            slugs.append(slug)
    return slugs


def file_hash(path):
    if not os.path.exists(path):
        return None
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def sync_cert(host):
    """Copy live cert to the nginx-readable dir; True if changed."""
    src_dir = os.path.join(LIVE_DIR, host)
    dst_dir = os.path.join(CERTS_DIR, host)
    if not os.path.exists(os.path.join(src_dir, "fullchain.pem")):
        return False
    changed = False
    os.makedirs(dst_dir, exist_ok=True)
    nginx_gid = grp.getgrnam("nginx").gr_gid
    os.chown(CERTS_DIR, 0, nginx_gid)
    os.chmod(CERTS_DIR, 0o750)
    os.chown(dst_dir, 0, nginx_gid)
    os.chmod(dst_dir, 0o750)
    for name in ("fullchain.pem", "privkey.pem"):
        src = os.path.join(src_dir, name)
        dst = os.path.join(dst_dir, name)
        if file_hash(src) != file_hash(dst):
            shutil.copyfile(src, dst)
            changed = True
        os.chown(dst, 0, nginx_gid)
        os.chmod(dst, 0o640)
    return changed


def main():
    issued = 0
    synced = 0
    for slug in published_slugs():
        host = "%s.%s" % (slug, DOMAIN)
        if os.path.exists(os.path.join(LIVE_DIR, host, "fullchain.pem")):
            if sync_cert(host):
                synced += 1
                print("synced %s" % host)
            continue
        if issued >= MAX_NEW_PER_RUN:
            print("cap reached, deferring %s" % host)
            break
        print("issuing cert for %s" % host, flush=True)
        result = subprocess.run(
            ["certbot", "certonly", "--webroot", "-w", WEBROOT,
             "-d", host, "--non-interactive", "--agree-tos",
             "--cert-name", host],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            universal_newlines=True)
        if result.returncode != 0:
            print("FAILED %s\n%s\n%s" % (host, result.stdout[-2000:],
                                         result.stderr[-2000:]),
                  file=sys.stderr)
            continue
        issued += 1
        print("issued %s" % host)
        if sync_cert(host):
            synced += 1
    if issued or synced:
        subprocess.run(["systemctl", "reload", "nginx"], check=False)
    print("done, issued=%d synced=%d" % (issued, synced))
    return 0


if __name__ == "__main__":
    sys.exit(main())
