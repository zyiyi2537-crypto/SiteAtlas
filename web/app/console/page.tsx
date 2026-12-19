"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowLeft, LoaderCircle } from "lucide-react";

import { AuthScreen } from "@/components/console/auth";
import { Dashboard } from "@/components/console/dashboard";
import {
  MembersPanel,
  NotificationsPanel,
  SkuPanel,
} from "@/components/console/panels";
import { ConsoleShell } from "@/components/console/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { api, setCsrfToken } from "@/lib/api";
import {
  STATUS_LABEL,
  errMsg,
  post,
  safeNextPath,
} from "@/lib/console";
import type {
  ConsoleView,
  Me,
  Order,
  Project,
} from "@/lib/console";


type Phase = "checking" | "unauthenticated" | "authenticated";

type ProjectsResponse = {
  projects?: Project[];
  order?: Order | null;
};

type NotificationsResponse = {
  unread?: number;
};

type RouteState = {
  view: ConsoleView;
  projectId: string | null;
  tab: string | null;
};

type BadgeVariant =
  | "default"
  | "secondary"
  | "outline"
  | "info"
  | "success"
  | "warning"
  | "destructive";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function valueText(value: unknown, fallback = ""): string {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }

  return String(value);
}

function isUnauthorized(error: unknown): boolean {
  const record = isRecord(error) ? error : {};
  const status = Number(record.status);
  const message = errMsg(error).toLowerCase();

  return (
    status === 401 ||
    /(?:^|\D)401(?:\D|$)/.test(message) ||
    message.includes("unauthorized") ||
    message.includes("authentication required") ||
    message.includes("not authenticated") ||
    message.includes("未登录") ||
    message.includes("登录已过期")
  );
}

function routeFromLocation(): RouteState {
  const params = new URLSearchParams(window.location.search);
  const projectId = params.get("project");
  const tab = params.get("tab");
  const requestedView = params.get("view");

  if (projectId) {
    return {
      view: "project",
      projectId,
      tab,
    };
  }

  if (
    requestedView === "notifications" ||
    requestedView === "members" ||
    requestedView === "sku"
  ) {
    return {
      view: requestedView,
      projectId: null,
      tab: null,
    };
  }

  return {
    view: "dashboard",
    projectId: null,
    tab: null,
  };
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

function ProjectPlaceholder({
  project,
  tab,
  onBack,
}: {
  project: Project | undefined;
  tab: string | null;
  onBack: () => void;
}) {
  const status = project?.status || "";
  const statusLabel = status ? STATUS_LABEL[status] || status : "";

  return (
    <div className="min-w-0 space-y-6">
      <section className="min-w-0">
        <p className="mb-2 text-sm text-muted-foreground">项目</p>
        <h1 className="truncate text-3xl font-semibold tracking-tight">
          {project?.name || "项目"}
        </h1>
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3">
          {statusLabel ? (
            <Badge variant={statusVariant(status)}>
              {statusLabel}
            </Badge>
          ) : null}
          {tab ? (
            <span className="text-sm text-muted-foreground">
              当前标签：{tab}
            </span>
          ) : null}
        </div>
      </section>

      <Card className="rounded-3xl border-border bg-white">
        <CardHeader>
          <CardTitle className="text-2xl">项目建设</CardTitle>
          <CardDescription className="leading-6">
            当前项目页面正在按批次迁入。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <p className="text-base leading-8 text-foreground">
            材料、生成、发布、询盘、GEO、SEO 将在下一批迁入
          </p>
          <Button type="button" variant="outline" onClick={onBack}>
            <ArrowLeft className="mr-2 size-4" aria-hidden="true" />
            返回项目总览
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function LoadingScreen({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f5f5f7] px-5 text-[#1d1d1f]">
      <div
        className="flex flex-col items-center gap-3 text-center"
        role="status"
        aria-live="polite"
      >
        <LoaderCircle
          className="size-7 animate-spin text-primary"
          aria-hidden="true"
        />
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}

export default function ConsolePage() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [me, setMe] = useState<Me | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [unread, setUnread] = useState(0);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [view, setView] = useState<ConsoleView>("dashboard");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectTab, setProjectTab] = useState<string | null>(null);
  const authAttemptRef = useRef(0);

  const loadData = useCallback(async (attempt: number) => {
    const isCurrent = () => authAttemptRef.current === attempt;

    if (!isCurrent()) {
      return;
    }

    setDataLoading(true);
    setDataError("");

    try {
      const notificationsRequest = api<NotificationsResponse>(
        "/api/notifications",
      ).catch((error: unknown) => {
        if (isUnauthorized(error)) {
          throw error;
        }

        return {
          unread: 0,
        };
      });

      const [projectResult, notificationResult] = await Promise.all([
        api<ProjectsResponse>("/api/projects"),
        notificationsRequest,
      ]);

      if (!isCurrent()) {
        return;
      }

      setProjects(
        Array.isArray(projectResult.projects)
          ? projectResult.projects
          : [],
      );
      setOrder(projectResult.order || null);
      setUnread(Math.max(0, Number(notificationResult.unread) || 0));
    } catch (loadError: unknown) {
      if (!isCurrent()) {
        return;
      }

      if (isUnauthorized(loadError)) {
        authAttemptRef.current += 1;
        setMe(null);
        setPhase("unauthenticated");
        setDataError("");
        setAuthMessage("");
        setDataLoading(false);
        return;
      }

      setDataError(errMsg(loadError));
    } finally {
      if (isCurrent()) {
        setDataLoading(false);
      }
    }
  }, []);

  const authenticate = useCallback(async () => {
    const attempt = authAttemptRef.current + 1;
    authAttemptRef.current = attempt;

    setPhase("checking");
    setAuthMessage("");
    setDataError("");
    setDataLoading(true);

    try {
      const session = await api<Me>("/api/auth/me");

      if (authAttemptRef.current !== attempt) {
        return;
      }

      if (session.csrfToken) {
        setCsrfToken(session.csrfToken);
      }

      const resetToken = new URLSearchParams(
        window.location.search,
      ).get("reset");

      if (resetToken) {
        setMe(null);
        setPhase("unauthenticated");
        setDataLoading(false);
        return;
      }

      const next = safeNextPath();

      if (next) {
        window.location.href = next;
        return;
      }

      setMe(session);
      setPhase("authenticated");
      await loadData(attempt);
    } catch (authError: unknown) {
      if (authAttemptRef.current !== attempt) {
        return;
      }

      setMe(null);
      setPhase("unauthenticated");
      setDataLoading(false);
      setAuthMessage(isUnauthorized(authError) ? "" : errMsg(authError));
    }
  }, [loadData]);

  useEffect(() => {
    const syncRoute = () => {
      const route = routeFromLocation();
      setView(route.view);
      setProjectId(route.projectId);
      setProjectTab(route.tab);
    };

    syncRoute();
    window.addEventListener("popstate", syncRoute);

    return () => {
      window.removeEventListener("popstate", syncRoute);
    };
  }, []);

  useEffect(() => {
    void authenticate();
  }, [authenticate]);

  const updateRoute = useCallback(
    (
      nextView: ConsoleView,
      nextProjectId?: string,
      nextTab?: string,
    ) => {
      const url = new URL(window.location.href);

      url.searchParams.delete("view");
      url.searchParams.delete("project");
      url.searchParams.delete("tab");

      if (nextView === "project" && nextProjectId) {
        url.searchParams.set("project", nextProjectId);

        if (nextTab) {
          url.searchParams.set("tab", nextTab);
        }
      } else if (nextView !== "dashboard") {
        url.searchParams.set("view", nextView);
      }

      const nextPath = `${url.pathname}${url.search}${url.hash}`;
      window.history.pushState(null, "", nextPath);
      setView(nextView);
      setProjectId(
        nextView === "project" && nextProjectId
          ? nextProjectId
          : null,
      );
      setProjectTab(
        nextView === "project" && nextTab ? nextTab : null,
      );
    },
    [],
  );

  const handleNavigate = useCallback(
    (nextView: ConsoleView) => {
      if (nextView === "project") {
        updateRoute("dashboard");
        return;
      }

      updateRoute(nextView);
    },
    [updateRoute],
  );

  const handleOpenProject = useCallback(
    (project: Project) => {
      updateRoute("project", project.id, "materials");
    },
    [updateRoute],
  );

  const handleCreated = useCallback(
    (project: Project) => {
      setProjects((current) => [
        ...current.filter((item) => item.id !== project.id),
        project,
      ]);
      updateRoute("project", project.id, "materials");
    },
    [updateRoute],
  );

  const retryData = useCallback(() => {
    void loadData(authAttemptRef.current);
  }, [loadData]);

  const handleLogout = useCallback(async () => {
    authAttemptRef.current += 1;

    let logoutError = "";

    try {
      await post("/api/auth/logout", {});
    } catch (error: unknown) {
      if (!isUnauthorized(error)) {
        logoutError = errMsg(error);
      }
    }

    const cleanPath = `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState(null, "", cleanPath);

    setMe(null);
    setProjects([]);
    setOrder(null);
    setUnread(0);
    setView("dashboard");
    setProjectId(null);
    setProjectTab(null);
    setDataLoading(false);
    setDataError("");
    setAuthMessage(logoutError);
    setPhase("unauthenticated");
  }, []);

  const selectedProject = projectId
    ? projects.find((project) => project.id === projectId)
    : undefined;

  if (phase === "checking") {
    return <LoadingScreen message="正在验证登录状态…" />;
  }

  if (phase === "unauthenticated" || !me) {
    return (
      <div className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f]">
        <AuthScreen
          initialMessage={
            authMessage && authMessage !== "请先登录" ? authMessage : undefined
          }
          onAuthed={() => {
            void authenticate();
          }}
        />
      </div>
    );
  }

  let content: ReactNode;
  let breadcrumb: string[];

  if (view === "notifications") {
    breadcrumb = ["通知"];
    content = (
      <NotificationsPanel
        onUnreadChange={(count) => setUnread(count)}
      />
    );
  } else if (view === "members") {
    breadcrumb = ["组织成员"];
    content = <MembersPanel me={me} />;
  } else if (view === "sku") {
    breadcrumb = ["服务包"];
    content = <SkuPanel />;
  } else if (view === "project") {
    breadcrumb = [
      "项目总览",
      selectedProject?.name || "项目",
    ];
    content = (
      <ProjectPlaceholder
        project={selectedProject}
        tab={projectTab}
        onBack={() => updateRoute("dashboard")}
      />
    );
  } else {
    breadcrumb = ["项目总览"];
    content = (
      <Dashboard
        me={me}
        projects={projects}
        order={order}
        loading={dataLoading}
        error={dataError}
        onRetry={retryData}
        onOpenProject={handleOpenProject}
        onCreated={handleCreated}
        onNavigate={handleNavigate}
      />
    );
  }

  return (
    <ConsoleShell
      me={me}
      view={view}
      unread={unread}
      breadcrumb={breadcrumb}
      onNavigate={handleNavigate}
      onLogout={() => {
        void handleLogout();
      }}
    >
      {content}
    </ConsoleShell>
  );
}

