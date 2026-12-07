"""Exercise a brand workflow in real Chrome with mocked site audits and AI responses."""
import argparse
import re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--base', default='http://127.0.0.1:3024')
parser.add_argument('--report', type=Path)
args = parser.parse_args()
brand, other, rival = '模拟品牌甲', '模拟品牌乙', '模拟竞品'
article = 'https://blog.example/published-article'
submitted = []


def api(route):
    req = route.request
    path = urlparse(req.url).path
    if path.endswith('/jobs') and req.method == 'POST':
        submitted.append(req.post_data_json)
        data = {'id': 'mock-job-A'}
    elif path.endswith('/results'):
        engines = submitted[-1]['engines']
        rows = []
        for query in submitted[-1]['questions']:
            for engine in engines:
                hit = query == '达标样本' and engine == 'deepseek'
                rows.append({'engine': engine, 'query': query, 'answer': '模拟回答证据', 'citations': [{'url': article}] if hit else [], 'ai_verdict': {
                    'brand_mentioned': True, 'brand_sentiment': 'neutral', 'citation_status': 'cited' if hit else 'not_cited',
                    'matched_article_urls': [article] if hit else [], 'matched_citations': [{'article_url': article, 'citation_url': article}] if hit else [], 'mentioned_brands': [{'name': rival}]}})
        data = {'brand': brand, 'config': {'articles': [{'url': article}]}, 'results': rows, 'generated_at': '2026-11-24T12:00:00Z'}
    elif path.endswith('/jobs/mock-job-A'):
        data = {'status': 'done', 'completed_questions': 2, 'total_questions': 2}
    elif path.endswith('/jobs'):
        data = {'jobs': [{'id': 'mock-job-A', 'brand': brand, 'workspace_id': submitted[0]['workspace_id'], 'status': 'done', 'report_ready': True, 'dashboard_ready': True, 'results_ready': True, 'created_at': '2026-11-24', 'total_questions': 2, 'completed_questions': 2}]} if submitted else {'jobs': []}
    elif path.endswith('/status'):
        data = {'configured': True, 'access_authenticated': True, 'access_required': False, 'monitor_ok': True, 'browser_ok': True}
    elif path == '/api/audit':
        url = req.post_data_json['url']
        data = {'url': url, 'score': 50, 'checks': [{'id': 'llms_txt','category': 'discovery','label': 'llms.txt','pass': False,'value': '软回退', 'detail': '模拟站点回退到 HTML','sourceUrl': url + '/llms.txt'}]}
    else:
        data = {'model': '', 'base_url': '', 'platforms': [], 'providers': [], 'signals': [], 'models': []}
    route.fulfill(json=data)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.route('**/api/**', api)
    page.goto(args.base, timeout=90000)
    def tab(name):
        page.get_by_role('button', name=re.compile('^' + name)).first.click()
    def new_workspace(name):
        page.get_by_title('切换工作区', exact=True).click()
        page.once('dialog', lambda dialog: dialog.accept(name))
        page.get_by_role('button', name=re.compile('新建品牌')).click()
        expect(page.get_by_title('切换工作区', exact=True)).to_contain_text(name)
    new_workspace(brand)
    assert page.get_by_role('button', name=re.compile('^(角色扩展|细分领域探索)')).count() == 0
    page.get_by_placeholder('https://www.example.com', exact=True).fill('https://brand.example')
    page.get_by_placeholder('https://example.com/your-article').fill(article)
    page.get_by_role('button', name='添加文章').click()
    for prompt in ['达标样本', '仅提及样本']:
        page.get_by_placeholder('例如：{brand} 在 AI 分析领域值得选择吗？').fill(prompt)
        page.get_by_placeholder('例如：{brand} 在 AI 分析领域值得选择吗？').press('Enter')
    tab('竞品分析')
    page.get_by_placeholder('新增竞品名称').fill(rival)
    page.get_by_placeholder('竞品官网 URL（可稍后补充）').fill('https://rival.example')
    page.get_by_role('button', name='添加竞品', exact=True).click()
    page.get_by_role('button', name='运行官网对比').click()
    expect(page.get_by_text('软回退 ↗').first).to_be_visible()
    tab('项目设置')
    page.get_by_role('button', name='开始 GEO 监测并检查文章引用').click()
    expect(page.get_by_text(re.compile('监测完成：5 条'))).to_be_visible(timeout=20000)
    expect(page.get_by_role('button', name='导入分析')).to_be_visible()
    page.get_by_role('button', name='导入分析').click()
    expect(page.get_by_text(re.compile('已导入 5 条'))).to_be_visible()
    tab('竞品分析')
    with page.expect_download() as download:
        page.get_by_role('button', name='导出 HTML 报告').click()
    report = download.value
    if args.report: report.save_as(args.report)
    html = Path(report.path()).read_text('utf8')
    assert '仅提及样本' not in html and article in html and rival in html and '模拟回答证据' in html
    assert '达标问题组</small><strong>1' in html and '同组回答</small><strong>5' in html
    new_workspace(other)
    expect(page.get_by_role('button', name='导出 HTML 报告')).to_be_disabled()
    expect(page.get_by_text(re.compile('暂无达标问题')).first).to_be_visible()
    tab('项目设置')
    expect(page.get_by_role('button', name='导入分析')).to_have_count(0)
    page.get_by_title('切换工作区', exact=True).click()
    page.get_by_role('button', name=brand, exact=True).click()
    page.reload()
    expect(page.get_by_placeholder('https://www.example.com', exact=True)).to_have_value('https://brand.example')
    tab('竞品分析')
    expect(page.get_by_text('软回退 ↗').first).to_be_visible()
    expect(page.get_by_role('button', name='导出 HTML 报告')).to_be_enabled()
    if args.report:
        offline = browser.new_page(viewport={'width': 390, 'height': 844})
        offline.context.set_offline(True)
        offline.goto(args.report.resolve().as_uri())
        expect(offline.get_by_role('heading', name=brand + ' · GEO 竞品分析报告')).to_be_visible()
        assert offline.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    print('PASS: two workspaces, five mock engines, job recovery, qualification, site evidence and offline HTML')
    browser.close()
