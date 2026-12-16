"use client";

import {useEffect, useRef, useState} from 'react';
import {requestGeoUpstream} from '@/lib/client/geo-upstream';
import {checkImportMaterial, readImportMaterialFile} from '@/lib/client/import-material';
import {reviewImportArticles, type ArticleAnalysis, type ImportArticle} from '@/lib/client/article-ai-import';
import {OWNED_ARTICLE_LIMIT} from '@/lib/shared/owned-sources';

const button = 'bd-chip rounded-lg px-3 py-2 text-sm disabled:opacity-50';
const primary = 'bd-btn-primary rounded-lg px-4 py-2 text-sm disabled:opacity-50';
const input = 'bd-input min-w-0 rounded-lg px-3 py-2 text-sm';
type Row = ImportArticle & {selected: boolean};

export function ArticleAiImport({brandId, existingUrls, disabled, onImport}: {
  brandId?: string; existingUrls: string[]; disabled: boolean; onImport: (articles: ImportArticle[]) => Promise<void>;
}) {
  const [text, setText] = useState(''), [filename, setFilename] = useState('');
  const [analysis, setAnalysis] = useState<ArticleAnalysis>();
  const [rows, setRows] = useState<Row[]>([]), [page, setPage] = useState(1);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null), controller = useRef<AbortController | null>(null);
  const alive = useRef(false), lock = useRef(false);
  useEffect(() => {alive.current = true; return () => {alive.current = false; controller.current?.abort();};}, []);
  const reviewed = reviewImportArticles(rows, existingUrls);
  const selected = reviewed.filter((r, i) => rows[i].selected && !r.error);
  const capacity = Math.max(0, OWNED_ARTICLE_LIMIT - existingUrls.length), locked = disabled || !!busy;
  const pages = Math.max(1, Math.ceil(rows.length / 20));
  function clear() {setAnalysis(undefined); setRows([]); setPage(1); setError('');}
  async function act(action: () => Promise<void>) {
    if (lock.current || disabled) return;
    lock.current = true; setError('');
    try {await action();}
    catch (e) {if (alive.current) {
      const message = e instanceof Error ? e.message : '文章识别失败，请重试。';
      setError(/HTTP\s*401|Invalid API key/i.test(message) ? '判定模型认证失败，请在“系统设置 → 判定模型配置”更新密钥后重试。'
        : e instanceof Error && ['TimeoutError', 'AbortError'].includes(e.name) ? 'AI识别超时，尚未导入文章。可减少资料后重试。' : message);
    }} finally {lock.current = false; if (alive.current) setBusy('');}
  }
  async function analyze(source: string) {
    if (!brandId) throw new Error('请先在左上角选择品牌工作区，再识别文章。');
    checkImportMaterial(source); clear(); setBusy('analyze');
    const request = new AbortController(); controller.current = request;
    const result = await requestGeoUpstream<{data: ArticleAnalysis}>(`/brands/${brandId}/sources/analyze`, {
      method: 'POST', body: JSON.stringify({text: source, existing_urls: existingUrls}), signal: request.signal,
    }, 420000);
    if (!alive.current || request.signal.aborted) return;
    if (result.data.brand_id !== brandId) throw new Error('识别结果不属于当前品牌，请重新识别。');
    const checked = reviewImportArticles(result.data.articles, existingUrls);
    setAnalysis(result.data); setRows(result.data.articles.map((r, i) => ({...r, selected: !r.duplicate && !r.invalid && !r.over_limit && !checked[i].error})));
  }
  function patch(index: number, change: Partial<Row>) {setRows(previous => previous.map((r, i) => i === index ? {...r, ...change} : r));}
  return <div data-testid="article-ai-import" className="space-y-3 rounded-lg border border-th-border bg-th-card-alt p-4">
    <h4 className="font-medium">AI批量导入文章</h4>
    <p className="text-sm text-th-text-secondary">粘贴发布清单、带标题的链接或整张表格，AI自动提取文章标题和完整URL。Excel无需固定表头，支持表格中的超链接。</p>
    <textarea aria-label="AI文章导入资料" className={`${input} min-h-32 w-full`} disabled={locked} value={text} onChange={e => {setText(e.target.value); setFilename(''); clear();}} placeholder={'例如：\n产品选型指南 https://example.com/articles/guide\n也可直接上传现有文章发布记录，无需逐行整理。'}/>
    <div className="flex flex-wrap items-center gap-2"><button type="button" className={primary} disabled={locked || !brandId || !text.trim()} onClick={() => void act(() => analyze(text))}>{busy === 'analyze' ? 'AI正在识别…' : 'AI识别文章与链接'}</button><button type="button" className={button} disabled={locked || !brandId} onClick={() => file.current?.click()}>上传文件并识别</button><input ref={file} type="file" className="hidden" aria-label="AI导入文章文件" accept=".xlsx,.xls,.csv,.txt" disabled={locked || !brandId} onChange={e => {const chosen = e.target.files?.[0]; e.target.value = ''; if (chosen) void act(async () => {setBusy('file'); const source = await readImportMaterialFile(chosen); if (!alive.current) return; setText(source); setFilename(chosen.name); await analyze(source);});}}/><span className="text-xs text-th-text-muted">Excel / CSV / TXT · 最多5MB、40000字</span></div>
    <p className="text-xs text-th-text-muted">{text.length} / 40000字{filename ? ` · ${filename}` : ''} · 当前工作区还可导入{capacity}篇</p>
    {!brandId && <p className="text-xs text-th-warning">请选择品牌工作区后使用AI识别。</p>}
    {busy && <p role="status" className="text-sm text-th-text-accent">{busy === 'file' ? '正在读取文件…' : busy === 'save' ? '正在导入当前工作区…' : 'AI正在整理文章与链接，完成后可预览确认。资料较多时可能需要几分钟。'}</p>}
    {error && <p role="alert" className="rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger">{error}</p>}
    {analysis && <div className="space-y-3 rounded-lg border border-th-border bg-th-card p-3">
      <div className="flex flex-wrap justify-between gap-2"><h4 className="font-medium">识别预览 · {rows.length}篇</h4><span className="text-xs text-th-text-muted">已选{selected.length}篇 · 已存在{analysis.existing_count}篇 · 资料内重复{analysis.repeated_in_source}篇 · 无效或超长{analysis.invalid_count}篇</span></div>
      <p className="text-xs text-th-text-muted">识别结果来自原资料，链接可修改后确认。没有标题的文章只保留链接；重复或无效项默认不勾选。</p>
      {analysis.warnings.map((w, i) => <p key={i} className="text-xs text-th-warning">{w}</p>)}
      {!rows.length ? <p className="py-3 text-sm text-th-text-muted">未识别到文章，请检查资料中是否包含完整文章链接。</p> : <>
        <div className="flex gap-2"><button type="button" className={button} disabled={locked} onClick={() => setRows(old => old.map((r, i) => ({...r, selected: !reviewed[i].error})))}>全选可导入项</button><button type="button" className={button} disabled={locked} onClick={() => setRows(old => old.map(r => ({...r, selected: false})))}>取消全选</button></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs text-th-text-muted"><tr>{['导入', '完整链接', '校验'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{reviewed.slice((page - 1) * 20, page * 20).map((r, offset) => {const i = (page - 1) * 20 + offset; return <tr key={i} className="border-t border-th-border"><td className="p-2"><input type="checkbox" aria-label={`导入第${i + 1}篇文章`} checked={rows[i].selected} disabled={locked} onChange={e => patch(i, {selected: e.target.checked})}/></td><td className="min-w-80 p-2"><textarea aria-label={`第${i + 1}篇文章链接`} className={`${input} w-full`} rows={2} value={rows[i].url} disabled={locked} onChange={e => patch(i, {url: e.target.value})}/></td><td className={`min-w-36 p-2 text-xs ${r.error ? 'text-th-warning' : 'text-th-success'}`}>{r.error || '可导入'}</td></tr>;})}</tbody></table></div>
        <div className="flex items-center justify-between text-xs text-th-text-muted"><span>第{page}/{pages}页</span><div className="flex gap-2"><button type="button" className={button} disabled={locked || page <= 1} onClick={() => setPage(p => p - 1)}>上一页</button><button type="button" className={button} disabled={locked || page >= pages} onClick={() => setPage(p => p + 1)}>下一页</button></div></div>
        {selected.length > capacity && <p role="alert" className="text-xs text-th-warning">当前工作区最多{OWNED_ARTICLE_LIMIT}篇，还可导入{capacity}篇，请调整勾选，不会自动截断。</p>}
        <button type="button" className={primary} disabled={locked || !selected.length || selected.length > capacity} onClick={() => void act(async () => {setBusy('save'); await onImport(selected.map(r => ({title: r.title, url: r.normalizedUrl!}))); if (alive.current) {clear(); setText(''); setFilename('');}})}>确认导入{selected.length}篇到当前工作区</button>
      </>}
    </div>}
    <p className="text-xs text-th-text-muted">识别只预览，确认后才保存。确认后的文章会保存到当前工作区，供引用分析和报告使用。AI使用系统已配置的判定模型，调用按模型服务商规则计费。</p>
  </div>;
}
