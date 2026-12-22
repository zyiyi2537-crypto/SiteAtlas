"use client";

import { api } from "@/lib/api";

export type Me = {
  user: {
    id: string;
    email: string;
    name?: string;
    role?: string;
    orgId?: string;
  };
  organization?: {
    id?: string;
    name?: string;
  } | null;
  csrfToken?: string;
};

export type Project = {
  id: string;
  name: string;
  status: string;
  style?: string;
  slug?: string;
  industry?: string;
  updatedAt?: string;
  createdAt?: string;
  publish?: {
    url?: string;
    slug?: string;
  } | null;
  // Server-resolved caps (project.limits > env > 12/20); UI display
  // only — the server re-checks every write.
  limits?: { maxProducts?: number; maxAssets?: number };
  [k: string]: unknown;
};

export type Order = Record<string, unknown> & {
  entitlement?: Record<string, unknown>;
  usage?: Record<string, unknown>;
  skuSelection?: unknown;
};

export type ConsoleView =
  | "dashboard"
  | "sandbox"
  | "notifications"
  | "members"
  | "sku"
  | "project";

export const STATUS_LABEL: Record<string, string> = {
  draft: "待完善",
  generating: "生成中",
  ready: "待审核",
  confirmed: "已确认",
  rejected: "需修改",
  published: "已发布",
};

export {
  STYLE_PRESETS,
  presetByValue,
  type StylePreset,
} from "@/lib/style-presets";

export function safeNextPath(): string | null {
  if (typeof location === "undefined") {
    return null;
  }

  const next = new URLSearchParams(location.search).get("next") || "";

  return /^\/sites\/[a-z0-9-]+\/admin$/.test(next) ? next : null;
}

export function post<T>(path: string, body: unknown = {}): Promise<T> {
  return api<T>(path, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fmtDate(v?: string): string {
  if (!v) {
    return "";
  }

  const date = new Date(v);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) {
    return e.message;
  }

  if (typeof e === "string") {
    return e;
  }

  if (e !== null && typeof e === "object") {
    if ("message" in e && typeof e.message === "string") {
      return e.message;
    }

    if ("error" in e && typeof e.error === "string") {
      return e.error;
    }
  }

  return "请求失败，请稍后重试。";
}
