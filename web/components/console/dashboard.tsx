"use client";

import { useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ExternalLink,
  LoaderCircle,
  Plus,
  RefreshCw,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  STATUS_LABEL,
  STYLE_PRESETS,
  errMsg,
  fmtDate,
  post,
  presetByValue,
} from "@/lib/console";
import type { Me, Order, Project } from "@/lib/console";
import { ConsoleStyleGallery } from "@/components/style-gallery";
import { SAMPLE_DATA_LABEL } from "@/lib/style-gallery";

const STYLE_INDUSTRY_FILTERS = [
  "全部",
  "制造",
  "贸易",
  "设备",
  "家居建材",
  "品牌展览",
  "科技服务",
] as const;

type StyleIndustryFilter = (typeof STYLE_INDUSTRY_FILTERS)[number];

type DashboardProps = {
  me: Me;
  projects: Project[];
  order: Order | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpenProject: (project: Project) => void;
  onCreated: (project: Project) => void;
  onOpenSandbox: () => void;
  initialStyle?: string;
  onNavigate: (view: "dashboard" | "notifications" | "members" | "sku" | "project") => void;
};

type BadgeVariant =
  | "default"
  | "secondary"
  | "outline"
  | "info"
  | "success"
  | "warning"
  | "destructive";

type NextStep = {
  title: string;
  desc: string;
  tab: string;
  cta: string;
};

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

function projectCompleteness(project: Project): number {
  const percent = Number(asRecord(project.completeness).percent);

  if (!Number.isFinite(percent)) {
    return 0;
  }

  return Math.max(0, Math.min(100, percent));
}

function projectIsPublished(project: Project): boolean {
  return (
    project.status === "published" ||
    Boolean(asRecord(project.publish).publishedAt)
  );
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

function nextStepFor(project: Project): NextStep {
  const status = project.status || "draft";
  const percent = projectCompleteness(project);
  const review = asRecord(project.review);

  if (status === "published" || Boolean(asRecord(project.publish).publishedAt)) {
    return {
      title: "查看网站托管状态",
      desc: "网站已上线，继续关注运行健康与客户询盘。",
      tab: "publish",
      cta: "查看托管",
    };
  }

  if (status === "generating") {
    return {
      title: "查看网站生成进度",
      desc: "网站正在生成，可以查看任务日志与检查结果。",
      tab: "generate",
      cta: "查看进度",
    };
  }

  if (status === "rejected" || review.state === "rejected") {
    return {
      title: "根据反馈完善网站材料",
      desc:
        valueText(review.comment) ||
        "完善材料后重新生成，再进行预览确认。",
      tab: "materials",
      cta: "修改材料",
    };
  }

  if (status === "confirmed" || review.state === "confirmed") {
    return {
      title: "检查发布条件",
      desc: "网站已确认，尚有发布条件待完成。",
      tab: "publish",
      cta: "前往检查发布条件",
    };
  }

  if (status === "ready") {
    return {
      title: "预览并确认网站",
      desc: "检查页面内容、产品信息与展示效果，确认后即可发布。",
      tab: "preview",
      cta: "预览网站",
    };
  }

  if (percent < 100) {
    return {
      title: "补齐网站基础材料",
      desc: "完善企业介绍、产品信息与联系方式，让网站内容更完整。",
      tab: "materials",
      cta: "继续填写",
    };
  }

  return {
    title: "生成网站初稿",
    desc: "基础材料已齐备，现在可以生成网站并查看检查报告。",
    tab: "generate",
    cta: "开始生成",
  };
}

function Steps({ project }: { project: Project }) {
  const status = project.status || "draft";
  const percent = projectCompleteness(project);
  const published = projectIsPublished(project);
  const review = asRecord(project.review);
  const confirmed =
    status === "confirmed" || review.state === "confirmed";

  let current = 1;

  if (status === "generating") {
    current = 2;
  } else if (status === "ready" || status === "rejected") {
    current = 3;
  } else if (confirmed || published) {
    current = 4;
  } else if (percent >= 100) {
    current = 2;
  }

  const labels = ["建项目", "补材料", "生成", "预览确认", "发布托管"];

  return (
    <div
      className="grid grid-cols-5 gap-1 pt-2"
      aria-label="网站建设进度"
    >
      {labels.map((label, index) => {
        const done = index < current || (index === 4 && published);
        const active = index === current && !published;

        return (
          <div
            className="min-w-0 space-y-1 text-center text-[11px] text-muted-foreground"
            key={label}
            aria-current={active ? "step" : undefined}
          >
            <div
              className={[
                "mx-auto flex size-6 items-center justify-center rounded-full border text-xs",
                done
                  ? "border-primary bg-primary text-white"
                  : active
                    ? "border-primary text-primary"
                    : "border-border bg-white text-muted-foreground",
              ].join(" ")}
            >
              {done ? <Check className="size-3.5" aria-hidden="true" /> : index + 1}
            </div>
            <span className="block truncate">{label}</span>
          </div>
        );
      })}
    </div>
  );
}

function OrderCard({ order }: { order: Order | null }) {
  if (!order) {
    return null;
  }

  const pkg = asRecord(order.package);
  const items = Array.isArray(pkg.items)
    ? pkg.items.filter(isRecord)
    : [];
  const gate = asRecord(order.activationGate);
  const entitlement = asRecord(order.entitlement);
  const usage = asRecord(order.usage);
  const skuSelection = asRecord(order.skuSelection);
  const hasSkuSelection =
    order.skuSelection !== null &&
    order.skuSelection !== undefined &&
    Object.keys(skuSelection).length > 0;
  const hasSitesLimit =
    entitlement.sitesLimit !== null &&
    entitlement.sitesLimit !== undefined &&
    entitlement.sitesLimit !== "";

  let gateLabel = "";
  if (gate.status === "pending_confirmation") {
    gateLabel = "待确认开通";
  } else if (gate.status === "active") {
    gateLabel = "已开通";
  } else {
    gateLabel = valueText(gate.status, "待确认");
  }

  const expiresAt = valueText(entitlement.expiresAt).trim();
  const hostingTermDays = valueText(entitlement.hostingTermDays).trim();
  const hasFormalEntitlement =
    gate.status === "active" && Boolean(hostingTermDays);
  const formalExpiresAt = hasFormalEntitlement ? expiresAt : "";
  const skuName = valueText(
    skuSelection.skuName || skuSelection.skuId,
  );
  const skuRegion = valueText(skuSelection.region);
  const priceStatus = valueText(order.priceStatus);

  return (
    <Card className="overflow-hidden rounded-3xl border-border bg-white">
      <CardHeader className="gap-3 border-b border-border/70 bg-white">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="mb-1 text-xs font-medium tracking-[0.16em] text-muted-foreground">
              服务摘要
            </p>
            <CardTitle className="truncate text-xl">
              {valueText(pkg.name, "网站建设与托管")}
            </CardTitle>
          </div>
          {priceStatus ? (
            <Badge variant="secondary" className="shrink-0">
              {priceStatus}
            </Badge>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-6">
        {items.length ? (
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {items.map((item, index) => (
              <li
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                key={`${valueText(item.label, "service")}-${index}`}
              >
                <span className="min-w-0 truncate">
                  {valueText(item.label, "服务项目")}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {valueText(
                    item.status,
                    item.included ? "已包含" : "未包含",
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            套餐服务信息将在这里展示。
          </p>
        )}

        <ul className="divide-y divide-border border-y border-border text-sm">
          {hasSitesLimit ? (
            <>
              <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
                <span>站点额度</span>
                <span className="text-muted-foreground">
                  {valueText(usage.sitesUsed, "0")} /{" "}
                  {valueText(entitlement.sitesLimit)} 个
                </span>
              </li>
              <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
                <span>本月生成额度</span>
                <span className="text-muted-foreground">
                  已用 {valueText(usage.generationsUsedThisMonth, "0")} /{" "}
                  {valueText(entitlement.generationsPerMonth)} 次
                </span>
              </li>
            </>
          ) : null}
          {hostingTermDays ? (
            <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
              <span>正式套餐托管期限</span>
              <span className="text-right text-muted-foreground">
                {hostingTermDays} 天
              </span>
            </li>
          ) : null}
          <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
            <span>到期日</span>
            <span className="text-right text-muted-foreground">
              {formalExpiresAt
                ? formalExpiresAt.slice(0, 10)
                : "无到期日，正式开通后确认"}
            </span>
          </li>
          {valueText(entitlement.expiryPolicy) ? (
            <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
              <span>到期处理</span>
              <span className="text-right text-muted-foreground">
                {valueText(entitlement.expiryPolicy)}
              </span>
            </li>
          ) : null}
        </ul>

        {hasSkuSelection ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm">
            <span className="min-w-0">
              服务器规格：
              {skuName}
              {skuRegion ? ` · ${skuRegion}` : ""}
            </span>
            <Badge variant="secondary">
              {valueText(skuSelection.priceNote, "待定")}
            </Badge>
          </div>
        ) : null}

        {gate.label || gate.status ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm">
            <span>{valueText(gate.label, "服务开通")}</span>
            <Badge variant="secondary">{gateLabel}</Badge>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function StylePreview({
  preset,
}: {
  preset: (typeof STYLE_PRESETS)[number];
}) {
  const previewStyle: CSSProperties = {
    backgroundColor: preset.colors.surface,
    borderRadius: preset.radius,
    color: preset.colors.text,
  };

  return (
    <div
      className="relative h-36 overflow-hidden border border-black/10 p-3 shadow-sm transition group-focus-within:ring-2 group-focus-within:ring-primary/40 peer-checked:ring-2 peer-checked:ring-primary"
      style={previewStyle}
      aria-hidden="true"
    >
      <div className="flex items-center gap-2 border-b border-current/10 pb-2">
        <span
          className="size-3 rounded-full"
          style={{ backgroundColor: preset.colors.primary }}
        />
        <span className="h-1.5 w-10 rounded-full bg-current/60" />
        <span className="ml-auto h-1.5 w-5 rounded-full bg-current/30" />
        <span className="h-1.5 w-5 rounded-full bg-current/30" />
        <span className="h-1.5 w-3 rounded-full bg-current/30" />
      </div>

      <div className="absolute inset-x-3 top-14 flex items-end justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <div className="h-3 w-24 rounded-sm bg-current/80" />
          <div className="h-3 w-16 rounded-sm bg-current/70" />
          <div className="flex gap-1">
            <span
              className="rounded-md px-2 py-1 text-[8px] font-semibold text-white"
              style={{ backgroundColor: preset.colors.primary }}
            >
              发送询盘
            </span>
          </div>
        </div>

        <div
          className="w-20 shrink-0 space-y-2 border border-current/10 p-2 shadow-sm"
          style={{
            backgroundColor: preset.colors.surface,
            borderRadius: Math.max(3, preset.radius / 2),
          }}
        >
          <span
            className="block h-6 rounded-sm opacity-80"
            style={{ backgroundColor: preset.colors.primary }}
          />
          <span className="block h-1.5 w-12 rounded-full bg-current/40" />
          <span className="block h-1.5 w-8 rounded-full bg-current/25" />
        </div>
      </div>
    </div>
  );
}

export function Dashboard({
  me,
  projects,
  order,
  loading,
  error,
  onRetry,
  onOpenProject,
  onCreated,
  onOpenSandbox,
  initialStyle,
}: DashboardProps) {
  const [createOverride, setCreateOverride] = useState<boolean>();
  const defaultShowCreate = !loading && projects.length === 0;
  const showCreate = createOverride ?? defaultShowCreate;

  function setShowCreate(next: boolean | ((prev: boolean) => boolean)) {
    setCreateOverride((prev) =>
      typeof next === "function" ? next(prev ?? defaultShowCreate) : next,
    );
  }
  const [selectedStyle, setSelectedStyle] = useState(initialStyle || "modern");
const [styleIndustryFilter, setStyleIndustryFilter] =
  useState<StyleIndustryFilter>("全部");

const visibleStylePresets = STYLE_PRESETS.filter(
  (preset) =>
    styleIndustryFilter === "全部" ||
    preset.industries.includes(styleIndustryFilter),
);

const selectedPreset = STYLE_PRESETS.find(
  (preset) => preset.value === selectedStyle,
);

const selectedPresetIsFiltered =
  Boolean(selectedPreset) &&
  !visibleStylePresets.some((preset) => preset.value === selectedStyle);

const getIndustryCount = (industry: StyleIndustryFilter) =>
  industry === "全部"
    ? STYLE_PRESETS.length
    : STYLE_PRESETS.filter((preset) => preset.industries.includes(industry))
        .length;
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const organizationName = me.organization?.name || "您的团队";
  const greetingName = me.user.name || me.user.email;
  const publishedCount = projects.filter(projectIsPublished).length;
  const incompleteCount = projects.filter(
    (project) => projectCompleteness(project) < 100,
  ).length;
  const average = projects.length
    ? Math.round(
        projects.reduce(
          (sum, project) => sum + projectCompleteness(project),
          0,
        ) / projects.length,
      )
    : 0;
  const nextProject = projects.find((project) => !projectIsPublished(project));
  const next = nextProject ? nextStepFor(nextProject) : null;

  if (loading) {
    return (
      <div className="min-w-0 space-y-6">
        <Card className="rounded-3xl border-border bg-white">
          <CardContent className="flex min-h-64 flex-col items-center justify-center gap-3 text-center">
            <LoaderCircle
              className="size-7 animate-spin text-primary"
              aria-hidden="true"
            />
            <p className="text-sm text-muted-foreground">
              正在读取您的网站项目…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-w-0 space-y-6">
        <Card className="rounded-3xl border-border bg-white">
          <CardContent className="flex min-h-64 flex-col items-center justify-center gap-4 text-center">
            <p className="max-w-xl text-sm text-destructive" role="alert">
              {error}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
            >
              <RefreshCw className="mr-2 size-4" aria-hidden="true" />
              重新读取
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;

    if (creating || !form.reportValidity()) {
      return;
    }

    const values = new FormData(form);
    const name = String(values.get("name") || "").trim();
    const slug = String(values.get("slug") || "").trim();
    const language = String(values.get("language") || "zh");
    const style = String(values.get("style") || "modern");

    setCreating(true);
    setCreateError("");

    try {
      const result = await post<{ project?: Project }>("/api/projects", {
        name,
        slug,
        language,
        style,
        colors: presetByValue(style).colors,
      });

      if (!result.project) {
        throw new Error("项目创建失败");
      }

      setShowCreate(false);
      onCreated(result.project);
    } catch (createFailure: unknown) {
      setCreateError(errMsg(createFailure));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <section className="flex min-w-0 flex-wrap items-end justify-between gap-5">
        <div className="min-w-0">
          <p className="mb-2 text-sm text-muted-foreground">
            您好，{greetingName}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            {projects.length ? "我的网站项目" : "第一步：创建您的网站项目"}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
            {projects.length
              ? `${organizationName}，在这里查看项目状态、继续填写材料或新建项目。`
              : "您还没有网站项目。先创建项目并选好风格，接下来填写企业与产品材料。"}
          </p>
        </div>

        {!projects.length ? (
          /* 吉祥物衡小匠（打招呼）：空状态迎新 */
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src="/brand/mascot-welcome.svg"
            alt=""
            aria-hidden="true"
            width={104}
            height={96}
            className="hidden w-[104px] shrink-0 select-none sm:block"
          />
        ) : null}

        {projects.length ? (
          <Button
            type="button"
            size="sm"
            variant={showCreate ? "secondary" : "default"}
            aria-controls="create-card"
            aria-expanded={showCreate}
            onClick={() => setShowCreate((current) => !current)}
          >
            <Plus className="mr-2 size-4" aria-hidden="true" />
            {showCreate ? "收起创建表单" : "新建项目"}
          </Button>
        ) : null}
      </section>

      <section
        className="grid min-w-0 grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2"
        aria-label="开始方式"
      >
        <Card className="min-w-0 rounded-3xl border-border bg-white">
          <CardContent className="flex min-h-[150px] flex-col justify-between gap-4 p-5 sm:p-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  体验岚峰示例
                </h2>
                <Badge variant="secondary">虚构示例 · 私有沙盒</Badge>
              </div>
              <p className="text-sm leading-6 text-muted-foreground">
                先摸一摸成品后台：改文案、换风格、让 AI 改写一段。岚峰是虚构外贸示例，你的改动只属于你的账户，不会公开上线、不接收真实询盘。
              </p>
            </div>
            <div>
              <Button type="button" size="sm" onClick={onOpenSandbox}>
                进入我的岚峰沙盒
                <ArrowRight className="ml-2 size-4" aria-hidden="true" />
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card className="min-w-0 rounded-3xl border-border bg-white">
          <CardContent className="flex min-h-[150px] flex-col justify-between gap-4 p-5 sm:p-6">
            <div className="space-y-2">
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                上传资料，开始创建自己的站
              </h2>
              <p className="text-sm leading-6 text-muted-foreground">
                跳过体验也可以：创建项目、选好风格，填写企业与产品材料，AI 按你的材料建站，你确认后上线。
              </p>
            </div>
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setShowCreate(true);
                  document
                    .getElementById("create-card")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                创建我的网站项目
                <ArrowRight className="ml-2 size-4" aria-hidden="true" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>

      {projects.length ? (
        <section
          className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4"
          aria-label="项目概况"
        >
          {[
            ["网站项目数", projects.length, "所有网站项目"],
            ["已上线托管", publishedCount, "已发布的网站"],
            ["待补材料", incompleteCount, "材料尚未完整的项目"],
            ["平均材料完整度", `${average}%`, "全部项目的平均进度"],
          ].map(([label, value, hint]) => (
            <Card
              className="min-w-0 rounded-2xl border-border bg-white"
              key={String(label)}
            >
              <CardContent className="flex min-h-[120px] flex-col justify-center space-y-1 p-3 sm:min-h-[130px] sm:p-4">
                <p className="text-sm text-muted-foreground">{label}</p>
                <p className="text-3xl font-semibold tracking-tight">
                  {value}
                </p>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </CardContent>
            </Card>
          ))}
        </section>
      ) : null}

      <Card
        id="create-card"
        className={[
          "rounded-3xl border-border bg-white",
          showCreate ? "" : "hidden",
        ].join(" ")}
      >
        <CardHeader>
          <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground">
            创建网站
          </p>
          <CardTitle className="text-2xl">
            先为您的网站建立项目
          </CardTitle>
          <CardDescription className="max-w-2xl leading-6">
            创建后即可填写企业与产品材料，逐步完成网站上线。
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form className="space-y-7" onSubmit={handleCreate}>
            <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="create-project-name"
                >
                  项目名称
                </label>
                <Input
                  id="create-project-name"
                  name="name"
                  required
                  maxLength={120}
                  placeholder="例如 Atlas 企业官网"
                  autoComplete="off"
                />
              </div>

              <div className="min-w-0 space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="create-project-slug"
                >
                  网站标识
                </label>
                <Input
                  id="create-project-slug"
                  name="slug"
                  required
                  maxLength={63}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  placeholder="例如 atlas-industrial"
                  aria-describedby="create-project-slug-hint"
                  autoComplete="off"
                />
                <p
                  className="text-xs leading-5 text-muted-foreground"
                  id="create-project-slug-hint"
                >
                  使用小写英文字母、数字和中划线，不能以中划线开头或结尾。
                </p>
              </div>

              <div className="min-w-0 space-y-2 md:max-w-xs">
                <label
                  className="text-sm font-medium"
                  htmlFor="create-project-language"
                >
                  网站语言
                </label>
                <select
                  id="create-project-language"
                  name="language"
                  defaultValue="zh"
                  className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <option value="zh">简体中文</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>

            <fieldset className="space-y-4">
              <legend className="text-base font-semibold">选择网站风格</legend>
              <p className="text-sm leading-6 text-muted-foreground">
                不用自己配色，选一个看起来顺眼的例子，网站会按这个样子生成。卡片为真实预览图（
                {SAMPLE_DATA_LABEL}，图里是虚构示例企业，不是客户网站）。
              </p>

              <div
                className="-mx-1 flex min-w-0 gap-2 overflow-x-auto px-1 pb-1"
                aria-label="按行业筛选网站风格"
              >
                {STYLE_INDUSTRY_FILTERS.map((industry) => {
                  const selected = styleIndustryFilter === industry;

                  return (
                    <button
                      key={industry}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setStyleIndustryFilter(industry)}
                      className={[
                        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-sm transition",
                        selected
                          ? "border-primary bg-primary/[0.06] font-medium text-primary"
                          : "border-border bg-white text-muted-foreground hover:border-primary/40 hover:text-foreground",
                      ].join(" ")}
                    >
                      <span>{industry}</span>
                      <span className="text-xs tabular-nums opacity-75">
                        {getIndustryCount(industry)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedPresetIsFiltered && selectedPreset ? (
                <>
                  <p
                    className="rounded-xl border border-primary/20 bg-primary/[0.04] px-3 py-2 text-sm text-foreground"
                    role="status"
                    aria-live="polite"
                  >
                    当前已选择「{selectedPreset.title}」。它不在「{styleIndustryFilter}」
                    筛选结果中，选择仍会保留。
                  </p>
                  <input type="hidden" name="style" value={selectedStyle} />
                </>
              ) : null}

              <div
                className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
                role="radiogroup"
                aria-label="网站风格"
              >
                {visibleStylePresets.map((preset) => {
                  const inputId = `style-preset-${preset.value}`;
                  const selected = selectedStyle === preset.value;

                  return (
                    <label
                      className="group min-w-0 cursor-pointer rounded-2xl border border-border bg-white p-2 transition hover:border-primary/50 has-[:checked]:border-primary has-[:checked]:bg-primary/[0.03] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/30"
                      htmlFor={inputId}
                      key={preset.value}
                    >
                      <input
                        id={inputId}
                        className="peer sr-only"
                        type="radio"
                        name="style"
                        value={preset.value}
                        checked={selected}
                        onChange={() => setSelectedStyle(preset.value)}
                      />

                      <div className="aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted">
                        <img
                          src={preset.preview}
                          alt={`${preset.title}风格预览`}
                          className="h-full w-full object-cover object-top"
                          loading="lazy"
                        />
                      </div>

                      <div className="px-2 pb-2 pt-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <strong className="min-w-0 text-sm">{preset.title}</strong>
                          {selected ? (
                            <span className="shrink-0 text-xs font-medium text-primary">
                              已选择
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {preset.industries.map((industry) => (
                            <span
                              className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] leading-4 text-muted-foreground"
                              key={industry}
                            >
                              {industry}
                            </span>
                          ))}
                        </div>

                        <p className="mt-2 text-xs leading-5 text-muted-foreground">
                          {preset.suits}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
              <ConsoleStyleGallery presetValue={selectedStyle} />
            </fieldset>

            {createError ? (
              <p className="text-sm text-destructive" role="alert">
                {createError}
              </p>
            ) : null}

            <div className="border-t border-border pt-5">
              <Button
                type="submit"
                size="default"
                disabled={creating}
                aria-busy={creating}
              >
                {creating ? (
                  <LoaderCircle
                    className="mr-2 size-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : null}
                创建并填写材料
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {next && nextProject ? (
        <Card className="overflow-hidden rounded-3xl border-border bg-white">
          <CardContent className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-4 sm:min-h-[120px]">
            <div className="min-w-0">
              <p className="mb-2 text-xs font-medium tracking-[0.16em] text-muted-foreground">
                下一步 · {nextProject.name}
              </p>
              <h2 className="text-xl font-semibold tracking-tight">
                {next.title}
              </h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                {next.desc}
              </p>
            </div>
            <Button
              type="button"
              className="shrink-0"
              onClick={() => onOpenProject(nextProject)}
            >
              {next.cta}
              <ArrowRight className="ml-2 size-4" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {projects.length ? (
        <section className="min-w-0 space-y-3">
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">
                网站项目
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                查看项目进度，继续完善网站内容。
              </p>
            </div>
            <span className="text-sm text-muted-foreground">
              共 {projects.length} 个项目
            </span>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
            {projects.map((project) => {
              const percent = projectCompleteness(project);
              const status = project.status || "draft";
              const statusLabel =
                STATUS_LABEL[status] || status || "草稿";
              const projectRecord = asRecord(project);
              const candidateUrl =
                project.publish?.url ||
                valueText(projectRecord.siteUrl);
              const safeUrl = /^https?:\/\//i.test(candidateUrl)
                ? candidateUrl
                : "";
              const addressLabel =
                candidateUrl ||
                valueText(project.slug, "地址待生成");
              const styleValue = project.style || "";
              const preset = styleValue
                ? presetByValue(styleValue)
                : null;
              const styleLabel = styleValue
                ? preset?.value === styleValue
                  ? preset.title
                  : styleValue
                : "未设置风格";
              const updatedAt = fmtDate(
                project.updatedAt || project.createdAt,
              );

              return (
                <Card
                  className="min-w-0 overflow-hidden rounded-3xl border-border bg-white"
                  key={project.id}
                >
                  <CardHeader className="gap-2 p-4 sm:p-5">
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                      <CardTitle className="min-w-0 truncate text-xl">
                        {project.name || "未命名项目"}
                      </CardTitle>
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                        <Badge
                          className="shrink-0"
                          variant={statusVariant(status)}
                        >
                          {statusLabel}
                        </Badge>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onOpenProject(project)}
                        >
                          进入项目
                          <ArrowRight
                            className="ml-2 size-4"
                            aria-hidden="true"
                          />
                        </Button>
                      </div>
                    </div>
                    <CardDescription className="min-w-0 break-words leading-6">
                      {addressLabel} · {valueText(projectRecord.language, "未设置语言")}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-3 p-4 pt-0 sm:p-5 sm:pt-0">
                    <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                      <div className="rounded-xl bg-[#f5f5f7] px-3 py-2">
                        <p className="text-xs text-muted-foreground">
                          网站风格
                        </p>
                        <p className="mt-1 truncate font-medium">
                          {styleLabel}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#f5f5f7] px-3 py-2">
                        <p className="text-xs text-muted-foreground">
                          更新时间
                        </p>
                        <p className="mt-1 truncate font-medium">
                          {updatedAt || "—"}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span>材料完整度</span>
                        <strong>{percent}%</strong>
                      </div>
                      <div
                        className="h-2 overflow-hidden rounded-full bg-[#f5f5f7]"
                        role="progressbar"
                        aria-label="材料完整度"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                      >
                        <div
                          className="h-full rounded-full bg-primary transition-[width]"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>

                    <Steps project={project} />

                    <div
                      className={
                        safeUrl && projectIsPublished(project)
                          ? "flex min-w-0 flex-wrap gap-3 border-t border-border pt-3"
                          : "hidden"
                      }
                    >
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onOpenProject(project)}
                      >
                        进入项目
                        <ArrowRight
                          className="ml-2 size-4"
                          aria-hidden="true"
                        />
                      </Button>

                      {safeUrl && projectIsPublished(project) ? (
                        <Button
                          asChild
                          type="button"
                          size="sm"
                          variant="ghost"
                        >
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            打开站点
                            <ExternalLink
                              className="ml-2 size-4"
                              aria-hidden="true"
                            />
                          </a>
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      ) : (
        <Card className="rounded-3xl border-border bg-white">
          <CardHeader>
            <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground">
              接下来
            </p>
            <CardTitle className="text-2xl">
              创建之后会发生什么
            </CardTitle>
            <CardDescription className="leading-6">
              准备企业介绍、产品信息和品牌素材，即可开始建设网站。
            </CardDescription>
          </CardHeader>

          <CardContent>
            <ol className="divide-y divide-border rounded-2xl border border-border">
              {[
                ["建立项目", "选择语言和喜欢的网站风格。"],
                ["补充材料", "填写企业资料并上传产品图片。"],
                ["生成与确认", "预览网站，检查内容与展示效果。"],
                ["发布与托管", "上线网站，持续查看健康状态与询盘。"],
              ].map(([title, description], index) => (
                <li
                  className="flex min-w-0 items-start gap-4 px-4 py-4 sm:px-5"
                  key={title}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <strong className="block text-sm">{title}</strong>
                    <span className="mt-1 block text-sm leading-6 text-muted-foreground">
                      {description}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      <OrderCard order={order} />
    </div>
  );
}
