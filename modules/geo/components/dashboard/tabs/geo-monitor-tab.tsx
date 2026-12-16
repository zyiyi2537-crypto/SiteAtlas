"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const ROOT = "/api/geo-monitor";
const inputClass = "bd-input w-full rounded-lg px-3 py-2 text-sm disabled:opacity-60";
const buttonClass = "bd-chip rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const primaryClass = "bd-btn-primary rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const panelClass = "rounded-xl border border-th-border bg-th-card p-4 sm:p-5";

type ServiceStatus = {
  configured: boolean; monitor_ok: boolean; monitor_ready?: boolean; browser_ok?: boolean;
  monitor_readiness?: { checks?: {
    database?: boolean; database_bytes?: number; worker?: string; reports?: boolean;
    free_disk_bytes?: number; reports_free_disk_bytes?: number;
    queue?: { queued?: number; running?: number; done?: number; failed?: number };
    queue_age?: { oldest_queued_seconds?: number|null; oldest_running_seconds?: number|null; last_success_at?: string|null; last_failure_at?: string|null };
    worker_threads?: { alive?: number; expected?: number; disabled?: boolean };
  } };
  access_required: boolean; access_authenticated: boolean; detail?: unknown;
};
type ModelConfig = { base_url: string; model: string; wire_api: string; api_key_set?: boolean };
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;

function detailText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(detailText).filter(Boolean).join("；");
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    return detailText(item.message ?? item.msg ?? item.error ?? item.detail);
  }
  return "";
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "请求失败，请稍后重试。";
}

function isAbort(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

// Every request belongs to its component and is cancelled when that component leaves.
function useMonitorApi() {
  const controllers = useRef(new Set<AbortController>());
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    const active = controllers.current;
    return () => {
      alive.current = false;
      active.forEach((controller) => controller.abort());
      active.clear();
    };
  }, []);
  const api = useCallback<Api>(async (path, options = {}) => {
    const controller = new AbortController();
    controllers.current.add(controller);
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 180_000);
    try {
      const response = await fetch(`${ROOT}${path}`, {
        ...options,
        cache: "no-store",
        headers: { "Content-Type": "application/json", ...options.headers },
        signal: controller.signal,
      });
      const text = await response.text();
      if (!alive.current) throw new DOMException("组件已离开", "AbortError");
      let data: unknown = {};
      if (text) {
        try { data = JSON.parse(text); }
        catch { throw new Error(`服务返回格式异常（HTTP ${response.status}），请检查监测服务。`); }
      }
      if (!response.ok) {
        const body = data as Record<string, unknown>;
        const detail = detailText(body?.error) || detailText(body?.detail);
        throw new Error(`请求失败（HTTP ${response.status}）${detail ? `：${detail}` : "，请检查服务后重试。"}`);
      }
      return data as never;
    } catch (error) {
      if (timedOut && alive.current) throw new Error("请求超时，请稍后重试。");
      if (controller.signal.aborted) throw new DOMException("组件请求已取消", "AbortError");
      if (isAbort(error) || error instanceof Error && error.message.startsWith("请求") || error instanceof Error && error.message.startsWith("服务")) throw error;
      throw new Error("连接监测服务失败，请检查网络与服务状态。");
    } finally {
      window.clearTimeout(timeout);
      controllers.current.delete(controller);
    }
  }, []);
  return { api, alive };
}

export function GeoMonitorSettings({ demoMode = false }: { demoMode?: boolean } = {}) {
  const { api, alive } = useMonitorApi();
  const [service, setService] = useState<ServiceStatus | null>(null);
  const [serviceBusy, setServiceBusy] = useState(false);
  const [serviceError, setServiceError] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [accessBusy, setAccessBusy] = useState(false);
  const [accessError, setAccessError] = useState("");
  const [model, setModel] = useState<ModelConfig>({ base_url: "", model: "", wire_api: "chat", api_key_set: false });
  const [apiKey, setApiKey] = useState("");
  const [modelBusy, setModelBusy] = useState<"load" | "save" | "test" | null>(null);
  const [modelError, setModelError] = useState("");
  const [modelNotice, setModelNotice] = useState("");
  const authenticated = !demoMode && !!service?.configured && (!service.access_required || service.access_authenticated);

  const refreshService = useCallback(async () => {
    if (demoMode) return;
    setServiceBusy(true); setServiceError("");
    try { setService(await api<ServiceStatus>("/status")); }
    catch (err) { if (!isAbort(err) && alive.current) setServiceError(errorText(err)); }
    finally { if (alive.current) setServiceBusy(false); }
  }, [api, alive, demoMode]);

  const refreshModel = useCallback(async () => {
    if (!authenticated) return;
    setModelBusy("load"); setModelError("");
    try {
      const result = await api<ModelConfig>("/model");
      setModel({ base_url: result.base_url || "", model: result.model || "", wire_api: result.wire_api === "responses" ? "responses" : "chat", api_key_set: !!result.api_key_set });
    } catch (err) { if (!isAbort(err) && alive.current) setModelError(errorText(err)); }
    finally { if (alive.current) setModelBusy(null); }
  }, [api, alive, authenticated]);

  useEffect(() => { void refreshService(); }, [refreshService]);
  useEffect(() => { void refreshModel(); }, [refreshModel]);

  async function loginAccess() {
    if (!accessToken.trim()) { setAccessError("请输入管理密码。"); return; }
    setAccessBusy(true); setAccessError("");
    try {
      const result = await api<{ ok?: boolean }>("/access", { method: "POST", credentials: "same-origin", body: JSON.stringify({ token: accessToken }) });
      if (result.ok !== true) throw new Error("访问登录未完成，请重试。");
      setAccessToken("");
      await refreshService();
    } catch (err) { if (!isAbort(err) && alive.current) setAccessError(errorText(err)); }
    finally { if (alive.current) { setAccessToken(""); setAccessBusy(false); } }
  }

  async function modelAction(action: "save" | "test") {
    if (!authenticated) return;
    if (action === "save" && (!model.base_url.trim() || !model.model.trim() || !model.wire_api.trim())) { setModelError("请填写模型地址、模型名称和接口协议。"); return; }
    try {
      const url = new URL(action === "save" ? model.base_url : "https://localhost");
      if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    } catch { setModelError("模型地址请填写有效的 HTTP 或 HTTPS URL。"); return; }
    setModelBusy(action); setModelError(""); setModelNotice("");
    try {
      const body = { base_url: model.base_url.trim(), model: model.model.trim(), wire_api: model.wire_api.trim(), ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}) };
      const result = await api<Partial<ModelConfig> & { ok?: boolean; success?: boolean; detail?: unknown; error?: unknown; message?: string }>(action === "save" ? "/model" : "/model/test", { method: action === "save" ? "PUT" : "POST", body: JSON.stringify(action === "save" ? body : {}) });
      if (result.ok === false || result.success === false || result.error) throw new Error(`模型${action === "save" ? "保存" : "测试"}失败：${detailText(result.error) || detailText(result.detail) || "请检查模型配置。"}`);
      if (action === "save") {
        setModel((current) => ({ ...current, base_url: result.base_url ?? body.base_url, model: result.model ?? body.model, wire_api: result.wire_api ?? body.wire_api, api_key_set: result.api_key_set ?? (current.api_key_set || !!body.api_key) }));
        setApiKey("");
      }
      setModelNotice(action === "save" ? "模型配置已保存。" : `模型连接测试成功。${detailText(result.detail) || result.message || ""}`);
    } catch (err) { if (!isAbort(err) && alive.current) setModelError(errorText(err)); }
    finally { if (alive.current) setModelBusy(null); }
  }

  return (
    <div className="space-y-5 text-th-text">
      <div><h2 className="text-lg font-semibold">服务与判定模型</h2><p className="mt-1 text-sm text-th-text-secondary">所有品牌工作区共用以下服务与判定模型配置。</p></div>
      {demoMode && <p className="rounded-lg border border-th-border bg-th-card-alt p-3 text-sm text-th-text-muted">演示模式仅展示设置说明，服务配置在正式部署中使用。</p>}
      <section className={panelClass}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">服务状态</h3><button type="button" className={buttonClass} disabled={demoMode || serviceBusy} onClick={() => void refreshService()}>{serviceBusy ? "检查中…" : "检查服务"}</button></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[{ label: "服务配置", ok: service?.configured }, { label: "监测服务进程", ok: service?.monitor_ok }, { label: "监测任务就绪", ok: service?.monitor_ready }, { label: "浏览器服务", ok: service?.browser_ok }].map(({ label, ok }) => <div key={label} className="rounded-lg border border-th-border bg-th-card-alt p-3 text-sm"><span className="text-th-text-secondary">{label}</span><span className={`ml-3 ${ok === undefined ? "text-th-text-muted" : ok ? "text-th-success" : "text-th-warning"}`}>{ok === undefined ? serviceBusy ? "检查中" : "待检查" : ok ? "就绪" : "未就绪"}</span></div>)}</div>
        {service?.monitor_readiness?.checks && <div className="mt-3 rounded-lg border border-th-border bg-th-card-alt p-3 text-xs text-th-text-secondary">
          {(() => { const checks = service.monitor_readiness!.checks!; const queue = checks.queue || {}; const age = checks.queue_age || {}; const threads = checks.worker_threads || {};
            const duration = (seconds?:number|null) => seconds == null ? '—' : seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds/60)} 分 ${seconds%60} 秒`;
            const timestamp = (value?:string|null) => value ? new Date(value).toLocaleString('zh-CN',{hour12:false}) : '—';
            const gib = (bytes?:number) => typeof bytes === 'number' ? `${(bytes/1024**3).toFixed(1)} GB` : '—';
            return <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>数据库：{checks.database ? "可读" : "异常"}</span><span>后台任务：{checks.worker === "running" ? "运行中" : "未运行"}</span><span>报告目录：{checks.reports ? "可用" : "异常"}</span>
            <span>worker：{threads.alive ?? 0}/{threads.expected ?? 0}</span><span>数据库大小：{gib(checks.database_bytes)}</span>
            <span>数据盘可用：{gib(checks.free_disk_bytes)}</span><span>报告盘可用：{gib(checks.reports_free_disk_bytes)}</span>
            <span>任务队列：待处理 {queue.queued ?? 0} · 执行中 {queue.running ?? 0} · 已完成 {queue.done ?? 0} · 失败 {queue.failed ?? 0}</span>
            <span>最老任务：排队 {duration(age.oldest_queued_seconds)} · 运行 {duration(age.oldest_running_seconds)}</span>
            <span>最近成功：{timestamp(age.last_success_at)} · 最近失败：{timestamp(age.last_failure_at)}</span>
          </div>; })()}
        </div>}
        {service?.access_required && !service.access_authenticated && <form className="mt-4 space-y-2" onSubmit={(event) => { event.preventDefault(); void loginAccess(); }}>
          <label className="block text-sm text-th-text-secondary">管理密码<input className={`${inputClass} mt-1`} type="password" name="geo-monitor-access-token" autoComplete="off" value={accessToken} disabled={accessBusy} onChange={(event) => setAccessToken(event.target.value)} /></label>
          <button className={primaryClass} type="submit" disabled={accessBusy}>{accessBusy ? "登录中…" : "登录监测服务"}</button>
          <p className="text-xs text-th-text-muted">输入部署时设置的管理密码，管理验证后可修改系统配置，浏览器会记住管理访问状态。</p>
          {accessError && <p role="alert" className="text-sm text-th-danger">{accessError}</p>}
        </form>}
        {detailText(service?.detail) && <p className="mt-3 break-words text-sm text-th-text-secondary">{detailText(service?.detail)}</p>}
        {serviceError && <p role="alert" className="mt-3 text-sm text-th-danger">{serviceError}</p>}
      </section>
      {authenticated && <>
      <section className={panelClass}>
        <h3 className="mb-2 font-semibold">判定模型配置</h3><p className="mb-4 text-xs text-th-text-muted">模型配置由监测服务保存。密钥留空时保留服务端现有密钥，浏览器草稿不保存密钥。请先保存修改，再测试已保存配置。</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm text-th-text-secondary"><span>API 地址</span><input type="url" className={inputClass} placeholder="https://api.example.com/v1" value={model.base_url} disabled={!!modelBusy} onChange={(event) => setModel({ ...model, base_url: event.target.value })} /></label>
          <label className="space-y-1 text-sm text-th-text-secondary"><span>模型名称</span><input className={inputClass} placeholder="模型 ID" value={model.model} disabled={!!modelBusy} onChange={(event) => setModel({ ...model, model: event.target.value })} /></label>
          <label className="space-y-1 text-sm text-th-text-secondary"><span>接口协议（wire_api）</span><select className={inputClass} value={model.wire_api} disabled={!!modelBusy} onChange={(event) => setModel({ ...model, wire_api: event.target.value })}><option value="chat">chat</option><option value="responses">responses</option></select></label>
          <label className="space-y-1 text-sm text-th-text-secondary"><span>API 密钥 · {model.api_key_set ? "服务端已设置" : "尚未设置"}</span><input className={inputClass} type="password" autoComplete="new-password" placeholder={model.api_key_set ? "留空保留现有密钥" : "输入 API 密钥"} value={apiKey} disabled={!!modelBusy} onChange={(event) => setApiKey(event.target.value)} /></label>
        </div>
        <div className="mt-4 flex flex-wrap gap-2"><button type="button" className={primaryClass} disabled={!!modelBusy} onClick={() => void modelAction("save")}>{modelBusy === "save" ? "保存中…" : modelBusy === "load" ? "读取配置中…" : "保存模型配置"}</button><button type="button" className={buttonClass} disabled={!!modelBusy} onClick={() => void modelAction("test")}>{modelBusy === "test" ? "测试中…" : "测试已保存模型"}</button><button type="button" className={buttonClass} disabled={!apiKey || !!modelBusy} onClick={() => setApiKey("")}>清除输入密钥</button></div>
        {modelNotice && <p role="status" className="mt-3 text-sm text-th-success">{modelNotice}</p>}{modelError && <p role="alert" className="mt-3 text-sm text-th-danger">{modelError}</p>}
      </section>
      </>}
    </div>
  );
}
