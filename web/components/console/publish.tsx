"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Download, ExternalLink, Globe, LoaderCircle, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { errMsg, post, type Project } from "@/lib/console";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function valueText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value instanceof Date) return dateText(value);
  return fallback;
}

function numOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function dateText(value?: unknown): string {
  if (!value) return "暂无";

  let date: Date;
  if (value instanceof Date) {
    date = new Date(value.getTime());
  } else if (typeof value === "string" || typeof value === "number") {
    date = new Date(value);
  } else {
    return "时间未知";
  }

  return Number.isNaN(date.getTime())
    ? "时间未知"
    : date.toLocaleString("zh-CN", { hour12: false });
}

function cellText(value: unknown): string {
  return String(value ?? "").trim() || "—";
}

function errorText(error: unknown): string {
  const message = errMsg(error);
  return message.trim() || "请求失败，请稍后重试";
}

function safeSiteUrl(value: unknown): string {
  if (typeof value !== "string") return "";

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function countText(value: unknown): string {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? String(value)
    : "暂无数据";
}

function parseProject(value: unknown): Project | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.status !== "string"
  ) {
    return null;
  }

  return {
    ...value,
    id: value.id,
    name: value.name,
    status: value.status,
  } as Project;
}

function displayNullish(value: unknown, fallback = "—"): string {
  return value === null || value === undefined ? fallback : valueText(value, fallback);
}

function HealthDetails({ health }: { health: unknown }) {
  if (!health) {
    return <p className="text-sm text-muted-foreground">正在读取健康状态…</p>;
  }

  const record = asRecord(health);
  const status = valueText(record.status, "");
  const labels: Record<string, string> = {
    healthy: "运行正常",
    ok: "运行正常",
    degraded: "需要关注",
    unhealthy: "检查异常",
    unpublished: "尚未发布",
    unknown: "发布后开始检测",
    not_published: "发布后开始检测",
    live: "运行正常",
  };

  let variant: "success" | "warning" | "destructive" | "secondary" | "outline" = "outline";
  if (status === "healthy" || status === "ok" || status === "live") {
    variant = "success";
  } else if (status === "degraded") {
    variant = "warning";
  } else if (status === "unhealthy") {
    variant = "destructive";
  } else if (status === "unpublished" || status === "not_published") {
    variant = "secondary";
  }

  const files = record.files;
  let filesContent;

  if (Array.isArray(files)) {
    filesContent = files.length ? (
      <ul className="space-y-2">
        {files.map((file, index) => {
          if (typeof file === "string") {
            return (
              <li key={`file-${index}`} className="break-words">
                {cellText(file)}
              </li>
            );
          }

          const item = asRecord(file);
          return (
            <li
              key={`file-${index}`}
              className="grid min-w-0 grid-cols-1 gap-1 break-words sm:grid-cols-2"
            >
              <span>{cellText(item.path ?? item.name)}</span>
              <span>{cellText(item.status)}</span>
            </li>
          );
        })}
      </ul>
    ) : (
      <p className="text-sm text-muted-foreground">未返回文件检查项</p>
    );
  } else if (isRecord(files)) {
    filesContent = (
      <ul className="space-y-2">
        {Object.entries(files).map(([name, value]) => {
          let detail: unknown = value;
          if (typeof value === "boolean") {
            detail = value ? "可用" : "不可用";
          } else if (isRecord(value)) {
            detail = value.status;
          } else if (value === null) {
            detail = undefined;
          }

          return (
            <li
              key={name}
              className="grid min-w-0 grid-cols-1 gap-1 break-words sm:grid-cols-2"
            >
              <span>{name}</span>
              <span>{cellText(detail)}</span>
            </li>
          );
        })}
      </ul>
    );
  } else if (typeof files === "number") {
    filesContent = <p className="text-sm">文件数量：{countText(files)}</p>;
  } else {
    filesContent = <p className="text-sm text-muted-foreground">暂无文件检查结果</p>;
  }

  return (
    <div className="space-y-5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <Badge variant={variant}>{labels[status] || "状态未知"}</Badge>
        <span className="break-words text-sm text-muted-foreground">
          检查时间：{dateText(record.checkedAt)}
        </span>
      </div>

      <div className="grid grid-cols-3 max-sm:divide-x max-sm:divide-gray-200 max-sm:rounded-2xl max-sm:border max-sm:border-gray-200 max-sm:bg-white sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
        <div className="min-w-0 px-2.5 py-3 sm:rounded-2xl sm:border sm:border-gray-200 sm:bg-white sm:p-4">
          <span className="text-sm text-muted-foreground">资源数量</span>
          <strong className="mt-1 block break-words text-lg">{countText(record.assetsCount)}</strong>
        </div>
        <div className="min-w-0 px-2.5 py-3 sm:rounded-2xl sm:border sm:border-gray-200 sm:bg-white sm:p-4">
          <span className="text-sm text-muted-foreground">询盘数量</span>
          <strong className="mt-1 block break-words text-lg">{countText(record.leadsCount)}</strong>
        </div>
        <div className="min-w-0 px-2.5 py-3 sm:rounded-2xl sm:border sm:border-gray-200 sm:bg-white sm:p-4">
          <span className="text-sm text-muted-foreground">最近询盘</span>
          <strong className="mt-1 block break-words text-sm">{dateText(record.lastInquiryAt)}</strong>
        </div>
      </div>

      <details className="min-w-0 rounded-2xl border border-gray-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-medium">文件检查结果</summary>
        <div className="mt-3 min-w-0 break-words text-sm">{filesContent}</div>
      </details>
    </div>
  );
}

export function PublishTab({
  project,
  onProjectChange,
  onGotoGenerate,
}: {
  project: Project;
  onProjectChange: (p: Project) => void;
  onGotoGenerate: () => void;
}) {
  const [health, setHealth] = useState<unknown>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState("");

  const [publicationConfirmAction, setPublicationConfirmAction] = useState<
    "publish" | "unpublish" | "rollback" | null
  >(null);
  const [publicationBusy, setPublicationBusy] = useState(false);
  const [publicationError, setPublicationError] = useState("");
  const [publicationNotice, setPublicationNotice] = useState("");

  const [domainValue, setDomainValue] = useState<unknown>(project.domain ?? null);
  const [domainInput, setDomainInput] = useState("");
  const [domainBusy, setDomainBusy] = useState<"bind" | "verify" | "unbind" | null>(null);
  const [domainUnbindConfirm, setDomainUnbindConfirm] = useState(false);
  const [domainError, setDomainError] = useState("");
  const [domainNotice, setDomainNotice] = useState("");
  const [domainNoticeWarning, setDomainNoticeWarning] = useState(false);

  const [slugInput, setSlugInput] = useState("");
  const [slugBusy, setSlugBusy] = useState(false);
  const [slugError, setSlugError] = useState("");
  const [slugNotice, setSlugNotice] = useState("");

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteSkipExport, setDeleteSkipExport] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteNotice, setDeleteNotice] = useState("");

  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");

  const [reportMonth, setReportMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [report, setReport] = useState<unknown>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");

  const [renewal, setRenewal] = useState<unknown>(project.renewal ?? null);
  const [renewalMonths, setRenewalMonths] = useState("12");
  const [renewalBusy, setRenewalBusy] = useState(false);
  const [renewalError, setRenewalError] = useState("");
  const [renewalNotice, setRenewalNotice] = useState("");

  const panelVersionRef = useRef(0);
  const projectIdRef = useRef(project.id);
  const currentProjectRef = useRef(project);
  const onProjectChangeRef = useRef(onProjectChange);

  projectIdRef.current = project.id;
  currentProjectRef.current = project;
  onProjectChangeRef.current = onProjectChange;

  const isCurrent = useCallback((version: number, projectId: string) => {
    return version === panelVersionRef.current && projectId === projectIdRef.current;
  }, []);

  const loadHealth = useCallback(
    async (projectId: string, version: number) => {
      if (!isCurrent(version, projectId)) return;

      setHealthLoading(true);
      setHealthError("");

      try {
        const result = await api<unknown>(
          `/api/projects/${encodeURIComponent(projectId)}/health`,
        );
        if (isCurrent(version, projectId)) setHealth(result);
      } catch (error) {
        if (isCurrent(version, projectId)) {
          setHealthError(`健康检查失败：${errorText(error)}`);
        }
      } finally {
        if (isCurrent(version, projectId)) setHealthLoading(false);
      }
    },
    [isCurrent],
  );

  useEffect(() => {
    const projectId = project.id;
    const version = ++panelVersionRef.current;

    setHealth(null);
    setHealthLoading(true);
    setHealthError("");

    setPublicationConfirmAction(null);
    setPublicationBusy(false);
    setPublicationError("");
    setPublicationNotice("");

    setDomainInput("");
    setDomainBusy(null);
    setDomainUnbindConfirm(false);
    setDomainError("");
    setDomainNotice("");
    setDomainNoticeWarning(false);

    setSlugInput("");
    setSlugBusy(false);
    setSlugError("");
    setSlugNotice("");

    setExportBusy(false);
    setExportError("");
    setExportNotice("");

    setReportMonth(new Date().toISOString().slice(0, 7));
    setReport(null);
    setReportLoading(false);
    setReportError("");

    setRenewalMonths("12");
    setRenewalBusy(false);
    setRenewalError("");
    setRenewalNotice("");

    void loadHealth(projectId, version);

    return () => {
      if (panelVersionRef.current === version) {
        panelVersionRef.current += 1;
      }
    };
  }, [project.id, loadHealth]);

  useEffect(() => {
    setDomainValue(project.domain || null);
    setRenewal(project.renewal || null);
  }, [project.id, project.domain, project.renewal]);

  function notifyProjectChange(nextProject: Project) {
    currentProjectRef.current = nextProject;
    onProjectChangeRef.current(nextProject);
  }

  function patchProject(patch: Partial<Project>) {
    const nextProject: Project = {
      ...currentProjectRef.current,
      ...patch,
    };
    notifyProjectChange(nextProject);
  }

  const publication = asRecord(project.publish);
  const published = Boolean(publication.publishedAt);
  const review = asRecord(project.review);
  const reviewState = valueText(review.state, "");
  const reviewStates: Record<string, string> = {
    pending: "待审核",
    approved: "已通过",
    rejected: "未通过",
    draft: "草稿",
    confirmed: "已确认",
    invalidated: "确认已失效，请重新确认",
    none: "尚未生成",
  };
  const reviewLabel = reviewStates[reviewState] || reviewState || "暂无";
  const siteUrl = safeSiteUrl(publication.url);
  const slug = typeof project.slug === "string" ? project.slug : "";
  const slugLocked = project.slugLocked === true || published;
  const slugLockReason = valueText(project.slugLockReason, "");
  const slugHistory = asArray(project.slugHistory)
    .map((entry) => valueText(asRecord(entry).slug, ""))
    .filter(Boolean);

  const generatedVersion = asRecord(project.generatedVersion);
  const deliveryValue = generatedVersion.delivery;
  const delivery = asRecord(deliveryValue);

  function gateText(value: unknown): string {
    const state = valueText(asRecord(value).state, "");
    if (state === "passed") return "已通过";
    if (state === "not_configured") return "未配置，未执行";
    if (state === "failed") return "未通过";
    return state ? `状态：${state}` : "暂无数据";
  }

  const gateChecks = [
    { label: "视觉评审", value: delivery.visualReview },
    { label: "交付评审", value: delivery.review },
    { label: "模型文案", value: delivery.modelCopy },
  ];
  const allGatesPassed = gateChecks.every(
    ({ value }) => asRecord(value).state === "passed",
  );

  const previousValue = publication.previous;
  const previous = asRecord(previousValue);
  const adminValue = publication.siteAdmin;
  const admin = asRecord(adminValue);
  const canPublish = review.state === "confirmed";
  const canSubmitPublish = (published || canPublish) && allGatesPassed;
  const publishChecks = [
    {
      label: "网站确认",
      passed: published || canPublish,
      detail: published
        ? "站点已发布"
        : canPublish
          ? "已确认"
          : "请先在「生成与预览」确认网站",
    },
    ...gateChecks.map(({ label, value }) => ({
      label,
      passed: asRecord(value).state === "passed",
      detail: gateText(value),
    })),
  ];
  const blockedPublishChecks = publishChecks.filter(({ passed }) => !passed);
  const publicationBlockSummary = `暂不可发布 · ${blockedPublishChecks.length} 项待完成`;
  const rollbackAvailable = Boolean(project.rollbackAvailable);

  function publicationConfirmationText(): string {
    if (publicationConfirmAction === "rollback") {
      return "确认回滚到上一版本？站点内容将恢复到上一版本。";
    }
    if (publicationConfirmAction === "unpublish") {
      return "确认取消发布？取消后，访客将无法通过站点地址访问站点。";
    }
    return published
      ? "确认重新发布最新内容？站点将更新为当前生成的内容。"
      : "确认发布站点？发布后，访客可以通过站点地址查看内容并提交询盘。";
  }

  async function confirmPublicationChange() {
    const action = publicationConfirmAction;
    if (
      !action ||
      publicationBusy ||
      (action === "publish" && !canSubmitPublish)
    ) {
      return;
    }

    const projectId = project.id;
    const version = panelVersionRef.current;
    setPublicationBusy(true);
    setPublicationError("");
    setPublicationNotice("");

    try {
      const result = await post<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/${action}`,
        {},
      );
      const nextProject = parseProject(asRecord(result).project);
      if (!nextProject) {
        throw new Error("服务未返回项目数据，请刷新确认发布状态");
      }
      if (!isCurrent(version, projectId)) return;

      notifyProjectChange(nextProject);
      setPublicationConfirmAction(null);
      setPublicationNotice(
        action === "unpublish"
          ? "已取消发布"
          : action === "rollback"
            ? "已回滚到上一版本"
            : "发布成功",
      );
      void loadHealth(projectId, version);
    } catch (error) {
      if (isCurrent(version, projectId)) setPublicationError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setPublicationBusy(false);
    }
  }

  async function bindDomain() {
    if (domainBusy) return;

    const projectId = project.id;
    const version = panelVersionRef.current;
    const value = domainInput.trim();
    setDomainBusy("bind");
    setDomainError("");
    setDomainNotice("");
    setDomainNoticeWarning(false);

    try {
      const result = await api<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/domain`,
        {
          method: "PUT",
          body: JSON.stringify({ domain: value }),
        },
      );
      if (!isCurrent(version, projectId)) return;

      const nextDomain = asRecord(result).domain ?? null;
      setDomainValue(nextDomain);
      setDomainInput("");
      patchProject({ domain: nextDomain });
      setDomainNotice("域名已绑定，请按提示添加 DNS 记录");
    } catch (error) {
      if (isCurrent(version, projectId)) setDomainError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setDomainBusy(null);
    }
  }

  async function verifyDomain() {
    if (domainBusy) return;

    const projectId = project.id;
    const version = panelVersionRef.current;
    setDomainBusy("verify");
    setDomainError("");
    setDomainNotice("");
    setDomainNoticeWarning(false);

    try {
      const result = await post<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/domain/verify`,
        {},
      );
      if (!isCurrent(version, projectId)) return;

      const record = asRecord(result);
      const nextDomain = record.domain ?? null;
      setDomainValue(nextDomain);
      patchProject({ domain: nextDomain });

      const verified = Boolean(record.verified);
      setDomainNotice(
        verified ? "域名验证通过" : "尚未验证通过，请看最近检查说明",
      );
      setDomainNoticeWarning(!verified);
    } catch (error) {
      if (isCurrent(version, projectId)) setDomainError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setDomainBusy(null);
    }
  }

  async function unbindDomain() {
    if (domainBusy) return;

    const projectId = project.id;
    const version = panelVersionRef.current;
    setDomainBusy("unbind");
    setDomainError("");

    try {
      await api<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/domain`,
        { method: "DELETE" },
      );
      if (!isCurrent(version, projectId)) return;

      setDomainValue(null);
      setDomainUnbindConfirm(false);
      patchProject({ domain: null });
      setDomainNotice("域名已解绑");
      setDomainNoticeWarning(false);
    } catch (error) {
      if (isCurrent(version, projectId)) setDomainError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setDomainBusy(null);
    }
  }

  async function renameSlug() {
    const next = slugInput.trim().toLowerCase();
    if (slugBusy || !next || next === slug) return;
    setSlugBusy(true);
    setSlugError("");
    setSlugNotice("");
    const projectId = project.id;
    const version = panelVersionRef.current;
    try {
      const result = await api<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}`,
        { method: "PATCH", body: JSON.stringify({ slug: next }) },
      );
      if (!isCurrent(version, projectId)) return;
      const nextProject = parseProject(asRecord(result).project);
      if (!nextProject) throw new Error("服务未返回项目数据，请刷新确认站点地址");
      notifyProjectChange(nextProject);
      setSlugInput("");
      setSlugNotice(
        "站点地址已修改。旧地址已保留并会自动跳转到新地址，不会被其他站点占用；请重新生成并确认后再发布。",
      );
    } catch (error) {
      if (isCurrent(version, projectId)) setSlugError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setSlugBusy(false);
    }
  }

  async function exportData() {
    if (exportBusy) return;

    const projectId = project.id;
    const version = panelVersionRef.current;
    setExportBusy(true);
    setExportError("");
    setExportNotice("");

    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/export`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        throw new Error(`导出失败（${response.status}）`);
      }
      const blob = await response.blob();
      if (!isCurrent(version, projectId)) return;

      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `siteatlas-export-${project.slug}.json`;
      anchor.click();
      URL.revokeObjectURL(objectUrl);
      setExportNotice("数据已导出");
    } catch (error) {
      if (isCurrent(version, projectId)) setExportError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setExportBusy(false);
    }
  }

  // Account/org deletion (export-first): download the full account
  // export, then password + typed DELETE. Owner deletes the whole
  // org; member deletes only their own account (server decides).
  async function exportAccount() {
    const response = await fetch("/api/account/export", { credentials: "same-origin" });
    if (!response.ok) throw new Error(`账号数据导出失败（${response.status}）`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "siteatlas-account-export.json";
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  }

  async function deleteAccount() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError("");
    setDeleteNotice("");
    try {
      if (!deleteSkipExport) await exportAccount();
      await post<unknown>("/api/account/delete", {
        password: deletePassword,
        confirm: deleteConfirm,
        exportAcknowledged: true,
        skipExport: deleteSkipExport,
      });
      setDeleteNotice("账号已注销，正在退出…");
      window.location.assign("/console");
    } catch (error) {
      setDeleteError(errorText(error));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function generateReport() {
    const projectId = project.id;
    const version = panelVersionRef.current;
    const month = reportMonth;
    setReport(null);
    setReportError("");
    setReportLoading(true);

    try {
      const result = await api<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/report?month=${encodeURIComponent(month)}`,
      );
      if (!isCurrent(version, projectId)) return;

      const reportValue = asRecord(result).report;
      if (!isRecord(reportValue)) {
        throw new Error("服务未返回月度报告数据");
      }
      setReport(reportValue);
    } catch (error) {
      if (isCurrent(version, projectId)) setReportError(`报告生成失败：${errorText(error)}`);
    } finally {
      if (isCurrent(version, projectId)) setReportLoading(false);
    }
  }

  async function freezeReport() {
    const projectId = project.id;
    const version = panelVersionRef.current;
    setReportError("");
    setReportLoading(true);
    try {
      const result = await post<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/report`,
        { month: reportMonth },
      );
      if (!isCurrent(version, projectId)) return;
      const reportValue = asRecord(result).report;
      if (!isRecord(reportValue)) throw new Error("服务未返回月度报告数据");
      setReport(reportValue);
    } catch (error) {
      if (isCurrent(version, projectId)) setReportError(`报告冻结失败：${errorText(error)}`);
    } finally {
      if (isCurrent(version, projectId)) setReportLoading(false);
    }
  }

  async function cancelRenewal() {
    if (renewalBusy) return;
    const projectId = project.id;
    const version = panelVersionRef.current;
    setRenewalBusy(true);
    setRenewalError("");
    setRenewalNotice("");
    try {
      const result = await api<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/renewal`,
        { method: "DELETE" },
      );
      if (!isCurrent(version, projectId)) return;
      const nextRenewal = asRecord(result).renewal ?? null;
      setRenewal(nextRenewal);
      patchProject({ renewal: nextRenewal });
      setRenewalNotice("续费申请已撤回");
    } catch (error) {
      if (isCurrent(version, projectId)) setRenewalError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setRenewalBusy(false);
    }
  }

  async function requestRenewal() {
    if (renewalBusy) return;

    const projectId = project.id;
    const version = panelVersionRef.current;
    const months = Number(renewalMonths);
    setRenewalBusy(true);
    setRenewalError("");
    setRenewalNotice("");

    try {
      const result = await post<unknown>(
        `/api/projects/${encodeURIComponent(projectId)}/renewal`,
        { months },
      );
      if (!isCurrent(version, projectId)) return;

      const nextRenewal = asRecord(result).renewal ?? null;
      setRenewal(nextRenewal);
      patchProject({ renewal: nextRenewal });
      setRenewalNotice("续费申请已提交，等待服务方确认");
    } catch (error) {
      if (isCurrent(version, projectId)) setRenewalError(errorText(error));
    } finally {
      if (isCurrent(version, projectId)) setRenewalBusy(false);
    }
  }

  const domainRecord = asRecord(domainValue);
  const hasDomain = Boolean(domainValue);
  const domainInstructions = asRecord(domainRecord.instructions);
  const domainRecords = asArray(domainInstructions.records);
  const renewalRecord = asRecord(renewal);
  const renewalPending = renewalRecord.status === "pending_confirmation";
  const daysRemainingValue = renewalRecord.daysRemaining;
  const daysRemainingNumber = numOrNull(daysRemainingValue);
  const daysRemainingText =
    daysRemainingNumber === null
      ? valueText(daysRemainingValue, "—")
      : String(daysRemainingNumber);

  const projectEntitlement = asRecord(asRecord(project).entitlement);
  const entitlementExpiresAt = valueText(projectEntitlement.expiresAt).trim();
  const hostingTermDays = valueText(projectEntitlement.hostingTermDays).trim();

  const reportRecord = asRecord(report);
  const hosting = asRecord(reportRecord.hosting);
  const hostingHealth = asRecord(hosting.health);
  const inquiries = asRecord(reportRecord.inquiries);
  const generation = asRecord(reportRecord.generation);
  const geo = asRecord(reportRecord.geo);
  const seo = asRecord(reportRecord.seo);
  const seoChecks = asRecord(seo.checks);
  const reportRenewal = asRecord(reportRecord.renewal);
  const comparison = asRecord(reportRecord.comparison);
  const comparisonInquiries = asRecord(comparison.inquiries);

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6">
      <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
        <div className="min-w-0 space-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h2 className="text-2xl font-semibold tracking-tight text-foreground">站点发布</h2>
            {!canSubmitPublish ? (
              <Badge variant="warning">暂不可发布</Badge>
            ) : null}
          </div>
          <p className="break-words text-sm leading-6 text-muted-foreground">
            {published
              ? "站点已发布，可查看线上地址或重新发布最新内容。"
              : "发布后，访客可以通过站点地址查看内容并提交询盘。"}
          </p>
        </div>

        <dl className="mt-5 flex min-w-0 flex-wrap gap-x-6 gap-y-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 text-xs text-muted-foreground">审核状态</dt>
            <dd className="min-w-0 break-words text-sm">{reviewLabel}</dd>
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 text-xs text-muted-foreground">发布时间</dt>
            <dd className="min-w-0 break-words text-sm">{dateText(publication.publishedAt)}</dd>
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 text-xs text-muted-foreground">访问地址</dt>
            <dd className="min-w-0 break-all text-sm">
              {siteUrl ? (
                <a
                  href={siteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all text-primary underline-offset-4 hover:underline"
                >
                  {siteUrl}
                </a>
              ) : (
                <span className="text-muted-foreground">暂无可用地址</span>
              )}
            </dd>
          </div>
        </dl>

        <div className="mt-6 min-w-0 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
          <h3 className="text-base font-semibold">发布门禁</h3>
          <ul className="mt-2 divide-y divide-border">
            {publishChecks.map(({ label, passed, detail }) => (
              <li
                key={label}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
              >
                <span className="text-sm font-medium">{label}</span>
                <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                  <span className="min-w-0 break-words text-sm text-muted-foreground">
                    {detail}
                  </span>
                  <Badge variant={passed ? "success" : "warning"}>
                    {passed ? "通过" : "阻断"}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-6 min-w-0 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
          <h3 className="text-base font-semibold">站点地址（slug）</h3>
          <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
            当前地址标识：<span className="font-medium text-foreground">{slug || "暂无"}</span>
            {slug ? `（${slug}.atcode.asia）` : ""}
          </p>
          {slugLocked ? (
            <p role="status" className="mt-2 break-words text-sm leading-6 text-amber-700">
              {slugLockReason ||
                "站点已发布，站点地址是线上访问地址，不能直接修改；先取消发布再修改，旧地址会自动跳转到新地址。"}
            </p>
          ) : (
            <>
              <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
                修改后旧地址会保留并自动跳转到新地址，不会被其他站点占用；已生成的内容需要重新生成并确认后才能发布。
              </p>
              <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
                <Input
                  aria-label="新的站点地址标识"
                  className="min-w-0 flex-1 sm:max-w-xs"
                  value={slugInput}
                  maxLength={63}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  placeholder="例如 atlas-industrial"
                  onChange={(event) => setSlugInput(event.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={slugBusy || !slugInput.trim() || slugInput.trim().toLowerCase() === slug}
                  onClick={() => void renameSlug()}
                >
                  {slugBusy ? "修改中…" : "修改站点地址"}
                </Button>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                使用小写英文字母、数字和中划线，不能以中划线开头或结尾。
              </p>
            </>
          )}
          {slugHistory.length ? (
            <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
              历史地址（仍保留并跳转到当前地址）：{slugHistory.join("、")}
            </p>
          ) : null}
          {slugNotice ? (
            <p role="status" className="mt-3 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-700">
              {slugNotice}
            </p>
          ) : null}
          {slugError ? (
            <p role="alert" className="mt-3 break-words text-sm text-destructive">
              {slugError}
            </p>
          ) : null}
        </div>

        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3">
          {publicationConfirmAction ? (
            <div className="w-full min-w-0 rounded-2xl border bg-muted/40 p-4">
              <p
                className={`break-words text-sm leading-6 ${
                  publicationConfirmAction === "publish"
                    ? "text-foreground"
                    : "text-amber-700"
                }`}
              >
                {publicationConfirmAction !== "publish" ? (
                  <AlertTriangle className="mr-2 inline h-4 w-4" aria-hidden="true" />
                ) : null}
                {publicationConfirmationText()}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={publicationConfirmAction === "publish" ? "default" : "outline"}
                  className={
                    publicationConfirmAction === "publish"
                      ? ""
                      : "border-amber-300 text-amber-800 hover:bg-amber-50"
                  }
                  disabled={
                    publicationBusy ||
                    (publicationConfirmAction === "publish" && !canSubmitPublish)
                  }
                  onClick={() => void confirmPublicationChange()}
                >
                  {publicationBusy ? (
                    <>
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                      处理中…
                    </>
                  ) : publicationConfirmAction === "publish" && !canSubmitPublish ? (
                    "暂不可发布"
                  ) : (
                    "确认"
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={publicationBusy}
                  onClick={() => {
                    setPublicationConfirmAction(null);
                    setPublicationError("");
                  }}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : published ? (
            <>
              <Button
                type="button"
                disabled={publicationBusy || !canSubmitPublish}
                onClick={() => {
                  setPublicationError("");
                  setPublicationNotice("");
                  setPublicationConfirmAction("publish");
                }}
              >
                重新发布
              </Button>
              {!canSubmitPublish ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {publicationBlockSummary}
                </p>
              ) : null}
              {rollbackAvailable ? (
                <Button
                  type="button"
                  variant="outline"
                  className="border-amber-300 text-amber-800 hover:bg-amber-50"
                  disabled={publicationBusy}
                  onClick={() => {
                    setPublicationError("");
                    setPublicationNotice("");
                    setPublicationConfirmAction("rollback");
                  }}
                >
                  回滚上一版本
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="border-destructive/40 text-destructive hover:bg-destructive/5"
                disabled={publicationBusy}
                onClick={() => {
                  setPublicationError("");
                  setPublicationNotice("");
                  setPublicationConfirmAction("unpublish");
                }}
              >
                取消发布
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                disabled={publicationBusy || !canSubmitPublish}
                onClick={() => {
                  setPublicationError("");
                  setPublicationNotice("");
                  setPublicationConfirmAction("publish");
                }}
              >
                发布站点
              </Button>
              {!canSubmitPublish ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {publicationBlockSummary}
                </p>
              ) : null}
            </>
          )}
        </div>

        {!publicationConfirmAction && !canSubmitPublish && !published && !canPublish ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2"
            onClick={onGotoGenerate}
          >
            去预览确认
          </Button>
        ) : null}

        {publicationNotice ? (
          <p
            role="status"
            className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-700"
          >
            {publicationNotice}
          </p>
        ) : null}
        {publicationError ? (
          <p role="alert" className="mt-4 break-words text-sm text-destructive">
            {publicationError}
          </p>
        ) : null}

        {previousValue ? (
          <p className="mt-5 break-words text-sm leading-6 text-muted-foreground">
            上一版本发布时间：{dateText(previous.publishedAt)}，可一键回滚（再次回滚可换回当前版本）。
          </p>
        ) : null}

        <div className="mt-6 min-w-0">
          <h3 className="text-base font-semibold">站点后台</h3>
          <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
            草稿编辑、产品图片、询盘与运营助手。使用当前控制台账号登录。
          </p>
          {slug ? (
            <a
              href={`/console/site-admin/?slug=${encodeURIComponent(slug)}`}
              className="mt-3 inline-flex items-center gap-2 text-sm text-primary underline-offset-4 hover:underline"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              进入站点后台
            </a>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              暂无站点标识，使用当前控制台账号登录。
            </p>
          )}
        </div>

        {adminValue ? (
          <div className="mt-6 min-w-0">
            <h3 className="text-base font-semibold">站点管理员</h3>
            <dl className="mt-3 grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="text-sm text-muted-foreground">用户名</dt>
              <dd className="break-words text-sm">{cellText(admin.username)}</dd>
              <dt className="text-sm text-muted-foreground">角色</dt>
              <dd className="break-words text-sm">{cellText(admin.role)}</dd>
              <dt className="text-sm text-muted-foreground">开通时间</dt>
              <dd className="break-words text-sm">{dateText(admin.provisionedAt)}</dd>
            </dl>
          </div>
        ) : (
          <p className="mt-5 text-sm text-muted-foreground">暂无站点管理员开通信息。</p>
        )}
      </section>

      <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">站点健康</h2>
          <Button
            type="button"
            variant="ghost"
            disabled={healthLoading}
            onClick={() => void loadHealth(project.id, panelVersionRef.current)}
          >
            {healthLoading ? (
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            刷新检查
          </Button>
        </div>

        <div className="mt-5 min-w-0" aria-live="polite" aria-busy={healthLoading}>
          {healthLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              正在读取健康状态…
            </p>
          ) : healthError ? (
            <div className="space-y-3">
              <p role="alert" className="break-words text-sm text-destructive">
                {healthError}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadHealth(project.id, panelVersionRef.current)}
              >
                重试
              </Button>
            </div>
          ) : (
            <HealthDetails health={health} />
          )}
        </div>
      </section>

      <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <Globe className="h-5 w-5 text-primary" aria-hidden="true" />
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">自定义域名</h2>
        </div>

        {!hasDomain ? (
          <div className="mt-4 min-w-0 space-y-4">
            <p className="break-words text-sm leading-6 text-muted-foreground">
              绑定您自己的域名（如 www.example.com）。绑定后按提示添加 DNS 记录并验证；验证通过前站点继续通过平台地址访问。
            </p>
            <div className="flex min-w-0 flex-wrap gap-3">
              <Input
                value={domainInput}
                onChange={(event) => setDomainInput(event.currentTarget.value)}
                placeholder="www.example.com"
                autoComplete="off"
                disabled={domainBusy !== null}
                className="min-w-0 flex-1"
                aria-label="自定义域名"
              />
              <Button
                type="button"
                disabled={domainBusy !== null}
                onClick={() => void bindDomain()}
              >
                {domainBusy === "bind" ? (
                  <>
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    绑定中…
                  </>
                ) : (
                  "绑定域名"
                )}
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-5 min-w-0 space-y-5">
            <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="text-sm text-muted-foreground">域名</dt>
              <dd className="break-all text-sm">
                {valueText(domainRecord.domain ?? domainValue, "—")}
              </dd>
              <dt className="text-sm text-muted-foreground">状态</dt>
              <dd className="break-words text-sm">
                {valueText(domainRecord.stateLabel || domainRecord.state, "—")}
              </dd>
              {domainRecord.lastCheckNote ? (
                <>
                  <dt className="text-sm text-muted-foreground">最近检查</dt>
                  <dd className="break-words text-sm">{valueText(domainRecord.lastCheckNote)}</dd>
                </>
              ) : null}
            </dl>

            <div className="min-w-0 rounded-2xl border bg-muted/40 p-4">
              <p className="text-sm leading-6 text-muted-foreground">
                请在您的域名服务商处添加以下 DNS 记录：
              </p>
              {domainRecords.length ? (
                <ul className="mt-3 min-w-0 space-y-3">
                  {domainRecords.map((record, index) => {
                    const item = asRecord(record);
                    return (
                      <li
                        key={`dns-${index}`}
                        className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 break-words text-sm"
                      >
                        <strong>{cellText(item.type)}</strong>
                        <span>主机记录</span>
                        <code className="break-all">{cellText(item.host)}</code>
                        <span>→ 值</span>
                        <code className="break-all">{cellText(item.value)}</code>
                        <span className="text-sm text-muted-foreground">
                          （{cellText(item.purpose)}）
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">暂无 DNS 记录。</p>
              )}
              {domainInstructions.note ? (
                <p className="mt-4 break-words text-sm leading-6 text-muted-foreground">
                  {valueText(domainInstructions.note)}
                </p>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <Button
                type="button"
                disabled={domainBusy !== null}
                onClick={() => void verifyDomain()}
              >
                {domainBusy === "verify" ? (
                  <>
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    验证中…
                  </>
                ) : (
                  "我已添加，立即验证"
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="border-destructive/40 text-destructive hover:bg-destructive/5"
                disabled={domainBusy !== null}
                onClick={() => {
                  setDomainError("");
                  setDomainUnbindConfirm(true);
                }}
              >
                解绑
              </Button>
            </div>

            {domainUnbindConfirm ? (
              <div className="min-w-0 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="break-words text-sm leading-6 text-amber-800">
                  <AlertTriangle className="mr-2 inline h-4 w-4" aria-hidden="true" />
                  确认解绑此自定义域名？解绑后站点将继续通过平台地址访问。
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="border-amber-300 text-amber-800 hover:bg-amber-100"
                    disabled={domainBusy !== null}
                    onClick={() => void unbindDomain()}
                  >
                    {domainBusy === "unbind" ? (
                      <>
                        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                        解绑中…
                      </>
                    ) : (
                      "确认解绑"
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={domainBusy !== null}
                    onClick={() => setDomainUnbindConfirm(false)}
                  >
                    取消
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}

        {domainNotice ? (
          <p
            role="status"
            className={`mt-4 rounded-xl px-4 py-3 text-sm ${
              domainNoticeWarning
                ? "bg-amber-50 text-amber-800"
                : "bg-green-50 text-green-700"
            }`}
          >
            {domainNotice}
          </p>
        ) : null}
        {domainError ? (
          <p role="alert" className="mt-4 break-words text-sm text-destructive">
            {domainError}
          </p>
        ) : null}
      </section>

      <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">
          数据导出与月度报告
        </h2>
        <p className="mt-3 break-words text-sm leading-6 text-muted-foreground">
          导出包含项目资料、站点内容、图片（base64 内嵌）与全部询盘，JSON 格式，随时可下载带走。
        </p>

        <div className="mt-5 flex min-w-0 flex-wrap items-end gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={exportBusy}
            onClick={() => void exportData()}
          >
            {exportBusy ? (
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {exportBusy ? "正在导出…" : "导出我的数据（JSON）"}
          </Button>

          <label className="grid min-w-0 gap-2 text-sm">
            <span className="text-muted-foreground">报告月份</span>
            <Input
              type="month"
              value={reportMonth}
              onChange={(event) => setReportMonth(event.currentTarget.value)}
              className="w-full sm:w-auto"
            />
          </label>

          <Button
            type="button"
            variant="outline"
            disabled={reportLoading}
            onClick={() => void generateReport()}
          >
            {reportLoading ? (
              <>
                <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                正在生成报告…
              </>
            ) : (
              "生成月度报告"
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            disabled={reportLoading}
            onClick={() => void freezeReport()}
          >
            冻结本月快照
          </Button>
        </div>
        <p className="mt-2 break-words text-xs leading-5 text-muted-foreground">
          冻结后该月报告成为不可变快照（北京时间口径），后续数据变化不会改写已交付月份；重复冻结返回已有快照。
        </p>

        {exportNotice ? (
          <p role="status" className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-700">
            {exportNotice}
          </p>
        ) : null}
        {exportError ? (
          <p role="alert" className="mt-4 break-words text-sm text-destructive">
            {exportError}
          </p>
        ) : null}

        <div className="mt-5 min-w-0" aria-live="polite" aria-busy={reportLoading}>
          {reportLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              正在生成报告…
            </p>
          ) : reportError ? (
            <p role="alert" className="break-words text-sm text-destructive">
              {reportError}
            </p>
          ) : report ? (
            <div className="min-w-0 rounded-2xl border bg-muted/40 p-4 sm:p-5">
              <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
                <dt className="text-sm text-muted-foreground">月份</dt>
                <dd className="break-words text-sm">
                  {cellText(reportRecord.month)}（北京时间）
                  {reportRecord.frozen ? " · 已冻结快照" : " · 实时预览，未冻结"}
                </dd>

                <dt className="text-sm text-muted-foreground">托管状态</dt>
                <dd className="break-words text-sm">
                  {cellText(hostingHealth.status)}
                  {hosting.published
                    ? `，已发布（${dateText(hosting.publishedAt)}）`
                    : "，尚未发布"}
                </dd>

                <dt className="text-sm text-muted-foreground">本月询盘</dt>
                <dd className="break-words text-sm">
                  {cellText(inquiries.total)} 条（累计 {cellText(inquiries.cumulativeTotal)} 条）
                  {comparison.previousMonth
                    ? `；上月 ${cellText(comparisonInquiries.previous)} 条，环比 ${comparisonInquiries.deltaPct == null ? "样本不足不计算" : `${comparisonInquiries.deltaPct}%`}`
                    : ""}
                </dd>

                <dt className="text-sm text-muted-foreground">本月生成</dt>
                <dd className="break-words text-sm">
                  {cellText(generation.jobsInMonth)} 次，成功 {cellText(generation.succeeded)}，失败{" "}
                  {cellText(generation.failed)}
                </dd>

                <dt className="text-sm text-muted-foreground">GEO</dt>
                <dd className="break-words text-sm">
                  {geo.status === "connected"
                    ? `已开通（镜像同步 ${dateText(geo.syncedAt)}，品牌提及 ${displayNullish(geo.brandMentions)}，引用 ${displayNullish(geo.citations)}，平均可见度 ${geo.avgVisibility == null ? "暂无数据" : `${geo.avgVisibility}%`}）`
                    : geo.status === "demo"
                      ? `演示数据（未接通独角兽GEO）：品牌提及 ${displayNullish(geo.brandMentions)}，引用 ${displayNullish(geo.citations)}，不代表真实监测结果。`
                      : `未开通：${valueText(geo.reason, "")}。报告不含示例或估算数据。`}
                </dd>

                <dt className="text-sm text-muted-foreground">SEO</dt>
                <dd className="break-words text-sm leading-6">
                  {seo.status === "ok"
                    ? `健康分 ${displayNullish(seo.score)}/100（${displayNullish(seoChecks.pass, "0")} 项通过、${displayNullish(seoChecks.warn, "0")} 项待优化、${displayNullish(seoChecks.fail, "0")} 项需修复）；关键词排名未接入 Search Console，不含估算数据。`
                    : "暂无 SEO 数据（尚未生成页面或未运行审计），不含估算数据。"}
                </dd>

                <dt className="text-sm text-muted-foreground">续费状态</dt>
                <dd className="break-words text-sm">
                  {valueText(reportRenewal.statusLabel, "—") || "—"}
                  {entitlementExpiresAt
                    ? `，到期 ${dateText(entitlementExpiresAt)}`
                    : ""}
                </dd>
              </dl>
            </div>
          ) : null}
        </div>

        <div className="mt-8 border-t border-gray-200 pt-6">
          <h3 className="text-lg font-semibold">续费与到期</h3>
          <div className="mt-4 min-w-0" aria-live="polite">
            <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="text-sm text-muted-foreground">状态</dt>
              <dd className="break-words text-sm">
                {valueText(renewalRecord.statusLabel, "暂无记录") || "暂无记录"}
              </dd>
              {hostingTermDays ? (
                <>
                  <dt className="text-sm text-muted-foreground">正式套餐托管期限</dt>
                  <dd className="break-words text-sm">{hostingTermDays} 天</dd>
                </>
              ) : null}
              <dt className="text-sm text-muted-foreground">到期日</dt>
              <dd className="break-words text-sm">
                {entitlementExpiresAt
                  ? dateText(entitlementExpiresAt)
                  : "无到期日，正式开通后确认"}
              </dd>
              {entitlementExpiresAt &&
              daysRemainingValue !== null &&
              daysRemainingValue !== undefined ? (
                <>
                  <dt className="text-sm text-muted-foreground">剩余天数</dt>
                  <dd className="break-words text-sm">
                    {daysRemainingText} 天
                    {renewalRecord.expiringSoon ? "（即将到期）" : ""}
                  </dd>
                </>
              ) : null}
            </dl>

            {renewalRecord.note ? (
              <p className="mt-4 break-words text-sm leading-6 text-muted-foreground">
                {valueText(renewalRecord.note)}
              </p>
            ) : null}

            <div className="mt-4 flex min-w-0 flex-wrap items-end gap-3">
              <label className="grid min-w-0 gap-2 text-sm">
                <span className="text-muted-foreground">续费周期</span>
                <select
                  value={renewalMonths}
                  disabled={renewalPending || renewalBusy}
                  aria-label="续费周期"
                  onChange={(event) => setRenewalMonths(event.currentTarget.value)}
                  className="h-10 rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <option value="1">1 个月</option>
                  <option value="3">3 个月</option>
                  <option value="6">6 个月</option>
                  <option value="12">12 个月</option>
                </select>
              </label>

              <Button
                type="button"
                variant="outline"
                disabled={renewalPending || renewalBusy}
                onClick={() => void requestRenewal()}
              >
                {renewalBusy ? (
                  <>
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    正在提交…
                  </>
                ) : renewalPending ? (
                  "续费申请待确认"
                ) : (
                  "提交续费申请"
                )}
              </Button>

              {renewalPending ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={renewalBusy}
                  onClick={() => void cancelRenewal()}
                >
                  撤回申请
                </Button>
              ) : null}
            </div>
            <p className="mt-2 break-words text-xs leading-5 text-muted-foreground">
              价格待定，无在线支付；到期前 30/7/1 天会在控制台通知提醒。
            </p>

            {renewalNotice ? (
              <p
                role="status"
                className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-700"
              >
                {renewalNotice}
              </p>
            ) : null}
            {renewalError ? (
              <p role="alert" className="mt-4 break-words text-sm text-destructive">
                {renewalError}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      <section className="min-w-0 rounded-3xl border border-destructive/40 bg-white p-6 sm:p-8">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">
          注销账号
        </h2>
        <p className="mt-3 break-words text-sm leading-6 text-muted-foreground">
          组织所有者注销将删除组织全部账号、站点、询盘与文件，站点地址永久保留、不会被他人占用；成员注销仅删除自己的账号。
          注销不可恢复，执行前会先自动导出全部数据（JSON）供您保存。
        </p>
        {!deleteOpen ? (
          <Button
            type="button"
            variant="outline"
            className="mt-5"
            onClick={() => setDeleteOpen(true)}
          >
            <AlertTriangle className="mr-2 h-4 w-4" aria-hidden="true" />
            注销账号…
          </Button>
        ) : (
          <div className="mt-5 grid min-w-0 gap-3">
            <label className="grid min-w-0 gap-2 text-sm">
              <span className="text-muted-foreground">当前密码</span>
              <Input
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-2 text-sm">
              <span className="text-muted-foreground">输入 DELETE 确认注销</span>
              <Input
                value={deleteConfirm}
                onChange={(event) => setDeleteConfirm(event.currentTarget.value)}
                placeholder="DELETE"
              />
            </label>
            <label className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                className="mt-1"
                checked={deleteSkipExport}
                onChange={(event) => setDeleteSkipExport(event.currentTarget.checked)}
              />
              <span>我已自行保存数据，放弃注销前自动导出</span>
            </label>
            <div className="flex min-w-0 flex-wrap gap-3">
              <Button
                type="button"
                variant="outline"
                className="border-destructive/50 text-destructive hover:border-destructive"
                disabled={deleteBusy || !deletePassword || deleteConfirm !== "DELETE"}
                onClick={() => void deleteAccount()}
              >
                {deleteBusy ? (
                  <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : null}
                {deleteSkipExport ? "确认注销（不导出）" : "导出数据并确认注销"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={deleteBusy}
                onClick={() => setDeleteOpen(false)}
              >
                取消
              </Button>
            </div>
          </div>
        )}
        {deleteNotice ? (
          <p role="status" className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-700">
            {deleteNotice}
          </p>
        ) : null}
        {deleteError ? (
          <p role="alert" className="mt-4 break-words text-sm text-destructive">
            {deleteError}
          </p>
        ) : null}
      </section>
    </div>
  );
}
