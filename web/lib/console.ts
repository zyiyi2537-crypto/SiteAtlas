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
  [k: string]: unknown;
};

export type Order = Record<string, unknown> & {
  entitlement?: Record<string, unknown>;
  usage?: Record<string, unknown>;
  skuSelection?: unknown;
};

export type ConsoleView =
  | "dashboard"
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

type StylePreset = {
  value: string;
  title: string;
  suits: string;
  radius: number;
  colors: {
    primary: string;
    surface: string;
    text: string;
  };
};

export const STYLE_PRESETS: StylePreset[] = [
  {
    value: "modern",
    title: "现代商务",
    suits: "咨询、金融与企业服务，可靠专业",
    radius: 14,
    colors: {
      primary: "#2457a7",
      surface: "#f4f7fb",
      text: "#172b4d",
    },
  },
  {
    value: "minimal",
    title: "简约清爽",
    suits: "健康、美容与生活服务，清晰轻松",
    radius: 18,
    colors: {
      primary: "#087e75",
      surface: "#f5f8f6",
      text: "#18332f",
    },
  },
  {
    value: "industrial",
    title: "工业专业",
    suits: "制造、工程与维修，突出规格能力",
    radius: 6,
    colors: {
      primary: "#b84d16",
      surface: "#f5f1eb",
      text: "#2e2924",
    },
  },
  {
    value: "classic",
    title: "经典稳重",
    suits: "法律、会计与教育，传递长期口碑",
    radius: 10,
    colors: {
      primary: "#1f3a5f",
      surface: "#f6f4ef",
      text: "#23272e",
    },
  },
  {
    value: "retail",
    title: "活力零售",
    suits: "零售、餐饮与消费品牌，吸引注意",
    radius: 20,
    colors: {
      primary: "#a92748",
      surface: "#fff5f1",
      text: "#3b2025",
    },
  },
  {
    value: "tech",
    title: "深色科技",
    suits: "软件、科技与数字服务，创新感强",
    radius: 14,
    colors: {
      primary: "#57c7b5",
      surface: "#15212b",
      text: "#f3f7fa",
    },
  },
  {
    value: "corporate",
    title: "集团动态",
    suits: "制造集团与大型企业，全幅横幅、动态展示与数据计数",
    radius: 8,
    colors: {
      primary: "#0b4f8a",
      surface: "#f4f7fa",
      text: "#14212e",
    },
  },
];

export function presetByValue(v?: string): StylePreset {
  return STYLE_PRESETS.find((preset) => preset.value === v) ?? STYLE_PRESETS[0]!;
}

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
