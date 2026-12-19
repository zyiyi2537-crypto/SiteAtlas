import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  AtSign,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Eye,
  FileText,
  Info,
  MessageCircle,
  Plus,
  Quote,
  Search,
  Smile,
} from "lucide-react";

import { SiteHeader } from "@/components/site-header";
import { InView } from "@/components/motion-primitives/in-view";
import { Badge } from "@/components/ui/badge";
import { SiteFooter } from "../../components/site-footer";

export const metadata = {
  title: "GEO 可见度 — 衡图 SiteAtlas：看品牌在 AI 搜索里被提及、被引用",
  description:
    "客户越来越习惯先问 AI 再做决定：哪家靠谱、选哪个品牌、有什么注意事项。GEO 看的，就是这些回答里有没有你、引用了谁、说得正不正——衡图把这份监测放进建站的同一个控制台。",
};

const capabilities = [
  "可见度监测",
  "竞品份额",
  "引用来源",
  "情感分析",
  "文章草稿",
  "月度报告",
] as const;

const overviewMetrics = [
  { label: "可见度", value: 46, unit: "%" },
  { label: "品牌提及", value: 128, unit: "次" },
  { label: "引用次数", value: 37, unit: "次" },
  { label: "情感分", value: 72, unit: "分" },
] as const;

const platforms = [
  { name: "豆包", visibility: 58, draft: true },
  { name: "Kimi", visibility: 47, draft: true },
  { name: "DeepSeek", visibility: 52, draft: true },
  { name: "文心一言", visibility: 33, draft: true },
  { name: "千问", visibility: 41, draft: true },
  { name: "元宝", visibility: 36, draft: false },
] as const;

const visibilityPlatforms = [...platforms].sort(
  (a, b) => b.visibility - a.visibility,
);

type ChartPart = {
  label: string;
  previewLabel?: string;
  value: number;
  color: string;
};

const competitorShares: readonly [
  brand: ChartPart,
  competitorA: ChartPart,
  competitorB: ChartPart,
] = [
  {
    label: "你",
    previewLabel: "你的品牌",
    value: 32,
    color: "#0071e3",
  },
  {
    label: "竞品 A",
    value: 41,
    color: "#82bcf5",
  },
  {
    label: "竞品 B",
    value: 27,
    color: "#d1d5dc",
  },
];

const sentimentShares: readonly ChartPart[] = [
  {
    label: "正面",
    value: 62,
    color: "#0071e3",
  },
  {
    label: "中性",
    value: 30,
    color: "#b8d8f8",
  },
  {
    label: "负面",
    value: 8,
    color: "#6e6e73",
  },
];

const comparisons = [
  {
    icon: Search,
    title: "SEO · 被搜得到",
    description:
      "客户在传统搜索里输入关键词，你的网站排在结果页的什么位置、能不能被点进来。",
    items: [
      "衡图已内置 19 项站点审计与逐页检查",
      "问题一键修复到草稿，确认后才发布",
      "关键词配置与文章内容检查",
    ],
  },
  {
    icon: MessageCircle,
    title: "GEO · 被 AI 提到",
    description:
      "客户直接问 AI「哪家比较好」，回答的名单里有没有你、引用的是不是你的内容、评价正不正。",
    items: [
      "多平台提及、引用、可见度、情感监测",
      "竞品份额与引用来源，看清差距在哪",
      "文章草稿补内容，发布由你决定",
    ],
  },
] as const;

const indicators = [
  {
    icon: Eye,
    title: "可见度",
    description: "品牌提及覆盖与出现位置的综合分数。",
    guidance: "跨平台、跨月份比较走势，不看单日抖动；和竞品份额对照着看。",
  },
  {
    icon: AtSign,
    title: "品牌提及",
    description: "AI 回答里出现你品牌名的次数。",
    guidance: "按平台拆开，哪个 AI 还不认识你，一眼分明。",
  },
  {
    icon: Quote,
    title: "引用次数",
    description: "AI 回答将你的网站或内容列为来源的次数。",
    guidance: "引用来源列表会标出哪些是本站、哪些是外部站点。",
  },
  {
    icon: Smile,
    title: "情感分",
    description: "AI 提到你的品牌时，语气偏正面还是负面。",
    guidance: "结合正面、中性、负面分布与相关关键词，负面占比抬头时，先查是哪些问题触发的。",
  },
] as const;

const reportSections = [
  {
    title: "竞品提及份额",
    description:
      "你和竞品在 AI 回答里各占多少提及。谁的份额高、差距在哪个平台，报告里逐个列出。",
    parts: competitorShares,
  },
  {
    title: "引用来源",
    description:
      "AI 回答引用了哪些站点、引用了几次，本站内容会单独标注。没被引用的页面，就是补内容的方向。",
    parts: null,
  },
  {
    title: "情感分析",
    description:
      "正面、中性、负面各占多少，附触发这些评价的关键词。口碑问题早发现、早处理。",
    parts: sentimentShares,
  },
] as const;

const citationSources = ["你的官网", "行业媒体", "百科词条"] as const;

const contentTools = [
  {
    icon: FileText,
    title: "5 个平台文章草稿",
    description: (
      <>
        输入一个选题，一次生成适配 5 个平台的文章草稿。
        <strong className="font-semibold text-[#1d1d1f]">
          我们只出草稿、不代发
        </strong>
        ：你审核、改好，再自行发布到各平台，内容责任始终在你手里。
      </>
    ),
  },
  {
    icon: CalendarDays,
    title: "月度报告",
    description:
      "按月生成一份汇总：提及与引用走势、平台与竞品变化、本月做了什么。演示模式下报告会明确标注「演示」。",
  },
  {
    icon: BookOpen,
    title: "积分账本",
    description:
      "数据同步、生成草稿、生成月报会消耗积分，余额、已用额度和每一笔流水都在账本里可查。演示模式下为演示账目，不产生真实费用。",
  },
] as const;

const steps = [
  {
    number: "1",
    title: "注册进控制台",
    description:
      "创建一个网站项目；还没有网站的话，先给材料让 AI 把站建起来。",
  },
  {
    number: "2",
    title: "填监测配置",
    description:
      "品牌名、关键词、监测问题、竞品，再勾选要监测的 AI 平台。",
  },
  {
    number: "3",
    title: "先看演示报告",
    description:
      "报告结构、草稿、月报、积分账本现在就能预览，数字明确标注演示数据。",
  },
] as const;

const questions = [
  {
    question: "GEO 能用了吗？数据真实吗？",
    answer:
      "报告页、监测配置、文章草稿、月度报告和积分账本已经在控制台上线，可以先配起来、先看结构。但真实监测数据的接口还在预留中，现阶段数字是演示数据，页面会明确标注，不会冒充真实监测。真实数据开通前不收费。",
  },
  {
    question: "GEO 和 SEO 有何区别，怎么选？",
    answer:
      "不用二选一。SEO 管传统搜索结果页里排第几，GEO 管 AI 回答里提不提你、引不引用你。衡图生成网站时就带 SEO 基础，上线后控制台有审计和修复；GEO 报告在同一个控制台里看。",
  },
  {
    question: "能保证 AI 提到我的品牌吗？",
    answer:
      "不能，我们也不这样承诺。GEO 能做的是把提及、引用、竞品份额和引用来源看清楚，再用内容草稿去补短板；AI 回答由各平台决定，任何「保证排名、保证引用」的说法都不可信。",
  },
  {
    question: "文章草稿会自动发布吗？",
    answer:
      "不会。我们只生成适配 5 个平台的草稿，发布永远由你审核后自行完成。草稿里涉及你公司事实的部分，请发布前逐项核对——没有依据的内容不要发。",
  },
  {
    question: "积分是什么，怎么收费？",
    answer:
      "积分是控制台里计量 GEO 用量的账本：数据同步、生成草稿、生成月报会消耗积分，余额和流水都可查。现阶段是演示账目；真实数据与价格开通前会在控制台明确告诉你，你确认了再开通。",
  },
  {
    question: "没有衡图网站也能用 GEO 吗？",
    answer:
      "GEO 在控制台的网站项目里使用。已有网站的，可以把现有内容整理成材料在衡图重做或新建项目，再在项目里配置 GEO 监测；具体开通方式以控制台内显示为准。",
  },
] as const;

const panelClass =
  "h-full rounded-[26px] border border-black/[0.065] bg-white p-6 sm:rounded-[30px] sm:p-8";

const bodyClass = "text-base leading-[1.85] text-[#6e6e73]";

const cardTitleClass =
  "text-[21px] font-semibold leading-[1.4] tracking-[-0.03em] sm:text-2xl";

const iconClass =
  "flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#0071e3]/[0.075] text-[#0071e3]";

function Reveal({
  children,
  order = 0,
  className = "",
}: {
  children: ReactNode;
  order?: number;
  className?: string;
}) {
  return (
    <div
      className={`${className} motion-reduce:transform-none! motion-reduce:opacity-100! [@media(scripting:none)]:transform-none! [@media(scripting:none)]:opacity-100!`}
    >
      <InView
        variants={{
          hidden: { opacity: 0, y: 18 },
          visible: { opacity: 1, y: 0 },
        }}
        viewOptions={{ once: true, amount: 0.08 }}
        transition={{
          duration: 0.55,
          delay: order * 0.065,
          ease: "easeOut",
        }}
      >
        {children}
      </InView>
    </div>
  );
}

function ConsoleLink() {
  return (
    <Link
      href="/console"
      className="group inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#0071e3] px-6 py-3 text-[15px] font-medium text-white transition-colors duration-200 hover:bg-[#0077ed] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]"
    >
      注册进控制台
      <ArrowRight
        aria-hidden="true"
        className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
      />
    </Link>
  );
}

function SectionIntro({
  id,
  eyebrow,
  title,
  secondLine,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  secondLine?: string;
  children?: ReactNode;
}) {
  return (
    <Reveal>
      <header
        className={
          children
            ? "mb-8 grid items-end gap-5 sm:mb-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16"
            : "mb-8 sm:mb-10"
        }
      >
        <div>
          <p className="text-[15px] font-semibold text-[#0071e3]">
            {eyebrow}
          </p>
          <h2
            id={id}
            className="mt-4 text-[clamp(1.75rem,7.35vw,3.25rem)] font-semibold leading-[1.22] tracking-[-0.045em]"
          >
            {title}
            {secondLine ? (
              <span className="block">{secondLine}</span>
            ) : null}
          </h2>
        </div>

        {children ? (
          <p className="max-w-2xl text-[17px] leading-[1.85] text-[#6e6e73] lg:pb-1">
            {children}
          </p>
        ) : null}
      </header>
    </Reveal>
  );
}

function Distribution({
  parts,
  preview = false,
}: {
  parts: readonly ChartPart[];
  preview?: boolean;
}) {
  let offset = 0;
  const stops: string[] = [];

  for (const part of parts) {
    stops.push(`${part.color} ${offset}% ${offset + part.value}%`);
    offset += part.value;
  }

  const backgroundImage = preview
    ? `conic-gradient(${stops.join(", ")})`
    : `linear-gradient(to right, ${stops.join(", ")})`;

  return (
    <div
      className={
        preview
          ? "flex items-center gap-5 sm:flex-col sm:gap-4"
          : "space-y-5"
      }
    >
      <div
        aria-hidden="true"
        className={
          preview
            ? "flex size-[96px] shrink-0 items-center justify-center rounded-full"
            : "h-2.5 w-full overflow-hidden rounded-full"
        }
        style={{ backgroundImage }}
      >
        {preview ? (
          <div className="size-[68px] rounded-full bg-white" />
        ) : null}
      </div>

      <ul
        className={
          preview
            ? "w-full min-w-0 space-y-2 text-xs"
            : "w-full space-y-3 text-sm"
        }
      >
        {parts.map((part) => (
          <li
            key={part.label}
            className="grid grid-cols-[1fr_auto] items-center gap-2"
          >
            <span className="flex min-w-0 items-center gap-2 text-[#6e6e73]">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: part.color }}
              />
              <span>
                {preview
                  ? (part.previewLabel ?? part.label)
                  : part.label}
              </span>
            </span>
            <span className="text-right font-medium whitespace-nowrap tabular-nums">
              {part.value}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReportPreview() {
  return (
    <figure
      aria-labelledby="preview-title"
      className="relative isolate overflow-hidden rounded-[28px] border border-black/[0.065] bg-white p-5 shadow-[0_28px_80px_-40px_rgba(29,29,31,0.22)] sm:rounded-[32px] sm:p-7 lg:p-6 xl:p-8"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 -right-32 -z-10 size-80 rounded-full bg-[radial-gradient(circle,rgba(0,113,227,0.075),transparent_70%)]"
      />

      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="preview-title"
            className="text-[19px] font-semibold tracking-[-0.03em] sm:text-[22px]"
          >
            GEO 可见度报告
          </h2>
          <p className="mt-1.5 text-[13px] text-[#6e6e73]">
            品牌提及 · 引用 · 竞品
          </p>
        </div>

        <Badge
          variant="secondary"
          className="shrink-0 gap-1.5 rounded-full border-0 bg-[#eaf4ff] px-3 py-1.5 text-xs font-medium text-[#0071e3]"
        >
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-[#0071e3]"
          />
          演示数据
        </Badge>
      </div>

      <dl className="mt-7 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {overviewMetrics.map(({ label, value, unit }) => (
          <div
            key={label}
            className="min-w-0 rounded-2xl bg-[#f5f5f7] px-3 py-4"
          >
            <dt className="text-xs text-[#6e6e73]">{label}</dt>
            <dd className="mt-2">
              <span className="text-[26px] font-semibold leading-none tracking-[-0.045em] tabular-nums">
                {value}
              </span>
              <span className="ml-1 text-xs font-medium">{unit}</span>
              <span className="mt-1.5 block text-[11px] text-[#6e6e73]">
                示意
              </span>
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-7 grid gap-7 sm:grid-cols-[1.35fr_1fr] sm:gap-6">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold">
            各平台可见度（示意）
          </h3>

          <ul className="mt-5 space-y-3.5">
            {visibilityPlatforms.map(({ name, visibility }) => (
              <li
                key={name}
                className="grid grid-cols-[64px_1fr_34px] items-center gap-2 text-xs"
              >
                <span className="font-medium">{name}</span>

                <div
                  aria-hidden="true"
                  className="h-2 overflow-hidden rounded-full bg-[#edf0f4]"
                >
                  <div
                    className="h-full rounded-full bg-[#0071e3]"
                    style={{ width: `${visibility}%` }}
                  />
                </div>

                <span className="text-right font-medium tabular-nums text-[#6e6e73]">
                  {visibility}%
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="min-w-0 border-t border-black/[0.06] pt-6 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-5">
          <h3 className="text-[13px] font-semibold">
            竞品提及份额（示意）
          </h3>
          <div className="mt-5">
            <Distribution parts={competitorShares} preview />
          </div>
        </div>
      </div>

      <figcaption className="mt-7 border-t border-black/[0.07] pt-4 text-xs leading-5 text-[#6e6e73]">
        演示数据 · 仅示意报告结构，不代表任何真实品牌的表现。
      </figcaption>
    </figure>
  );
}

function MetricGuide() {
  return (
    <details className="group mt-4 overflow-hidden rounded-[24px] border border-black/[0.065] bg-white">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3] sm:px-6 [&::-webkit-details-marker]:hidden">
        <span>这四个指标怎么看？</span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-[#0071e3] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>

      <ul className="grid gap-3 border-t border-black/[0.06] p-4 sm:grid-cols-2 sm:gap-4 sm:p-5">
        {indicators.map(
          ({ icon: Icon, title, description, guidance }) => (
            <li
              key={title}
              className="min-w-0 rounded-2xl bg-[#f5f5f7] p-4"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#0071e3]/[0.075] text-[#0071e3]">
                  <Icon
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={1.75}
                  />
                </span>
                <h3 className="text-[15px] font-semibold">{title}</h3>
              </div>
              <p className="mt-3 text-sm leading-[1.7] text-[#6e6e73]">
                {description}
              </p>
              <p className="mt-2 text-sm leading-[1.7] text-[#6e6e73]">
                {guidance}
              </p>
            </li>
          ),
        )}
      </ul>
    </details>
  );
}

export default function GeoPage() {
  return (
    <div className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f] antialiased selection:bg-[#0071e3]/15">
      <SiteHeader />

      <main className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="pt-20 sm:pt-24 lg:pt-28">
          <div className="grid items-center gap-12 lg:grid-cols-[0.95fr_1.05fr] lg:gap-10 xl:gap-14">
            <header className="min-w-0">
              <p className="text-sm font-medium leading-6 text-[#6e6e73] sm:text-[15px]">
                <span className="font-semibold text-[#0071e3]">
                  GEO 可见度
                </span>
                {" · "}
                <span className="font-semibold text-[#1d1d1f]">
                  演示数据
                </span>
                {" · 接口预留"}
              </p>

              <h1 className="mt-5 text-[clamp(2.125rem,10.5vw,4.5rem)] font-semibold leading-[1.16] tracking-[-0.055em] lg:text-[clamp(3rem,5.2vw,4.1rem)]">
                先预览 <span className="text-[#0071e3]">AI</span>{" "}
                <span className="block">可见度报告</span>
              </h1>

              <p className="mt-6 max-w-xl text-[17px] leading-[1.85] text-[#6e6e73] sm:mt-7 sm:text-lg">
                现在可保存监测配置、查看演示报告，真实监测接口待开通。
              </p>

              <ul className="mt-7 flex flex-wrap gap-2">
                {capabilities.map((capability) => (
                  <li
                    key={capability}
                    className="rounded-full border border-black/[0.065] bg-white/80 px-3.5 py-2 text-[13px] font-medium text-[#1d1d1f]"
                  >
                    {capability}
                  </li>
                ))}
              </ul>

              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4 sm:mt-10">
                <ConsoleLink />

                <a
                  href="#report"
                  className="group inline-flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-[#0071e3] transition-colors hover:text-[#005bb5]"
                >
                  看报告包含什么
                  <ArrowDown
                    aria-hidden="true"
                    className="size-4 transition-transform duration-200 group-hover:translate-y-0.5"
                  />
                </a>
              </div>
            </header>

            <Reveal order={1} className="min-w-0">
              <ReportPreview />
              <MetricGuide />
            </Reveal>
          </div>

          <Reveal order={2}>
            <aside
              aria-labelledby="geo-status"
              className="mt-10 flex items-start gap-4 rounded-[24px] border border-[#0071e3]/10 bg-[#eef5fc] p-5 sm:mt-14 sm:gap-5 sm:p-7"
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-[#0071e3]">
                <Info aria-hidden="true" className="size-5" />
              </div>

              <div className="min-w-0 flex-1">
                <h2
                  id="geo-status"
                  className="text-base font-semibold leading-9"
                >
                  先说实话
                </h2>
                <div className="mt-2 space-y-3 text-[15px] leading-[1.75] text-[#6e6e73] sm:text-base">
                  <p>
                    <strong className="block font-semibold text-[#1d1d1f]">
                      现在可用
                    </strong>
                    <span className="mt-1 block">
                      报告页、监测配置、文章草稿、月度报告与积分账本已上线。
                    </span>
                    <span className="block">
                      当前 GEO 报告指标与图表数值均为{" "}
                      <strong className="font-semibold text-[#0071e3]">
                        演示数据
                      </strong>
                      ，仅用于预览报告结构。
                    </span>
                  </p>
                  <p>
                    <strong className="block font-semibold text-[#1d1d1f]">
                      真实监测待开通
                    </strong>
                    <span className="mt-1 block">
                      接口仍在预留中。真实数据开通前不收费；不承诺排名、引用量等效果数字。
                    </span>
                  </p>
                </div>
                <a
                  href="#geo-setup"
                  className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-[#0071e3] transition-colors hover:text-[#005bb5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
                >
                  查看配置步骤 <span aria-hidden="true">↓</span>
                </a>
              </div>
            </aside>
          </Reveal>
        </div>

        <div className="mt-24 space-y-24 sm:mt-32 sm:space-y-32 lg:mt-40 lg:space-y-40">
          <section aria-labelledby="geo-definition">
            <SectionIntro
              id="geo-definition"
              eyebrow="什么是 GEO"
              title="SEO 管搜索结果页，"
              secondLine="GEO 管 AI 的回答。"
            >
              GEO 是生成式引擎优化（Generative Engine Optimization）：让品牌更容易出现在 AI 生成的回答里，并被当作可信来源引用。它和 SEO 是两件事，衡图两个都做。
            </SectionIntro>

            <div className="grid gap-4 md:grid-cols-2 sm:gap-5">
              {comparisons.map(
                ({ icon: Icon, title, description, items }, index) => (
                  <Reveal key={title} order={index + 1}>
                    <article
                      className={`${panelClass} flex flex-col lg:p-10`}
                    >
                      <div className="flex items-center gap-4">
                        <span className={iconClass}>
                          <Icon
                            aria-hidden="true"
                            className="size-[22px]"
                            strokeWidth={1.75}
                          />
                        </span>
                        <h3 className={cardTitleClass}>{title}</h3>
                      </div>

                      <p className={`${bodyClass} mt-5 mb-7`}>
                        {description}
                      </p>

                      <ul className="mt-auto space-y-3 border-t border-black/[0.07] pt-6">
                        {items.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-3 text-[15px] leading-7"
                          >
                            <span
                              aria-hidden="true"
                              className="mt-[11px] size-1.5 shrink-0 rounded-full bg-[#0071e3]"
                            />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </article>
                  </Reveal>
                ),
              )}
            </div>
          </section>

          <section aria-labelledby="geo-platforms">
            <SectionIntro
              id="geo-platforms"
              eyebrow="监测平台"
              title="演示报告覆盖的平台"
            >
              <span className="mb-1 block font-medium text-[#1d1d1f]">
                提及 · 引用 · 可见度
              </span>
              当前可保存监测配置并预览演示报告。实际支持的平台以真实监测接口开通时为准。
            </SectionIntro>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-6">
              {platforms.map(({ name }, index) => (
                <Reveal key={name} order={index}>
                  <article className="flex h-full items-center justify-center rounded-[16px] border border-black/[0.065] bg-white px-2 py-3.5 text-center sm:rounded-[22px] sm:py-6">
                    <h3 className="text-base font-semibold tracking-[-0.03em] sm:text-xl">
                      {name}
                    </h3>
                  </article>
                </Reveal>
              ))}
            </div>
          </section>

          <section
            id="report"
            aria-labelledby="geo-report"
            className="scroll-mt-28"
          >
            <SectionIntro
              id="geo-report"
              eyebrow="报告包含什么"
              title="不只给分数，"
              secondLine="还告诉你差距在哪。"
            >
              下面三块和控制台报告页结构一致；数字为
              <strong className="font-semibold text-[#0071e3]">
                演示数据
              </strong>
              ，只示意长什么样。
            </SectionIntro>

            <div className="grid items-stretch gap-4 sm:gap-5 lg:grid-cols-3">
              {reportSections.map(({ title, description, parts }, index) => (
                <Reveal
                  key={title}
                  order={index}
                  className="h-full min-w-0 [&>*]:h-full"
                >
                  <article className={`${panelClass} flex flex-col`}>
                    <h3 className={`${cardTitleClass} flex items-center gap-2.5`}>
                      {title}
                      {parts ? (
                        <span className="shrink-0 rounded-full bg-[#f5f5f7] px-2.5 py-1 text-xs font-medium tracking-normal text-[#6e6e73]">
                          示意
                        </span>
                      ) : null}
                    </h3>

                    <p className={`${bodyClass} mt-4 mb-8`}>
                      {description}
                    </p>

                    <div className="mt-auto border-t border-black/[0.07] pt-6">
                      {parts === competitorShares ? (
                        <div className="space-y-1.5 rounded-2xl bg-[#f5f5f7] p-4">
                          <p className="text-xs font-medium text-[#6e6e73]">
                            演示解读
                          </p>
                          <p className="text-[15px] leading-6">
                            你的提及份额比{competitorShares[1].label} 低{" "}
                            <strong className="font-semibold whitespace-nowrap text-[#0071e3] tabular-nums">
                              {competitorShares[1].value -
                                competitorShares[0].value}{" "}
                              个百分点
                            </strong>
                            。
                          </p>
                        </div>
                      ) : parts ? (
                        <Distribution parts={parts} />
                      ) : (
                        <ul className="space-y-3">
                          {citationSources.map((source) => (
                            <li
                              key={source}
                              className="flex items-center justify-between gap-4 text-sm"
                            >
                              <span className="font-medium">{source}</span>
                              <span className="rounded-full bg-[#f5f5f7] px-3 py-1 text-xs text-[#6e6e73]">
                                示意
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </article>
                </Reveal>
              ))}
            </div>

            <Reveal order={2}>
              <p className="mt-6 max-w-4xl text-[15px] leading-[1.85] text-[#6e6e73] sm:mt-8 sm:text-base">
                另外还有提及与引用趋势、各平台表现表（提及 / 引用 / 平均排名 / 可见度）和每个监测问题的表现，都在同一份报告里。
              </p>
            </Reveal>
          </section>

          <section aria-labelledby="geo-content">
            <SectionIntro
              id="geo-content"
              eyebrow="补内容与复盘"
              title="发现问题之后，"
              secondLine="有草稿、有月报、有账本。"
            />

            <div className="grid items-stretch gap-4 sm:gap-5 lg:grid-cols-3">
              {contentTools.map(
                ({ icon: Icon, title, description }, index) => (
                  <Reveal
                    key={title}
                    order={index}
                    className="h-full min-w-0 [&>*]:h-full"
                  >
                    <article className={panelClass}>
                      <div className={iconClass}>
                        <Icon
                          aria-hidden="true"
                          className="size-[22px]"
                          strokeWidth={1.75}
                        />
                      </div>

                      <h3 className={`${cardTitleClass} mt-6`}>
                        {title}
                      </h3>
                      <p className={`${bodyClass} mt-4`}>
                        {description}
                      </p>
                    </article>
                  </Reveal>
                ),
              )}
            </div>

            <Reveal order={2}>
              <ul className="mt-5 flex flex-wrap gap-3 sm:gap-4">
                {platforms
                  .filter(({ draft }) => draft)
                  .map(({ name }) => (
                    <li
                      key={name}
                      className="inline-flex items-center gap-2 rounded-full border border-black/[0.065] bg-white px-4 py-3 text-sm sm:px-5"
                    >
                      <span className="font-medium">{name}</span>
                      <span className="text-[#6e6e73]">适配草稿</span>
                    </li>
                  ))}
              </ul>
            </Reveal>
          </section>

          <section
            id="geo-setup"
            aria-labelledby="geo-start"
            className="scroll-mt-28"
          >
            <SectionIntro
              id="geo-start"
              eyebrow="怎么开始"
              title="三步配置并预览 GEO 报告"
            >
              GEO 在控制台里和建站、后台、询盘是同一个入口，不用另开账号。
            </SectionIntro>

            <ol className="grid items-stretch gap-4 sm:gap-5 md:grid-cols-3">
              {steps.map(({ number, title, description }, index) => (
                <li key={number} className="h-full min-w-0">
                  <Reveal order={index} className="h-full [&>*]:h-full">
                    <article className="h-full rounded-[26px] border border-black/[0.065] bg-white p-6 sm:p-7">
                      <span className="flex size-10 items-center justify-center rounded-full bg-[#0071e3] text-base font-semibold text-white tabular-nums">
                        {number}
                      </span>
                      <h3 className="mt-6 text-xl font-semibold tracking-[-0.03em]">
                        {title}
                      </h3>
                      <p className="mt-3 text-[15px] leading-[1.85] text-[#6e6e73]">
                        {description}
                      </p>
                    </article>
                  </Reveal>
                </li>
              ))}
            </ol>

            <Reveal order={2}>
              <aside
                aria-labelledby="geo-monitoring-status"
                className="mt-5 flex items-start gap-3 text-[15px] leading-[1.85] text-[#6e6e73]"
              >
                <Info aria-hidden="true" className="mt-1 size-5 shrink-0" />
                <div>
                  <h3 id="geo-monitoring-status" className="font-semibold">
                    真实监测接口待开通
                  </h3>
                  <p className="mt-1">
                    真实监测接口开通后，报告自动切换为真实数据；开通前不收费、不承诺效果。
                  </p>
                </div>
              </aside>

              <div className="mt-8 sm:mt-10">
                <ConsoleLink />
              </div>
            </Reveal>
          </section>

          <section
            aria-labelledby="geo-faq"
            className="grid items-start gap-2 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16"
          >
            <div className="lg:sticky lg:top-32">
              <SectionIntro
                id="geo-faq"
                eyebrow="常见问题"
                title="先把疑问说清。"
              />
            </div>

            <div className="min-w-0 space-y-3">
              {questions.map(({ question, answer }, index) => (
                <Reveal key={question} order={index % 4}>
                  <details
                    open={index === 0}
                    className="group rounded-[22px] border border-black/[0.065] bg-white transition-[border-color,box-shadow] duration-300 hover:border-black/[0.12] open:shadow-[0_12px_36px_-20px_rgba(29,29,31,0.16)] sm:rounded-[26px]"
                  >
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-[inherit] px-5 py-5 text-[17px] font-semibold leading-[1.55] tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] sm:gap-5 sm:px-7 sm:py-6 sm:text-[19px] [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 text-balance">{question}</span>

                      <span
                        aria-hidden="true"
                        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#f5f5f7] text-[#6e6e73] transition-colors duration-300 group-open:bg-[#0071e3] group-open:text-white"
                      >
                        <Plus className="size-[18px] transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none" />
                      </span>
                    </summary>

                    <div className="px-5 pb-6 sm:px-7 sm:pb-7">
                      <p className="border-t border-black/[0.06] pt-5 text-base leading-[1.9] text-[#6e6e73]">
                        {answer}
                      </p>
                    </div>
                  </details>
                </Reveal>
              ))}
            </div>
          </section>
        </div>

        <Reveal>
          <section className="relative isolate my-24 overflow-hidden rounded-[32px] border border-black/[0.065] bg-white px-5 py-20 text-center sm:my-32 sm:rounded-[40px] sm:px-10 sm:py-24 lg:my-40 lg:py-28">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_110%,rgba(0,113,227,0.11),transparent_65%)]"
            />

            <h2 className="text-[clamp(1.8rem,7.4vw,3.75rem)] font-semibold leading-[1.2] tracking-[-0.05em]">
              配置监测，
              <span className="text-[#0071e3]">预览报告</span>
            </h2>

            <p className="mx-auto mt-6 max-w-[560px] text-[17px] leading-[1.85] text-[#6e6e73] sm:text-lg">
              进控制台配好品牌词、监测问题和竞品，先预览报告结构；真实数据开通后自动切换。
            </p>

            <div className="mt-8 sm:mt-10">
              <ConsoleLink />
            </div>
          </section>
        </Reveal>
      </main>

      <SiteFooter />
    </div>
  );
}
