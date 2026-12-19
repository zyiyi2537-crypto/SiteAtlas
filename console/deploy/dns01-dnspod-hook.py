#!/usr/bin/env python3
"""Certbot manual DNS-01 hook for DNSPod (Tencent Cloud API).

Prepared for the true *.atcode.asia wildcard certificate. Not active
until the owner writes credentials to /etc/siteatlas/dnspod.env
(0600, root) via the hidden-input command in WILDCARD.md — secrets
never go through chat/repo/logs.

Usage (certbot manual hooks):
  certbot certonly --manual --preferred-challenges dns \
    --manual-auth-hook    "/usr/local/bin/dns01-dnspod-hook.py auth" \
    --manual-cleanup-hook "/usr/local/bin/dns01-dnspod-hook.py cleanup" \
    -d atcode.asia -d '*.atcode.asia' --cert-name atcode.asia-wildcard
Renewal then runs unattended via certbot-renew.timer (hooks are
recorded in the renewal config).
"""
import hashlib
import hmac
import json
import os
import sys
import time
import urllib.request

ENV_FILE = "/etc/siteatlas/dnspod.env"
HOST = "dnspod.tencentcloudapi.com"
SERVICE = "dnspod"
VERSION = "2021-03-23"
STATE_FILE = "/run/siteatlas-dns01-records.json"


def load_creds():
    creds = {}
    with open(ENV_FILE, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                creds[key.strip()] = value.strip()
    secret_id = creds.get("DNSPOD_SECRET_ID", "")
    secret_key = creds.get("DNSPOD_SECRET_KEY", "")
    if not secret_id or not secret_key:
        raise SystemExit("dnspod credentials missing in %s" % ENV_FILE)
    return secret_id, secret_key


def api_call(action, payload):
    secret_id, secret_key = load_creds()
    body = json.dumps(payload)
    timestamp = int(time.time())
    date = time.strftime("%Y-%m-%d", time.gmtime(timestamp))
    canonical_headers = "content-type:application/json\nhost:%s\n" % HOST
    signed_headers = "content-type;host"
    canonical_request = "\n".join([
        "POST", "/", "", canonical_headers, signed_headers,
        hashlib.sha256(body.encode()).hexdigest(),
    ])
    scope = "%s/%s/tc3_request" % (date, SERVICE)
    string_to_sign = "\n".join([
        "TC3-HMAC-SHA256", str(timestamp), scope,
        hashlib.sha256(canonical_request.encode()).hexdigest(),
    ])

    def sign(key, msg):
        return hmac.new(key, msg.encode(), hashlib.sha256).digest()

    secret_date = sign(("TC3" + secret_key).encode(), date)
    secret_service = sign(secret_date, SERVICE)
    secret_signing = sign(secret_service, "tc3_request")
    signature = hmac.new(secret_signing, string_to_sign.encode(),
                         hashlib.sha256).hexdigest()
    authorization = (
        "TC3-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s"
        % (secret_id, scope, signed_headers, signature))
    request = urllib.request.Request(
        "https://%s" % HOST, data=body.encode(),
        headers={
            "Content-Type": "application/json",
            "Host": HOST,
            "X-TC-Action": action,
            "X-TC-Timestamp": str(timestamp),
            "X-TC-Version": VERSION,
            "Authorization": authorization,
        })
    with urllib.request.urlopen(request, timeout=30) as response:
        result = json.loads(response.read().decode())
    inner = result.get("Response", {})
    if "Error" in inner:
        raise SystemExit("DNSPod %s failed: %s" % (action, inner["Error"]))
    return inner


def split_domain(domain):
    # _acme-challenge.<domain> TXT; registered domain is last 2 labels
    # (atcode.asia). SubDomain is everything before it.
    labels = domain.split(".")
    registered = ".".join(labels[-2:])
    sub = ".".join(["_acme-challenge"] + labels[:-2])
    return registered, sub


def auth():
    domain = os.environ["CERTBOT_DOMAIN"].lstrip("*.")
    validation = os.environ["CERTBOT_VALIDATION"]
    registered, sub = split_domain(domain)
    inner = api_call("CreateRecord", {
        "Domain": registered,
        "SubDomain": sub,
        "RecordType": "TXT",
        "RecordLine": "默认",
        "Value": validation,
        "TTL": 120,
    })
    record_id = inner.get("RecordId")
    state = []
    if os.path.exists(STATE_FILE):
        with open(STATE_FILE, encoding="utf-8") as fh:
            state = json.load(fh)
    state.append({"domain": registered, "recordId": record_id,
                  "value": validation})
    with open(STATE_FILE, "w", encoding="utf-8") as fh:
        json.dump(state, fh)
    # Give DNS time to propagate before certbot asks LE to verify.
    time.sleep(30)


def cleanup():
    if not os.path.exists(STATE_FILE):
        return
    with open(STATE_FILE, encoding="utf-8") as fh:
        state = json.load(fh)
    validation = os.environ.get("CERTBOT_VALIDATION", "")
    remaining = []
    for entry in state:
        if validation and entry.get("value") != validation:
            remaining.append(entry)
            continue
        try:
            api_call("DeleteRecord", {
                "Domain": entry["domain"],
                "RecordId": entry["recordId"],
            })
        except SystemExit as error:
            print(error, file=sys.stderr)
    if remaining:
        with open(STATE_FILE, "w", encoding="utf-8") as fh:
            json.dump(remaining, fh)
    else:
        os.unlink(STATE_FILE)


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "auth":
        auth()
    elif mode == "cleanup":
        cleanup()
    else:
        raise SystemExit("usage: dns01-dnspod-hook.py auth|cleanup")
