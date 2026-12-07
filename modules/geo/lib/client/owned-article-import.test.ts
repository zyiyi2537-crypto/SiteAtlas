import test from "node:test";
import assert from "node:assert/strict";
import { utils, write } from "@e965/xlsx";
import { parseOwnedArticleImport } from "./owned-article-import";

function workbook(sheets: Array<{ name: string; rows: string[][] }>, format: "xlsx" | "biff8" = "xlsx"): ArrayBuffer {
  const wb = utils.book_new();
  for (const item of sheets) utils.book_append_sheet(wb, utils.aoa_to_sheet(item.rows), item.name);
  return write(wb, { type: "array", bookType: format });
}

test("imports article URLs from labeled columns across worksheets and ignores other columns", () => {
  const parsed = parseOwnedArticleImport(workbook([
    { name: "文章", rows: [["文章标题", "文章URL"], ["第一篇", "https://example.com/a"]] },
    { name: "补充", rows: [["已发布文章链接", "备注"], ["https://example.com/b", "不作为链接导入"]] },
  ]), "articles.xlsx");
  assert.deepEqual(parsed, ["https://example.com/a", "https://example.com/b"]);
});

test("supports xls and UTF-8 CSV templates", () => {
  const xls = parseOwnedArticleImport(workbook([{ name: "文章", rows: [["文章URL"], ["https://example.com/a"]] }], "biff8"), "articles.xls");
  assert.deepEqual(xls, ["https://example.com/a"]);

  const csv = new TextEncoder().encode("\uFEFF文章URL\nhttps://example.com/a\n").buffer;
  assert.deepEqual(parseOwnedArticleImport(csv, "articles.csv"), ["https://example.com/a"]);
});

test("rejects missing URL headers, empty URL columns, unsupported files and oversize files", () => {
  assert.throws(() => parseOwnedArticleImport(workbook([{ name: "资料", rows: [["标题", "内容"], ["文章", "https://example.com"]] }]), "articles.xlsx"), /没有找到“文章URL”列/);
  assert.throws(() => parseOwnedArticleImport(workbook([{ name: "文章", rows: [["文章URL"], [""]] }]), "articles.xlsx"), /没有可导入的链接/);
  assert.throws(() => parseOwnedArticleImport(new ArrayBuffer(1), "articles.pdf"), /xlsx/);
  assert.throws(() => parseOwnedArticleImport(new ArrayBuffer(5 * 1024 * 1024 + 1), "large.xlsx"), /5 MB/);
});
