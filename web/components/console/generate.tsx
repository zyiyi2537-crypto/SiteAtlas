"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { Project } from "@/lib/console";
import { BorderBeam } from "border-beam";
import { ThinkingOrb } from "thinking-orbs";
import {
  parseRecovery,
  parseRepetition,
  RecoveryGuidance,
  RepetitionWarnings,
} from "@/components/console/recovery";

const JOB_LABEL: Record<string, string> = {
  queued: "排队中",
  evidence: "整理资料证据",
  planning: "规划结构",
  components: "选择组件",
  generating: "生成页面",
  review: "交付评审",
  qa: "质量门禁",
  ready: "生成完成",
  failed: "生成失败",
  error: "生成失败",
  cancelled: "已取消",
};

const JOB_PROGRESS: Record<string, number> = {
  queued: 5,
  evidence: 15,
  planning: 30,
  components: 45,
  generating: 65,
  review: 80,
  qa: 90,
  ready: 100,
  failed: 100,
  error: 100,
  cancelled: 100,
};

const PREVIEW_PAGES = {
  home: "首页",
  about: "关于我们",
  products: "产品中心",
  "factory-quality": "工厂与品质",
  contact: "联系我们",
} as const;

const ACTIVE_JOB_STATES = new Set([
  "queued",
  "evidence",
  "planning",
  "components",
  "generating",
  "review",
  "qa",
]);

const SUCCESS_JOB_STATES = new Set(["ready"]);
const FAILED_JOB_STATES = new Set(["failed", "error", "cancelled"]);
const DESKTOP_PREVIEW_WIDTH = 1280;
const DESKTOP_PREVIEW_HEIGHT = 720;
const MOBILE_PREVIEW_WIDTH = 375;
const MOBILE_PREVIEW_HEIGHT = 667;

const PIPELINE_STAGES = [
  "evidence",
  "planning",
  "components",
  "generating",
  "review",
  "qa",
] as const;

const ORB_STATES: Record<
  string,
  | "working"
  | "searching"
  | "solving"
  | "listening"
  | "connecting"
  | "weaving"
  | "composing"
  | "breathing"
  | "shaping"
> = {
  queued: "connecting",
  evidence: "searching",
  planning: "solving",
  components: "shaping",
  generating: "composing",
  review: "working",
  qa: "solving",
};

type PreviewPage = keyof typeof PREVIEW_PAGES;

type GenerationJob = {
  id?: unknown;
  state?: unknown;
  log?: unknown;
  error?: unknown;
  failure?: unknown;
  report?: unknown;
  guidance?: unknown;
  repetition?: unknown;
  recovery?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function valueText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();

  const message = valueText(asRecord(error).message).trim();
  return message || fallback;
}

function projectPath(id: string, suffix = ""): string {
  return `/api/projects/${encodeURIComponent(id)}${suffix}`;
}

function readJobResponse(response: unknown): GenerationJob | null {
  const record = asRecord(response);

  if (!Object.prototype.hasOwnProperty.call(record, "job")) {
    throw new Error("查询接口未返回任务");
  }

  if (record.job === null) return null;
  if (!isRecord(record.job)) throw new Error("查询接口未返回任务");

  return record.job as GenerationJob;
}

function jobIsActive(job: GenerationJob | null): boolean {
  if (!job) return false;

  const state = valueText(job.state);
  return !SUCCESS_JOB_STATES.has(state) && !FAILED_JOB_STATES.has(state);
}

function projectFromResponse(response: unknown): Project {
  const outer = asRecord(response);
  const candidate = isRecord(outer.project) ? outer.project : outer;

  if (!Object.prototype.hasOwnProperty.call(candidate, "id")) {
    throw new Error("刷新项目失败，请重试");
  }

  return candidate as Project;
}

function gateText(value: unknown): string {
  const state = valueText(asRecord(value).state);

  if (state === "passed") return "已通过";
  if (state === "not_configured") return "未配置，未执行";
  if (state === "failed") return "未通过";
  return state ? `状态：${state}` : "暂无数据";
}

function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/%$/, "").trim());
    if (Number.isFinite(parsed)) return parsed;
  }

  return null;
}

function materialSummary(project: Project): {
  percentage: number | null;
  pendingCount: number | null;
  suggestProductImage: boolean;
} {
  const completeness = asRecord(asRecord(project).completeness);
  const percentageValue = numericValue(completeness.percent);
  const percentage =
    percentageValue === null
      ? null
      : Math.max(0, Math.min(100, percentageValue));

  const gaps = Array.isArray(completeness.gaps)
    ? completeness.gaps.filter(isRecord)
    : null;

  const pendingCount = gaps === null ? null : gaps.length;
  const suggestProductImage =
    gaps?.some((gap) => valueText(gap.label).includes("产品图片")) ?? false;

  return { percentage, pendingCount, suggestProductImage };
}

function JobDetails({
  job,
  compact = false,
  projectId,
  language,
}: {
  job: GenerationJob;
  compact?: boolean;
  projectId: string;
  language: string;
}) {
  const status = valueText(job.state) || "pending";
  const configuredProgress = JOB_PROGRESS[status];
  const progress = Number.isFinite(configuredProgress)
    ? Math.min(100, Math.max(0, configuredProgress))
    : SUCCESS_JOB_STATES.has(status)
      ? 100
      : 0;

  const logs = Array.isArray(job.log) ? job.log.filter(isRecord) : [];
  const report = asRecord(job.report);
  const checks = Array.isArray(report.checks)
    ? report.checks.filter(isRecord)
    : [];
  const delivery = isRecord(report.delivery) ? report.delivery : null;
  const failure = asRecord(job.failure);
  // Structured guidance wins over generic labels: blocked on failure,
  // pending gaps on success. Old jobs without it fall back below.
  const recovery =
    parseRecovery(job.guidance, language) ??
    parseRecovery(asRecord(job.recovery).guidance, language) ??
    parseRecovery(delivery?.recovery, language);
  const repetition =
    parseRepetition(job.repetition) ?? parseRepetition(delivery?.repetition);
  const hasBlockedGuidance = recovery?.status === "blocked";

  const deliveryStages = Array.isArray(delivery?.stages)
    ? delivery.stages
        .map((item) =>
          typeof item === "string" ? item : valueText(asRecord(item).stage),
        )
        .filter(Boolean)
    : [];
  const reportedStages = new Set(deliveryStages);
  const currentStage = PIPELINE_STAGES.indexOf(
    status as (typeof PIPELINE_STAGES)[number],
  );

  const components = Array.isArray(delivery?.componentsUsed)
    ? delivery.componentsUsed.map(valueText).filter(Boolean)
    : [];
  const reviewState = valueText(asRecord(delivery?.review).state);
  const modelCopyState = valueText(asRecord(delivery?.modelCopy).state);
  const errorValue = job.error;
  const jobError =
    typeof errorValue === "string"
      ? errorValue
      : valueText(asRecord(errorValue).message) ||
        (errorValue ? "生成失败" : "");

  const checkStatusText = (statusValue: unknown) => {
    const checkStatus = valueText(statusValue);
    if (checkStatus === "pass" || checkStatus === "passed") return "通过";
    if (checkStatus === "fail" || checkStatus === "failed") return "未通过";
    if (checkStatus === "not_configured") return "未配置，未执行";
    return checkStatus || "待检查";
  };

  const passedChecks = checks.filter((check) => {
    const checkStatus = valueText(check.status);
    return checkStatus === "pass" || checkStatus === "passed";
  }).length;
  const failedChecks = checks.filter((check) => {
    const checkStatus = valueText(check.status);
    return checkStatus === "fail" || checkStatus === "failed";
  }).length;
  const unconfiguredChecks = checks.filter(
    (check) => valueText(check.status) === "not_configured",
  ).length;
  const pendingChecks =
    checks.length - passedChecks - failedChecks - unconfiguredChecks;

  const gateConclusion =
    checks.length > 0
      ? [
          passedChecks > 0 ? `${passedChecks} 项通过` : "",
          failedChecks > 0 ? `${failedChecks} 项未通过` : "",
          unconfiguredChecks > 0
            ? `${unconfiguredChecks} 项未配置、未执行`
            : "",
          pendingChecks > 0 ? `${pendingChecks} 项待检查` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : delivery
        ? `交付评审：${gateText(delivery.review)} · 模型文案：${gateText(
            delivery.modelCopy,
          )}`
        : "暂无门禁结论";

  const summary = (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {jobIsActive(job) ? (
            <ThinkingOrb
              state={ORB_STATES[status] ?? "working"}
              size={64}
              theme="light"
              aria-label={`当前阶段：${JOB_LABEL[status] || status}`}
            />
          ) : null}
          <strong
            role="status"
            className="min-w-0 break-words text-base font-semibold text-foreground"
          >
            {JOB_LABEL[status] || status}
          </strong>
        </div>
        <span className="shrink-0 text-sm font-medium text-muted-foreground">
          {progress}%
        </span>
      </div>

      <progress
        className="h-2 w-full overflow-hidden rounded-full accent-primary"
        max={100}
        value={progress}
        aria-label="生成进度"
      >
        {progress}%
      </progress>

      <div
        className="min-w-0 rounded-xl border border-border bg-white px-4 py-3"
        aria-label="质量门禁结论"
      >
        <p className="text-sm font-medium text-foreground">质量门禁</p>
        <p className="mt-1 break-words text-sm text-muted-foreground">
          {gateConclusion}
        </p>
      </div>
    </>
  );

  // Failure guidance / pending gaps / repetition warnings stay visible
  // (never folded into compact details, especially on mobile).
  const guidanceBlock = (
    <>
      <RecoveryGuidance projectId={projectId} recovery={recovery} jobFailed={FAILED_JOB_STATES.has(status)} />
      <RepetitionWarnings repetition={repetition} />
    </>
  );

  const detailContent = (
    <>
      {jobError && !hasBlockedGuidance ? (
        <p className="break-words text-sm text-destructive" role="alert">
          {jobError}
        </p>
      ) : null}

      {jobError && hasBlockedGuidance ? (
        <details className="min-w-0">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            错误详情
          </summary>
          <p className="mt-1 break-words text-xs text-muted-foreground">{jobError}</p>
        </details>
      ) : null}

      {valueText(failure.next) && !hasBlockedGuidance && failedChecks === 0 ? (
        <p className="break-words text-sm text-muted-foreground">
          下一步：{valueText(failure.next)}
        </p>
      ) : null}

      <ol className="flex min-w-0 flex-wrap gap-2" aria-label="生成流水线">
        {PIPELINE_STAGES.map((stage, index) => {
          const done =
            status === "ready" ||
            reportedStages.has(stage) ||
            currentStage > index;
          const active = status === stage;

          return (
            <li
              key={stage}
              className={`flex min-w-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs sm:text-sm ${
                active
                  ? "border-primary/30 bg-primary/10 text-primary"
                  : done
                    ? "border-border bg-[#f5f5f7] text-foreground"
                    : "border-border bg-background text-muted-foreground"
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs ${
                  done
                    ? "border border-border bg-[#f5f5f7] text-[#6e6e73]"
                    : active
                      ? "border-2 border-primary"
                      : "border border-border"
                }`}
                aria-hidden="true"
              >
                {done ? "✓" : null}
              </span>
              <span className="min-w-0 break-words">
                {JOB_LABEL[stage] || stage}
              </span>
            </li>
          );
        })}
      </ol>

      {delivery ? (
        <details className="min-w-0 border-t border-border pt-4">
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            交付报告与组件列表
          </summary>
          <div className="mt-3 min-w-0 space-y-4">
            <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-sm text-muted-foreground">资料证据</dt>
                <dd className="break-words text-sm text-foreground">
                  {valueText(delivery.evidenceCount ?? 0)} 条
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-sm text-muted-foreground">所用组件</dt>
                <dd className="break-words text-sm text-foreground">
                  {components.length} 个
                  {valueText(delivery.libraryVersion)
                    ? `（组件库 ${valueText(delivery.libraryVersion)}）`
                    : ""}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-sm text-muted-foreground">交付评审</dt>
                <dd className="break-words text-sm text-foreground">
                  {gateText(delivery.review)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-sm text-muted-foreground">模型文案</dt>
                <dd className="break-words text-sm text-foreground">
                  {gateText(delivery.modelCopy)}
                </dd>
              </div>
            </dl>

            {components.length > 0 ? (
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">组件列表</p>
                <p className="mt-1 break-words text-sm text-muted-foreground">
                  {components.join("、")}
                </p>
              </div>
            ) : null}

            {reviewState !== "passed" || modelCopyState !== "passed" ? (
              <p className="break-words text-sm text-muted-foreground">
                评审或模型文案未实际通过时可以预览确认，但发布会被拦截，不会冒充通过。
              </p>
            ) : null}
          </div>
        </details>
      ) : null}

      {checks.length > 0 ? (
        <details className="min-w-0 border-t border-border pt-4">
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            逐项检查（{checks.length}）
          </summary>
          <ul className="mt-3 min-w-0 space-y-3">
            {checks.map((check, index) => {
              const checkStatus = valueText(check.status);
              const specialVisualReview =
                valueText(check.key) === "visual_review" &&
                checkStatus === "not_configured";
              const detail = specialVisualReview
                ? "视觉评审服务未开通，本次未执行，不视为通过；不影响您预览确认，但发布会被拦截。"
                : valueText(check.detail);

              return (
                <li
                  key={`${valueText(check.key)}-${index}`}
                  className="min-w-0 rounded-xl border border-border bg-white p-3"
                >
                  <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <strong className="min-w-0 break-words text-sm text-foreground">
                      {valueText(check.label)}
                    </strong>
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {checkStatusText(check.status)}
                    </span>
                  </div>
                  {detail ? (
                    <p className="mt-1 break-words text-sm text-muted-foreground">
                      {detail}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}

      <details className="min-w-0 border-t border-border pt-4">
        <summary className="cursor-pointer text-sm font-medium text-foreground">
          生成日志（{logs.length}）
        </summary>
        {logs.length > 0 ? (
          <ol className="mt-3 min-w-0 space-y-2">
            {logs.map((item, index) => (
              <li
                key={`${valueText(item.at)}-${index}`}
                className="flex min-w-0 flex-col gap-1 text-sm sm:flex-row sm:gap-3"
              >
                <time className="shrink-0 text-muted-foreground">
                  {valueText(item.at)}
                </time>
                <span className="min-w-0 break-words text-foreground">
                  {valueText(item.message)}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">等待任务日志…</p>
        )}
      </details>
    </>
  );

  return (
    <section className="min-w-0 space-y-5 rounded-2xl border border-border bg-background/60 p-4 sm:p-5">
      {compact ? (
        <>
          <div className="hidden min-w-0 space-y-5 sm:block">{summary}</div>
          <p className="text-sm font-medium text-foreground sm:hidden">
            生成摘要：{JOB_LABEL[status] || status} · {progress}%
          </p>
        </>
      ) : (
        <>{summary}</>
      )}
      {guidanceBlock}
      {compact ? (
        <details className="min-w-0 border-t border-border pt-4">
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            展开生成详情
          </summary>
          <div className="mt-4 min-w-0 space-y-5">
            <div className="min-w-0 space-y-5 sm:hidden">{summary}</div>
            {detailContent}
          </div>
        </details>
      ) : (
        detailContent
      )}
    </section>
  );
}

export function GenerateTab({
  project,
  onProjectChange,
}: {
  project: Project;
  onProjectChange: (project: Project) => void;
}) {
  const projectId = valueText(project.id);
  const projectVersionRef = useRef(0);
  const currentProjectIdRef = useRef(projectId);
  const onProjectChangeRef = useRef(onProjectChange);
  const rejectCommentRef = useRef<HTMLTextAreaElement>(null);
  const desktopPreviewContainerRef = useRef<HTMLDivElement>(null);
  const mobilePreviewContainerRef = useRef<HTMLDivElement>(null);

  currentProjectIdRef.current = projectId;
  onProjectChangeRef.current = onProjectChange;

  const [job, setJob] = useState<GenerationJob | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [generateBusy, setGenerateBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [notice, setNotice] = useState("");
  const [previewPage, setPreviewPage] = useState<PreviewPage>("home");
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">(
    "mobile",
  );
  const [previewScale, setPreviewScale] = useState(375 / DESKTOP_PREVIEW_WIDTH);
  const [mobilePreviewScale, setMobilePreviewScale] = useState(1);
  const [rejectComment, setRejectComment] = useState("");

  const review = asRecord(project.review);
  const reviewState = valueText(review.state);
  const reviewComment = valueText(review.comment);
  const projectStatus = valueText(project.status);
  const hasPreview = Boolean(project.generatedAt);
  const activeJob = jobIsActive(job);
  const generationBusy = generateBusy || activeJob;
  const isConfirmed =
    reviewState === "confirmed" || projectStatus === "confirmed";
  const isReadyForReview =
    projectStatus === "ready" &&
    (reviewState === "" || reviewState === "pending");
  const summary = materialSummary(project);
  const previewUrl = `/console/preview/${encodeURIComponent(projectId)}/${previewPage}`;

  useEffect(() => {
    setRejectComment(reviewComment);
  }, [projectId, reviewComment]);

  useEffect(() => {
    const version = ++projectVersionRef.current;
    let cancelled = false;

    const isCurrent = () =>
      !cancelled &&
      projectVersionRef.current === version &&
      currentProjectIdRef.current === projectId;

    setJob(null);
    setInitialLoading(true);
    setGenerateBusy(false);
    setReviewBusy(false);
    setRequestError("");
    setNotice("");
    setPreviewPage("home");
    setPreviewDevice("mobile");

    const loadJob = async () => {
      try {
        const response = await api<unknown>(projectPath(projectId, "/generate"), {
          method: "GET",
        });
        if (!isCurrent()) return;

        const nextJob = readJobResponse(response);
        setJob(nextJob);
        setRequestError("");

        if (nextJob && !jobIsActive(nextJob)) {
          try {
            const projectResponse = await api<unknown>(projectPath(projectId), {
              method: "GET",
            });
            if (!isCurrent()) return;
            onProjectChangeRef.current(projectFromResponse(projectResponse));
          } catch (error) {
            if (isCurrent()) {
              setRequestError(errorMessage(error, "刷新项目失败，请重试"));
            }
          }
        }
      } catch (error) {
        if (isCurrent()) {
          setRequestError(errorMessage(error, "查询生成进度失败，请重试"));
        }
      } finally {
        if (isCurrent()) setInitialLoading(false);
      }
    };

    void loadJob();

    return () => {
      cancelled = true;
      if (projectVersionRef.current === version) {
        projectVersionRef.current += 1;
      }
    };
  }, [projectId]);

  useEffect(() => {
    if (!activeJob) return;

    const version = projectVersionRef.current;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const isCurrent = () =>
      !stopped &&
      projectVersionRef.current === version &&
      currentProjectIdRef.current === projectId;

    const schedule = () => {
      timer = setTimeout(() => {
        void poll();
      }, 800);
    };

    const poll = async () => {
      if (!isCurrent()) return;

      let nextJob: GenerationJob | null;

      try {
        const response = await api<unknown>(projectPath(projectId, "/generate"), {
          method: "GET",
        });
        if (!isCurrent()) return;

        nextJob = readJobResponse(response);
        if (!nextJob) throw new Error("查询接口未返回任务");
      } catch (error) {
        if (!isCurrent()) return;
        setRequestError(errorMessage(error, "查询生成进度失败，请重试"));
        schedule();
        return;
      }

      if (!isCurrent()) return;
      setRequestError("");

      if (jobIsActive(nextJob)) {
        setJob(nextJob);
        schedule();
        return;
      }

      setGenerateBusy(true);
      try {
        const projectResponse = await api<unknown>(projectPath(projectId), {
          method: "GET",
        });
        if (!isCurrent()) return;
        onProjectChangeRef.current(projectFromResponse(projectResponse));
      } catch (error) {
        if (isCurrent()) {
          setRequestError(errorMessage(error, "刷新项目失败，请重试"));
        }
      } finally {
        if (isCurrent()) {
          setJob(nextJob);
          setGenerateBusy(false);
        }
      }
    };

    schedule();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeJob, projectId]);

  useEffect(() => {
    if (previewDevice !== "desktop" || !hasPreview) return;

    const container = desktopPreviewContainerRef.current;
    if (!container) return;

    const updateScale = () => {
      const width = container.clientWidth;
      if (width > 0) {
        setPreviewScale(width / DESKTOP_PREVIEW_WIDTH);
      }
    };

    updateScale();

    const observer = new ResizeObserver(updateScale);
    observer.observe(container);

    return () => observer.disconnect();
  }, [hasPreview, previewDevice]);

  useEffect(() => {
    if (previewDevice !== "mobile" || !hasPreview) return;

    const container = mobilePreviewContainerRef.current;
    if (!container) return;

    const updateScale = () => {
      const width = container.clientWidth;
      if (width > 0) {
        setMobilePreviewScale(
          Math.min(1, width / MOBILE_PREVIEW_WIDTH),
        );
      }
    };

    updateScale();

    const observer = new ResizeObserver(updateScale);
    observer.observe(container);

    return () => observer.disconnect();
  }, [hasPreview, previewDevice]);

  const refreshProject = async (id: string, version: number) => {
    const response = await api<unknown>(projectPath(id), { method: "GET" });

    if (
      projectVersionRef.current !== version ||
      currentProjectIdRef.current !== id
    ) {
      return;
    }

    onProjectChangeRef.current(projectFromResponse(response));
  };

  const startGenerate = async () => {
    if (generateBusy || activeJob || reviewBusy || initialLoading) return;

    const id = projectId;
    const version = projectVersionRef.current;

    setGenerateBusy(true);
    setRequestError("");
    setNotice("");

    try {
      const response = await api<unknown>(projectPath(id, "/generate"), {
        method: "POST",
        body: JSON.stringify({}),
      });

      if (
        projectVersionRef.current !== version ||
        currentProjectIdRef.current !== id
      ) {
        return;
      }

      const nextJob = readJobResponse(response);
      if (!nextJob) throw new Error("生成接口未返回任务");

      if (jobIsActive(nextJob)) {
        await refreshProject(id, version).catch(() => undefined);
        if (
          projectVersionRef.current === version &&
          currentProjectIdRef.current === id
        ) {
          setJob(nextJob);
        }
        return;
      }

      setJob(nextJob);
      try {
        await refreshProject(id, version);
      } catch (error) {
        if (
          projectVersionRef.current === version &&
          currentProjectIdRef.current === id
        ) {
          setRequestError(errorMessage(error, "刷新项目失败，请重试"));
        }
      }
    } catch (error) {
      if (
        projectVersionRef.current === version &&
        currentProjectIdRef.current === id
      ) {
        setRequestError(errorMessage(error, "启动生成失败"));
      }
    } finally {
      if (
        projectVersionRef.current === version &&
        currentProjectIdRef.current === id
      ) {
        setGenerateBusy(false);
      }
    }
  };

  const submitReview = async (action: "confirm" | "reject") => {
    if (generationBusy || reviewBusy || initialLoading) return;

    if (action === "confirm" && project.materialsChangedSinceGeneration) {
      setNotice("");
      setRequestError("材料已在生成后变更，请重新生成并预览后再确认。");
      return;
    }

    const comment = rejectComment.trim();
    if (action === "reject" && !comment) {
      setNotice("");
      setRequestError("请填写退回原因");
      rejectCommentRef.current?.focus();
      return;
    }

    const id = projectId;
    const version = projectVersionRef.current;

    setReviewBusy(true);
    setRequestError("");
    setNotice("");

    try {
      await api<unknown>(projectPath(id, `/${action}`), {
        method: "POST",
        body: JSON.stringify(action === "reject" ? { comment } : {}),
      });

      if (
        projectVersionRef.current !== version ||
        currentProjectIdRef.current !== id
      ) {
        return;
      }

      await refreshProject(id, version);

      if (
        projectVersionRef.current !== version ||
        currentProjectIdRef.current !== id
      ) {
        return;
      }

      setNotice(action === "confirm" ? "已确认网站" : "已退回修改");
    } catch (error) {
      if (
        projectVersionRef.current === version &&
        currentProjectIdRef.current === id
      ) {
        setRequestError(errorMessage(error, "提交审核失败"));
      }
    } finally {
      if (
        projectVersionRef.current === version &&
        currentProjectIdRef.current === id
      ) {
        setReviewBusy(false);
      }
    }
  };

  const statusText = generationBusy
    ? "正在生成网站，请稍候。"
    : isConfirmed
      ? "网站已确认。"
      : reviewState === "rejected"
        ? "网站已退回，请完善资料后重新生成。"
        : hasPreview
          ? "网站已生成，请预览各页面并提交审核。"
          : "完善项目资料后，即可生成网站预览。";

  const generateLabel = generationBusy
    ? "生成中…"
    : job && FAILED_JOB_STATES.has(valueText(job.state))
      ? "重新生成（重试）"
      : hasPreview
        ? "重新生成"
        : "开始生成";

  const generateDisabled = generationBusy || reviewBusy || initialLoading;
  const reviewDisabled = generationBusy || reviewBusy || initialLoading;
  const confirmDisabled =
    reviewDisabled || Boolean(project.materialsChangedSinceGeneration);
  const compactJobDetails =
    Boolean(hasPreview) &&
    Boolean(job) &&
    (isConfirmed || SUCCESS_JOB_STATES.has(valueText(job?.state)));

  const generationCard = (
    <section className="min-w-0 space-y-5 rounded-3xl border border-border bg-white p-6 sm:p-8">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            生成网站
          </h2>
          <p className="break-words text-sm leading-6 text-muted-foreground">
            根据当前项目资料生成五个页面，完成后可切换设备预览。
          </p>
        </div>

        <Button
          type="button"
          variant={hasPreview ? "outline" : "default"}
          onClick={startGenerate}
          disabled={generateDisabled}
        >
          {generateLabel}
        </Button>
      </div>

      {!isConfirmed ? (
        <p className="break-words text-sm text-muted-foreground" role="status">
          {statusText}
        </p>
      ) : null}

      {reviewComment ? (
        <p className="break-words text-sm text-muted-foreground">
          审核意见：{reviewComment}
        </p>
      ) : null}

      {project.materialsChangedSinceGeneration ? (
        <p className="break-words rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          材料已在生成后变更，请重新生成并预览后再确认。
        </p>
      ) : null}

      {job ? (
        <JobDetails
          job={job}
          compact={compactJobDetails}
          projectId={projectId}
          language={valueText(project.language)}
        />
      ) : null}
    </section>
  );

  return (
    <div className="min-w-0 space-y-2 sm:space-y-6">
      <section className="min-w-0 rounded-2xl border border-border bg-white px-3 py-1 sm:px-4 sm:py-3">
        <p className="min-w-0 break-words text-xs leading-4 text-muted-foreground sm:text-sm sm:leading-5">
          <strong className="font-semibold text-foreground">资料完整度</strong>{" "}
          {summary.percentage === null
            ? "完整度未计算"
            : `${summary.percentage}%`}
          {" · "}
          {summary.pendingCount === null
            ? "待补数量未计算"
            : `待补 ${summary.pendingCount} 项`}
          {summary.suggestProductImage ? (
            <span className="hidden sm:inline">
              {" · "}产品图片缺失，建议补充。
            </span>
          ) : null}
          {" "}
          <a
            href={`/console?project=${encodeURIComponent(projectId)}&tab=materials`}
            className="whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline"
          >
            前往材料中心
          </a>
        </p>
      </section>

      {requestError ? (
        <p
          className="break-words rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          {requestError}
        </p>
      ) : null}

      {notice ? (
        <p
          className="break-words rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground"
          role="status"
        >
          {notice}
        </p>
      ) : null}

      {hasPreview ? (
        <section className="min-w-0 space-y-3 rounded-3xl border border-border bg-white p-4 sm:space-y-6 sm:p-8">
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4 sm:gap-y-3">
            <div className="flex min-w-0 items-center justify-between gap-3 sm:block sm:space-y-2">
              <h2 className="text-xl font-semibold tracking-tight text-foreground">
                网站预览
              </h2>
              <p className="hidden break-words text-sm text-muted-foreground sm:block">
                可切换页面与设备查看生成结果。
              </p>
              <a
                href={previewUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl bg-primary px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 sm:hidden"
              >
                放大查看
              </a>
            </div>

            <div className="flex w-full min-w-0 flex-nowrap items-center gap-2 sm:w-auto sm:flex-wrap sm:items-end sm:gap-3">
              <div className="grid min-w-0 flex-1 gap-2 sm:flex-none">
                <label
                  htmlFor="preview-page"
                  className="sr-only text-sm font-medium text-foreground sm:not-sr-only"
                >
                  预览页面
                </label>
                <select
                  id="preview-page"
                  value={previewPage}
                  onChange={(event) =>
                    setPreviewPage(event.target.value as PreviewPage)
                  }
                  className="w-full min-w-0 rounded-xl border border-border bg-white px-3.5 py-2.5 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20 sm:w-auto md:text-sm"
                >
                  {Object.entries(PREVIEW_PAGES).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div
                className="flex min-w-0 shrink-0 flex-nowrap gap-1 rounded-xl border border-border bg-background p-1"
                role="group"
                aria-label="预览设备"
              >
                <button
                  type="button"
                  aria-pressed={previewDevice === "desktop"}
                  onClick={() => setPreviewDevice("desktop")}
                  className={`rounded-lg px-3 py-2 text-sm transition-colors sm:px-4 ${
                    previewDevice === "desktop"
                      ? "bg-white text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  桌面
                </button>
                <button
                  type="button"
                  aria-pressed={previewDevice === "mobile"}
                  onClick={() => setPreviewDevice("mobile")}
                  className={`rounded-lg px-3 py-2 text-sm transition-colors sm:px-4 ${
                    previewDevice === "mobile"
                      ? "bg-white text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  移动
                </button>
              </div>

              <a
                href={previewUrl}
                target="_blank"
                rel="noreferrer"
                className="hidden min-h-10 shrink-0 items-center justify-center rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 sm:inline-flex"
              >
                放大查看
              </a>
            </div>
          </div>

          {previewDevice === "mobile" ? (
            <div
              ref={mobilePreviewContainerRef}
              className="relative mx-auto w-full max-w-[375px] overflow-hidden rounded-2xl border border-border bg-white"
              style={{
                width: "min(375px, calc(100% + 48px))",
                marginInline: "max(-24px, calc((100% - 375px) / 2))",
                height: `${MOBILE_PREVIEW_HEIGHT * mobilePreviewScale}px`,
              }}
            >
              <iframe
                key={`${previewPage}-${String(project.generatedAt ?? "")}-mobile`}
                title="网站预览"
                src={previewUrl}
                className="absolute left-0 top-0 block border-0 bg-white"
                style={{
                  width: `${MOBILE_PREVIEW_WIDTH}px`,
                  height: `${MOBILE_PREVIEW_HEIGHT}px`,
                  transform: `scale(${mobilePreviewScale})`,
                  transformOrigin: "top left",
                }}
              />
            </div>
          ) : (
            <div
              ref={desktopPreviewContainerRef}
              className="relative mx-auto w-full max-w-[375px] overflow-hidden rounded-2xl border border-border bg-white"
              style={{
                width: "min(375px, calc(100% + 48px))",
                marginInline: "max(-24px, calc((100% - 375px) / 2))",
                height: `${DESKTOP_PREVIEW_HEIGHT * previewScale}px`,
              }}
            >
              <iframe
                key={`${previewPage}-${String(project.generatedAt ?? "")}-desktop`}
                title="网站预览"
                src={previewUrl}
                className="absolute left-0 top-0 block border-0 bg-white"
                style={{
                  width: `${DESKTOP_PREVIEW_WIDTH}px`,
                  height: `${DESKTOP_PREVIEW_HEIGHT}px`,
                  transform: `scale(${previewScale})`,
                  transformOrigin: "top left",
                }}
              />
            </div>
          )}

          <div className="min-w-0 space-y-4 border-t border-border pt-6">
            {isConfirmed ? (
              <p
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-[#f5f5f7] px-4 py-3 text-sm font-medium text-foreground"
                role="status"
              >
                <span aria-hidden="true">✓</span>
                网站已确认
              </p>
            ) : isReadyForReview ? (
              <>
                <Button
                  type="button"
                  onClick={() => void submitReview("confirm")}
                  disabled={confirmDisabled}
                >
                  确认网站
                </Button>

                <div className="grid min-w-0 gap-2">
                  <label
                    htmlFor="reject-comment"
                    className="text-sm font-medium text-foreground"
                  >
                    退回原因（退回时必填）
                  </label>
                  <textarea
                    ref={rejectCommentRef}
                    id="reject-comment"
                    value={rejectComment}
                    onChange={(event) => setRejectComment(event.target.value)}
                    placeholder="请说明需要修改的内容"
                    rows={4}
                    className="min-w-0 resize-y rounded-xl border border-border bg-white px-3.5 py-2.5 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20 md:text-sm"
                  />
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void submitReview("reject")}
                  disabled={reviewDisabled}
                >
                  退回修改
                </Button>
              </>
            ) : reviewState === "rejected" ? (
              <p className="break-words text-sm text-muted-foreground" role="status">
                网站已退回，请完善资料后重新生成。
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {activeJob ? (
        <BorderBeam colorVariant="ice" size="line" theme="light">
          {generationCard}
        </BorderBeam>
      ) : (
        generationCard
      )}

      {!hasPreview ? (
        <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
          <p className="break-words text-sm leading-6 text-muted-foreground">
            暂无网站预览。请补充资料，点击“开始生成”。
          </p>
        </section>
      ) : null}
    </div>
  );
}
