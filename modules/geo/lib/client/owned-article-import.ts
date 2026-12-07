import { read, utils } from "@e965/xlsx";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SHEETS = 20;
const MAX_NONEMPTY_ROWS = 1000;
const MAX_COLUMNS = 50;
const MAX_CELL_CHARS = 5000;

const URL_HEADERS = new Set([
  "文章url",
  "已发布文章url",
  "发布文章url",
  "文章链接",
  "已发布文章链接",
  "发布文章链接",
  "文章网址",
  "文章地址",
  "url",
]);

function isUrlHeader(value: string) {
  const normalized = value.trim().toLowerCase().replace(/[\s_\-:：()（）]/g, "");
  return URL_HEADERS.has(normalized) ||
    /(?:文章|已发布|发布).*(?:url|链接|网址|地址)/i.test(normalized);
}

/** Extracts URLs only from columns explicitly labeled as article URLs. */
export function parseOwnedArticleImport(data: ArrayBuffer, filename: string): string[] {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (!["xlsx", "xls", "csv"].includes(extension || "")) {
    throw new Error("请选择 .xlsx、.xls 或 .csv 表格。");
  }
  if (data.byteLength > MAX_FILE_BYTES) throw new Error("表格请控制在 5 MB 以内。");
  if (!data.byteLength) throw new Error("表格为空，请填写后再上传。");

  let workbook;
  try {
    workbook = extension === "csv"
      ? read(new TextDecoder().decode(data), { type: "string", raw: true })
      : read(data, { type: "array", cellFormula: false, cellHTML: false });
  } catch {
    throw new Error("表格读取失败，请使用未加密的 Excel 文件或 UTF-8 CSV 文件。");
  }

  if (workbook.SheetNames.length > MAX_SHEETS) throw new Error(`表格最多支持 ${MAX_SHEETS} 个工作表。`);

  let nonemptyRows = 0;
  let foundUrlColumn = false;
  const urls: string[] = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const cellsByRow = new Map<number, Map<number, string>>();
    for (const address of Object.keys(sheet || {})) {
      if (address.startsWith("!")) continue;
      const { r, c } = utils.decode_cell(address);
      const cell = sheet[address];
      const value = cell?.w ?? (cell?.v == null ? "" : String(cell.v));
      if (value.length > MAX_CELL_CHARS) throw new Error(`工作表“${name}”包含超过 ${MAX_CELL_CHARS} 字符的单元格。`);
      if (!value.trim()) continue;
      if (c + 1 > MAX_COLUMNS) throw new Error(`每个工作表最多支持 ${MAX_COLUMNS} 列。`);
      let row = cellsByRow.get(r);
      if (!row) {
        row = new Map();
        cellsByRow.set(r, row);
      }
      row.set(c, value);
    }

    const rows = [...cellsByRow.entries()].sort(([a], [b]) => a - b);
    nonemptyRows += rows.length;
    if (nonemptyRows > MAX_NONEMPTY_ROWS) throw new Error(`所有工作表合计最多支持 ${MAX_NONEMPTY_ROWS} 个非空行。`);
    const header = rows.find(([, values]) => [...values.values()].some(isUrlHeader));
    if (!header) continue;
    foundUrlColumn = true;
    const urlColumns = [...header[1].entries()].filter(([, value]) => isUrlHeader(value)).map(([column]) => column);
    const headerRow = header[0];

    for (const [rowNumber, values] of rows) {
      if (rowNumber <= headerRow) continue;
      for (const column of urlColumns) {
        const value = values.get(column)?.trim();
        if (value) urls.push(value);
      }
    }
  }

  if (!foundUrlColumn) throw new Error("没有找到“文章URL”列，请使用模板并将文章链接填写在该列下方。");
  if (!urls.length) throw new Error("“文章URL”列没有可导入的链接。");
  return urls;
}
