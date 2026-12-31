"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Info,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  Sparkles,
  Undo2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { errMsg, post, presetByValue, STYLE_PRESETS } from "@/lib/console";

type SandboxSection = {
  id: string;
  kind: string;
  label: string;
  title: string;
  body: string;
  cta: string;
  assetRef: string;
};

type SandboxView = {
  projectId: string;
  kind: "demo";
  templateVersion: string;
  notice: string;
  stylePreset: string;
  colors: {
    primary: string;
    surface: string;
    text: string;
  };
  sections: SandboxSection[];
  ai: {
    used: number;
    limit: number;
    remaining: number;
    lastAt: string | null;
    intervalSeconds: number;
  };
  tasks: {
    editedTitle: boolean;
    changedStyle: boolean;
    aiRewritten: boolean;
    doneCount: number;
    allDone: boolean;
  };
  canUndo: boolean;
  resetCount: number;
  createdAt: string;
  updatedAt: string;
};

type SandboxDraft = Pick<SandboxSection, "title" | "body" | "cta">;

type SandboxResponse = {
  exists: boolean;
  sandbox: SandboxView | null;
};

type SandboxMutationResponse = {
  sandbox: SandboxView;
};

function toDrafts(sections: SandboxSection[]): Record<string, SandboxDraft> {
  return Object.fromEntries(
    sections.map((section) => [
      section.id,
      {
        title: section.title,
        body: section.body,
        cta: section.cta,
      },
    ]),
  );
}

function LoadingMark({ className }: { className?: string }) {
  return <LoaderCircle aria-hidden="true" className={`size-4 animate-spin ${className ?? ""}`} />;
}

export function SandboxPanel({
  onUseStyle,
}: {
  onUseStyle: (stylePreset: string) => void;
}) {
  const [sandbox, setSandbox] = useState<SandboxView | null>(null);
  const [exists, setExists] = useState<boolean | null>(null);
  const [drafts, setDrafts] = useState<Record<string, SandboxDraft>>({});
  const [instructions, setInstructions] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [entering, setEntering] = useState(false);
  const [savingSectionId, setSavingSectionId] = useState<string | null>(null);
  const [rewritingSectionId, setRewritingSectionId] = useState<string | null>(null);
  const [savingStyle, setSavingStyle] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [refreshKey, setRefreshKey] = useState(() => Date.now());
  const [highlightSectionId, setHighlightSectionId] = useState<string | null>(null);
  const previewCardRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadSandbox = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const result = await api<SandboxResponse>("/api/sandbox");
      setExists(result.exists);
      setSandbox(result.sandbox);
      setDrafts(result.sandbox ? toDrafts(result.sandbox.sections) : {});
    } catch (cause: unknown) {
      setError(errMsg(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSandbox();
  }, [loadSandbox]);

  useEffect(
    () => () => {
      if (successTimer.current !== null) {
        clearTimeout(successTimer.current);
      }
    },
    [],
  );

  const showSuccess = (message: string) => {
    if (successTimer.current !== null) {
      clearTimeout(successTimer.current);
    }
    setSuccess(message);
    successTimer.current = setTimeout(() => setSuccess(null), 2600);
  };

  // After a change, bring the preview to the user (on mobile it sits
  // above the editors; on desktop it is sticky) and flash the section.
  const revealPreview = (sectionId: string | null) => {
    setHighlightSectionId(sectionId);
    setRefreshKey((current) => current + 1);
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      requestAnimationFrame(() => {
        previewCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  const adoptSandbox = (nextSandbox: SandboxView) => {
    setSandbox(nextSandbox);
    setExists(true);
    setDrafts(toDrafts(nextSandbox.sections));
  };

  const handleEnter = async () => {
    setEntering(true);
    setError(null);

    try {
      const result = await post<{ sandbox: SandboxView; created: boolean }>("/api/sandbox/enter", {});
      adoptSandbox(result.sandbox);
      setRefreshKey(Date.now());
      showSuccess("已进入你的岚峰沙盒");
    } catch (cause: unknown) {
      setError(errMsg(cause));
    } finally {
      setEntering(false);
    }
  };

  const updateDraft = (
    section: SandboxSection,
    key: keyof SandboxDraft,
    value: string,
  ) => {
    // Live-sync the unsaved draft into the preview iframe so typing
    // is visible on the front page before saving.
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: "sandbox-draft",
        sectionId: section.id,
        title: key === "title" ? value : drafts[section.id]?.title ?? section.title,
        body: key === "body" ? value : drafts[section.id]?.body ?? section.body,
        cta: key === "cta" ? value : drafts[section.id]?.cta ?? section.cta,
      },
      window.location.origin,
    );
    setDrafts((current) => {
      const base = current[section.id] ?? {
        title: section.title,
        body: section.body,
        cta: section.cta,
      };

      return {
        ...current,
        [section.id]: {
          ...base,
          [key]: value,
        },
      };
    });
  };

  const isDirty = (section: SandboxSection, draft: SandboxDraft) =>
    draft.title !== section.title ||
    draft.body !== section.body ||
    draft.cta !== section.cta;

  const saveSection = async (section: SandboxSection) => {
    const draft = drafts[section.id] ?? {
      title: section.title,
      body: section.body,
      cta: section.cta,
    };

    if (!isDirty(section, draft)) {
      return;
    }

    const payload: Partial<SandboxDraft> = {};
    if (draft.title !== section.title) payload.title = draft.title;
    if (draft.body !== section.body) payload.body = draft.body;
    if (draft.cta !== section.cta) payload.cta = draft.cta;

    setSavingSectionId(section.id);
    setError(null);

    try {
      const result = await api<SandboxMutationResponse>(
        `/api/sandbox/sections/${encodeURIComponent(section.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify(payload),
        },
      );
      adoptSandbox(result.sandbox);
      revealPreview(section.id);
      showSuccess("已保存，前台预览已更新");
    } catch (cause: unknown) {
      setError(errMsg(cause));
    } finally {
      setSavingSectionId(null);
    }
  };

  const rewriteSection = async (section: SandboxSection) => {
    const instruction = (instructions[section.id] ?? "").trim();
    if (!instruction || !sandbox || sandbox.ai.remaining <= 0 || rewritingSectionId) {
      return;
    }

    setRewritingSectionId(section.id);
    setError(null);

    try {
      const result = await post<{
        sandbox: SandboxView;
        rewritten: {
          sectionId: string;
          title: string;
          body: string;
        };
      }>("/api/sandbox/ai-rewrite", {
        sectionId: section.id,
        instruction,
      });
      adoptSandbox(result.sandbox);
      revealPreview(section.id);
      setInstructions((current) => ({ ...current, [section.id]: "" }));
      showSuccess("AI 已改写，前台预览已更新");
    } catch (cause: unknown) {
      setError(errMsg(cause));
    } finally {
      setRewritingSectionId(null);
    }
  };

  const chooseStyle = async (stylePreset: string) => {
    if (!sandbox || savingStyle || stylePreset === sandbox.stylePreset) {
      return;
    }

    setSavingStyle(true);
    setError(null);

    try {
      const result = await post<SandboxMutationResponse>("/api/sandbox/style", {
        stylePreset,
      });
      adoptSandbox(result.sandbox);
      revealPreview("hero");
      showSuccess("风格已更新，前台预览已换装");
    } catch (cause: unknown) {
      setError(errMsg(cause));
    } finally {
      setSavingStyle(false);
    }
  };

  const undoLastChange = async () => {
    if (!sandbox?.canUndo || undoing) {
      return;
    }

    setUndoing(true);
    setError(null);

    try {
      const result = await post<SandboxMutationResponse>("/api/sandbox/undo", {});
      adoptSandbox(result.sandbox);
      setRefreshKey((current) => current + 1);
      showSuccess("已撤销最近一次 AI 修改");
    } catch (cause: unknown) {
      setError(errMsg(cause));
    } finally {
      setUndoing(false);
    }
  };

  const resetSandbox = async () => {
    if (resetting) {
      return;
    }

    setResetting(true);
    setError(null);

    try {
      const result = await post<SandboxMutationResponse>("/api/sandbox/reset", {
        confirm: true,
      });
      adoptSandbox(result.sandbox);
      setRefreshKey((current) => current + 1);
      setConfirmReset(false);
      showSuccess("沙盒已重置");
    } catch (cause: unknown) {
      setError(errMsg(cause));
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6">
      {error ? (
        <div
          className="flex items-start gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-foreground"
          role="alert"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p>{error}</p>
        </div>
      ) : null}

      {success ? (
        <div
          className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          role="status"
        >
          {success}
        </div>
      ) : null}

      {loading ? (
        <Card className="rounded-3xl border-border bg-white">
          <CardContent className="flex min-h-52 items-center justify-center gap-3 text-sm text-muted-foreground">
            <LoadingMark />
            正在加载你的岚峰沙盒…
          </CardContent>
        </Card>
      ) : null}

      {!loading && !sandbox && exists === false ? (
        <Card className="overflow-hidden rounded-3xl border-border bg-white">
          <CardHeader className="space-y-4 p-6 sm:p-8">
            <Badge className="w-fit" variant="secondary">
              <LockKeyhole aria-hidden="true" className="mr-1.5 size-3.5" />
              虚构示例 · 私有沙盒
            </Badge>
            <div className="space-y-2">
              <CardTitle className="text-2xl tracking-tight sm:text-3xl">
                体验岚峰示例
              </CardTitle>
              <CardDescription className="max-w-2xl text-sm leading-6">
                这是一个虚构外贸示例的私有练习沙盒。你可以编辑内容、尝试风格并体验 AI
                改写，所有改动只属于你的账户。
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-6 px-6 pb-6 sm:px-8 sm:pb-8">
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm leading-6 text-amber-950">
              <AlertTriangle aria-hidden="true" className="mt-1 size-4 shrink-0" />
              <p>
                此处内容为虚构演示。沙盒改动不会公开上线，也不会接收询盘；示例文案不会迁移到你的正式网站。
              </p>
            </div>
            <Button onClick={() => void handleEnter()} disabled={entering} size="lg">
              {entering ? <LoadingMark className="mr-2" /> : null}
              进入我的岚峰沙盒
              {!entering ? <ArrowRight aria-hidden="true" className="ml-2 size-4" /> : null}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {!loading && !sandbox && exists === true ? (
        <Card className="rounded-3xl border-border bg-white">
          <CardContent className="flex flex-col items-start gap-4 p-6 sm:p-8">
            <p className="text-sm text-muted-foreground">沙盒数据暂时不可用，请重试。</p>
            <Button variant="outline" onClick={() => void loadSandbox()}>
              <RefreshCw aria-hidden="true" className="mr-2 size-4" />
              重新加载
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {!loading && sandbox ? (
        <>
          <header className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                我的岚峰沙盒
              </h1>
              <Badge variant="secondary">虚构示例 · 私有沙盒</Badge>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm leading-6 text-amber-950">
              <Info aria-hidden="true" className="mt-1 size-4 shrink-0" />
              <p>{sandbox.notice}</p>
            </div>
          </header>

          <Card className="rounded-3xl border-border bg-white">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0 p-5 sm:p-6">
              <div className="space-y-1">
                <CardTitle className="text-lg">体验任务</CardTitle>
                <CardDescription>试着完成这些操作，熟悉网站内容管理。</CardDescription>
              </div>
              <Badge variant="outline">
                {sandbox.tasks.doneCount}/3 已完成
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4 px-5 pb-5 sm:px-6 sm:pb-6">
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  { label: "改一句标题", done: sandbox.tasks.editedTitle, target: "sandbox-editor-hero" },
                  { label: "换一个风格", done: sandbox.tasks.changedStyle, target: "sandbox-style-picker" },
                  { label: "让 AI 改写一段", done: sandbox.tasks.aiRewritten, target: "sandbox-editor-hero" },
                ].map((task) => (
                  <button
                    type="button"
                    onClick={() =>
                      document
                        .getElementById(task.target)
                        ?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }
                    key={task.label}
                    className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm ${
                      task.done
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-border bg-white text-muted-foreground"
                    }`}
                  >
                    <span
                      className={`flex size-5 shrink-0 items-center justify-center rounded-full ${
                        task.done
                          ? "bg-emerald-600 text-white"
                          : "border border-border bg-white"
                      }`}
                    >
                      {task.done ? <Check aria-hidden="true" className="size-3.5" /> : null}
                    </span>
                    <span className={task.done ? "line-through" : ""}>{task.label}</span>
                  </button>
                ))}
              </div>
              {sandbox.tasks.allDone ? (
                <div className="rounded-2xl bg-muted/40 px-4 py-4">
                  <p className="text-sm font-medium text-foreground">
                    这就是你以后运营自己站的方式
                  </p>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    准备好后，上传你的品牌资料、产品信息和图片，创建属于你的正式网站。
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.95fr)]">
            <div className="space-y-6">
              {sandbox.sections.map((section) => {
                const draft = drafts[section.id] ?? {
                  title: section.title,
                  body: section.body,
                  cta: section.cta,
                };
                const dirty = isDirty(section, draft);
                const sectionSaving = savingSectionId === section.id;
                const sectionRewriting = rewritingSectionId === section.id;
                const titleId = `sandbox-${section.id}-title`;
                const bodyId = `sandbox-${section.id}-body`;
                const ctaId = `sandbox-${section.id}-cta`;
                const instructionId = `sandbox-${section.id}-instruction`;

                return (
                  <Card
                    className="scroll-mt-24 rounded-3xl border-border bg-white"
                    id={`sandbox-editor-${section.id}`}
                    key={section.id}
                  >
                    <CardHeader className="space-y-1 p-5 pb-3 sm:p-6 sm:pb-3">
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        {section.label}
                      </p>
                      <CardTitle className="text-lg">编辑区块</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-5 px-5 pb-5 sm:px-6 sm:pb-6">
                      <div className="space-y-2">
                        <label
                          className="text-sm font-medium text-foreground"
                          htmlFor={titleId}
                        >
                          标题
                        </label>
                        <Input
                          id={titleId}
                          value={draft.title}
                          onChange={(event) =>
                            updateDraft(section, "title", event.currentTarget.value)
                          }
                        />
                      </div>

                      <div className="space-y-2">
                        <label
                          className="text-sm font-medium text-foreground"
                          htmlFor={bodyId}
                        >
                          正文
                        </label>
                        <Textarea
                          id={bodyId}
                          className="min-h-32 resize-y"
                          value={draft.body}
                          onChange={(event) =>
                            updateDraft(section, "body", event.currentTarget.value)
                          }
                        />
                      </div>

                      <div className="space-y-2">
                        <label
                          className="text-sm font-medium text-foreground"
                          htmlFor={ctaId}
                        >
                          按钮文案
                        </label>
                        <Input
                          id={ctaId}
                          value={draft.cta}
                          onChange={(event) =>
                            updateDraft(section, "cta", event.currentTarget.value)
                          }
                        />
                      </div>

                      <p className="text-xs leading-5 text-muted-foreground">
                        素材引用：{section.assetRef || "无"} · 共享只读素材引用 · 虚拟产品仅供浏览
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                        <p className="text-xs text-muted-foreground">
                          {dirty ? "有未保存的修改" : "内容已保存"}
                        </p>
                        <Button
                          size="sm"
                          disabled={!dirty || sectionSaving}
                          onClick={() => void saveSection(section)}
                        >
                          {sectionSaving ? <LoadingMark className="mr-2" /> : null}
                          保存本区块
                        </Button>
                      </div>

                      <div className="space-y-3 rounded-2xl border border-border bg-muted/20 p-4">
                        <div className="flex items-center gap-2">
                          <Sparkles
                            aria-hidden="true"
                            className="size-4 text-muted-foreground"
                          />
                          <p className="text-sm font-medium text-foreground">AI 改写</p>
                        </div>
                        <div className="space-y-2">
                          <label className="sr-only" htmlFor={instructionId}>
                            AI 改写要求
                          </label>
                          <Input
                            id={instructionId}
                            placeholder="例如：语气更简洁，突出交期稳定"
                            value={instructions[section.id] ?? ""}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setInstructions((current) => ({
                                ...current,
                                [section.id]: value,
                              }));
                            }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="text-xs text-muted-foreground">
                            剩余 {sandbox.ai.remaining}/{sandbox.ai.limit} 次
                          </p>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={
                              !instructions[section.id]?.trim() ||
                              sandbox.ai.remaining <= 0 ||
                              rewritingSectionId !== null
                            }
                            onClick={() => void rewriteSection(section)}
                          >
                            {sectionRewriting ? (
                              <LoadingMark className="mr-2" />
                            ) : (
                              <Sparkles aria-hidden="true" className="mr-2 size-4" />
                            )}
                            AI 改写本区块
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}

              <Card className="scroll-mt-24 rounded-3xl border-border bg-white" id="sandbox-style-picker">
                <CardHeader className="p-5 pb-3 sm:p-6 sm:pb-3">
                  <CardTitle className="text-lg">挑选网站风格</CardTitle>
                  <CardDescription>点击风格后会立即更新私有预览。</CardDescription>
                </CardHeader>
                <CardContent className="px-5 pb-5 sm:px-6 sm:pb-6">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {STYLE_PRESETS.map((preset) => {
                      const selected = preset.value === sandbox.stylePreset;

                      return (
                        <button
                          key={preset.value}
                          type="button"
                          aria-pressed={selected}
                          disabled={savingStyle}
                          onClick={() => void chooseStyle(preset.value)}
                          className={`group rounded-2xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60 ${
                            selected
                              ? "border-foreground ring-2 ring-foreground/15"
                              : "border-border hover:border-foreground/30"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="mb-3 flex h-9 overflow-hidden rounded-xl border border-black/5"
                          >
                            <span
                              className="w-1/3"
                              style={{ backgroundColor: preset.colors.primary }}
                            />
                            <span
                              className="w-1/3"
                              style={{ backgroundColor: preset.colors.surface }}
                            />
                            <span
                              className="w-1/3"
                              style={{ backgroundColor: preset.colors.text }}
                            />
                          </span>
                          <span className="block text-sm font-medium text-foreground">
                            {preset.title}
                          </span>
                          {selected ? (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              当前风格
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  {savingStyle ? (
                    <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                      <LoadingMark />
                      正在更新风格…
                    </p>
                  ) : null}
                </CardContent>
              </Card>

              <Card className="rounded-3xl border-border bg-white">
                <CardHeader className="p-5 pb-3 sm:p-6 sm:pb-3">
                  <CardTitle className="text-lg">AI 使用情况</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 px-5 pb-5 text-sm sm:px-6 sm:pb-6">
                  <p className="text-foreground">
                    剩余次数：{sandbox.ai.remaining}/{sandbox.ai.limit}
                  </p>
                  <p className="text-muted-foreground">
                    AI 改写每次间隔 {sandbox.ai.intervalSeconds} 秒，请稍后再试。
                  </p>
                </CardContent>
              </Card>
            </div>

            <div className="order-first space-y-6 xl:order-none xl:sticky xl:top-6" ref={previewCardRef}>
              <Card className="overflow-hidden rounded-3xl border-border bg-white">
                <CardHeader className="flex flex-row items-center justify-between gap-3 p-5 sm:p-6">
                  <div className="space-y-1">
                    <CardTitle className="text-lg">私有预览</CardTitle>
                    <CardDescription>前台实时预览 · 仅你登录后可见</CardDescription>
                  </div>
                  <Button
                    aria-label="刷新私有预览"
                    size="sm"
                    variant="outline"
                    onClick={() => setRefreshKey((current) => current + 1)}
                  >
                    <RefreshCw aria-hidden="true" className="size-4" />
                  </Button>
                </CardHeader>
                <CardContent className="px-4 pb-4 sm:px-5 sm:pb-5">
                  <iframe
                    key={refreshKey}
                    ref={iframeRef}
                    title="岚峰沙盒私有预览"
                    src={`/api/sandbox/preview?v=${refreshKey}${highlightSectionId ? `&highlight=${encodeURIComponent(highlightSectionId)}` : ""}`}
                    className="h-[560px] w-full rounded-2xl border border-border bg-white xl:h-[720px]"
                  />
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    这就是访客看到的前台样子。编辑时打字会实时同步到这里，保存、换风格、AI 改写后会自动定位并高亮变化的区块。
                  </p>
                </CardContent>
              </Card>

              <Card className="rounded-3xl border-border bg-white">
                <CardContent className="space-y-5 p-5 sm:p-6">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={!sandbox.canUndo || undoing}
                      onClick={() => void undoLastChange()}
                    >
                      {undoing ? (
                        <LoadingMark className="mr-2" />
                      ) : (
                        <Undo2 aria-hidden="true" className="mr-2 size-4" />
                      )}
                      撤销最近一次 AI 修改
                    </Button>
                    {!confirmReset ? (
                      <Button
                        variant="outline"
                        disabled={resetting}
                        onClick={() => setConfirmReset(true)}
                      >
                        一键重置
                      </Button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          className="bg-red-600 text-white hover:bg-red-700"
                          disabled={resetting}
                          onClick={() => void resetSandbox()}
                        >
                          {resetting ? <LoadingMark className="mr-2" /> : null}
                          确认重置？AI 次数不恢复
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={resetting}
                          onClick={() => setConfirmReset(false)}
                        >
                          取消
                        </Button>
                      </div>
                    )}
                  </div>

                  <Button
                    className="w-full"
                    size="lg"
                    onClick={() => onUseStyle(sandbox.stylePreset)}
                  >
                    用这套风格创建我的网站
                    <ArrowRight aria-hidden="true" className="ml-2 size-4" />
                  </Button>

                  <p className="text-xs leading-5 text-muted-foreground">
                    沙盒不可发布、不可绑域名、不收询盘、不可上传图片。岚峰虚构文案不会迁移到正式站，只带风格偏好。
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
