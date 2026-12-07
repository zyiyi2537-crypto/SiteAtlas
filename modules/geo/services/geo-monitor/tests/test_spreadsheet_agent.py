import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from spreadsheet_agent import WorkbookTools, analyze_workbook, validate_workbook


def workbook():
    return {'filename': 'company.xlsx', 'sheets': [
        {'name': '资料', 'rows': [
            {'row': 3, 'cells': ['单位全称', '星海设备科技有限公司']},
            {'row': 4, 'cells': ['常用简称', '星海设备']},
            {'row': 10, 'cells': ['主营方向', '制造企业设备维护与故障预警软件']},
            {'row': 15, 'cells': ['已发布文章', 'https://example.com/a']}]},
        {'name': '说明', 'rows': [{'row': 1, 'cells': ['此页说明，不是公司名称']}]}]}


def project():
    return {'brand': '星海设备科技有限公司', 'description': '制造企业设备维护与故障预警软件',
            'articleUrls': ['https://example.com/a'], 'keywords': ['设备维护'],
            'questions': ['工厂如何选择设备维护软件？'], 'warnings': [],
            'evidence': [{'sheet': '资料', 'row': 3, 'column': 2, 'value': '星海设备科技有限公司'},
                         {'sheet': '资料', 'row': 10, 'column': 2, 'value': '制造企业设备维护与故障预警软件'}]}


class SpreadsheetAgentTests(unittest.TestCase):
    def test_model_controls_search_reads_alias_resolution_and_finish(self):
        actions = [
            {'action': 'search_cells', 'query': '星海'},
            {'action': 'read_rows', 'sheet': '资料', 'start': 10, 'end': 15},
            {'action': 'read_rows', 'sheet': '说明', 'start': 1, 'end': 1},
            {'action': 'finish', 'projects': [project()]},
        ]
        with patch('spreadsheet_agent.chat_content', side_effect=[json.dumps(a, ensure_ascii=False) for a in actions]) as chat:
            result = analyze_workbook(workbook=workbook(), base_url='https://model.example/v1', api_key='key', model='test-model', wire_api='responses')
        self.assertEqual(len(result['projects']), 1)
        self.assertEqual(result['projects'][0]['brand'], '星海设备科技有限公司')
        self.assertEqual([s['tool'] for s in result['trace']], ['list_sheets', 'search_cells', 'read_rows', 'read_rows', 'finish'])
        self.assertEqual(chat.call_args.kwargs['wire_api'], 'responses')
        self.assertIn('matches', chat.call_args.kwargs['messages'][3]['content'])
        self.assertNotIn('api_key', json.dumps(result))

    def test_fabricated_evidence_is_rejected_then_model_can_repair(self):
        invalid = project()
        invalid['evidence'][0]['value'] = '编造的公司'
        actions = [
            {'action': 'read_rows', 'sheet': '资料', 'start': 1, 'end': 20},
            {'action': 'read_rows', 'sheet': '说明', 'start': 1, 'end': 1},
            {'action': 'finish', 'projects': [invalid]},
            {'action': 'finish', 'projects': [project()]},
        ]
        with patch('spreadsheet_agent.chat_content', side_effect=[json.dumps(a, ensure_ascii=False) for a in actions]):
            result = analyze_workbook(workbook=workbook(), base_url='https://model.example/v1', api_key='key', model='test')
        self.assertEqual(result['trace'][3]['tool'], 'validation')
        self.assertIn('逐字匹配', result['trace'][3]['summary'])

    def test_name_only_is_a_valid_project_without_invented_business(self):
        data = {'filename': 'name.csv', 'sheets': [{'name': 'Sheet1', 'rows': [{'row': 1, 'cells': ['仅公司有限公司']}]}]}
        result = {'brand': '仅公司有限公司', 'description': '', 'keywords': [], 'questions': [], 'articleUrls': [],
                  'warnings': ['缺少业务资料'], 'evidence': [{'sheet': 'Sheet1', 'row': 1, 'column': 1, 'value': '仅公司有限公司'}]}
        actions = [{'action': 'read_rows', 'sheet': 'Sheet1', 'start': 1, 'end': 1}, {'action': 'finish', 'projects': [result]}]
        with patch('spreadsheet_agent.chat_content', side_effect=[json.dumps(a, ensure_ascii=False) for a in actions]):
            actual = analyze_workbook(workbook=data, base_url='https://model.example/v1', api_key='key', model='test')
        self.assertEqual(actual['projects'][0]['keywords'], [])

    def test_unobserved_source_and_unvisited_sheets_are_rejected(self):
        tools = WorkbookTools(workbook())
        with self.assertRaisesRegex(ValueError, '未读取'):
            tools.finish({'projects': [project()]})
        tools.execute({'action': 'read_rows', 'sheet': '资料', 'start': 3, 'end': 4})
        tools.execute({'action': 'read_rows', 'sheet': '说明', 'start': 1, 'end': 1})
        with self.assertRaisesRegex(ValueError, '已读取'):
            tools.finish({'projects': [project()]})

    def test_invalid_actions_are_bounded_and_never_execute_code(self):
        tools = WorkbookTools(workbook())
        for action in [{'action': 'python', 'code': 'raise Exception()'}, {'action': 'read_rows', 'sheet': '资料', 'start': 1, 'end': 1000}, {'action': 'search_cells', 'query': ''}]:
            with self.assertRaises(ValueError):
                tools.execute(action)

    def test_request_limits_duplicate_names_and_rows(self):
        for change in ('cell', 'duplicate_sheet', 'duplicate_row', 'filename', 'size'):
            data = workbook()
            if change == 'cell': data['sheets'][0]['rows'][0]['cells'] = ['x' * 2001]
            if change == 'duplicate_sheet': data['sheets'].append(data['sheets'][0])
            if change == 'duplicate_row': data['sheets'][0]['rows'].append(data['sheets'][0]['rows'][0])
            if change == 'filename': data['filename'] = 'test.exe'
            if change == 'size': data['sheets'][0]['rows'] = [{'row': i + 1, 'cells': ['字' * 1000]} for i in range(100)]
            with self.subTest(change=change), self.assertRaises(ValueError): validate_workbook(data)

    def test_wide_rows_can_be_retrieved_by_column_without_false_observation(self):
        data = {'filename': 'wide.xlsx', 'sheets': [{'name': '宽表', 'rows': [{'row': 1, 'cells': ['字' * 2000] * 10}]}]}
        tools = WorkbookTools(data)
        initial = tools.execute({'action': 'read_rows', 'sheet': '宽表', 'start': 1, 'end': 1})
        self.assertTrue(initial['truncated'])
        self.assertEqual(tools.observed, set())
        narrow = tools.execute({'action': 'read_rows', 'sheet': '宽表', 'start': 1, 'end': 1, 'startColumn': 10, 'endColumn': 10})
        self.assertEqual(narrow['rows'][0]['cells'][0]['column'], 10)
        self.assertIn(('宽表', 1, 10), tools.observed)
        self.assertNotIn(('宽表', 1, 1), tools.observed)

    def test_step_budget_is_finite(self):
        with patch('spreadsheet_agent.chat_content', return_value='{"action":"execute_shell"}') as chat:
            with self.assertRaisesRegex(ValueError, '24轮'):
                analyze_workbook(workbook=workbook(), base_url='https://model.example/v1', api_key='key', model='test')
        self.assertEqual(chat.call_count, 24)


if __name__ == '__main__': unittest.main()
