import { read, utils } from "@e965/xlsx";
import type { GeoImportAnalyzeRequest, GeoImportSheet } from "@/lib/shared/geo-import";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_JSON_BYTES = 180_000;
const MAX_NONEMPTY_ROWS = 1000;
const MAX_COLUMNS = 50;
const MAX_SHEETS = 20;
const MAX_CELL_CHARS = 2000;

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Parse every non-empty worksheet row without assigning meaning to columns. */
export function parseGeoImport(data: ArrayBuffer, filename: string): GeoImportAnalyzeRequest {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (!["xlsx", "xls", "csv"].includes(extension || "")) throw new Error("请选择 .xlsx、.xls 或 .csv 表格。");
  if (data.byteLength > MAX_IMPORT_BYTES) throw new Error("表格请控制在 5 MB 以内。");
  if (!data.byteLength) throw new Error("表格为空，请填写后再上传。");

  try {
    const workbook = extension === "csv"
      ? read(new TextDecoder().decode(data), { type: "string", raw: true })
      : read(data, { type: "array", cellFormula: false, cellHTML: false });
    if (workbook.SheetNames.length > MAX_SHEETS) throw new Error(`表格最多支持 ${MAX_SHEETS} 个工作表。`);

    let nonemptyRows = 0;
    const sheets: GeoImportSheet[] = [];
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      const cellsByRow = new Map<number, Map<number, string>>();
      let maxColumn = -1;
      for (const address of Object.keys(sheet || {})) {
        if (address.startsWith("!")) continue;
        const { r, c } = utils.decode_cell(address);
        const cell = sheet[address];
        const value = cell?.w ?? (cell?.v == null ? "" : String(cell.v));
        if (value.length > MAX_CELL_CHARS) throw new Error(`工作表“${name}”第 ${r + 1} 行包含超过 ${MAX_CELL_CHARS} 字符的单元格。`);
        if (!value.trim()) continue;
        if (c + 1 > MAX_COLUMNS) throw new Error(`每个工作表最多支持 ${MAX_COLUMNS} 列。`);
        let row = cellsByRow.get(r);
        if (!row) { row = new Map(); cellsByRow.set(r, row); }
        row.set(c, value);
        maxColumn = Math.max(maxColumn, c);
      }
      const rows: GeoImportSheet["rows"] = [];
      for (const [r, values] of [...cellsByRow.entries()].sort(([a], [b]) => a - b)) {
        nonemptyRows += 1;
        if (nonemptyRows > MAX_NONEMPTY_ROWS) throw new Error(`所有工作表合计最多支持 ${MAX_NONEMPTY_ROWS} 个非空行。`);
        rows.push({ row: r + 1, cells: Array.from({ length: maxColumn + 1 }, (_, c) => values.get(c) || "") });
      }
      sheets.push({ name, rows });
    }
    if (nonemptyRows === 0) throw new Error("表格中没有非空数据行，请填写后再导入。");
    const request = { filename, sheets };
    if (utf8Bytes(JSON.stringify(request)) > MAX_IMPORT_JSON_BYTES) throw new Error("解析后的表格内容超过 180000 字节，请缩减工作表、行或单元格内容后重试。");
    return request;
  } catch (error) {
    if (error instanceof Error && /最多支持|超过|没有非空/.test(error.message)) throw error;
    throw new Error("表格读取失败，请使用未加密的 Excel 文件或 UTF-8 CSV 文件。");
  }
}
