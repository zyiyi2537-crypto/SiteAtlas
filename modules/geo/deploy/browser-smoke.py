"""Main UI acceptance. --mock intercepts every API: never a real collection test."""
import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--base', default='http://192.168.31.34:3010')
parser.add_argument('--mock', action='store_true', help='Browser-only mock jobs/results; no API traffic reaches services')
parser.add_argument('--screenshot', help='Optional screenshot output path')
parser.add_argument('--token-file', help='Local file containing token only, or legacy access file with token on third line')
args = parser.parse_args()
LABELS = ['DeepSeek', '豆包', '元宝', '文心一言', '千问']
brand = 'MOCK验收品牌'
question = 'MOCK问题：{brand}有什么特点？'
article = 'https://example.com/mock-acceptance'
answer = 'MOCK ONLY：浏览器拦截返回的验收回答，不是真实平台回答。'
captured = []
blocked = []


def mock_api(route):
    req = route.request
    path = urlparse(req.url).path
    if path == '/api/geo-monitor/jobs' and req.method == 'POST':
        captured.append(req.post_data_json)
        data = {'id': 'mock-acceptance-job', 'status': 'queued'}
    elif path.endswith('/results'):
        submitted = captured[-1]
        data = {'brand': brand, 'generated_at': '2026-11-05T00:00:00Z', 'results': [
            {'engine': engine, 'query': submitted['questions'][0], 'answer': answer,
             'citations': [{'url': article}], 'ai_verdict': {'brand_mentioned': True,
             'brand_sentiment': 'positive', 'citation_status': 'cited', 'matched_article_urls': [article], 'matched_citations': [{'article_url': article, 'citation_url': article}]}}
            for engine in submitted['engines']]}
    elif path.endswith('/jobs/mock-acceptance-job'):
        data = {'id': 'mock-acceptance-job', 'status': 'done', 'completed_questions': 1, 'total_questions': 1}
    elif path.endswith('/jobs'):
        data = {'jobs': []}
    elif path.endswith('/providers'):
        data = {'providers': []}
    elif path.endswith('/model'):
        data = {'base_url': '', 'model': '', 'wire_api': 'chat', 'api_key_set': False}
    elif path == '/api/rank-signal':
        data = {'signals': [], 'models': []}
    elif path.endswith('/platforms'):
        data = {'platforms': []}
    elif path.endswith('/status'):
        data = {'configured': True, 'monitor_ok': True, 'browser_ok': True, 'access_required': True, 'access_authenticated': True}
    else:
        blocked.append(path)
        route.fulfill(status=503, json={'detail': 'MOCK: unexpected API blocked'})
        return
    route.fulfill(status=200, json=data)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    if args.mock:
        page.route('**/api/**', mock_api)
    response = page.goto(args.base, wait_until='networkidle', timeout=60000)
    assert response.status == 200
    expect(page.get_by_text('GEO 品牌监测任务', exact=True)).to_be_visible()
    assert page.get_by_role('button', name=re.compile('GEO 监测中心')).count() == 0
    open_access = False
    if not args.mock:
        status_response = page.request.get(args.base.rstrip('/') + '/api/geo-monitor/status')
        open_access = status_response.ok and status_response.json().get('access_required') is False
    if args.token_file and not args.mock and not open_access:
        lines = Path(args.token_file).read_text(encoding='utf-8').splitlines()
        token = lines[0].strip() if len(lines) == 1 else lines[2].strip()
        page.locator('input[name="geo-monitor-access-token"]').fill(token)
        page.get_by_role('button', name='登录监测服务', exact=True).click()
    if args.mock or args.token_file or open_access:
        expect(page.get_by_text('平台登录', exact=True)).to_be_visible(timeout=20000)
        expect(page.get_by_text('判定模型配置', exact=True)).to_be_visible()
    else:
        expect(page.get_by_role('button', name='登录监测服务', exact=True)).to_be_visible()
    text = page.locator('body').inner_text()
    assert 'Forkful' not in text and '演示工作区' not in text
    for legacy in ['ChatGPT', 'Perplexity', 'Gemini', 'Copilot', 'Google AI Mode']:
        assert page.locator('header').get_by_role('button', name=legacy, exact=True).count() == 0
    for label in LABELS:
        expect(page.get_by_title(f'取消选择 {label}', exact=True)).to_be_visible()
    if args.mock:
        page.get_by_placeholder('例如：示例公司', exact=True).fill(brand)
        page.get_by_placeholder('https://example.com/your-article', exact=True).fill(article)
        page.get_by_placeholder('https://example.com/your-article', exact=True).press('Enter')
        for label in LABELS[1:4]:
            page.get_by_title(f'取消选择 {label}', exact=True).click()
        page.get_by_role('button', name=re.compile('^提示词中心')).first.click()
        page.get_by_placeholder('例如：B2B SEO 分析领域中 {brand} 的最佳替代方案').fill(question)
        page.get_by_role('button', name='添加', exact=True).click()
        page.get_by_role('button', name='运行', exact=True).first.click()
        expect(page.get_by_text(re.compile('监测完成：2 条'))).to_be_visible(timeout=20000)
        assert len(captured) == 1, captured
        assert captured[0] == {'workspace_id': 'default', 'brand': brand, 'collection_modes': {'deepseek': 'browser', 'qwen': 'browser'}, 'questions': [question.replace('{brand}', brand)],
                               'articles': [{'url': article}], 'engines': ['deepseek', 'qwen']}, captured
        page.get_by_role('button', name=re.compile('^回答列表')).first.click()
        expect(page.get_by_text(answer, exact=False).first).to_be_visible()
        page.get_by_role('button', name=re.compile('^可见度分析')).first.click()
        expect(page.get_by_text('DeepSeek', exact=True).first).to_be_visible()
    page.get_by_role('button', name=re.compile('^SRO 分析')).first.click()
    expect(page.get_by_text('历史 SRO 独立流程已停用', exact=True)).to_be_visible()
    assert page.get_by_role('button', name='分析', exact=True).count() == 0
    if args.screenshot:
        page.screenshot(path=str(Path(args.screenshot)), full_page=True)
    assert not errors, errors
    assert not blocked, blocked
    print(json.dumps({'mode': 'MOCK browser interception; NOT real collection' if args.mock else 'REAL UI read-only; collection NOT tested',
                      'base': args.base, 'http': response.status, 'page_errors': errors,
                      'submitted_jobs': captured, 'unexpected_api_blocked': blocked}, ensure_ascii=True))
    browser.close()
