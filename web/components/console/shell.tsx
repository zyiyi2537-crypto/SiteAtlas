"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  Bell,
  ChevronRight,
  House,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Users,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ConsoleView, Me } from "@/lib/console";
import { cn } from "@/lib/utils";

type ConsoleShellProps = {
  me: Me;
  view: ConsoleView;
  unread: number;
  breadcrumb: string[];
  onNavigate: (v: ConsoleView) => void;
  onLogout: () => void;
  children: ReactNode;
};

const NAV_ITEMS = [
  {
    view: "dashboard",
    label: "项目总览",
    icon: LayoutDashboard,
  },
  {
    view: "notifications",
    label: "通知",
    icon: Bell,
  },
  {
    view: "members",
    label: "组织成员",
    icon: Users,
  },
  {
    view: "sku",
    label: "服务包",
    icon: Package,
  },
] as const;

const focusClass =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2";

function UnreadBadge({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (!(count > 0)) {
    return null;
  }

  return (
    <Badge
      variant="default"
      aria-hidden="true"
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border-0 bg-primary px-1.5 text-[11px] leading-none font-semibold text-white tabular-nums",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </Badge>
  );
}

export function ConsoleShell({
  me,
  view,
  unread,
  breadcrumb,
  onNavigate,
  onLogout,
  children,
}: ConsoleShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const drawerId = useId();

  const activeView = view === "project" ? "dashboard" : view;
  const organization = me.organization?.name || "";
  const email = me.user?.email || "";
  const accountLabel = [organization, email].filter(Boolean).join(" · ");
  const notificationLabel =
    unread > 0 ? `通知，${unread} 条未读` : "通知";
  const crumbs = breadcrumb.length > 0 ? breadcrumb : ["控制台"];

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }

    const drawer = drawerRef.current;

    if (!drawer) {
      return;
    }

    const desktop = window.matchMedia("(min-width: 64rem)");
    const previousOverflow = document.body.style.overflow;

    const closeDrawer = () => {
      setDrawerOpen(false);
    };

    const handleBreakpoint = (event: MediaQueryListEvent) => {
      if (event.matches) {
        closeDrawer();
      }
    };

    if (!drawer.open) {
      drawer.showModal();
    }

    document.body.style.overflow = "hidden";

    desktop.addEventListener("change", handleBreakpoint);
    window.addEventListener("popstate", closeDrawer);

    return () => {
      desktop.removeEventListener("change", handleBreakpoint);
      window.removeEventListener("popstate", closeDrawer);

      if (drawer.open) {
        drawer.close();
      }

      document.body.style.overflow = previousOverflow;
    };
  }, [drawerOpen]);

  function navigate(destination: ConsoleView) {
    setDrawerOpen(false);
    onNavigate(destination);
  }

  const sidebar = (
    <div className="flex h-full min-w-0 flex-col overflow-y-auto overscroll-contain px-4 py-5">
      <div className="flex min-w-0 items-center justify-between gap-2 px-1">
        <button
          type="button"
          aria-label="衡图 SITEATLAS 控制台，返回项目总览"
          onClick={() => navigate("dashboard")}
          className={cn(
            "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl text-left",
            focusClass,
          )}
        >
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-primary text-xl font-semibold text-white"
          >
            衡
          </span>

          <span className="flex min-w-0 flex-col">
            <span className="text-base leading-5 font-semibold tracking-tight text-[#1d1d1f]">
              衡图
            </span>
            <span className="mt-0.5 text-[10px] leading-3 font-semibold tracking-[0.16em] text-muted-foreground">
              SITEATLAS
            </span>
          </span>

          <span className="shrink-0 border-l border-border pl-2.5 text-xs font-medium text-muted-foreground">
            控制台
          </span>
        </button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="关闭导航"
          onClick={() => setDrawerOpen(false)}
          className="size-9 shrink-0 rounded-xl p-0 text-muted-foreground hover:bg-black/5 hover:text-[#1d1d1f] focus-visible:ring-2 focus-visible:ring-primary/60 lg:hidden"
        >
          <X className="size-5" aria-hidden="true" />
        </Button>
      </div>

      <nav
        aria-label="主导航"
        className="mt-10 flex min-w-0 flex-col gap-1.5"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.view;
          const isNotifications = item.view === "notifications";

          return (
            <Button
              key={item.view}
              type="button"
              variant="ghost"
              size="default"
              aria-current={active ? "page" : undefined}
              aria-label={isNotifications ? notificationLabel : item.label}
              onClick={() => navigate(item.view)}
              className={cn(
                "h-11 w-full min-w-0 justify-start gap-3 rounded-xl px-3.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-primary/60",
                active
                  ? "bg-primary/10 font-semibold text-primary hover:bg-primary/15 hover:text-primary"
                  : "font-medium text-[#1d1d1f] hover:bg-black/5 hover:text-[#1d1d1f]",
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  "size-[18px] shrink-0",
                  active ? "text-primary" : "text-muted-foreground",
                )}
                strokeWidth={1.8}
              />
              <span className="min-w-0 truncate">{item.label}</span>
              {isNotifications && (
                <UnreadBadge count={unread} className="ml-auto" />
              )}
            </Button>
          );
        })}
      </nav>

      {accountLabel && (
        <div className="mt-auto min-w-0 pt-8 lg:hidden">
          <div className="min-w-0 border-t border-border px-2 pt-5 pb-2">
            {organization && (
              <p className="text-sm leading-6 font-medium [overflow-wrap:anywhere]">
                {organization}
              </p>
            )}
            {email && (
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                {email}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-dvh min-w-0 bg-[#f5f5f7] text-[#1d1d1f]">
      <aside
        aria-label="控制台侧栏"
        className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-border bg-white/75 backdrop-blur-xl lg:block"
      >
        {sidebar}
      </aside>

      <dialog
        ref={drawerRef}
        id={drawerId}
        aria-label="控制台导航"
        aria-modal="true"
        onCancel={() => setDrawerOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            setDrawerOpen(false);
          }
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            setDrawerOpen(false);
          }
        }}
        className="fixed inset-y-0 right-auto left-0 m-0 h-dvh max-h-none w-72 max-w-[86vw] overflow-hidden border-0 border-r border-border bg-white/75 p-0 text-[#1d1d1f] shadow-2xl backdrop-blur-2xl backdrop:bg-black/25"
      >
        {sidebar}
      </dialog>

      <div className="min-w-0 lg:pl-64">
        <header className="sticky top-0 z-30 border-b border-border bg-white/75 backdrop-blur-xl">
          <div className="mx-auto flex h-16 w-full max-w-[1600px] min-w-0 items-center gap-1.5 px-3 sm:gap-3 sm:px-6 lg:px-8">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="打开导航"
              aria-haspopup="dialog"
              aria-expanded={drawerOpen}
              aria-controls={drawerId}
              onClick={() => setDrawerOpen(true)}
              className="size-10 shrink-0 rounded-xl p-0 hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-primary/60 lg:hidden"
            >
              <Menu
                className="size-5"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </Button>

            <div className="min-w-0 flex-1">
              <nav aria-label="面包屑" className="min-w-0">
                <ol className="flex min-w-0 items-center gap-2">
                  {crumbs.map((crumb, index) => {
                    const isLast = index === crumbs.length - 1;

                    return (
                      <li
                        key={`${index}-${crumb}`}
                        aria-current={isLast ? "page" : undefined}
                        className={cn(
                          "min-w-0 items-center gap-2 text-sm leading-5",
                          isLast
                            ? "flex font-semibold text-[#1d1d1f]"
                            : "hidden text-muted-foreground sm:flex",
                        )}
                      >
                        <span className="min-w-0 truncate" title={crumb}>
                          {crumb}
                        </span>
                        {!isLast && (
                          <ChevronRight
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground/60"
                            strokeWidth={1.8}
                          />
                        )}
                      </li>
                    );
                  })}
                </ol>
              </nav>

              {accountLabel && (
                <p
                  title={accountLabel}
                  className="mt-0.5 truncate text-[11px] leading-4 text-muted-foreground sm:hidden"
                >
                  {accountLabel}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={notificationLabel}
                title={notificationLabel}
                onClick={() => navigate("notifications")}
                className={cn(
                  "relative size-10 shrink-0 rounded-xl p-0 focus-visible:ring-2 focus-visible:ring-primary/60",
                  view === "notifications"
                    ? "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
                    : "text-[#1d1d1f] hover:bg-black/5",
                )}
              >
                <Bell
                  className="size-[19px]"
                  aria-hidden="true"
                  strokeWidth={1.8}
                />
                <UnreadBadge
                  count={unread}
                  className="absolute -top-0.5 -right-0.5 h-[18px] min-w-[18px] px-1 text-[10px] ring-2 ring-white"
                />
              </Button>

              {accountLabel && (
                <div
                  title={accountLabel}
                  className="mx-1 hidden min-w-0 border-l border-border pr-1 pl-4 sm:block sm:max-w-40 xl:max-w-56"
                >
                  {organization && (
                    <p className="truncate text-sm leading-5 font-medium">
                      {organization}
                    </p>
                  )}
                  {email && (
                    <p
                      className={cn(
                        "truncate",
                        organization
                          ? "text-xs leading-4 text-muted-foreground"
                          : "text-sm leading-5 font-medium",
                      )}
                    >
                      {email}
                    </p>
                  )}
                </div>
              )}

              <Link
                href="/"
                aria-label="返回官网"
                title="返回官网"
                className={cn(
                  "inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl text-sm font-medium text-muted-foreground transition-colors hover:bg-black/5 hover:text-[#1d1d1f] md:w-auto md:px-3",
                  focusClass,
                )}
              >
                <House
                  className="size-[17px] shrink-0"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span className="hidden md:inline">返回官网</span>
              </Link>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="退出登录"
                title="退出登录"
                onClick={onLogout}
                className="h-10 w-10 shrink-0 gap-1.5 rounded-xl p-0 text-muted-foreground hover:bg-black/5 hover:text-[#1d1d1f] focus-visible:ring-2 focus-visible:ring-primary/60 md:w-auto md:px-3"
              >
                <LogOut
                  className="size-[17px] shrink-0"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span className="hidden md:inline">退出登录</span>
              </Button>
            </div>
          </div>
        </header>

        <main
          id="console-main"
          className="mx-auto w-full max-w-[1440px] min-w-0 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
