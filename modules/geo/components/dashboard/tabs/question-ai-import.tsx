"use client";

import { useEffect, useRef, useState } from "react";
import { requestGeoUpstream } from "@/lib/client/geo-upstream";
import { checkQuestionImportText, readQuestionImportFile, reviewImportQuestions, type ImportQuestion, type QuestionAnalysis } from "@/lib/client/question-import";

const button = "bd-chip rounded-lg px-3 py-2 text-sm disabled:opacity-50";
const primary = "bd-btn-primary rounded-lg px-4 py-2 text-sm disabled:opacity-50";
const input = "bd-input min-w-0 rounded-lg px-3 py-2 text-sm";
type ReviewRow = ImportQuestion & { selected: boolean };

export function QuestionAiImport({ brandId, disabled, existingQuestions, onImport }: {
  brandId: string; disabled: boolean; existingQuestions: string[];
  onImport: (questions: ImportQuestion[]) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [analysis, setAnalysis] = useState<QuestionAnalysis>();
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<"file" | "analyze" | "save" | "">("");
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; controller.current?.abort(); };
  }, []);
  const reviewed = reviewImportQuestions(rows, existingQuestions);
  const selected = reviewed.filter((row, index) => rows[index].selected && !row.error);
  const locked = disabled || !!busy;
  const pages = Math.max(1, Math.ceil(rows.length / 20));

  function clearPreview() { setAnalysis(undefined); setRows([]); setPage(1); setError(""); }

  async function analyze(source: string) {
    checkQuestionImportText(source);
    setBusy("analyze");
    const request = new AbortController();
    controller.current = request;
    const result = await requestGeoUpstream<{ data: QuestionAnalysis }>(`/brands/${brandId}/rotation/analyze`, {
      method: "POST", body: JSON.stringify({ text: source }), signal: request.signal,
    }, 420_000);
    if (!alive.current || request.signal.aborted) return;
    if (result.data.brand_id !== brandId) throw new Error("识别结果不属于当前品牌，请重新识别。");
    setAnalysis(result.data);
    setRows(result.data.questions.map(row => ({ ...row, selected: !row.duplicate && !row.over_limit })));
    setPage(1);
  }

  async function act(action: () => Promise<void>) {
    if (lock.current || disabled) return;
    lock.current = true; setError("");
    try { await action(); }
    catch (error) {
      if (alive.current) {
        const message = error instanceof Error ? error.message : "导入失败，请重试。";
        setError(/HTTP\s*401|Invalid API key/i.test(message)
          ? "判定模型认证失败（HTTP 401）。请在“系统设置 → 判定模型配置”更新有效密钥并保存后重试。尚未保存任何问题。"
          : /HTTP\s*403/.test(message)
            ? "判定模型拒绝访问（HTTP 403）。请在“系统设置”检查模型权限与接口地址。尚未保存任何问题。"
            : error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)
              ? "AI 识别超时，尚未保存问题。可以减少资料后重试。" : message);
      }
    } finally { lock.current = false; if (alive.current) setBusy(""); }
  }

  function patch(index: number, change: Partial<ReviewRow>) {
    setRows(previous => previous.map((row, i) => i === index ? { ...row, ...change } : row));
  }

  return <div className="mt-4 space-y-3" data-testid="question-ai-import">
    <p className="text-sm text-th-text-secondary">整段粘贴现有问题清单、带编号的段落或表格内容，AI 会提取原问题并自动建议分组和类型。也可以直接上传现有文件，无需套模板。</p>
    <textarea aria-label="AI批量导入资料" value={text} disabled={locked}
      onChange={event => { setText(event.target.value); setFilename(""); clearPreview(); }}
      className={`${input} min-h-36 w-full`} placeholder={'例如：\n品牌推荐：1、半导体激光芯片品牌有哪些值得推荐？ 2、国产激光芯片如何选型？\n品牌问题：度亘的主要产品有哪些？\n\n可以直接粘贴一整份清单，不用逐行整理或填写分类。'} />
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={primary} disabled={locked || !text.trim()} onClick={() => void act(async () => { clearPreview(); await analyze(text); })}>{busy === "analyze" ? "AI 正在识别…" : "AI 识别问题与分类"}</button>
      <button type="button" className={button} disabled={locked} onClick={() => file.current?.click()}>上传文件并识别</button>
      <input ref={file} type="file" className="hidden" accept=".xlsx,.xls,.csv,.txt" aria-label="AI导入问题文件" disabled={locked}
        onChange={event => { const selectedFile = event.target.files?.[0]; event.target.value = ""; if (selectedFile) void act(async () => {
          setBusy("file"); const source = await readQuestionImportFile(selectedFile);
          if (!alive.current) return;
          clearPreview(); setText(source); setFilename(selectedFile.name); await analyze(source);
        }); }} />
      <span className="text-xs text-th-text-muted">Excel / CSV / TXT · 最多5MB、40000字</span>
    </div>
    <p className={`text-xs ${text.length > 40_000 ? "text-th-warning" : "text-th-text-muted"}`}>{text.length} / 40000字{text.length > 40_000 ? "，请拆分后识别，资料不会自动截断。" : ""}</p>
    {filename && <p className="break-all text-xs text-th-text-muted">已读取：{filename}</p>}
    {busy && <p role="status" className="text-sm text-th-text-accent">{busy === "file" ? "正在读取文件…" : busy === "save" ? "正在保存到当前客户题库…" : "AI 正在提取问题并判断分类，完成后可预览确认。题目较多时可能需要几分钟，请保持页面打开。"}</p>}
    {error && <p role="alert" className="rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger">{error}</p>}
    {analysis && <div className="space-y-3 rounded-lg border border-th-border bg-th-card-alt p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">识别预览 · {rows.length}题</h4><span className="text-xs text-th-text-muted">可导入{selected.length}题 · 仅保存已勾选且校验通过的问题</span></div>
      <p className="text-xs text-th-text-muted">问题原文不会自动改写。分组与类型已由 AI 填写，可直接确认；超50字项请手动调整或取消勾选。重复问题自动跳过。</p>
      {(analysis.existing_count > 0 || analysis.repeated_in_source > 0 || analysis.over_limit_count > 0) && <p className="text-xs text-th-warning">题库已存在{analysis.existing_count}题，资料中重复{analysis.repeated_in_source}题，超长{analysis.over_limit_count}题。</p>}
      {analysis.warnings.map((warning, i) => <p key={i} className="break-words text-xs text-th-warning">{warning}</p>)}
      {!rows.length ? <p className="py-4 text-sm text-th-text-muted">没有识别到可导入的问题。请检查资料内容后重新识别。</p> : <>
        <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={locked} onClick={() => setRows(previous => previous.map((row, i) => ({ ...row, selected: !reviewed[i].error })))}>全选可导入项</button><button type="button" className={button} disabled={locked} onClick={() => setRows(previous => previous.map(row => ({ ...row, selected: false })))}>取消全选</button></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><thead className="text-xs text-th-text-muted"><tr><th className="p-2">导入</th><th className="p-2">监测问题</th><th className="p-2">分组</th><th className="p-2">类型</th><th className="p-2">校验</th></tr></thead><tbody>
          {reviewed.slice((page - 1) * 20, page * 20).map((row, offset) => { const index = (page - 1) * 20 + offset; return <tr key={index} className="border-t border-th-border">
            <td className="p-2"><input type="checkbox" aria-label={`导入第${index + 1}题`} checked={rows[index].selected} disabled={locked} onChange={event => patch(index, { selected: event.target.checked })} /></td>
            <td className="min-w-72 p-2"><textarea aria-label={`第${index + 1}题问题`} className={`${input} w-full`} rows={2} value={rows[index].question} disabled={locked} onChange={event => patch(index, { question: event.target.value })} /></td>
            <td className="min-w-36 p-2"><input aria-label={`第${index + 1}题分组`} className={`${input} w-full`} value={rows[index].group} maxLength={100} disabled={locked} onChange={event => patch(index, { group: event.target.value })} /></td>
            <td className="p-2"><select aria-label={`第${index + 1}题类型`} className={input} value={row.topic_type} disabled={locked} onChange={event => patch(index, { topic_type: event.target.value as ImportQuestion["topic_type"] })}><option value="industry">行业问</option><option value="brand">品牌问</option></select></td>
            <td className={`min-w-28 p-2 text-xs ${row.error ? "text-th-warning" : "text-th-success"}`}>{row.error || "可导入"}</td>
          </tr>; })}
        </tbody></table></div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-th-text-muted"><span>第{page}/{pages}页</span><div className="flex gap-2"><button className={button} disabled={locked || page <= 1} onClick={() => setPage(v => v - 1)}>上一页</button><button className={button} disabled={locked || page >= pages} onClick={() => setPage(v => v + 1)}>下一页</button></div></div>
        <button type="button" className={primary} disabled={locked || !selected.length} onClick={() => void act(async () => {
          setBusy("save");
          await onImport(selected.map(({ question, group, topic_type }) => ({ question, group, topic_type })));
          if (alive.current) { clearPreview(); setText(""); setFilename(""); }
        })}>确认导入{selected.length}题到当前客户题库</button>
      </>}
    </div>}
    <p className="text-xs text-th-text-muted">识别和预览不会启动平台检测；确认后才保存题库。</p>
  </div>;
}
