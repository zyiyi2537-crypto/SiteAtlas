"""Exercise the configured model against workbook fixtures; no monitoring jobs or settings writes."""
import json
from spreadsheet_agent import analyze_workbook
from monitor_service.config import ai_settings


def check(name, rows, *, expected_brand, only_name=False):
    response = analyze_workbook(workbook={'filename': name + '.xlsx', 'sheets': [
        {'name': '企业资料', 'rows': rows},
        {'name': '阅读须知', 'rows': [{'row': 1, 'cells': ['此页是填写说明，不属于任何导入品牌。']}]}]}, **ai_settings())
    assert len(response['projects']) == 1, response
    project = response['projects'][0]
    assert project['brand'] == expected_brand, project
    assert project['evidence'], project
    if only_name:
        assert not project['keywords'] and not project['questions'] and not project['description'], project
        assert project['warnings'], project
    else:
        assert project['keywords'] and project['questions'], project
        assert project['articleUrls'] == ['https://example.com/equipment-maintenance'], project
    print(json.dumps({'case': name, 'model': response['model'], 'brand': project['brand'],
                      'keywords': project['keywords'], 'questions': len(project['questions']),
                      'evidence': project['evidence'], 'trace': response['trace'],
                      'warnings': project['warnings'], 'collection_jobs': 0}, ensure_ascii=False), flush=True)


check('vertical-company-with-alias', [
    {'row': 1, 'cells': ['企业信息登记表']},
    {'row': 3, 'cells': ['单位全称', '星海设备科技有限公司']},
    {'row': 5, 'cells': ['常用简称', '星海设备']},
    {'row': 8, 'cells': ['主营方向', '为制造企业提供设备维护、故障预警软件和生产数据分析服务。']},
    {'row': 9, 'cells': ['已发布文章', 'https://example.com/equipment-maintenance']},
    {'row': 12, 'cells': ['导入备注', '星海设备是上述公司的简称，客户公司不属于监测主体。']},
], expected_brand='星海设备科技有限公司')
check('company-name-only', [{'row': 4, 'cells': ['星海设备科技有限公司']}],
      expected_brand='星海设备科技有限公司', only_name=True)
