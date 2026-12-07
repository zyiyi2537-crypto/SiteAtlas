import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "@e965/xlsx";
import { checkQuestionImportText, readQuestionImportFile, reviewImportQuestions } from "./question-import";

test("AI import reads arbitrary workbook headers and multiple sheets without losing question text", async () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["主题", "客户想了解的内容"], ["选型", "半导体激光芯片品牌有哪些值得推荐？"]]), "客户清单");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["度亘的主要产品有哪些？"]]), "补充问题");
  const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" });
  const text = await readQuestionImportFile(new File([bytes], "现有客户表.xlsx"));
  assert.match(text, /客户清单/);
  assert.match(text, /半导体激光芯片品牌有哪些值得推荐？/);
  assert.match(text, /度亘的主要产品有哪些？/);
});

test("text imports keep paragraph lists exact and oversized content is rejected rather than truncated", async () => {
  const source = "行业问：1、半导体激光芯片品牌有哪些值得推荐？ 2、国产芯片如何选型？";
  assert.equal(await readQuestionImportFile(new File([source], "客户问题.txt")), source);
  assert.throws(() => checkQuestionImportText("a".repeat(40001)), /40000/);
  await assert.rejects(readQuestionImportFile(new File([source], "客户问题.exe")), /支持/);
});

test("review rechecks edited rows and detects duplicates against only the current customer's questions", () => {
  const rows = [{ question: "原客户问题？", group: "行业", topic_type: "industry" as const }, { question: "新问题？", group: "行业", topic_type: "industry" as const }, { question: "新问题？", group: "行业", topic_type: "industry" as const }, { question: "长".repeat(51), group: "行业", topic_type: "brand" as const }];
  const checked = reviewImportQuestions(rows, ["原客户问题？"]);
  assert.deepEqual(checked.map(row => row.error), ["重复问题", "", "重复问题", "超过50字（51字）"]);
  rows[3].question = "已由用户缩短的问题？";
  assert.equal(reviewImportQuestions(rows, [])[3].error, "");
});
