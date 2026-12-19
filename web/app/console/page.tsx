"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { BorderBeam } from "border-beam";
import { ThinkingOrb } from "thinking-orbs";

import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Project = {
  id: string | number;
  name: string;
  status: string;
};

type ProjectView =
  | { kind: "loading"; account: string }
  | { kind: "ready"; account: string; projects: Project[] }
  | { kind: "failed"; account: string; message: string };

type ConsoleView =
  | { kind: "checking"; afterLogin: boolean }
  | { kind: "login"; message: string }
  | ProjectView;

type StatusMeta = {
  label: string;
  className: string;
};

const PROJECT_STATUSES = new Map<string, StatusMeta>([
  [
    "draft",
    {
      label: "待完善",
      className: "bg-zinc-100 text-zinc-700",
    },
  ],
  [
    "generating",
    {
      label: "生成中",
      className: "bg-blue-50 text-blue-700",
    },
  ],
  [
    "ready",
    {
      label: "待审核",
      className: "bg-amber-50 text-amber-800",
    },
  ],
  [
    "confirmed",
    {
      label: "已确认",
      className: "bg-indigo-50 text-indigo-700",
    },
  ],
  [
    "rejected",
    {
      label: "需修改",
      className: "bg-rose-50 text-rose-700",
    },
  ],
  [
    "published",
    {
      label: "已发布",
      className: "bg-emerald-50 text-emerald-700",
    },
  ],
]);

const READ_OPTIONS = {
  method: "GET",
  cache: "no-store",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProject(value: unknown): value is Project {
  return (
    isRecord(value) &&
    (typeof value.id === "string" || typeof value.id === "number") &&
    typeof value.name === "string" &&
    typeof value.status === "string"
  );
}

function getHttpStatus(error: unknown): number {
  if (!isRecord(error)) {
    return 0;
  }

  const status = Number(error.status ?? error.statusCode ?? error.code);

  if (Number.isInteger(status) && status >= 400 && status < 600) {
    return status;
  }

  // 兼容仅抛出 Error("HTTP 401") 或中文错误信息的旧客户端。
  const message = error.message ?? error.error;

  if (typeof message !== "string") {
    return 0;
  }

  if (/未登录|请先登录|unauthorized/i.test(message)) {
    return 401;
  }

  const match = message.match(/\b([45]\d{2})\b/);
  return match ? Number(match[1]) : 0;
}

function requireSuccess(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || value.ok !== true) {
    throw Object.assign(new Error("接口返回异常"), {
      status: getHttpStatus(value),
    });
  }

  return value;
}

function getAccountLabel(user: Record<string, unknown>): string {
  const name = typeof user.name === "string" ? user.name.trim() : "";
  const email = typeof user.email === "string" ? user.email.trim() : "";

  return name || email || "当前账号";
}

function getLoginError(error: unknown): string {
  const status = getHttpStatus(error);

  switch (status) {
    case 400:
    case 401:
    case 422:
      return "邮箱或密码不正确，请检查后重试。";
    case 403:
      return "登录请求未通过校验，请刷新页面后重试。";
    case 429:
      return "登录尝试过于频繁，请稍后再试。";
    default:
      if (status >= 500) {
        return "登录服务暂时不可用，请稍后再试。";
      }

      if (error instanceof TypeError) {
        return "网络连接失败，请检查网络后重试。";
      }

      return "登录失败，请检查邮箱和密码后重试。";
  }
}

async function checkSession(afterLogin: boolean): Promise<ConsoleView> {
  const signedOut: ConsoleView = {
    kind: "login",
    message: afterLogin
      ? "未能建立登录会话，请确认浏览器允许本站使用 Cookie 后重试。"
      : "",
  };

  const unavailable = {
    kind: "login",
    message: afterLogin
      ? "暂时无法确认登录结果，请刷新页面重试。"
      : "暂时无法确认登录状态，请稍后重试。",
  } as const;

  let body: string;

  try {
    const res = await fetch("/api/auth/me", {
      ...READ_OPTIONS,
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });

    // 未登录是正常的初始状态，无需向用户报错。
    if (res.status === 401) {
      return signedOut;
    }

    if (res.status >= 500 && res.status < 600) {
      return unavailable;
    }

    if (!res.ok) {
      // 静态预览可能返回 404；生产环境应检查 API 路由和反向代理。
      console.warn(`[SiteAtlas] GET /api/auth/me: HTTP ${res.status}`);
      return signedOut;
    }

    body = await res.text();
  } catch {
    // 请求失败或响应体传输中断。
    return unavailable;
  }

  try {
    const payload: unknown = JSON.parse(body);

    if (!isRecord(payload)) {
      console.warn("[SiteAtlas] GET /api/auth/me: 响应格式异常。");
      return signedOut;
    }

    const response = requireSuccess(payload);

    if (!isRecord(response.user)) {
      return signedOut;
    }

    return {
      kind: "loading",
      account: getAccountLabel(response.user),
    };
  } catch (error: unknown) {
    if (getHttpStatus(error) !== 401) {
      console.warn("[SiteAtlas] GET /api/auth/me: 响应解析或业务状态异常。");
    }

    return signedOut;
  }
}

async function loadProjects(account: string): Promise<ConsoleView> {
  try {
    const response = requireSuccess(
      await api("/api/projects", READ_OPTIONS),
    );

    const projects = response.projects;

    if (!Array.isArray(projects) || !projects.every(isProject)) {
      throw new Error("项目列表格式异常");
    }

    return {
      kind: "ready",
      account,
      projects,
    };
  } catch (error: unknown) {
    const status = getHttpStatus(error);

    if (status === 401) {
      return {
        kind: "login",
        message: "登录状态已过期，请重新登录。",
      };
    }

    return {
      kind: "failed",
      account,
      message:
        status === 403
          ? "当前账号没有查看项目列表的权限。"
          : "项目列表加载失败，请检查网络连接后重试。",
    };
  }
}

function WorkingOrb({ size = 20 }: { size?: 64 | 32 | 20 }) {
  const reduceMotion = useReducedMotion();

  if (reduceMotion) {
    return null;
  }

  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center"
    >
      <ThinkingOrb state="working" size={size} theme="light" />
    </span>
  );
}

function ProjectStatus({ status }: { status: string }) {
  const meta = PROJECT_STATUSES.get(status) ?? {
    label: "状态未知",
    className: "bg-zinc-100 text-zinc-700",
  };

  return (
    <Badge
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full",
        "border-transparent px-3 py-1 text-xs font-medium whitespace-nowrap",
        meta.className,
      )}
    >
      {status === "generating" && <WorkingOrb size={20} />}
      {meta.label}
    </Badge>
  );
}

function ConsoleHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-border/70 bg-white/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <Link
          href="/"
          aria-label="衡图 SiteAtlas 官网首页"
          className="inline-flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
        >
          <span
            aria-hidden="true"
            className="grid size-9 place-items-center rounded-xl bg-foreground text-lg font-semibold text-white"
          >
            衡
          </span>

          <span className="flex flex-col gap-0.5">
            <span className="text-base leading-none font-semibold tracking-tight">
              衡图
            </span>
            <span className="text-[9px] leading-none font-medium tracking-[0.16em] text-muted-foreground">
              SITEATLAS
            </span>
          </span>

          <span
            aria-hidden="true"
            className="mx-1.5 hidden h-5 w-px bg-border sm:block"
          />

          <span className="hidden text-sm text-muted-foreground sm:inline">
            控制台
          </span>
        </Link>

        <Button asChild variant="ghost" size="sm">
          <Link href="/">
            <ArrowLeft aria-hidden="true" className="size-4" />
            返回官网
          </Link>
        </Button>
      </div>
    </header>
  );
}

function LoginCard({
  initialMessage,
  onSuccess,
}: {
  initialMessage: string;
  onSuccess: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(initialMessage);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) {
      return;
    }

    const formData = new FormData(event.currentTarget);
    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");

    if (!email || !password) {
      setMessage("请输入邮箱和密码。");
      return;
    }

    setPending(true);
    setMessage("");

    try {
      // TODO-verify：合并前对照旧控制台 app.js 核实登录字段。
      // 密码保持用户原始输入，不 trim，不写入任何持久化存储。
      // Cookie 和 x-csrf-token 统一由 lib/api.ts 管理。
      const options = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password }),
      } as const;

      const response: unknown = await api("/api/auth/login", options);

      if (isRecord(response) && response.ok === false) {
        throw Object.assign(new Error("登录失败"), {
          status: getHttpStatus(response),
        });
      }

      // 不依赖登录响应是否包含 user。
      // 重新调用 /me，确认同源会话已建立，再读取项目列表。
      onSuccess();
    } catch (error: unknown) {
      setMessage(getLoginError(error));
      setPending(false);
    }
  }

  const card = (
    <Card className="w-full gap-0 rounded-2xl border-border/80 bg-white p-0 shadow-none">
      <CardHeader className="space-y-2 px-6 pt-7 pb-6 sm:px-8 sm:pt-9">
        <h1 className="text-[1.65rem] leading-tight font-semibold tracking-tight sm:text-[1.875rem]">
          登录控制台
        </h1>

        <CardDescription className="text-sm leading-6 text-muted-foreground">
          查看你的建站项目与发布状态。
        </CardDescription>
      </CardHeader>

      <CardContent className="px-6 pb-7 sm:px-8 sm:pb-9">
        <form
          method="post"
          onSubmit={handleSubmit}
          aria-busy={pending}
          aria-describedby={message ? "login-message" : undefined}
          className="space-y-5"
        >
          <div className="space-y-2">
            <label
              htmlFor="email"
              className="block text-sm font-medium text-foreground"
            >
              邮箱
            </label>

            <Input
              id="email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="请输入邮箱地址"
              required
              readOnly={pending}
              className="h-12 rounded-xl bg-white px-3.5 text-base"
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="password"
              className="block text-sm font-medium text-foreground"
            >
              密码
            </label>

            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              required
              readOnly={pending}
              className="h-12 rounded-xl bg-white px-3.5 text-base"
            />
          </div>

          {message && (
            <div
              id="login-message"
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-100 bg-rose-50 px-3.5 py-3 text-sm leading-6 text-rose-800"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-1 size-4 shrink-0"
              />
              <span>{message}</span>
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            disabled={pending}
            className="h-12 w-full rounded-xl text-base"
          >
            {pending ? (
              <>
                <LoaderCircle
                  aria-hidden="true"
                  className="size-4 motion-safe:animate-spin"
                />
                正在登录…
              </>
            ) : (
              <>
                登录
                <ArrowRight aria-hidden="true" className="size-4" />
              </>
            )}
          </Button>
        </form>

        {/* TODO-verify：注册字段与旧 app.js 核对后再开放注册入口。 */}
        <div className="mt-6 border-t border-border/60 pt-5 text-center">
          <span
            role="link"
            aria-disabled="true"
            className="text-xs leading-5 text-muted-foreground"
          >
            注册账号（此入口暂未开放）
          </span>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <section
      aria-label="账号登录"
      className="mx-auto my-auto w-full max-w-[26rem] [&>*]:w-full"
    >
      {reduceMotion ? (
        card
      ) : (
        <BorderBeam colorVariant="ice" size="line" theme="light">
          {card}
        </BorderBeam>
      )}
    </section>
  );
}

function ProjectPanel({
  view,
  onRefresh,
}: {
  view: ProjectView;
  onRefresh: () => void;
}) {
  const loading = view.kind === "loading";

  return (
    <section aria-labelledby="projects-title" className="w-full">
      <div className="mb-7 flex items-end justify-between gap-4 sm:mb-9">
        <div className="min-w-0">
          <p className="mb-2 truncate text-sm text-muted-foreground">
            已登录 · {view.account}
          </p>

          <h1
            id="projects-title"
            className="text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            我的项目
          </h1>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={onRefresh}
          className="shrink-0 rounded-full bg-white"
        >
          <RefreshCw
            aria-hidden="true"
            className={cn(
              "size-4",
              loading && "motion-safe:animate-spin",
            )}
          />
          {view.kind === "failed" ? "重试" : "刷新"}
        </Button>
      </div>

      <Card className="gap-0 overflow-hidden rounded-2xl border-border/80 bg-white p-0 shadow-none">
        <CardContent className="p-0">
          <div aria-busy={loading}>
            {view.kind === "loading" && (
              <div
                role="status"
                className="flex min-h-56 items-center justify-center gap-3 px-6 py-12 text-sm text-muted-foreground"
              >
                <WorkingOrb size={32} />
                <span>正在加载项目…</span>
              </div>
            )}

            {view.kind === "failed" && (
              <div
                role="alert"
                className="flex min-h-56 flex-col items-center justify-center gap-3 px-6 py-12 text-center"
              >
                <CircleAlert
                  aria-hidden="true"
                  className="size-7 text-muted-foreground"
                />

                <p className="text-base font-medium">暂时无法查看项目</p>

                <p className="max-w-sm text-sm leading-6 text-muted-foreground">
                  {view.message}
                </p>
              </div>
            )}

            {view.kind === "ready" && view.projects.length === 0 && (
              <div
                role="status"
                className="flex min-h-64 flex-col items-center justify-center px-6 py-12 text-center"
              >
                <div className="mb-5 grid size-14 place-items-center rounded-2xl bg-background">
                  <FolderOpen
                    aria-hidden="true"
                    className="size-6 text-muted-foreground"
                    strokeWidth={1.6}
                  />
                </div>

                <h2 className="text-lg font-semibold tracking-tight">
                  还没有项目
                </h2>

                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  项目创建后，会显示在这里。
                </p>
              </div>
            )}

            {view.kind === "ready" && view.projects.length > 0 && (
              <>
                <div className="flex items-center justify-between gap-4 border-b border-border/70 px-5 py-4 text-xs font-medium text-muted-foreground sm:px-7">
                  <span>项目名称</span>
                  <span>当前状态</span>
                </div>

                <ul
                  aria-label="项目列表"
                  className="divide-y divide-border/60"
                >
                  {view.projects.map((project) => (
                    <li
                      key={project.id}
                      className="flex min-h-20 items-center justify-between gap-4 px-5 py-5 sm:px-7"
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <span
                          aria-hidden="true"
                          className="hidden size-10 shrink-0 place-items-center rounded-xl bg-background sm:grid"
                        >
                          <FolderOpen
                            className="size-5 text-muted-foreground"
                            strokeWidth={1.6}
                          />
                        </span>

                        <span className="min-w-0 text-[15px] leading-6 font-medium break-words [overflow-wrap:anywhere]">
                          {project.name.trim() || "未命名项目"}
                        </span>
                      </div>

                      <ProjectStatus status={project.status} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {view.kind === "ready" && view.projects.length > 0 && (
        <p className="mt-4 text-xs leading-5 text-muted-foreground">
          共 {view.projects.length} 个项目
        </p>
      )}
    </section>
  );
}

export default function ConsolePage() {
  const [view, setView] = useState<ConsoleView>({
    kind: "checking",
    afterLogin: false,
  });

  useEffect(() => {
    if (view.kind !== "checking" && view.kind !== "loading") {
      return;
    }

    let active = true;

    const request =
      view.kind === "checking"
        ? checkSession(view.afterLogin)
        : loadProjects(view.account);

    void request.then((nextView) => {
      if (active) {
        setView(nextView);
      }
    });

    // 忽略页面卸载、状态切换及开发模式 effect 重放后的过期结果。
    return () => {
      active = false;
    };
  }, [view]);

  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <ConsoleHeader />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-5 py-10 sm:px-8 sm:py-16">
        {view.kind === "checking" ? (
          <div
            role="status"
            className="my-auto flex items-center justify-center gap-3 py-20 text-sm text-muted-foreground"
          >
            <LoaderCircle
              aria-hidden="true"
              className="size-5 motion-safe:animate-spin"
            />

            <span>
              {view.afterLogin ? "正在确认登录…" : "正在检查登录状态…"}
            </span>
          </div>
        ) : view.kind === "login" ? (
          <LoginCard
            initialMessage={view.message}
            onSuccess={() =>
              setView({
                kind: "checking",
                afterLogin: true,
              })
            }
          />
        ) : (
          <ProjectPanel
            view={view}
            onRefresh={() =>
              setView({
                kind: "loading",
                account: view.account,
              })
            }
          />
        )}
      </main>
    </div>
  );
}
