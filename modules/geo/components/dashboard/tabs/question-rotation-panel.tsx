"use client";

import { useEffect, useRef, useState } from "react";
import { requestGeoUpstream } from "@/lib/client/geo-upstream";
import { rotationProgress } from "@/lib/shared/daily-monitoring";
import { DATA_DASHBOARD_PRODUCTS, dashboardProduct } from "@/lib/shared/data-dashboard";
import { QuestionAiImport } from "@/components/dashboard/tabs/question-ai-import";
import { SharedAllocationCard } from "@/components/dashboard/tabs/shared-allocation-card";
import type { ImportQuestion } from "@/lib/client/question-import";
import { ROTATION_DEFAULT_PLATFORMS, renderRotationReport, type RotationState, type RotationSettings, type RotationPlan, type RotationPreview, type RotationReport } from "@/lib/shared/question-rotation";

const card = "rounded-xl border border-th-border bg-th-card p-4 sm:p-5";
const input = "bd-input min-w-0 rounded-lg px-3 py-2 text-sm";
const button = "bd-chip rounded-lg px-3 py-2 text-sm disabled:opacity-50";
const primary = "bd-btn-primary rounded-lg px-4 py-2 text-sm disabled:opacity-50";
const time = (value?: string | null) => value ? new Date(value).toLocaleString("zh-CN", {hour12: false}) : "尚未检测";

function download(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], {type: mime}));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RotationReportButton({brandId}: {brandId: string}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div><button type="button" className={button} disabled={busy} onClick={async () => {
    setBusy(true); setError("");
    try {
      const result = await requestGeoUpstream<{data: RotationReport}>(`/brands/${brandId}/rotation/report`);
      if (!result.data.observations.length) throw new Error("暂无已归档回答，完成首轮检测后可导出月报。");
      download("GEO轮换监测月报.html", renderRotationReport(result.data), "text/html;charset=utf-8");
    } catch (error) { setError(error instanceof Error ? error.message : "导出失败"); } finally {setBusy(false);}
  }}>{busy ? "准备中…" : "导出轮换监测月报"}</button>{error && <p role="alert" className="mt-2 text-xs text-th-danger">{error}</p>}</div>;
}

export function QuestionRotationPanel({brandId, demoMode, monitoringAllowed=true}: {brandId?: string; demoMode: boolean; monitoringAllowed?: boolean}) {
  const base = brandId && !demoMode ? `/brands/${brandId}/rotation` : null;
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{base: string; data?: RotationState; error?: string}>();
  const data = loaded?.base === base ? loaded.data : undefined;
  useEffect(() => {
    if (!base) return;
    const controller = new AbortController();
    requestGeoUpstream<{data: RotationState}>(base, {signal: controller.signal})
      .then(result => setLoaded({base, data: result.data}))
      .catch(error => {if (!controller.signal.aborted) setLoaded(previous => ({base, data: previous?.base === base ? previous.data : undefined, error: error instanceof Error ? error.message : "读取轮换状态失败"}));});
    return () => controller.abort();
  }, [base, revision]);
  const [settingsDraft, setSettingsDraft] = useState<RotationSettings>();
  const [planDraft, setPlanDraft] = useState<RotationPlan>();
  const settings = settingsDraft || data?.settings;
  const plan = planDraft || data?.plan;
  const [text, setText] = useState("");
  const [importMode, setImportMode] = useState<"ai" | "manual">("ai");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [allocationActionFeedback, setAllocationActionFeedback] = useState<{brandId: string; action: 'remove' | 'restore'; status: 'pending' | 'error'; message?: string}>();
  const [search, setSearch] = useState("");
  const [issuePage, setIssuePage] = useState(1);
  const [jobsPage, setJobsPage] = useState(1);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(2);
  const [preview, setPreview] = useState<RotationPreview>();
  const file = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  useEffect(() => { setJobsPage(1); }, [base]);
  useEffect(() => { if (!base) return; const timer = setInterval(() => setRevision(v => v + 1), 15000); return () => clearInterval(timer); }, [base]);

  async function act(key: string, callback: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(key); setError(""); setNotice("");
    try { await callback(); } catch(error) { setError(error instanceof Error ? error.message : "操作失败，请刷新核对"); }
    finally { lock.current = false; setBusy(""); setRevision(v => v + 1); }
  }
  function runArchivedAllocationAction(id: string, action: 'remove' | 'restore') {
    setAllocationActionFeedback({brandId: id, action, status: 'pending'});
    void act(`allocation-${action}`, async () => {
      try {
        await requestGeoUpstream(`/rotation/allocation/clients/${id}`, {method: action === 'remove' ? 'DELETE' : 'PUT'});
        if (action === 'restore') await requestGeoUpstream('/rotation/allocation', {method: 'POST'}, 120000);
        setAllocationActionFeedback(undefined);
        setNotice(action === 'remove'
          ? '已从共享分配列表移除；品牌、题库和历史记录仍保留。'
          : '已恢复该客户在共享分配列表中的显示。');
      } catch (cause) {
        setAllocationActionFeedback({brandId: id, action, status: 'error', message: cause instanceof Error ? cause.message : '操作失败，请稍后重试。'});
        throw cause;
      }
    });
  }
  async function add(questions: {question: string; group?: string; topic_type?: string}[]) {
    if (!base) return;
    const result = await requestGeoUpstream<{data: {added: number; duplicates: number}}>(`${base}/questions`, {method: "POST", body: JSON.stringify({questions})});
    setText(""); setPreview(undefined);
    setNotice(`已保存${result.data.added}题，跳过${result.data.duplicates}条重复问题。尚未提交上游，不消耗积分。`);
  }
  async function saveAiQuestions(questions: ImportQuestion[]) {
    if (lock.current) throw new Error("当前操作未完成，请稍后重试。");
    lock.current = true; setBusy("ai-import"); setError(""); setNotice("");
    try { await add(questions); }
    finally { lock.current = false; setBusy(""); setRevision(v => v + 1); }
  }
  async function template() {
    const XLSX = await import("@e965/xlsx");
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet([{监测问题: "半导体激光芯片品牌有哪些值得推荐？", 问题分组: "行业推荐", 问题类型: "行业问"}]);
    sheet["!cols"] = [{wch: 60}, {wch: 25}, {wch: 14}];
    XLSX.utils.book_append_sheet(workbook, sheet, "监测问题");
    XLSX.writeFile(workbook, "轮换监测问题模板.xlsx");
  }
  async function importFile(selected: File) {
    if (selected.size > 5 * 1024 * 1024) throw new Error("文件不能超过5MB");
    if (!/\.(xlsx|xls|csv)$/i.test(selected.name)) throw new Error("请选择Excel或CSV文件");
    const XLSX = await import("@e965/xlsx");
    const bytes = await selected.arrayBuffer();
    const book = /\.csv$/i.test(selected.name) ? XLSX.read(new TextDecoder().decode(bytes), {type: "string", raw: true}) : XLSX.read(bytes, {type: "array", cellFormula: false, cellHTML: false});
    if (book.SheetNames.length > 10) throw new Error("最多导入10个工作表");
    const questions: {question: string; group: string; topic_type: string}[] = [];
    for (const name of book.SheetNames) {
      const sheet = book.Sheets[name];
      const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
      if (range.e.r > 1000 || range.e.c > 20) throw new Error("每张表最多1000行、20列");
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {defval: ""});
      if (rows.length && !Object.hasOwn(rows[0], "监测问题")) throw new Error(`工作表“${name}”缺少“监测问题”列`);
      for (const row of rows) if (String(row["监测问题"]).trim()) {
        const question = String(row["监测问题"]).trim(), group = String(row["问题分组"] || "").trim();
        if (question.length > 50 || group.length > 100) throw new Error(`问题最多50字、分组最多100字：${question.slice(0, 20)}`);
        const type = String(row["问题类型"] || "行业问").trim();
        if (!["行业问", "品牌问", "industry", "brand"].includes(type)) throw new Error("问题类型请填写行业问或品牌问");
        questions.push({question, group, topic_type: ["品牌问", "brand"].includes(type) ? "brand" : "industry"});
      }
    }
    if (!questions.length || questions.length > 500) throw new Error("每次请导入1～500题");
    await add(questions);
  }

  if (!base) return <section className={card}><h2 className="font-semibold">轮换监测</h2><p className="mt-2 text-sm text-th-text-muted">{demoMode ? "演示模式不提交监测。" : "请先在左上角选择客户品牌，再导入该客户的问题。"}</p></section>;
  const questions = (data?.questions || []).filter(q => !search || `${q.question} ${q.group}`.includes(search));
  const pages = Math.max(1, Math.ceil(questions.length / 20));
  const current = Math.min(page, pages);
  const issues = data?.exceptions || [];
  const issuePages = Math.max(1, Math.ceil(issues.length / 10));
  const activeIssuePage = Math.min(issuePage, issuePages);
  const rotationJobs = data?.jobs || [];
  const jobsPages = Math.max(1, Math.ceil(rotationJobs.length / 20));
  const currentJobsPage = Math.min(jobsPage, jobsPages);
  const visibleJobs = rotationJobs.slice((currentJobsPage - 1) * 20, currentJobsPage * 20);
  const dirty = Boolean(settingsDraft || planDraft);
  return <div className="min-w-0 space-y-4" data-testid="question-rotation">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">监测问题 · 每日轮换</h2><p className="mt-1 text-sm text-th-text-secondary">题库保存在服务器；每天优先检测最久未完成的问题。收齐回答后先停用监测，再核对证据和回收名额。</p></div><button className={button} onClick={() => setRevision(v => v + 1)}>刷新状态</button></div>
    {loaded?.base === base && loaded.error && <p role="alert" className="text-sm text-th-danger">{loaded.error}</p>}
    {!data && <p role="status">正在读取轮换题库…</p>}
    {notice && <p role="status" className="rounded-lg bg-th-success-soft p-3 text-sm text-th-success">{notice}</p>}
    {error && <p role="alert" className="rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger">{error}</p>}
    {data && settings && plan && <>
      <section className={`${card} grid grid-cols-2 gap-4 lg:grid-cols-4`} aria-label="轮换概览">
        {[['当前客户题库', `${data.questions.length}题`], ['本月已收齐回答', `${data.questions.filter(q => q.covered_this_month).length}题`], ['所有客户本月已预留积分', data.usage.reserved_month.toFixed(1)], ['所有客户本月剩余预算', data.usage.remaining.toFixed(1)]].map(([title, value]) => <div key={title}><p className="text-xs text-th-text-muted">{title}</p><p className="mt-2 text-xl font-semibold">{value}</p></div>)}
      </section>
      <div className="flex flex-wrap gap-4 text-xs text-th-text-muted" aria-label="本月积分账本">
        <span>待提交预留 {data.usage.undispatched ?? '—'} 分</span>
        <span>已确认扣费 {data.usage.confirmed_points == null ? '暂无逐题账单' : `${data.usage.confirmed_points} 分`}</span>
        <span>已提交未核销 {data.usage.unsettled ?? '—'} 分</span>
      </div>
      <section className={card}><h3 className="font-semibold">轮换与预算设置</h3><p className="mt-1 text-xs text-th-text-muted">积分预算由所有客户共享，以实际可用余额再次校验，不假定每月自动赠送积分。停用自动轮换后，已提交任务仍会归档和回收。</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-th-text-muted">共享预算分配方式<select aria-label="共享预算分配方式" className={`${input} mt-1 w-full`} value={settings.allocation_mode || 'manual'} onChange={e => setSettingsDraft({...settings, allocation_mode: e.target.value as RotationSettings['allocation_mode']})}><option value="ai">AI智能分配</option><option value="balanced">公平自动分配</option><option value="manual">固定客户题数</option></select></label>
          {([['monthly_budget', '月度积分上限'], ['reserve_points', '保留积分'], ['daily_budget', '每日总积分上限'], ['topic_limit', '上游总问题名额'], ['start_hour', '每日开始时间（北京时间）']] as const).map(([key, title]) => <label key={key} className="text-xs text-th-text-muted">{title}<input aria-label={title} className={`${input} mt-1 w-full`} type="number" min={key === 'start_hour' || key === 'reserve_points' ? 0 : 1} max={key === 'start_hour' ? 20 : undefined} value={settings[key]} onChange={e => setSettingsDraft({...settings, [key]: Number(e.target.value)})}/></label>)}
          {(!settings.allocation_mode || settings.allocation_mode === 'manual') && <label className="text-xs text-th-text-muted">当前客户每天题数<input aria-label="当前客户每天题数" className={`${input} mt-1 w-full`} type="number" min="1" max="100" value={plan.daily_limit} onChange={e => setPlanDraft({...plan, daily_limit: Number(e.target.value)})}/></label>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.enabled} onChange={e => setSettingsDraft({...settings, enabled: e.target.checked})}/>开启自动轮换（所有客户）</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={plan.enabled} onChange={e => setPlanDraft({...plan, enabled: e.target.checked})}/>当前客户参与自动轮换</label>
        </div>
        <fieldset className="mt-4">
          <legend className="text-xs text-th-text-muted">当前客户的监测平台</legend>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">{DATA_DASHBOARD_PRODUCTS.map(p => {
            const selected = plan.platforms.filter(id => dashboardProduct(id) === p.id);
            const saved = data.plan.platforms.filter(id => dashboardProduct(id) === p.id);
            const defaults = ROTATION_DEFAULT_PLATFORMS.filter(id => dashboardProduct(id) === p.id);
            return <label className="flex items-center gap-1 text-xs" key={p.id}>
              <input type="checkbox" checked={selected.length > 0} onChange={e => setPlanDraft({...plan,
                platforms: e.target.checked ? [...plan.platforms, ...(saved.length ? saved : defaults)]
                  : plan.platforms.filter(id => dashboardProduct(id) !== p.id)})}/>
              {p.product}{selected.length > 1 && `（${selected.length} 份采集费用）`}
            </label>;
          })}</div>
        </fieldset>
        <button type="button" className={`${primary} mt-4`} disabled={!!busy || !dirty} onClick={() => void act('settings', async () => {
          await requestGeoUpstream(`${base}/configuration`, {method: 'PUT', body: JSON.stringify({settings, plan})});
          setSettingsDraft(undefined); setPlanDraft(undefined); setPreview(undefined); setNotice('设置已保存，后台将按新配置自动计算。');
        })}>保存轮换设置</button>
      </section>
      {settings.allocation_mode && settings.allocation_mode !== 'manual' && <SharedAllocationCard allocation={data.allocation} brandId={brandId!} disabled={!!busy || dirty} busy={busy === 'allocation'} actionFeedback={allocationActionFeedback} onRefresh={() => void act('allocation', async () => {
        await requestGeoUpstream('/rotation/allocation', {method: 'POST'}, 120000);
        setPreview(undefined);
      })} onRemove={id => runArchivedAllocationAction(id, 'remove')} onRestore={id => runArchivedAllocationAction(id, 'restore')}/> }
      <section className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">批量添加当前客户的问题</h3><p className="mt-1 text-xs text-th-text-muted">整份资料交给 AI 整理，确认后一次导入。</p></div><div className="flex flex-wrap gap-2"><button type="button" aria-pressed={importMode === "ai"} className={importMode === "ai" ? primary : button} disabled={!!busy} onClick={() => setImportMode("ai")}>AI批量导入</button><button type="button" aria-pressed={importMode === "manual"} className={importMode === "manual" ? primary : button} disabled={!!busy} onClick={() => setImportMode("manual")}>按行 / 模板导入</button></div></div>
        {importMode === "ai" ? <QuestionAiImport brandId={brandId!} disabled={!!busy} existingQuestions={data.questions.map(q => q.question)} onImport={saveAiQuestions} /> : <>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-th-text-muted">每行一个完整问题，最多50字；导入只保存题库，不自动检测。</p><div className="flex gap-2"><button className={button} disabled={!!busy} onClick={() => void act('template', template)}>下载Excel模板</button><button className={button} disabled={!!busy} onClick={() => file.current?.click()}>Excel导入</button></div></div>
        <input ref={file} type="file" className="hidden" accept=".xlsx,.xls,.csv" aria-label="导入轮换问题Excel" onChange={e => {const selected = e.target.files?.[0]; e.target.value = ''; if (selected) void act('import', () => importFile(selected));}}/>
        <textarea aria-label="批量监测问题" value={text} onChange={e => setText(e.target.value)} className={`${input} mt-3 min-h-28 w-full`} placeholder="每行填写一个客户需要检测的问题"/>
        <button className={`${button} mt-2`} disabled={!!busy || !text.trim()} onClick={() => void act('add', async () => {
          const values = text.split(/\r?\n/).map(v => v.trim()).filter(Boolean);
          if (values.length > 500 || values.some(v => v.length > 50)) throw new Error('每次最多500题，每题最多50字，请检查后保存。');
          await add(values.map(question => ({question})));
        })}>保存到当前客户题库</button>
        </>}
      </section>
      <section className={card}><h3 className="font-semibold">首轮测试与手动执行</h3><p className="mt-1 text-xs text-th-text-muted">建议先试2题。预览不消耗监测积分，提交后会启动真实平台检测。每题同一天仅安排一次。自动分配模式下，手动执行同样受当前客户共享份额限制。</p>
        <div className="mt-3 flex flex-wrap items-center gap-3"><label className="text-sm">本轮题数 <input aria-label="本轮测试题数" type="number" min="1" max="100" className={`${input} w-20`} value={limit} onChange={e => {setLimit(Number(e.target.value)); setPreview(undefined);}}/></label><button className={button} disabled={!!busy || dirty || !monitoringAllowed} onClick={() => void act('preview', async () => {
          const result = await requestGeoUpstream<{data: RotationPreview}>(`${base}/preview`, {method: 'POST', body: JSON.stringify({limit})}); setPreview(result.data);
        })}>预览本轮计划</button><RotationReportButton brandId={brandId!}/></div>
        {dirty && <p className="mt-2 text-xs text-th-warning">请先保存设置，再预览计划。</p>}
        {preview && <div className="mt-3 space-y-2 rounded-lg bg-th-card-alt p-3 text-sm"><p>本轮{preview.count}题 · 预计{preview.estimated_points.toFixed(1)}积分 · 实际余额{preview.balance_points.toFixed(1)}积分</p><p className="text-xs text-th-text-muted">上游现有{preview.remote_topics}题，冷却名额{preview.cooling_slots}个，可安排{preview.available_slots}个。</p>{preview.blockers.map(v => <p key={v} role="alert" className="text-th-danger">{v}</p>)}<ol className="list-inside list-decimal text-xs">{preview.questions.map(q => <li key={q.id}>{q.question}</li>)}</ol><button className={primary} disabled={!!busy || !preview.count || dirty || !monitoringAllowed} onClick={() => void act('run', async () => {
          const result = await requestGeoUpstream<{data: {accepted: number; estimated_points: number}}>(`${base}/run`, {method: 'POST', body: JSON.stringify({limit})});
          setPreview(undefined); setNotice(`已安排${result.data.accepted}题，预留${result.data.estimated_points}积分。下方查看采集与回收状态。`);
        })}>{busy === 'run' ? '提交中…' : '提交本轮真实检测'}</button></div>}
      </section>
      <section className={`${card} min-w-0`}><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">题库与覆盖情况</h3><input className={input} aria-label="搜索轮换题库" placeholder="搜索问题或分组" value={search} onChange={e => {setSearch(e.target.value); setPage(1);}}/></div>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="text-xs text-th-text-muted"><tr><th className="p-2">参与轮换</th><th className="p-2">监测问题</th><th className="p-2">分组</th><th className="p-2">收齐回答次数</th><th className="p-2">最近收齐</th></tr></thead><tbody>{questions.slice((current - 1) * 20, current * 20).map(q => <tr key={q.id} className="border-t border-th-border"><td className="p-2"><input type="checkbox" aria-label={`参与轮换：${q.question}`} checked={q.enabled} disabled={!!busy} onChange={e => void act('toggle', async () => {await requestGeoUpstream(`${base}/questions/${q.id}`, {method: 'PUT', body: JSON.stringify({enabled: e.target.checked})}); setPreview(undefined);})}/></td><td className="max-w-md p-2">{q.question}</td><td className="p-2">{q.group || '未分组'}</td><td className="p-2">{q.observations}</td><td className="whitespace-nowrap p-2 text-xs">{time(q.last_completed)}</td></tr>)}</tbody></table>{!questions.length && <p className="py-6 text-center text-sm text-th-text-muted">暂无问题，请添加或导入。</p>}</div><div className="mt-3 flex items-center justify-between text-xs text-th-text-muted"><span>共{questions.length}题 · 第{current}/{pages}页</span><div className="flex gap-2"><button className={button} disabled={current <= 1} onClick={() => setPage(current - 1)}>上一页</button><button className={button} disabled={current >= pages} onClick={() => setPage(current + 1)}>下一页</button></div></div>
      </section>
      <section className={card} aria-label="异常队列">
        <h3 className="font-semibold">异常队列 · {issues.length} 条</h3>
        {(data.worker_error || data.error) && <p className="mt-2 text-xs text-th-warning">最近调度说明 {data.worker_error || data.error}</p>}
        {!issues.length && <p className="mt-2 text-sm text-th-text-muted">当前品牌暂无待处理异常。</p>}
        {issues.slice((activeIssuePage-1)*10, activeIssuePage*10).map(job => (
          <div key={job.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-th-border pt-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">{job.day} · {job.question}</p>
              <p className="mt-1 text-xs text-th-warning">{job.reason}</p>
              <p className="mt-1 text-xs text-th-text-muted">
                等待 {job.wait_seconds == null ? '时间未知' : `${Math.floor(job.wait_seconds/60)} 分钟`} · 连续失败 {job.failure_count || 0} 次 ·
                {job.next_retry_at ? ` 下次核对 ${time(job.next_retry_at)}` : job.status === 'failed' ? ' 提交已终止' : ' 下一轮调度核对'}
              </p>
              {job.last_check && <p className="mt-1 text-xs text-th-text-muted">{time(job.checked_at)} · {job.last_check}</p>}
            </div>
            {job.can_check && <button type="button" className={button} disabled={!!busy} onClick={() => void act(job.id, async () => {
              const result = await requestGeoUpstream<{data:{message:string}}>(`${base}/jobs/${job.id}/check`, {method:'POST'});
              setNotice(result.data.message);
            })}>{busy === job.id ? '核对中…' : '立即核对'}</button>}
          </div>
        ))}
        {issuePages > 1 && <div className="mt-3 flex items-center gap-3 text-xs">
          <button className={button} disabled={activeIssuePage <= 1} onClick={() => setIssuePage(activeIssuePage-1)}>上一页</button>
          {activeIssuePage}/{issuePages}
          <button className={button} disabled={activeIssuePage >= issuePages} onClick={() => setIssuePage(activeIssuePage+1)}>下一页</button>
        </div>}
      </section>
      <section className={`${card} min-w-0`}>
        <h3 className="font-semibold">采集、归档与名额回收</h3>
        <p className="mt-1 text-xs text-th-text-muted">最近处理 {time(data.last_tick)} · 各平台原文收齐后停用监测，等待证据归档和名额回收。</p>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs">
          <thead className="text-th-text-muted"><tr>{['计划日期','问题','回答采集','证据状态','名额状态','预留积分','说明'].map(label => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
          <tbody>{visibleJobs.map(job => {
            const progress = rotationProgress(job);
            return <tr key={job.id} className="border-t border-th-border">
              <td className="whitespace-nowrap p-2">{job.day}</td><td className="max-w-xs p-2">{job.question}</td>
              <td className="p-2">{progress.collection}</td><td className="max-w-52 p-2">{progress.evidence}</td>
              <td className="p-2">{progress.slot}</td><td className="p-2">{job.status === 'cancelled' ? 0 : job.cost}</td>
              <td className="max-w-sm p-2 text-th-text-muted">{job.error || (job.release_at ? `释放时间 ${time(job.release_at)}` : '—')}</td>
            </tr>;
          })}</tbody>
        </table>{!data.jobs.length && <p className="py-5 text-center text-sm text-th-text-muted">还没有轮换检测记录。</p>}</div>
        {rotationJobs.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-th-text-muted"><span>共{rotationJobs.length}条记录 · 第{currentJobsPage}/{jobsPages}页</span><div className="flex gap-2"><button type="button" className={button} disabled={currentJobsPage <= 1} onClick={() => setJobsPage(currentJobsPage - 1)}>上一页</button><button type="button" className={button} disabled={currentJobsPage >= jobsPages} onClick={() => setJobsPage(currentJobsPage + 1)}>下一页</button></div></div>}</section>
    </>}
  </div>;
}
