import { readImportMaterialFile } from "./import-material";

export const MAX_QUESTION_IMPORT_TEXT = 40_000;

export type ImportQuestion = { question: string; group: string; topic_type: "brand" | "industry" };
export type QuestionAnalysis = {
  brand_id: string;
  questions: (ImportQuestion & { duplicate: boolean; over_limit: boolean })[];
  warnings: string[];
  repeated_in_source: number;
  existing_count: number;
  over_limit_count: number;
};

export function checkQuestionImportText(text: string) {
  if (!text.trim()) throw new Error("请粘贴问题清单或上传文件。");
  if (text.length > MAX_QUESTION_IMPORT_TEXT) throw new Error("每次最多识别40000字，请拆分资料后导入。");
  return text;
}

/** The same bounded file reader is shared with article intake. */
export async function readQuestionImportFile(file: File): Promise<string> {
  return checkQuestionImportText(await readImportMaterialFile(file));
}

export function reviewImportQuestions(questions: ImportQuestion[], existing: string[]) {
  const saved = new Set(existing);
  const seen = new Set<string>();
  return questions.map(item => {
    const question = item.question.trim();
    const duplicate = saved.has(question) || seen.has(question);
    seen.add(question);
    const error = !question ? "问题不能为空" : question.length > 50 ? `超过50字（${question.length}字）` : item.group.trim().length > 100 ? "分组超过100字" : duplicate ? "重复问题" : "";
    return { ...item, question, group: item.group.trim(), error };
  });
}
