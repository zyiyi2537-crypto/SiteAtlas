"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { errMsg, post, type Project } from "@/lib/console";

const columns = [
  ["createdAt", "提交时间", "min-w-44"],
  ["company", "公司", "min-w-36"],
  ["contactPerson", "联系人", "min-w-28"],
  ["email", "邮箱", "min-w-48"],
  ["countryRegion", "国家 / 地区", "min-w-32"],
  ["productLine", "产品线", "min-w-32"],
  ["message", "需求详情", "min-w-64"],
] as const;

type LeadRow = Record<(typeof columns)[number][0], string>;

type LeadsData = {
  leads: LeadRow[];
  latest: string;
};

type LeadsState =
  | { status: "loading" }
  | { status: "ready"; data: LeadsData }
  | { status: "error"; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cellText(value: unknown): string {
  if (typeof value === "string") return value.trim() ? value : "—";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  return "—";
}

function asDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && !value.trim()) return null;
  if (typeof value === "string" || typeof value === "number") {
    return new Date(value);
  }
  return new Date(NaN);
}

function dateText(date: Date | null): string {
  if (date === null) return "暂无";
  if (!Number.isFinite(date.getTime())) return "时间未知";
  return date.toLocaleString("zh-CN", { hour12: false });
}

function parseLeads(result: unknown): LeadsData {
  const raw = isRecord(result) ? result["leads"] : undefined;
  if (!Array.isArray(raw)) throw new Error("询盘数据格式异常");

  const items: unknown[] = raw;
  const leads: LeadRow[] = [];
  let latest: Date | null = null;

  for (const item of items) {
    if (!isRecord(item)) continue;

    const createdAt = asDate(item["createdAt"]);
    if (
      createdAt !== null &&
      Number.isFinite(createdAt.getTime()) &&
      (latest === null || createdAt.getTime() > latest.getTime())
    ) {
      latest = createdAt;
    }

    leads.push({
      createdAt: dateText(createdAt),
      company: cellText(item["company"]),
      contactPerson: cellText(item["contactPerson"]),
      email: cellText(item["email"]),
      countryRegion: cellText(item["countryRegion"]),
      productLine: cellText(item["productLine"]),
      message: cellText(item["message"]),
    });
  }

  return { leads, latest: dateText(latest) };
}

function LeadsTable({ leads }: { leads: LeadRow[] }) {
  return (
    <div
      role="region"
      aria-label="询盘列表"
      tabIndex={0}
      className="min-w-0 max-w-full overflow-x-auto rounded-2xl border border-border bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <table className="w-full border-collapse text-left text-sm leading-6">
        <thead className="border-b border-border bg-muted/40 text-muted-foreground">
          <tr>
            {columns.map(([field, label, width]) => (
              <th
                key={field}
                scope="col"
                className={`${width} whitespace-nowrap px-4 py-3 font-medium`}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {leads.map((lead, index) => (
            <tr key={index} className="align-top">
              {columns.map(([field]) => (
                <td
                  key={field}
                  className={`px-4 py-4 [overflow-wrap:anywhere] ${
                    field === "message" ? "whitespace-pre-wrap" : ""
                  }`}
                >
                  {lead[field]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmptyLeads() {
  return (
    <div className="min-w-0 space-y-3 rounded-2xl border border-border bg-muted/40 p-5 text-sm leading-6 sm:p-6">
      <h3 className="text-lg font-semibold tracking-tight text-foreground">
        还没有收到询盘
      </h3>
      <p>访客通过站点询盘表单提交需求后，会在这里显示公司、联系方式和采购信息。</p>
      <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground marker:text-primary">
        <li>确认站点已发布且访问地址可用。</li>
        <li>检查产品介绍与询盘入口是否清晰。</li>
        <li>提交真实测试询盘后，点击刷新确认接收情况。</li>
      </ul>
      <p className="text-muted-foreground">这里仅展示服务端返回的真实询盘。</p>
    </div>
  );
}

function LeadsContent({ data }: { data: LeadsData }) {
  const { leads, latest } = data;

  return (
    <>
      <dl className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 rounded-2xl border border-border bg-muted/40 p-5">
          <dt className="text-sm leading-6 text-muted-foreground">已加载询盘</dt>
          <dd className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
            {leads.length}
          </dd>
        </div>
        <div className="min-w-0 rounded-2xl border border-border bg-muted/40 p-5">
          <dt className="text-sm leading-6 text-muted-foreground">最近提交</dt>
          <dd className="mt-2 break-words text-lg font-semibold leading-8 tracking-tight tabular-nums">
            {latest}
          </dd>
        </div>
      </dl>

      {leads.length > 0 ? <LeadsTable leads={leads} /> : <EmptyLeads />}
    </>
  );
}

function ProjectLeads({ projectId }: { projectId: string }) {
  const [state, setState] = useState<LeadsState>({ status: "loading" });
  const requestRef = useRef({ version: 0, projectId });
  const loading = state.status === "loading";

  useEffect(() => {
    if (!loading) return;

    const request = requestRef.current;
    const version = ++request.version;
    request.projectId = projectId;

    const active = () =>
      request.version === version && request.projectId === projectId;

    async function load() {
      try {
        const result = await api<unknown>(
          `/api/projects/${encodeURIComponent(projectId)}/leads`,
        );
        if (!active()) return;

        const data = parseLeads(result);
        setState({ status: "ready", data });
      } catch (error: unknown) {
        if (active()) {
          setState({ status: "error", message: errMsg(error) });
        }
      }
    }

    // 跳过开发环境 Strict Mode 中已被清理的首次 effect。
    queueMicrotask(() => {
      if (!active()) return;
      void load();
      void post<unknown>("/api/notifications/read", {}).catch(() => undefined);
    });

    return () => {
      request.version += 1;
    };
  }, [projectId, loading]);

  return (
    <section className="min-w-0 max-w-full space-y-6 rounded-3xl border border-border bg-white p-6 text-foreground sm:p-8">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">客户询盘</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="shrink-0 gap-2"
            disabled={loading}
            onClick={() => setState({ status: "loading" })}
          >
            {loading ? (
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <RefreshCw aria-hidden="true" className="size-4" />
            )}
            刷新
          </Button>
        </div>
        <p className="text-sm leading-6 text-muted-foreground">
          查看访客提交的采购需求与联系信息，安排后续跟进。
        </p>
      </header>

      <div
        aria-live="polite"
        aria-busy={loading}
        className="min-w-0 max-w-full space-y-6"
      >
        {state.status === "loading" ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm leading-6 text-muted-foreground">
            <LoaderCircle
              aria-hidden="true"
              className="size-5 shrink-0 animate-spin text-primary"
            />
            <span>正在加载询盘…</span>
          </div>
        ) : state.status === "error" ? (
          <p
            role="alert"
            className="min-w-0 whitespace-pre-wrap rounded-2xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-700 [overflow-wrap:anywhere]"
          >
            加载失败：{state.message}
          </p>
        ) : (
          <LeadsContent data={state.data} />
        )}
      </div>
    </section>
  );
}

export function LeadsTab({ project }: { project: Project }) {
  return <ProjectLeads key={project.id} projectId={project.id} />;
}
