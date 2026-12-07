"""AI workbook import UI regression. Mock mode never submits collection jobs."""
import argparse
import json
import re
import tempfile
from pathlib import Path
from urllib.parse import urlparse

from openpyxl import Workbook, load_workbook
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--base', required=True)
parser.add_argument('--real-ai', action='store_true', help='Call the configured import model; never submits collection jobs')
args = parser.parse_args()

brand = '澄川智造有限公司'
alias = '澄川设备云'
article = 'https://example.com/published/maintenance-platform'
business = '为离散制造企业提供设备全生命周期管理与预测性维护云平台。'
keyword = '设备预测性维护'
question = '制造企业如何降低关键设备的非计划停机？'
company_only_name = '栖木仪器有限公司'
second_brand = '青禾工控有限公司'
captured = []
blocked_jobs = []
errors = []


def create_workbook(path, rows_by_sheet):
    wb = Workbook()
    for index, (sheet_name, rows) in enumerate(rows_by_sheet):
        ws = wb.active if index == 0 else wb.create_sheet()
        ws.title = sheet_name
        for row in rows:
            ws.append(row)
    wb.save(path)
    wb.close()


def project(name, description, urls, keywords, questions, evidence, warnings=None):
    return {
        'brand': name,
        'description': description,
        'articleUrls': urls,
        'keywords': keywords,
        'questions': questions,
        'evidence': evidence,
        'warnings': warnings or [],
    }


with sync_playwright() as pw, tempfile.TemporaryDirectory() as folder:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1100})
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        path = urlparse(route.request.url).path
        if path == '/api/geo-monitor/jobs' and route.request.method == 'POST':
            blocked_jobs.append(path)
            route.fulfill(status=400, json={'detail': 'Collection jobs blocked by import test'})
            return
        if path == '/api/geo-monitor/import/analyze' and route.request.method == 'POST':
            body = route.request.post_data_json
            captured.append(body)
            if args.real_ai:
                route.continue_()
                return
            filename = body['filename']
            if filename.startswith('company-only'):
                route.fulfill(json={
                    'projects': [project(
                        company_only_name, '', [], [], [],
                        [{'sheet': '企业名称', 'row': 1, 'column': 2, 'value': company_only_name}],
                        ['仅有公司名称，信息不足；请补充简介、文章 URL 或关键词。'],
                    )],
                    'trace': [{'step': 1, 'tool': 'workbook_reader', 'summary': '已读取企业名称工作表'}],
                    'model': 'smoke-mock-v1',
                })
            elif filename.startswith('multi-project'):
                route.fulfill(json={
                    'projects': [
                        project(
                            brand, business, [article], [keyword], [question],
                            [
                                {'sheet': '企业档案', 'row': 1, 'column': 2, 'value': brand},
                                {'sheet': '企业档案', 'row': 2, 'column': 2, 'value': alias},
                                {'sheet': '企业档案', 'row': 3, 'column': 2, 'value': business},
                                {'sheet': '企业档案', 'row': 4, 'column': 2, 'value': article},
                            ],
                        ),
                        project(
                            second_brand, '工业自动化控制系统研发与集成。', ['https://example.com/qinghe/overview'],
                            ['工业自动化控制'], ['工业现场如何选择自动化控制系统？'],
                            [{'sheet': '其他主体', 'row': 1, 'column': 2, 'value': second_brand}],
                        ),
                    ],
                    'trace': [
                        {'step': 1, 'tool': 'workbook_reader', 'summary': '读取企业档案与其他主体工作表'},
                        {'step': 2, 'tool': 'project_clusterer', 'summary': '按表格中的主体信息整理候选项目'},
                    ],
                    'model': 'smoke-mock-v1',
                })
            else:
                route.fulfill(json={
                    'projects': [project(
                        brand, business, [article], [keyword], [question],
                        [
                            {'sheet': '企业档案', 'row': 1, 'column': 2, 'value': brand},
                            {'sheet': '企业档案', 'row': 2, 'column': 2, 'value': alias},
                            {'sheet': '企业档案', 'row': 3, 'column': 2, 'value': business},
                            {'sheet': '企业档案', 'row': 4, 'column': 2, 'value': article},
                            {'sheet': '业务补充', 'row': 1, 'column': 2, 'value': '简称是产品线名称，不代表另一家公司。'},
                            {'sheet': '内容与问题', 'row': 1, 'column': 2, 'value': keyword},
                        ],
                    )],
                    'trace': [
                        {'step': 1, 'tool': 'workbook_reader', 'summary': '读取全部非空工作表并保留空白工作表结构'},
                        {'step': 2, 'tool': 'project_clusterer', 'summary': '全称与简称归并为同一主体'},
                    ],
                    'model': 'smoke-mock-v1',
                })
            return
        route.continue_()

    page.route('**/api/geo-monitor/**', intercept)
    response = page.goto(args.base, wait_until='networkidle', timeout=60000)
    assert response and response.status == 200
    file_input = page.get_by_label('上传 Excel 或 CSV 表格')
    accept = file_input.get_attribute('accept')
    assert all(ext in accept for ext in ['.xlsx', '.xls', '.csv'])

    with page.expect_download() as download_event:
        page.get_by_role('link', name='下载 Excel 模板', exact=True).click()
    download = download_event.value
    template = Path(folder) / download.suggested_filename
    download.save_as(template)
    template_wb = load_workbook(template, read_only=True, data_only=False)
    assert template_wb.sheetnames == ['监测任务', '填写说明']
    assert not any(cell.value for row in template_wb['监测任务'].iter_rows(min_row=2) for cell in row), 'Template must not contain a prefilled example company'
    template_wb.close()

    main_file = Path(folder) / 'non-template-vertical.xlsx'
    create_workbook(main_file, [
        ('企业档案', [
            ['企业全称', brand],
            ['品牌别名', alias],
            ['主营业务', business],
            ['已发布文章 URL', article],
        ]),
        ('业务补充', [['补充说明', '简称是产品线名称，不代表另一家公司。']]),
        ('内容与问题', [['重点关键词', keyword], ['用户问题', question]]),
        ('空白工作表', []),
    ])
    page.get_by_label('品牌 / 公司名称', exact=True).fill('原有品牌设置')
    description_field = page.get_by_placeholder('描述公司提供什么产品或服务、面向哪些客户；AI 将据此提炼行业与用户关注主题。没有简介时，AI 会依已发布文章内容生成，信息不足则提醒补充。')
    original_description = description_field.input_value()
    original_keywords = page.get_by_label('关键词（用英文逗号分隔）', exact=True).input_value()
    file_input.set_input_files(main_file)
    first_group = page.get_by_role('group', name='项目 1')
    expect(first_group).to_be_visible(timeout=310000)
    assert page.get_by_label('品牌 / 公司名称', exact=True).input_value() == '原有品牌设置'
    assert description_field.input_value() == original_description
    assert page.get_by_label('关键词（用英文逗号分隔）', exact=True).input_value() == original_keywords

    expected_names = ['企业档案', '业务补充', '内容与问题', '空白工作表']
    assert len(captured) == 1
    sent = captured[0]
    assert sent['filename'] == main_file.name
    assert [sheet['name'] for sheet in sent['sheets']] == expected_names
    assert sent['sheets'][0]['rows'] == [
        {'row': 1, 'cells': ['企业全称', brand]},
        {'row': 2, 'cells': ['品牌别名', alias]},
        {'row': 3, 'cells': ['主营业务', business]},
        {'row': 4, 'cells': ['已发布文章 URL', article]},
    ]
    assert sent['sheets'][1]['rows'] == [{'row': 1, 'cells': ['补充说明', '简称是产品线名称，不代表另一家公司。']}]
    assert sent['sheets'][2]['rows'] == [
        {'row': 1, 'cells': ['重点关键词', keyword]},
        {'row': 2, 'cells': ['用户问题', question]},
    ]
    assert sent['sheets'][3]['rows'] == []
    if not args.real_ai:
        assert len(captured) == 1
        sent = captured[0]
        assert sent['filename'] == main_file.name
        assert [sheet['name'] for sheet in sent['sheets']] == expected_names
        assert [row['row'] for row in sent['sheets'][0]['rows']] == [1, 2, 3, 4]
        assert sent['sheets'][0]['rows'] == [
            {'row': 1, 'cells': ['企业全称', brand]},
            {'row': 2, 'cells': ['品牌别名', alias]},
            {'row': 3, 'cells': ['主营业务', business]},
            {'row': 4, 'cells': ['已发布文章 URL', article]},
        ]
        assert sent['sheets'][1]['rows'] == [{'row': 1, 'cells': ['补充说明', '简称是产品线名称，不代表另一家公司。']}]
        assert sent['sheets'][2]['rows'] == [
            {'row': 1, 'cells': ['重点关键词', keyword]},
            {'row': 2, 'cells': ['用户问题', question]},
        ]
        assert sent['sheets'][3]['rows'] == []
        assert len(page.get_by_role('group', name='项目 1').all()) == 1
        evidence_details = first_group.locator('details').filter(has=page.get_by_text('证据（6）'))
        evidence_details.locator('summary').click()
        expect(first_group.get_by_text(f'企业档案 · 第 1 行 · 第 2 列：{brand}')).to_be_visible()
        expect(first_group.get_by_text(f'企业档案 · 第 2 行 · 第 2 列：{alias}')).to_be_visible()
        trace_details = page.locator('details').filter(has=page.get_by_text('工具轨迹（2）'))
        trace_details.locator('summary').click()
        expect(page.get_by_text('workbook_reader', exact=True)).to_be_visible()
        expect(page.get_by_text('project_clusterer', exact=True)).to_be_visible()

        # A separate fixture supplies real evidence for each of two selectable projects.
        multi_file = Path(folder) / 'multi-project.xlsx'
        create_workbook(multi_file, [
            ('企业档案', [
                ['企业全称', brand], ['品牌别名', alias], ['主营业务', business], ['已发布文章 URL', article],
            ]),
            ('其他主体', [['企业全称', second_brand], ['主营业务', '工业自动化控制系统研发与集成。'], ['已发布文章 URL', 'https://example.com/qinghe/overview']]),
        ])
        file_input.set_input_files(multi_file)
        second_group = page.get_by_role('group', name='项目 2')
        expect(second_group).to_be_visible(timeout=30000)
        second_evidence = second_group.locator('details').filter(has=page.get_by_text('证据（1）'))
        second_evidence.locator('summary').click()
        expect(second_group.get_by_text(f'其他主体 · 第 1 行 · 第 2 列：{second_brand}')).to_be_visible()
        second_group.get_by_label('选择此品牌 / 公司').check()
        second_group.get_by_label('项目 2 品牌 / 公司名称').fill('手动确认的备用品牌')
        second_group.get_by_label('项目 2 公司 / 产品 / 行业简介').fill('编辑后的备用简介')
        second_group.get_by_label('项目 2 已发布文章 URL').fill('https://example.com/edited-article')
        second_group.get_by_label('项目 2 关键词').fill('编辑后的关键词')
        second_group.get_by_label('项目 2 监测问题').fill('编辑后的监测问题？')
        page.get_by_role('button', name='确认并应用到监测任务', exact=True).click()
        expect(page.get_by_label('品牌 / 公司名称', exact=True)).to_have_value('手动确认的备用品牌')
        expect(description_field).to_have_value('编辑后的备用简介')
        expect(page.get_by_text('https://example.com/edited-article', exact=True)).to_be_visible()
        expect(page.get_by_label('关键词（用英文逗号分隔）', exact=True)).to_have_value('编辑后的关键词')
        expect(page.get_by_text('编辑后的监测问题？', exact=True)).to_be_visible()

        only_file = Path(folder) / 'company-only.xlsx'
        create_workbook(only_file, [('企业名称', [['企业全称', company_only_name]])])
        only_wb = load_workbook(only_file, read_only=True, data_only=False)
        assert only_wb.sheetnames == ['企业名称']
        assert list(only_wb['企业名称'].values) == [('企业全称', company_only_name)]
        only_wb.close()
        file_input.set_input_files(only_file)
        only_group = page.get_by_role('group', name='项目 1')
        expect(only_group).to_be_visible(timeout=30000)
        only_warning = only_group.get_by_text('仅有公司名称，信息不足；请补充简介、文章 URL 或关键词。')
        assert only_warning.count() >= 1
        expect(only_warning.first).to_be_visible()
        only_evidence = only_group.locator('details').filter(has=page.get_by_text('证据（1）'))
        only_evidence.locator('summary').click()
        expect(only_group.get_by_text(f'企业名称 · 第 1 行 · 第 2 列：{company_only_name}')).to_be_visible()
        only_group.get_by_label('选择此品牌 / 公司').check()
        page.get_by_role('button', name='确认并应用到监测任务', exact=True).click()
        expect(page.get_by_label('品牌 / 公司名称', exact=True)).to_have_value(company_only_name)
        expect(description_field).to_have_value('')
        assert len(captured) == 3
    else:
        assert len(captured) == 1
        sent = captured[0]
        assert sent['filename'] == main_file.name
        assert [sheet['name'] for sheet in sent['sheets']] == expected_names
        assert sent['sheets'][3]['rows'] == []
        project_groups = page.get_by_role('group', name=re.compile(r'^项目 \d+$'))
        assert project_groups.count() == 1, 'Real AI must identify exactly one project for the full-name/alias fixture'
        expect(first_group.get_by_label('项目 1 品牌 / 公司名称')).to_have_value(brand)
        description_value = first_group.get_by_label('项目 1 公司 / 产品 / 行业简介').input_value()
        assert description_value.strip(), 'Real AI project description must be present'
        assert any(term in description_value for term in ('设备', '维护', '制造', '预测'))
        expect(first_group.get_by_label('项目 1 已发布文章 URL')).to_have_value(article)
        assert first_group.get_by_label('项目 1 关键词').input_value().strip()
        assert first_group.get_by_label('项目 1 监测问题').input_value().strip()
        evidence_details = first_group.locator('details').filter(has_text='证据（')
        evidence_details.locator('summary').click()
        evidence_text = evidence_details.inner_text()
        assert brand in evidence_text, 'Evidence must include the recognized full company name'
        assert business in evidence_text or article in evidence_text, 'Evidence must include business or published URL source text'
        trace_details = page.locator('details').filter(has_text='工具轨迹（')
        trace_details.locator('summary').click()
        trace_items = trace_details.locator('ol li')
        assert trace_items.count() > 0
        assert any(item.inner_text().strip() for item in trace_items.all())
        first_group.get_by_label('项目 1 品牌 / 公司名称').fill('已确认的测试公司')
        first_group.get_by_label('项目 1 公司 / 产品 / 行业简介').fill('已确认的测试业务简介')
        first_group.get_by_label('项目 1 已发布文章 URL').fill('https://example.com/confirmed-article')
        first_group.get_by_label('项目 1 关键词').fill('已确认的测试关键词')
        first_group.get_by_label('项目 1 监测问题').fill('已确认的测试问题？')
        page.get_by_role('button', name='确认并应用到监测任务', exact=True).click()
        expect(page.get_by_label('品牌 / 公司名称', exact=True)).to_have_value('已确认的测试公司')
        expect(description_field).to_have_value('已确认的测试业务简介')
        expect(page.get_by_text('https://example.com/confirmed-article', exact=True)).to_be_visible()
        expect(page.get_by_label('关键词（用英文逗号分隔）', exact=True)).to_have_value('已确认的测试关键词')
        expect(page.get_by_text('已确认的测试问题？', exact=True)).to_be_visible()

    assert not blocked_jobs, f'Collection jobs were attempted: {blocked_jobs}'
    assert not errors, errors
    print(json.dumps({
        'mode': 'real AI import' if args.real_ai else 'mock AI import',
        'http': response.status,
        'template_download': download.suggested_filename,
        'accepted_formats': ['xlsx', 'xls', 'csv'],
        'non_template_vertical_workbook': True,
        'all_sheet_rows_forwarded': True,
        'pre_apply_settings_unchanged': True,
        'evidence_and_trace_checked': True,
        'editable_preview_applied': True,
        'multi_project_selection_checked': not args.real_ai,
        'company_name_only_regression': not args.real_ai,
        'single_project_full_name_alias_regression': args.real_ai,
        'import_requests': len(captured),
        'collection_jobs': len(blocked_jobs),
        'page_errors': errors,
    }, ensure_ascii=False))
    browser.close()
