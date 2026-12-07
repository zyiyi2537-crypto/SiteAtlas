"""Generate the downloadable Excel import template (no runtime dependency)."""
from pathlib import Path
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'public' / 'templates' / 'geo-monitor-import-template.xlsx'
headers = ['品牌名称', '公司或产品简介', '已发布文章URL', '关键词']
wb = Workbook()
ws = wb.active
ws.title = '监测任务'
ws.append(headers)
for _ in range(10):
    ws.append(['', '', '', ''])
ws.freeze_panes = 'A2'
ws.auto_filter.ref = 'A1:D11'
for cell in ws[1]:
    cell.font = Font(bold=True, color='FFFFFF', size=12)
    cell.fill = PatternFill('solid', fgColor='24577A')
    cell.alignment = Alignment(vertical='center')
ws.row_dimensions[1].height = 28
for col, width in {'A': 25, 'B': 65, 'C': 65, 'D': 45}.items():
    ws.column_dimensions[col].width = width
for row in ws.iter_rows(min_row=2, max_row=11):
    ws.row_dimensions[row[0].row].height = 45
    for cell in row:
        cell.number_format = '@'
        cell.alignment = Alignment(wrap_text=True, vertical='top')
        cell.fill = PatternFill('solid', fgColor='F0F6FA' if cell.row % 2 == 0 else 'FFFFFF')
validation = DataValidation(type='textLength', operator='lessThanOrEqual', formula1=200)
validation.promptTitle = '品牌名称'
validation.prompt = '填写公司全称或品牌；AI会结合各工作表识别主体、别名与业务。'
validation.showInputMessage = True
ws.add_data_validation(validation)
validation.add('A2:A1001')
instructions = wb.create_sheet('填写说明')
for row in [
    ['项目', '说明'],
    ['填写位置', '请在“监测任务”工作表从第2行开始填写；此模板没有预填品牌或示例链接。'],
    ['品牌名称', '填写目标公司或品牌；同一主体的全称/简称会由AI结合上下文识别。确有多主体时在预览中选择一个应用。'],
    ['公司或产品简介', '建议填写业务、产品、目标客户，最多2000字。AI据此提炼关键词。'],
    ['已发布文章URL', '填写完整 http:// 或 https:// 链接，每行一篇，最多100篇。'],
    ['关键词', '可留空让AI生成；多个词用分号、逗号或换行分隔，最多50个。'],
    ['分析所需信息', '仅有公司名也可识别，缺少业务时不会推测行业，请补充简介、文章或关键词以生成监测问题。'],
    ['上传与应用', '支持.xlsx/.xls/.csv，最大5MB、20工作表、合计1000非空行、50列、单元格2000字、解析文字180KB。预览证据/工具轨迹，编辑后确认应用。'],
    ['其他布局', '模板仅作填写参考；也支持纵向资料、多工作表、不同列名。说明页不属于待导入主体，请勿填写私密信息。'],
]:
    instructions.append(row)
instructions.column_dimensions['A'].width = 25
instructions.column_dimensions['B'].width = 110
for row in instructions:
    for cell in row:
        cell.alignment = Alignment(wrap_text=True, vertical='top')
for cell in instructions[1]:
    cell.font = Font(bold=True, color='FFFFFF')
    cell.fill = PatternFill('solid', fgColor='24577A')
for i in range(2, instructions.max_row + 1):
    instructions.row_dimensions[i].height = 35
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
wb.save(OUTPUT)
loaded = load_workbook(OUTPUT)
assert [c.value for c in loaded['监测任务'][1]] == headers
assert not any(c.value for row in loaded['监测任务'].iter_rows(min_row=2) for c in row)
print(f'Excel template verified: {OUTPUT.name}, sheets={loaded.sheetnames}')
