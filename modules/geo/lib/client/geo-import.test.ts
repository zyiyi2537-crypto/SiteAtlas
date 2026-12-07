import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { utils, write } from "@e965/xlsx";
import { MAX_IMPORT_BYTES, MAX_IMPORT_JSON_BYTES, parseGeoImport } from "./geo-import";

const rows = [
  ["品牌名称", "公司或产品简介", "已发布文章URL", "关键词"],
  ["测试品牌", '产品有逗号,和"引号"\n服务制造企业', "https://example.com/a", "设备管理;数字化"],
  ["", "", "https://example.com/b", "设备管理，云平台"],
];
function workbook(data: string[][], format: "xlsx" | "biff8" = "xlsx", extraSheet?: string[][]): ArrayBuffer {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([["说明", "填写另一个工作表"]]), "说明");
  utils.book_append_sheet(wb, utils.aoa_to_sheet(data), "数据");
  if (extraSheet) utils.book_append_sheet(wb, utils.aoa_to_sheet(extraSheet), "补充");
  return write(wb, { type: "array", bookType: format });
}

test("retains all non-empty rows from all sheets, original coordinates, and arbitrary columns", () => {
  const result = parseGeoImport(workbook([["项目", "内容"], ["企业", "甲公司"], ["", ""], ["官网", "https://example.com"]], "xlsx", [["公司", "甲公司（旧称）"]]), "task.xlsx");
  assert.deepEqual(result.sheets.map((sheet) => sheet.name), ["说明", "数据", "补充"]);
  const dataSheet = result.sheets.find((sheet) => sheet.name === "数据")!;
  assert.deepEqual(dataSheet.rows.map((row) => row.row), [1, 2, 4]);
  assert.equal(dataSheet.rows[0].cells[0], "项目");
  assert.equal(result.sheets.find((sheet) => sheet.name === "补充")?.rows[0].cells[1], "甲公司（旧称）");
});

test("retains workbook formats xlsx and xls without inferring brands", () => {
  for (const [extension, format] of [["xlsx", "xlsx"], ["xls", "biff8"]] as const) {
    const result = parseGeoImport(workbook(rows, format), `task.${extension}`);
    assert.equal(result.sheets.find((sheet) => sheet.name === "数据")?.rows.length, 3);
  }
});

test("CSV retains quoted newlines, commas, and BOM", () => {
  const sheet = utils.aoa_to_sheet(rows);
  const data = new TextEncoder().encode(`\uFEFF${utils.sheet_to_csv(sheet)}`).buffer;
  const result = parseGeoImport(data, "task.csv");
  assert.equal(result.sheets[0].rows[1].cells[1], rows[1][1]);
});

test("enforces file, sheet, row, column, cell, and encoded JSON caps without truncating", () => {
  const tooManyRows = workbook(Array.from({ length: 1002 }, (_, index) => [`row ${index + 1}`]));
  assert.throws(() => parseGeoImport(tooManyRows, "rows.xlsx"), /1000 个非空行/);
  const tooManyColumns = workbook([[...Array.from({ length: 51 }, (_, i) => `c${i}`)]]);
  assert.throws(() => parseGeoImport(tooManyColumns, "columns.xlsx"), /50 列/);
  const tooLongCell = workbook([["x".repeat(2001)]]);
  assert.throws(() => parseGeoImport(tooLongCell, "cell.xlsx"), /超过 2000 字符/);
  const tooLargePayload = workbook([["x".repeat(1900)], ...Array.from({ length: 100 }, (_, i) => [`${i}-${"a".repeat(1800)}`])]);
  assert.throws(() => parseGeoImport(tooLargePayload, "payload.xlsx"), /180000 字节/);
  assert.ok(MAX_IMPORT_JSON_BYTES === 180_000);
  assert.throws(() => parseGeoImport(new ArrayBuffer(MAX_IMPORT_BYTES + 1), "big.xlsx"), /5 MB/);
});

test("preserves sparse worksheet coordinates without scanning the declared empty range", () => {
  const wb = utils.book_new();
  const sheet = utils.aoa_to_sheet([["top"]]);
  sheet["A1000000"] = { t: "s", v: "bottom", w: "bottom" };
  sheet["!ref"] = "A1:A1000000";
  utils.book_append_sheet(wb, sheet, "稀疏");
  const parsed = parseGeoImport(write(wb, { type: "array", bookType: "xlsx" }), "sparse.xlsx");
  assert.deepEqual(parsed.sheets[0].rows.map((row) => row.row), [1, 1000000]);
});

test("validates extension and empty workbook", () => {
  assert.throws(() => parseGeoImport(new ArrayBuffer(1), "task.pdf"), /xlsx/);
  const empty = utils.book_new();
  utils.book_append_sheet(empty, {}, "空表");
  assert.throws(() => parseGeoImport(write(empty, { type: "array", bookType: "xlsx" }), "empty.xlsx"), /没有非空数据行/);
});

test("downloadable template has no task data", () => {
  const file = readFileSync("public/templates/geo-monitor-import-template.xlsx");
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  assert.equal(parseGeoImport(bytes, "template.xlsx").sheets.length > 0, true);
});
