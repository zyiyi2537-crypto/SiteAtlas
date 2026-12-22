"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

import { AuthScreen } from "@/components/console/auth";
import { Dashboard } from "@/components/console/dashboard";
import { SandboxPanel } from "@/components/console/sandbox";
import { ProjectWorkspace } from "@/components/console/project";
import type { ProjectTab } from "@/components/console/project";
import {
  MembersPanel,
  NotificationsPanel,
  SkuPanel,
} from "@/components/console/panels";
import { ConsoleShell } from "@/components/console/shell";
import { api, setCsrfToken } from "@/lib/api";
import {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
    requestedView === "sandbox" ||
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
  const [carryStyle, setCarryStyle] = useState<string | undefined>(undefined);
  const [dashboardKey, setDashboardKey] = useState(0);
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

  if (view === "sandbox") {
    breadcrumb = ["体验岚峰"];
    content = (
      <SandboxPanel
        onUseStyle={(stylePreset) => {
          setCarryStyle(stylePreset);
          setDashboardKey((k) => k + 1);
          updateRoute("dashboard");
        }}
      />
    );
  } else if (view === "notifications") {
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
    content = projectId ? (
      <ProjectWorkspace
        projectId={projectId}
        tab={projectTab}
        unread={unread}
        onTabChange={(nextTab: ProjectTab) =>
          updateRoute("project", projectId, nextTab)
        }
        onBack={() => updateRoute("dashboard")}
        onProjectChange={(project) =>
          setProjects((current) =>
            current.map((item) =>
              item.id === project.id ? project : item,
            ),
          )
        }
      />
    ) : (
      <section className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          未选择项目
        </h1>
        <button
          className="mt-6 inline-flex min-h-10 items-center justify-center rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/20"
          type="button"
          onClick={() => updateRoute("dashboard")}
        >
          返回项目总览
        </button>
      </section>
    );
  } else {
    breadcrumb = ["项目总览"];
    content = (
      <Dashboard
        key={dashboardKey}
        me={me}
        projects={projects}
        order={order}
        loading={dataLoading}
        error={dataError}
        onRetry={retryData}
        onOpenProject={handleOpenProject}
        onCreated={handleCreated}
        onNavigate={handleNavigate}
        onOpenSandbox={() => updateRoute("sandbox")}
        initialStyle={carryStyle}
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
