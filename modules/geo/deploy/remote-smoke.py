"""Verify Linux remote authorization lifecycle; cancel without logging in."""
import json
import time
import urllib.request

base = 'http://127.0.0.1:8091/authorization/'
def call(path, body=None, method=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, headers={'Content-Type':'application/json'}, method=method)
    with urllib.request.urlopen(req, timeout=40) as response:
        return json.load(response)
result = call('start', {'engine': 'qwen'})
sid = result['session_id']
print('start:', result['status'], result['mode'])
try:
    for _ in range(20):
        state = call(sid)
        if state['status'] != 'starting':
            break
        time.sleep(2)
    print('status:', state)
    if state['status'] != 'pending':
        raise RuntimeError('Authorization did not become pending')
    shot = call(sid + '/screenshot')
    print('screenshot:', shot['width'], shot['height'], len(shot['image']), shot['image'][:23])
    print('action:', call(sid + '/action', {'action':'key', 'key':'Escape'}))
finally:
    print('cancel:', call(sid, method='DELETE'))
