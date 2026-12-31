"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  Check,
  ChevronRight,
  Globe2,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  MessagesSquare,
  Palette,
  Search,
  Sparkles,
} from "lucide-react";

import { SiteHeader } from "@/components/site-header";
import {
  HomeScrollStage,
  SectionReveal,
  type RevealRange,
} from "@/components/home-scroll-stage";
import { cn } from "@/lib/utils";
import { SiteFooter } from "../components/site-footer";

const container =
  "mx-auto w-full max-w-[1200px] px-5";

const surface =
  "rounded-[24px] border border-[#1d1d1f]/[0.08] bg-white";

const sectionTitle =
  "text-[34px] font-semibold leading-[1.16] tracking-[-0.035em] text-[#1d1d1f] md:landscape:text-[clamp(48px,3.7vw,56px)]";

const discoveryTitle =
  "mt-4 text-[32px] font-semibold leading-[1.22] tracking-[-0.035em] text-balance text-[#1d1d1f] md:landscape:text-[clamp(32px,3.45vw,48px)]";

const bodyText =
  "text-base leading-[1.75] text-[#6e6e73] md:landscape:text-[17px]";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]";

const capabilities = [
  {
    icon: Sparkles,
    title: "AI 建站",
    description:
      "上传公司介绍、产品资料和图片，AI 据此组织栏目、编排内容，生成完整网站。",
    status: "已上线",
  },
  {
    icon: LayoutDashboard,
    title: "CMS 后台 + AI 助手",
    description:
      "随时在后台更新产品、图片和公司动态，也可以让 AI 助手协助修改文案。",
    status: "已上线",
  },
  {
    icon: Globe2,
    title: "托管与询盘",
    description:
      "首次公开发布前需开通托管服务；发布后，访客提交的询盘可以直接在后台查看和跟进。",
    status: "已上线",
  },
  {
    icon: Search,
    title: "SEO 优化",
    description:
      "整理页面标题、描述和内容结构，让搜索引擎更容易理解网站里的信息。",
    status: "已上线",
  },
  {
    icon: MessagesSquare,
    title: "GEO",
    description:
      "通过演示数据，了解不同 AI 搜索平台如何在回答中提及你的品牌。",
    status: "演示数据 · 接口预留",
  },
  {
    icon: Palette,
    title: "13 种风格预设",
    description:
      "从不同的配色与版式中选择适合品牌的风格，用自己的材料生成页面。",
    status: null,
  },
] as const;

const geoPlatforms = [
  "豆包",
  "Kimi",
  "DeepSeek",
  "文心一言",
  "千问",
  "元宝",
] as const;

const steps = [
  {
    number: "01",
    title: "上传公司材料",
    description:
      "准备公司介绍、产品资料和图片，告诉我们你的业务，以及希望展示的内容。",
    items: ["公司介绍与业务说明", "产品资料与图片", "联系方式与目标客户"],
  },
  {
    number: "02",
    title: "AI 生成网站",
    description:
      "AI 根据材料规划栏目、整理文案、编排图文，生成可以完整预览的网站。",
    items: ["按材料规划栏目结构", "从 13 种风格预设中选版式", "生成后可完整预览、逐页修改"],
  },
  {
    number: "03",
    title: "开通托管后发布",
    description:
      "逐页检查并修改内容和图片，由你确认后再发布。生成和预览不等于上线；首次公开发布前需开通托管服务，再正式发布。",
    items: ["你确认内容后才发布", "发布后用 CMS 后台 + AI 助手维护", "访客询盘在后台查看跟进"],
  },
] as const;

function StepVisual({ index }: { index: number }) {
  if (index === 0) {
    return (
      <div aria-hidden="true" className="flex h-full flex-col justify-center gap-2 px-5">
        {["公司介绍.pdf", "产品资料.docx", "产品图片 ×12"].map((name) => (
          <div key={name} className="flex items-center gap-2.5 rounded-lg bg-white px-3 py-2 text-[12px] font-medium text-[#424245] shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <span className="size-1.5 shrink-0 rounded-full bg-[#0071e3]" />
            {name}
          </div>
        ))}
      </div>
    );
  }
  if (index === 1) {
    return (
      <div aria-hidden="true" className="flex h-full items-center justify-center px-5">
        <div className="w-full max-w-[220px] overflow-hidden rounded-lg bg-white shadow-[0_1px_3px_rgba(0,0,0,0.07)]">
          <div className="flex gap-1 border-b border-[#1d1d1f]/[0.06] px-2.5 py-1.5">
            <span className="size-1.5 rounded-full bg-[#d2d2d7]" />
            <span className="size-1.5 rounded-full bg-[#d2d2d7]" />
            <span className="size-1.5 rounded-full bg-[#d2d2d7]" />
          </div>
          <div className="space-y-1.5 px-3 py-2.5">
            <div className="h-2 w-3/5 rounded bg-[#1d1d1f]/80" />
            <div className="h-1.5 w-4/5 rounded bg-[#d2d2d7]" />
            <div className="flex gap-1.5 pt-1">
              <div className="h-7 flex-1 rounded bg-[#edf4fc]" />
              <div className="h-7 flex-1 rounded bg-[#f5f5f7]" />
              <div className="h-7 flex-1 rounded bg-[#f5f5f7]" />
            </div>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div aria-hidden="true" className="flex h-full flex-col items-center justify-center gap-2.5 px-5">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f5ee] px-3 py-1 text-[12px] font-semibold text-[#1e7a46]">
        <Check className="size-3.5" strokeWidth={2.4} />
        已确认 · 可发布
      </span>
      <div className="h-1.5 w-40 overflow-hidden rounded-full bg-[#e8e8ed]">
        <div className="h-full w-full rounded-full bg-[#30b46c]" />
      </div>
      <span className="text-[12px] text-[#6e6e73]">CMS 后台随时更新内容</span>
    </div>
  );
}

const discoveryLinks = [
  {
    href: "/styles",
    icon: Layers,
    title: "浏览 13 种风格预设",
    description: "看看不同的配色、布局和视觉气质。",
    iconClassName: "bg-[#edf4fc] text-[#326da9]",
  },
  {
    href: "/industries",
    icon: LayoutGrid,
    title: "按行业查看",
    description: "了解产品、服务和联系方式如何安排。",
    iconClassName: "bg-[#edf3ef] text-[#46715d]",
  },
] as const;

const motionQuery =
  "(prefers-reduced-motion: no-preference)";

function subscribeToMotionPreference(
  onChange: () => void,
): () => void {
  if (typeof window.matchMedia !== "function") {
    return () => undefined;
  }

  const query = window.matchMedia(motionQuery);

  if (typeof query.addEventListener !== "function") {
    return () => undefined;
  }

  query.addEventListener("change", onChange);

  return () => {
    query.removeEventListener("change", onChange);
  };
}

function getMotionPreference(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function" ||
    typeof window.ResizeObserver === "undefined" ||
    typeof window.CSS === "undefined"
  ) {
    return false;
  }

  return (
    window.matchMedia(motionQuery).matches &&
    window.CSS.supports("height", "100svh") &&
    window.CSS.supports("width", "1cqw") &&
    window.CSS.supports("position", "sticky") &&
    window.CSS.supports("overflow", "clip")
  );
}

function getStaticMotionPreference(): boolean {
  return false;
}

function MoreLink({
  href,
  children,
  className,
}: {
  href: string;
  children: string;
  className?: string;
}) {
  return (
    <a
      href={href}
      className={cn(
        "group sa-press inline-flex min-h-11 shrink-0 items-center gap-1 rounded-sm text-[15px] font-medium text-[#0071e3] hover:underline hover:underline-offset-4 sm:text-base",
        focusRing,
        className,
      )}
    >
      {children}

      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:translate-x-0.5"
        strokeWidth={1.9}
      />
    </a>
  );
}

function Capabilities() {
  return (
    <section
      id="capabilities"
      aria-labelledby="capabilities-title"
      className={cn(
        container,
        "pb-20 md:landscape:pb-24",
      )}
    >
      <SectionReveal
        range={[0, 0.55, 16]}
        className="mb-8 md:landscape:mb-11"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <h2
            id="capabilities-title"
            className={sectionTitle}
          >
            能力总览
          </h2>

          <MoreLink href="/capabilities">
            查看全部能力
          </MoreLink>
        </div>
      </SectionReveal>

      {/* Taste：横屏只加大行间距一处（不叠加首行 margin），移动端间距不变 */}
      <div className="grid grid-cols-1 gap-x-5 gap-y-5 md:landscape:grid-cols-3 md:landscape:gap-y-7">
        {capabilities.map((capability, index) => {
          const Icon = capability.icon;
          const column = index % 3;

          const range: RevealRange = [
            0.06 + column * 0.1,
            0.68 + column * 0.1,
            22,
            0.986,
          ];

          return (
            <SectionReveal
              key={capability.title}
              range={range}
              mobile={[0, 0.65, 16]}
              className="h-full"
            >
              <article
                className={cn(
                  surface,
                  "sa-capability flex h-full min-w-0 flex-col p-6 md:landscape:min-h-[268px] md:landscape:p-7 lg:landscape:p-8",
                )}
              >
                <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
                  <Icon
                    aria-hidden="true"
                    className="size-7 shrink-0 text-[#0071e3]"
                    strokeWidth={1.6}
                  />

                  {capability.status !== null && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium leading-relaxed text-[#6e6e73]">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          capability.status === "已上线"
                            ? "bg-[#36825e]"
                            : "bg-[#ae8a4c]",
                        )}
                      />

                      {capability.status}
                    </span>
                  )}
                </div>

                <h3 className="mt-6 text-[21px] font-semibold leading-snug tracking-[-0.025em] text-[#1d1d1f] md:landscape:mt-10 md:landscape:text-[24px]">
                  {capability.title}
                </h3>

                <p className={cn(bodyText, "mt-3")}>
                  {capability.description}
                </p>
              </article>
            </SectionReveal>
          );
        })}
      </div>
    </section>
  );
}

function GeoDiscovery() {
  return (
    <section
      aria-labelledby="geo-title"
      className="flex min-w-0 flex-col"
    >
      <SectionReveal range={[0, 0.58, 18]}>
        <p className="text-sm font-semibold tracking-[0.04em] text-[#0071e3]">
          GEO · AI 搜索可见度
        </p>

        <h2
          id="geo-title"
          className={discoveryTitle}
        >
          AI 如何提到你的品牌？
        </h2>

        <p className={cn(bodyText, "mt-5")}>
          通过演示数据，查看不同平台的 AI 回答中，品牌和产品信息会怎样呈现。
        </p>
      </SectionReveal>

      <SectionReveal
        range={[0.06, 0.68, 20]}
        className="mt-8"
      >
        <ul
          aria-label="GEO 演示平台"
          aria-describedby="geo-disclosure"
          className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(5.75rem,calc((100%_-_2px)/3))),1fr))] gap-px overflow-hidden rounded-[24px] border border-[#1d1d1f]/[0.08] bg-[#1d1d1f]/[0.08]"
        >
          {geoPlatforms.map((platform, index) => {
            const range: RevealRange = [
              0.08 + index * 0.05,
              0.5 + index * 0.05,
              8,
            ];

            return (
              <li
                key={platform}
                className="min-w-0 bg-white"
              >
                <SectionReveal
                  range={range}
                  className="h-full"
                  innerClassName="flex min-h-[58px] items-center justify-center px-1 py-3 text-center text-[13px] font-medium text-[#1d1d1f] sm:min-h-[64px] sm:text-[15px]"
                >
                  {platform}
                </SectionReveal>
              </li>
            );
          })}
        </ul>

        <p
          id="geo-disclosure"
          className="mt-5 text-[13px] leading-[1.8] text-[#6e6e73] sm:text-sm"
        >
          目前仅展示演示数据，接口已预留。开通前不收费，不承诺排名。
        </p>

        <div className="mt-4">
          <MoreLink href="/geo">
            查看 GEO 演示
          </MoreLink>
        </div>
      </SectionReveal>
    </section>
  );
}

function StyleDiscovery() {
  return (
    <section
      aria-labelledby="styles-title"
      className="min-w-0 border-t border-[#1d1d1f]/[0.08] pt-16 md:landscape:border-t-0 md:landscape:pt-0"
    >
      <SectionReveal
        range={[0.15, 0.77, 20]}
        mobile={[0, 0.65, 18]}
      >
        <p className="text-sm font-semibold tracking-[0.04em] text-[#0071e3]">
          风格与行业
        </p>

        <h2
          id="styles-title"
          className={discoveryTitle}
        >
          找到适合你的呈现方式
        </h2>

        <p className={cn(bodyText, "mt-5")}>
          从行业示例了解如何组织业务内容，再选择与品牌相符的配色和版式。
        </p>

        <SectionReveal
          range={[0.2, 0.85, 0, 0.985]}
          mobile={[0.08, 0.7, 0, 0.985]}
          className="mt-8"
        >
          <div className="divide-y divide-[#1d1d1f]/[0.08] border-y border-[#1d1d1f]/[0.08]">
            {discoveryLinks.map((entry) => {
              const Icon = entry.icon;

              return (
                <a
                  key={entry.href}
                  href={entry.href}
                  className={cn(
                    "group sa-press flex items-center gap-4 rounded-sm py-5 sm:gap-5 sm:py-6",
                    focusRing,
                  )}
                >
                  <div
                    aria-hidden="true"
                    className={cn(
                      "flex size-12 shrink-0 items-center justify-center rounded-xl",
                      entry.iconClassName,
                    )}
                  >
                    <Icon
                      className="size-6"
                      strokeWidth={1.6}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3 className="text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[#1d1d1f] transition-colors duration-200 group-hover:text-[#0071e3]">
                      {entry.title}
                    </h3>

                    <p className="mt-1 text-sm leading-relaxed text-[#6e6e73]">
                      {entry.description}
                    </p>
                  </div>

                  <ChevronRight
                    aria-hidden="true"
                    className="size-5 shrink-0 text-[#6e6e73] motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:translate-x-1"
                    strokeWidth={1.7}
                  />
                </a>
              );
            })}
          </div>
        </SectionReveal>
      </SectionReveal>
    </section>
  );
}

function Discovery() {
  return (
    <div className="border-y border-[#1d1d1f]/[0.08]">
      <div
        className={cn(
          container,
          // Taste：横屏只加大列间距，纵向与移动端 gap-16 不变
          "grid grid-cols-1 gap-x-16 gap-y-16 py-20 md:landscape:grid-cols-2 md:landscape:gap-x-20 md:landscape:py-28",
        )}
      >
        <GeoDiscovery />
        <StyleDiscovery />
      </div>
    </div>
  );
}

function Process() {
  return (
    <section
      id="process"
      aria-labelledby="process-title"
      className={cn(
        container,
        "py-16 md:landscape:py-20",
      )}
    >
      <SectionReveal
        range={[0, 0.55, 16]}
        className="mb-8 md:landscape:mb-11"
      >
        <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
          <div>
            <h2
              id="process-title"
              className={sectionTitle}
            >
              从材料到上线
            </h2>
            <p className={cn(bodyText, "mt-3 max-w-[560px]")}>
              三步走完：给材料、看预览、你确认后发布。每一步你都能检查和修改，不确认不上线。
            </p>
          </div>

          <MoreLink href="/process">
            了解完整流程
          </MoreLink>
        </div>
      </SectionReveal>

      <ol className="grid grid-cols-1 gap-5 md:landscape:grid-cols-3">
        {steps.map((step, index) => {
          const range: RevealRange = [
            0.06 + index * 0.13,
            0.64 + index * 0.13,
            20,
          ];

          return (
            <li
              key={step.number}
              className="h-full min-w-0"
            >
              <SectionReveal
                range={range}
                mobile={[0, 0.65, 16]}
                className="h-full"
              >
                <article
                  className={cn(
                    surface,
                    "flex h-full min-w-0 flex-col p-6 md:landscape:p-7 lg:landscape:p-8",
                  )}
                >
                  <div className="flex items-start justify-between gap-4">
                    <span
                      aria-hidden="true"
                      className="text-[40px] font-semibold leading-none tracking-[-0.055em] text-[#1d1d1f]/[0.18] tabular-nums md:landscape:text-[48px]"
                    >
                      {step.number}
                    </span>
                    {index < steps.length - 1 && (
                      <ChevronRight aria-hidden="true" className="mt-2 hidden size-5 text-[#c7c7cc] md:landscape:block" strokeWidth={2} />
                    )}
                  </div>

                  <div className="mt-5 h-[132px] shrink-0 overflow-hidden rounded-2xl bg-[#f5f5f7]">
                    <StepVisual index={index} />
                  </div>

                  <h3 className="mt-6 text-[22px] font-semibold leading-snug tracking-[-0.025em] text-[#1d1d1f] md:landscape:text-[24px]">
                    {step.title}
                  </h3>

                  <p className={cn(bodyText, "mt-3")}>
                    {step.description}
                  </p>

                  <ul className="mt-5 space-y-2.5 border-t border-[#1d1d1f]/[0.06] pt-5">
                    {step.items.map((item) => (
                      <li key={item} className="flex items-start gap-2.5 text-[14px] leading-relaxed text-[#424245]">
                        <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[#0071e3]" strokeWidth={2.2} />
                        {item}
                      </li>
                    ))}
                  </ul>
                </article>
              </SectionReveal>
            </li>
          );
        })}
      </ol>

      <SectionReveal
        range={[0.38, 0.95, 12]}
        mobile={[0, 0.65, 12]}
        className="mt-10 md:landscape:mt-12"
      >
        <div className="flex flex-col items-center text-center">
          <a
            href="/console"
            className={cn(
              // 裸 transition（all）收紧为背景色+scale；Tailwind v4 的 scale 是独立属性，过渡里要写 scale
              "inline-flex min-h-12 items-center justify-center rounded-full bg-[#1d1d1f] px-8 text-[16px] font-semibold text-white transition-[background-color,scale] duration-200 ease-out hover:bg-black motion-safe:active:scale-[0.97]",
              focusRing,
            )}
          >
            开始建站
          </a>

          <p className="mt-4 text-[13px] leading-relaxed text-[#6e6e73] sm:text-sm">
            价格待定 · 先注册生成预览，确认满意后再开通托管发布
          </p>
        </div>
      </SectionReveal>
    </section>
  );
}

export default function HomePage() {
  const headerRef = useRef<HTMLDivElement>(null);

  // 静态导出与首次水合均使用完整自然流页面。
  // 浏览器确认偏好和布局能力后，舞台再决定是否启用固定滚动。
  const animated = useSyncExternalStore(
    subscribeToMotionPreference,
    getMotionPreference,
    getStaticMotionPreference,
  );

  // 首屏纯视频零汉字：导航滚动后才淡入。
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => {
      const t = Math.min(1, Math.max(0, (window.scrollY / window.innerHeight - 0.32) / 0.28));
      el.style.opacity = String(t);
      el.style.visibility = t <= 0 ? "hidden" : "visible";
      el.style.pointerEvents = t > 0.85 ? "auto" : "none";
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <div className="min-h-screen overflow-x-clip bg-[#f6f6f4] text-[#1d1d1f] antialiased">
      <a
        href="#main-content"
        className={cn(
          "sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:shadow-lg",
          focusRing,
        )}
      >
        跳至主要内容
      </a>

      <a
        href="#capabilities"
        className={cn(
          "sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:shadow-lg",
          focusRing,
        )}
      >
        跳过滚动演示，查看能力总览
      </a>

      <div
        ref={headerRef}
        className="fixed inset-x-0 top-0 z-50" style={{ opacity: 0, visibility: "hidden", pointerEvents: "none" }}
      >
        <SiteHeader variant="home" />
      </div>

      <main id="main-content">
        <HomeScrollStage
          animated={animated}
          headerRef={headerRef}
        >
          <Capabilities />
          <Discovery />
          <Process />
        </HomeScrollStage>
      </main>

      <SiteFooter />
    </div>
  );
}
