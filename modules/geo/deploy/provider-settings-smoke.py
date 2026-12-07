"""Chrome smoke: no legacy timers; independent model endpoint fields. No real key or provider call."""
import argparse
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--base', default='http://127.0.0.1:3024')
args = parser.parse_args()

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    providers = page.request.get(args.base.rstrip('/') + '/api/geo-monitor/providers').json()['providers']
    assert len(providers) == 5 and all(p['default_endpoint'].startswith('https://') for p in providers)
    # Only use a local copy of returned non-secret defaults. No writes to the monitor service.
    for p in providers:
        p.update(configured=False, model='', endpoint=p['default_endpoint'])
    sent_jobs, changes, errors = [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    def intercept(route):
        path = urlsplit(route.request.url).path
        if path.endswith('/providers'):
            data = {'providers': providers}
        elif '/providers/' in path and route.request.method == 'PUT':
            payload = route.request.post_data_json
            assert path.endswith('/providers/deepseek') and payload['api_key'] == 'fake-test-key'
            changes.append(payload['endpoint'])
            p = next(p for p in providers if p['engine'] == 'deepseek')
            p.update(endpoint=payload['endpoint'].removesuffix('/chat/completions') + '/chat/completions', model=payload['model'], configured=True)
            data = {'endpoint': p['endpoint']}
        elif path.endswith('/jobs') and route.request.method == 'POST':
            sent_jobs.append(path)
            return route.fulfill(status=400, json={'detail': 'Unexpected scheduled job'})
        elif path.endswith('/status'):
            data = {'configured': True, 'access_authenticated': True, 'access_required': False}
        else:
            data = {'jobs': [], 'platforms': [], 'model': '', 'api_key_set': False}
        route.fulfill(json=data)
    page.route('**/api/**', intercept)
    page.add_init_script('''if(!localStorage.getItem('sovereign-aeo-tracker-v1'))localStorage.setItem('sovereign-aeo-tracker-v1', JSON.stringify({
      scheduleEnabled:true,scheduleIntervalMs:100,brand:{brandName:'定时迁移测试',websites:['https://example.com/art']},customPrompts:[{text:'Q',tags:[]}]}));''')
    page.goto(args.base)
    def field(card, name): return card.get_by_label(name, exact=False)
    deep = page.get_by_role('group', name='DeepSeek平台设置')
    qwen = page.get_by_role('group', name='千问平台设置')
    url = field(deep, 'API 地址（URL）')
    official = next(p['default_endpoint'] for p in providers if p['engine'] == 'deepseek')
    untouched = next(p['default_endpoint'] for p in providers if p['engine'] == 'qwen')
    expect(url).to_have_value(official)
    expect(page.get_by_role('button', name='自动化', exact=True)).to_have_count(0)
    page.wait_for_function('JSON.parse(localStorage.getItem("sovereign-aeo-tracker-v1")).scheduleEnabled === false')
    url.fill('https://gateway.example/v1')
    field(deep, '模型名称').fill('test-model')
    field(deep, 'API Key').fill('fake-test-key')
    deep.get_by_role('button', name='保存 API 配置').click()
    page.reload()
    deep.locator('summary').click()
    expect(url).to_have_value('https://gateway.example/v1/chat/completions')
    expect(field(qwen, 'API 地址（URL）')).to_have_value(untouched)
    deep.get_by_role('button', name='使用官方地址').click()
    deep.get_by_role('button', name='保存 API 配置').click()
    expect(deep.get_by_text('更改 API 地址时，请重新输入该地址的 API Key。')).to_be_visible()
    field(deep, 'API Key').fill('fake-test-key')
    deep.get_by_role('button', name='保存 API 配置').click()
    expect(url).to_have_value(official)
    assert changes == ['https://gateway.example/v1', official] and not sent_jobs and not errors, (changes, sent_jobs, errors)
    print('PASS: five provider fields; save, reload, reset; old scheduler disabled; no model calls')
    browser.close()
