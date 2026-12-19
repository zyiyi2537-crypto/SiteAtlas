"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, RotateCcw } from "lucide-react";

import { GenerateTab } from "@/components/console/generate";
import { GeoTab } from "@/components/console/geo";
import { LeadsTab } from "@/components/console/leads";
import { MaterialsTab } from "@/components/console/materials";
import { SkuPanel } from "@/components/console/panels";
import { PublishTab } from "@/components/console/publish";
import { SeoTab } from "@/components/console/seo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import {
  errMsg,
  post,
  STATUS_LABEL,
} from "@/lib/console";
import type { Project } from "@/lib/console";

export type ProjectTab =
  | "materials"
  | "generate"
  | "publish"
  | "leads"
  | "geo"
  | "seo"
  | "sku";

type ProjectResponse = {
  project?: Project;
};

type BadgeVariant =
  | "default"
  | "secondary"
  | "outline"
  | "info"
  | "success"
  | "warning"
  | "destructive";

const PROJECT_TABS: { id: ProjectTab; label: string }[] = [
  { id: "materials", label: "材料中心" },
  { id: "generate", label: "生成与预览" },
  { id: "publish", label: "发布与托管" },
  { id: "leads", label: "询盘" },
  { id: "geo", label: "GEO 报告" },
  { id: "seo", label: "SEO 优化" },
  { id: "sku", label: "服务器规格" },
];

const PROJECT_STEPS = [
  "建项目",
  "补材料",
  "生成",
  "预览确认",
  "发布托管",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function valueText(value: unknown, fallback = ""): string {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }

  return String(value);
}

function isProjectTab(value: string | null): value is ProjectTab {
  return PROJECT_TABS.some((item) => item.id === value);
}

function statusVariant(status: string): BadgeVariant {
  if (status === "published" || status === "confirmed") {
    return "success";
  }

  if (status === "rejected") {
    return "destructive";
  }

  if (status === "generating" || status === "ready") {
    return "warning";
  }

  return "secondary";
}

export function ProjectWorkspace({
  projectId,
  tab,
  unread,
  onTabChange,
  onBack,
  onProjectChange,
}: {
  projectId: string;
  tab: string | null;
  unread: number;
  onTabChange: (tab: ProjectTab) => void;
  onBack: () => void;
  onProjectChange: (project: Project) => void;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const requestVersionRef = useRef(0);
  const currentProjectIdRef = useRef(projectId);
  const onTabChangeRef = useRef(onTabChange);
  const onProjectChangeRef = useRef(onProjectChange);

  currentProjectIdRef.current = projectId;
  onTabChangeRef.current = onTabChange;
  onProjectChangeRef.current = onProjectChange;

  const activeTabRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;

    const nav = button.closest("nav");
    if (!nav || nav.scrollWidth <= nav.clientWidth) return;

    const rect = button.getBoundingClientRect();
    if (rect.top >= 0 && rect.bottom <= window.innerHeight) {
      button.scrollIntoView({ inline: "center", block: "nearest" });
      return;
    }

    // 导航未完全进入视口时，仅调整横向位置，避免页面纵向跳动。
    const navRect = nav.getBoundingClientRect();
    nav.scrollLeft +=
      rect.left - navRect.left + (rect.width - navRect.width) / 2;
  }, []);

  const handleProjectChange = useCallback((nextProject: Project) => {
    if (nextProject.id !== currentProjectIdRef.current) return;
    setProject(nextProject);
    onProjectChangeRef.current(nextProject);
  }, []);

  const loadProject = useCallback(async () => {
    const requestVersion = requestVersionRef.current + 1;
    requestVersionRef.current = requestVersion;

    setLoading(true);
    setLoadError("");
    setProject(null);

    try {
      const response = await api<ProjectResponse>(
        `/api/projects/${encodeURIComponent(projectId)}`,
      );

      if (requestVersionRef.current !== requestVersion) {
        return;
      }

      if (!response.project) {
        throw new Error("未能读取项目数据");
      }

      handleProjectChange(response.project);
    } catch (error: unknown) {
      if (requestVersionRef.current === requestVersion) {
        setLoadError(errMsg(error));
      }
    } finally {
      if (requestVersionRef.current === requestVersion) {
        setLoading(false);
      }
    }
  }, [handleProjectChange, projectId]);

  useEffect(() => {
    void loadProject();

    return () => {
      requestVersionRef.current += 1;
    };
  }, [loadProject]);

  useEffect(() => {
    if (!isProjectTab(tab)) {
      onTabChangeRef.current("materials");
    }
  }, [tab]);

  const handleSaveAndGenerate = useCallback(async () => {
    const id = projectId;
    const version = requestVersionRef.current;
    const isCurrent = () =>
      currentProjectIdRef.current === id &&
      requestVersionRef.current === version;

    if (!isCurrent()) return;

    const path = `/api/projects/${encodeURIComponent(id)}`;
    try {
      await post(`${path}/generate`, {});
      if (!isCurrent()) return;

      const response = await api<ProjectResponse>(path);
      if (!isCurrent()) return;

      if (!response.project) {
        throw new Error("未能读取更新后的项目数据");
      }
      if (response.project.id !== id) return;

      handleProjectChange(response.project);
      onTabChangeRef.current("generate");
    } catch (error) {
      if (isCurrent()) throw error;
    }
  }, [handleProjectChange, projectId]);

  if (loading && !project) {
    return (
      <div
        className="flex min-h-56 flex-col items-center justify-center gap-3 rounded-3xl border border-border bg-white p-6 text-center sm:p-8"
        role="status"
        aria-live="polite"
      >
        <LoaderCircle
          className="size-7 animate-spin text-primary"
          aria-hidden="true"
        />
        <p className="text-sm text-muted-foreground">正在加载项目…</p>
      </div>
    );
  }

  if (loadError && !project) {
    return (
      <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
        <p className="text-base leading-7 text-destructive" role="alert">
          {loadError}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={loading}
            onClick={() => {
              void loadProject();
            }}
          >
            {loading ? (
              <LoaderCircle
                className="mr-2 size-4 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <RotateCcw className="mr-2 size-4" aria-hidden="true" />
            )}
            重试
          </Button>
          <Button type="button" variant="outline" onClick={onBack}>
            返回列表
          </Button>
        </div>
      </section>
    );
  }

  if (!project) {
    return null;
  }

  const activeTab: ProjectTab = isProjectTab(tab) ? tab : "materials";
  const status = valueText(project.status) || "draft";
  const statusLabel = STATUS_LABEL[status] || status || "草稿";
  const completeness = asRecord(project.completeness);
  const percent = Number(completeness.percent) || 0;
  const publish = asRecord(project.publish);
  const review = asRecord(project.review);
  const published =
    status === "published" || Boolean(publish.publishedAt);
  const confirmed =
    status === "confirmed" || review.state === "confirmed";
  const projectName = valueText(project.name, "未命名项目");
  const siteUrl = valueText(project.siteUrl);
  const language = valueText(project.language);
  const slug = typeof project.slug === "string" ? project.slug.trim() : "";
  const configuredAdminUrl =
    typeof project.siteAdminUrl === "string" ? project.siteAdminUrl.trim() : "";
  // 阶段4 nginx 将 /sites/<slug>/admin 重写到新页，旧 URL 兼容保留。
  const siteAdminUrl =
    slug
      ? `/console/site-admin/?slug=${encodeURIComponent(slug)}`
      : configuredAdminUrl;

  let currentStep = 1;

  if (status === "generating") {
    currentStep = 2;
  } else if (status === "ready" || status === "rejected") {
    currentStep = 3;
  } else if (confirmed || published) {
    currentStep = 4;
  } else if (percent >= 100) {
    currentStep = 2;
  }

  const tabTitle =
    PROJECT_TABS.find((item) => item.id === activeTab)?.label ?? "材料中心";

  return (
    <div className="min-w-0 space-y-6">
      <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-6">
          <div className="min-w-0 flex-1">
            <p className="mb-2 text-sm text-muted-foreground">项目</p>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <h1 className="min-w-0 max-w-full truncate text-3xl font-semibold tracking-tight text-foreground">
                {projectName}
              </h1>
              <Badge className="shrink-0" variant={statusVariant(status)}>
                {statusLabel}
              </Badge>
            </div>
            <p className="mt-3 min-w-0 break-words text-sm leading-6 text-muted-foreground">
              {siteUrl ? (
                <>
                  <span>{siteUrl}</span>
                  <span aria-hidden="true"> · </span>
                </>
              ) : null}
              {language ? (
                <>
                  <span>{language}</span>
                  <span aria-hidden="true"> · </span>
                </>
              ) : null}
              完整度 {percent}%
            </p>
          </div>

          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
            {siteAdminUrl ? (
              <a
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/20"
                href={siteAdminUrl}
              >
                站点后台
              </a>
            ) : null}
            <Button type="button" variant="outline" onClick={onBack}>
              返回列表
            </Button>
          </div>
        </div>
      </section>

      <section
        className="relative min-w-0 overflow-hidden rounded-3xl border border-border bg-white p-4 sm:p-6"
        aria-label="网站建设进度"
      >
        <div className="pointer-events-none absolute left-[10%] right-[10%] top-8 h-px bg-border" />
        <ol className="relative grid min-w-0 grid-cols-5">
          {PROJECT_STEPS.map((label, index) => {
            const done = index < currentStep || (index === 4 && published);
            const active = index === currentStep && !published;

            return (
              <li
                key={label}
                className="flex min-w-0 flex-col items-center gap-2 text-center"
                aria-current={active ? "step" : undefined}
              >
                <span
                  className={[
                    "relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                    done || active
                      ? "bg-primary text-white"
                      : "bg-muted text-muted-foreground",
                  ].join(" ")}
                >
                  {done ? (
                    <Check className="size-4" aria-hidden="true" />
                  ) : (
                    index + 1
                  )}
                </span>
                <span className="min-w-0 break-words text-[11px] leading-4 text-muted-foreground sm:text-sm">
                  {label}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      <nav
        className="min-w-0 overflow-x-auto rounded-2xl border border-border bg-white px-3"
        aria-label="项目页面"
      >
        <div className="flex min-w-max items-stretch gap-1">
          <div role="tablist" aria-label={tabTitle} className="flex min-w-max gap-[inherit]">
            {PROJECT_TABS.map((item) => {
              const selected = activeTab === item.id;
              const label =
                item.id === "leads" && unread > 0
                  ? `${item.label} (${unread})`
                  : item.label;

              return (
                <button
                  key={item.id}
                  ref={selected ? activeTabRef : undefined}
                  id={`project-tab-${item.id}`}
                  className={[
                    "shrink-0 border-b-2 px-3 py-3 text-sm font-medium transition-colors sm:px-4",
                    selected
                      ? "border-primary bg-primary/5 text-primary"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  ].join(" ")}
                  type="button"
                  role="tab"
                  aria-controls="project-tabpanel"
                  aria-selected={selected}
                  onClick={() => onTabChangeRef.current(item.id)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      <div
        id="project-tabpanel"
        role="tabpanel"
        aria-labelledby={`project-tab-${activeTab}`}
        className="min-w-0"
      >
        {activeTab === "materials" ? (
          <MaterialsTab
            project={project}
            onProjectChange={handleProjectChange}
            onSaveAndGenerate={handleSaveAndGenerate}
          />
        ) : activeTab === "generate" ? (
          <GenerateTab
            project={project}
            onProjectChange={handleProjectChange}
          />
        ) : activeTab === "publish" ? (
          <PublishTab
            project={project}
            onProjectChange={handleProjectChange}
            onGotoGenerate={() => onTabChangeRef.current("generate")}
          />
        ) : activeTab === "leads" ? (
          <LeadsTab project={project} />
        ) : activeTab === "geo" ? (
          <GeoTab project={project} />
        ) : activeTab === "seo" ? (
          <SeoTab project={project} />
        ) : activeTab === "sku" ? (
          <SkuPanel />
        ) : null}
      </div>
    </div>
  );
}
