export const MAX_IMPORT_TEXT = 40_000;

export function checkImportMaterial(text: string) {
  if (!text.trim()) throw new Error('请粘贴资料或上传文件。');
  if (text.length > MAX_IMPORT_TEXT) throw new Error('每次最多识别40000字，请拆分资料后导入。');
  return text;
}

function decodeText(bytes: ArrayBuffer) {
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

/** Reads displayed cells and saved hyperlink targets; never executes formulas. */
export async function readImportMaterialFile(file: File): Promise<string> {
  if (file.size > 5 * 1024 * 1024) throw new Error('文件不能超过5MB。');
  if (!/\.(xlsx|xls|csv|txt)$/i.test(file.name)) throw new Error('支持 Excel、CSV 或 TXT 文件。');
  const bytes = await file.arrayBuffer();
  if (/\.txt$/i.test(file.name)) return checkImportMaterial(decodeText(bytes));
  const XLSX = await import('@e965/xlsx');
  const book = /\.csv$/i.test(file.name)
    ? XLSX.read(decodeText(bytes), {type: 'string', raw: true, cellFormula: false, cellHTML: false})
    : XLSX.read(bytes, {type: 'array', cellFormula: false, cellHTML: false});
  if (book.SheetNames.length > 10) throw new Error('每次最多10个工作表，请拆分文件。');
  let totalRows = 0;
  const parts: string[] = [];
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name];
    if (!sheet['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    if (range.e.r - range.s.r >= 1000 || range.e.c - range.s.c >= 30) throw new Error('每个工作表最多1000行、30列，请移除无关资料后导入。');
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, {header: 1, raw: false, defval: '', blankrows: false});
    totalRows += rows.length;
    if (totalRows > 1000) throw new Error('所有工作表合计最多1000行，请拆分文件。');
    const links = Object.entries(sheet).filter(([key]) => !key.startsWith('!')).flatMap(([, cell]) => {
      const target: unknown = cell?.l?.Target;
      return typeof target === 'string' && /^https?:\/\//i.test(target) && target !== String(cell.w ?? cell.v ?? '')
        ? [`${String(cell.w ?? cell.v ?? '')}\t${target}`] : [];
    });
    const lines = rows.map(row => row.map(String).join('\t')).filter(line => line.trim());
    if (lines.length || links.length) parts.push(`工作表：${name}\n${[...lines, ...links].join('\n')}`);
  }
  return checkImportMaterial(parts.join('\n\n'));
}
