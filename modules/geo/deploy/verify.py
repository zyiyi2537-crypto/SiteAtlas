"""Read-only smoke verification through the deployed Next bridge."""
import http.cookiejar
import json
from pathlib import Path
import urllib.request

BASE = 'http://192.168.31.34:3010'
values = dict(line.split('=', 1) for line in Path('/opt/geo-aeo-tracker/.env').read_text().splitlines() if '=' in line)
client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def call(path, payload=None, method=None):
    headers = {'Origin': BASE}
    data = None if payload is None else json.dumps(payload).encode()
    if data is not None:
        headers['Content-Type'] = 'application/json'
    request = urllib.request.Request(BASE + '/api/geo-monitor/' + path, data=data, headers=headers, method=method)
    with client.open(request, timeout=180) as response:
        return json.load(response)
print('access:', call('access', {'token': values['GEO_MONITOR_ACCESS_TOKEN']}))
print('status:', json.dumps(call('status'), ensure_ascii=False))
print('jobs:', json.dumps(call('jobs'), ensure_ascii=False))
print('model:', json.dumps(call('model'), ensure_ascii=False))
print('platforms:', json.dumps(call('platforms'), ensure_ascii=False))
