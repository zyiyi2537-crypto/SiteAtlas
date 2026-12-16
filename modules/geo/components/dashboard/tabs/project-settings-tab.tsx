import { useState, useSyncExternalStore } from "react";
import type { BrandConfig, TaggedPrompt } from "@/components/dashboard/types";
import {
  isCloudAvailable,
  isCloudEnabledByUser,
  setCloudEnabledByUser,
  getSyncSecret,
  setSyncSecret,
} from "@/lib/client/cloud-mode";

type ProjectSettingsTabProps = {
  brand: BrandConfig;
  prompts: TaggedPrompt[];
  busy?: boolean;
  brandLocked?: boolean;
  onBrandChange: (patch: Partial<BrandConfig>) => void;
  onAddPrompt: (value: string) => void;
  onRemovePrompt: (value: string) => void;
  onGenerateKeywords: () => Promise<string[]>;
  onGenerateQuestions: () => Promise<string[]>;
  onRunMonitoring: () => void;
  onDeleteBrand?: () => void;
  onReset?: () => void;
};

export function ProjectSettingsTab({
  brand,
  prompts,
  busy = false,
  brandLocked = false,
  onBrandChange,
  onAddPrompt,
  onRemovePrompt,
  onGenerateKeywords,
  onGenerateQuestions,
  onRunMonitoring,
  onDeleteBrand,
  onReset,
}: ProjectSettingsTabProps) {
  const [keywordDraft, setKeywordDraft] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generatingKeywords, setGeneratingKeywords] = useState(false);
  const [generationError, setGenerationError] = useState("");


  async function generateKeywords() {
    if (!brand.brandName.trim() || generatingKeywords) return;
    setGeneratingKeywords(true);
    setGenerationError("");
    try {
      const generated = await onGenerateKeywords();
      if (!generated.length) throw new Error("AI 没有返回关键词，请检查判定模型配置后重试。");
      onBrandChange({ keywords: generated.join(", ") });
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "AI 生成关键词失败，请重试。");
    } finally {
      setGeneratingKeywords(false);
    }
  }

  async function generateQuestions() {
    if (!brand.brandName.trim() || generating) return;
    setGenerating(true);
    setGenerationError("");
    try {
      const generated = await onGenerateQuestions();
      const existing = new Set(prompts.map((item) => item.text));
      generated.filter((question) => !existing.has(question)).forEach(onAddPrompt);
      if (!generated.length) setGenerationError("AI 没有返回可用问题，请补充关键词后重试。");
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "AI 生成问题失败，请重试。");
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-th-border bg-th-card p-4 sm:p-5">
        <div className="mb-1 text-base font-semibold text-th-text">品牌监测配置</div>
        <p className="mb-4 text-sm leading-relaxed text-th-text-secondary">
          此处仅管理当前品牌的项目资料；新增品牌请使用左上角“新增品牌 / 工作区”。在这里配置品牌背景、关键词和监测问题。要核验 AI 是否引用了已发布文章，请先到“自有文章”登记文章 URL；文章清单与本页配置分开维护，监测时会一起使用。
        </p>
        <div className="space-y-4">
          <Field
            disabled={brandLocked || busy}
            label={brandLocked ? "品牌 / 公司名称（当前工作区品牌）" : "品牌 / 公司名称"}
            placeholder="例如：示例公司"
            value={brand.brandName}
            onChange={(value) => onBrandChange({ brandName: value })}
          />
          <Field
            label="品牌官网（用于官网 GEO 基线与竞品对比）"
            placeholder="https://www.example.com"
            value={brand.officialWebsite}
            onChange={(value) => onBrandChange({ officialWebsite: value })}
          />
          <label className="block text-xs font-medium uppercase tracking-wider text-th-text-muted">公司 / 产品 / 行业简介<textarea className="bd-input mt-1 h-24 w-full rounded-lg p-3 text-sm normal-case tracking-normal" placeholder="描述公司提供什么产品或服务、面向哪些客户；AI 将据此提炼行业与用户关注主题。没有简介时，AI 会依已发布文章内容生成，信息不足则提醒补充。" value={brand.description} onChange={(event) => onBrandChange({ description: event.target.value })} /></label>
          <div>
            <Field
              label="关键词（用英文逗号分隔）"
              placeholder="可手动填写，或让 AI 根据公司和文章生成"
              value={brand.keywords}
              onChange={(value) => onBrandChange({ keywords: value })}
            />
            <button type="button" className="bd-chip mt-2 rounded-lg px-3 py-1.5 text-xs disabled:opacity-60" disabled={busy || generatingKeywords || !brand.brandName.trim()} onClick={() => void generateKeywords()}>
              {generatingKeywords ? "AI 正在研究关键词…" : "AI 根据公司和文章生成关键词"}
            </button>
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium uppercase tracking-wider text-th-text-muted">监测问题</label>
              <button type="button" className="bd-chip rounded-lg px-3 py-1.5 text-xs disabled:opacity-60" disabled={busy || generating || !brand.brandName.trim()} onClick={() => void generateQuestions()}>
                {generating ? "AI 正在生成…" : "AI 根据品牌和关键词生成问题"}
              </button>
            </div>
            <p className="mb-2 text-xs text-th-text-muted">AI 会根据品牌背景、关键词和已登记文章生成监测问题；也可以直接添加你想验证的问题。只输入品牌也可以生成。</p>
            {generationError && <p role="alert" className="mb-2 text-xs text-th-danger">{generationError}</p>}
            <div className="mb-2 flex gap-2">
              <input
                className="bd-input w-full rounded-lg px-3 py-2 text-sm"
                placeholder="例如：{brand} 在 AI 分析领域值得选择吗？"
                value={keywordDraft}
                disabled={busy}
                onChange={(event) => setKeywordDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && keywordDraft.trim()) {
                    onAddPrompt(keywordDraft.trim());
                    setKeywordDraft("");
                  }
                }}
              />
              <button type="button" className="bd-chip rounded-lg px-3 py-2 text-sm" disabled={busy || !keywordDraft.trim()} onClick={() => { onAddPrompt(keywordDraft.trim()); setKeywordDraft(""); }}>添加</button>
            </div>
            {prompts.length > 0 ? (
              <div className="space-y-2">
                {prompts.map((item) => (
                  <div key={item.text} className="flex items-start justify-between gap-3 rounded-lg border border-th-border bg-th-card-alt p-3 text-sm">
                    <span className="text-th-text">{item.text.replaceAll("{brand}", brand.brandName || "品牌")}</span>
                    <button type="button" className="shrink-0 text-xs text-th-danger" disabled={busy} onClick={() => onRemovePrompt(item.text)}>移除</button>
                  </div>
                ))}
              </div>
            ) : <p className="rounded-lg border border-dashed border-th-border p-4 text-center text-sm text-th-text-muted">还没有监测问题，请添加问题或点击生成。</p>}
            <button type="button" className="bd-btn-primary mt-4 w-full rounded-lg px-4 py-2.5 text-sm font-medium" disabled={busy || !brand.brandName.trim() || !brand.websites.length || !prompts.length} onClick={onRunMonitoring}>
              {busy ? "监测任务执行中…" : "开始 GEO 监测并检查文章引用"}
            </button>
            {(!brand.websites.length || !brand.brandName.trim() || !prompts.length) && <p className="mt-2 text-xs text-th-text-muted">开始前请填写品牌，在“自有文章”登记至少一个文章 URL，并添加至少一个监测问题。</p>}
          </div>
        </div>
      </section>

      <CloudSyncCard />

      {onDeleteBrand && (
        <section className="rounded-lg border border-th-danger/40 bg-th-danger-soft p-4">
          <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-th-danger">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
              <path d="M4 6h12M8 6V4h4v2m2 0-.7 10H6.7L6 6m3 3v4m2-4v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            危险操作
          </div>
          <div className="mt-3 text-sm font-semibold text-th-text">删除品牌</div>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-th-text-secondary">
            系统会先备份本地数据库和该品牌录屏，再删除上游品牌与本地业务记录。备份仅供管理员恢复本地历史，上游数据无法通过本平台恢复。删除前需输入品牌全名确认。
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={onDeleteBrand}
            className="mt-3 inline-flex items-center gap-2 rounded-md border border-th-danger/50 px-3 py-2 text-sm font-medium text-th-danger hover:bg-th-danger/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            永久删除品牌…
          </button>
        </section>
      )}

      {onReset && (
        <div className="rounded-lg border border-th-danger/30 bg-th-danger-soft p-4">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-th-danger">危险操作</div>
          <p className="mb-3 text-sm text-th-danger/70">删除所有已保存的数据，包括运行记录、提示词、设置和审计结果。此操作不可撤销。</p>
          <button onClick={onReset} className="rounded-lg border border-th-danger/40 bg-th-danger-soft px-4 py-2 text-sm font-medium text-th-danger hover:bg-th-danger/20">重置所有数据</button>
        </div>
      )}
    </div>
  );
}

function subscribeToCloudPref(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (e: StorageEvent) => { if (e.key === "sovereign-cloud-sync") callback(); };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

function CloudSyncCard() {
  const enabled = useSyncExternalStore(subscribeToCloudPref, () => isCloudEnabledByUser(), () => true);
  const available = useSyncExternalStore(() => () => {}, () => isCloudAvailable(), () => false);
  const [secret, setSecret] = useState(getSyncSecret);

  if (!available) {
    return <div className="rounded-lg border border-th-border bg-th-card p-4"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-th-text-muted">云同步</div><p className="text-sm leading-relaxed text-th-text-muted">当前部署尚未配置云存储。您的任务、问题和结果保存在本地浏览器（IndexedDB）中。如需启用云同步，请配置 <code className="rounded bg-th-card-alt px-1 py-0.5 text-xs">SUPABASE_URL</code>、<code className="rounded bg-th-card-alt px-1 py-0.5 text-xs">SUPABASE_SERVICE_ROLE_KEY</code> 和 <code className="rounded bg-th-card-alt px-1 py-0.5 text-xs">NEXT_PUBLIC_CLOUD_STORAGE_ENABLED=true</code>。</p></div>;
  }

  function toggle() { setCloudEnabledByUser(!enabled); if (typeof window !== "undefined") window.location.reload(); }
  return <div className="rounded-lg border border-th-border bg-th-card p-4"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-th-text-muted">云同步</div><p className="mb-3 text-sm leading-relaxed text-th-text-muted">{enabled ? "您的任务和结果已同步至 Supabase。" : "云同步已关闭。数据仅保存在当前浏览器。"}</p><button onClick={toggle} className="rounded-lg border border-th-border bg-th-card-alt px-4 py-2 text-sm font-medium text-th-text hover:bg-th-card">{enabled ? "关闭云同步" : "启用云同步"}</button>{enabled && <div className="mt-4 border-t border-th-border pt-3"><label className="mb-1 block text-xs font-medium uppercase tracking-wider text-th-text-muted">同步口令</label><input type="password" value={secret} onChange={(e) => { setSecret(e.target.value); setSyncSecret(e.target.value); }} placeholder="与 STATE_SYNC_SECRET 一致" autoComplete="off" className="bd-input w-full rounded-lg p-2.5 text-sm" /></div>}</div>;
}

function Field({ label, placeholder, value, onChange, disabled }: { disabled?: boolean; label: string; placeholder: string; value: string; onChange: (value: string) => void }) {
  return <label className="block text-xs font-medium uppercase tracking-wider text-th-text-muted">{label}<input className="bd-input mt-1 w-full rounded-lg px-3 py-2.5 text-sm normal-case tracking-normal" disabled={disabled} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}
