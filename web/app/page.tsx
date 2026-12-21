"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { BorderBeam } from "border-beam";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Globe2,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Maximize2,
  MessagesSquare,
  Palette,
  Pause,
  Play,
  Search,
  Sparkles,
} from "lucide-react";

import { SiteHeader } from "@/components/site-header";
import { InView } from "@/components/motion-primitives/in-view";
import { TextEffect } from "@/components/motion-primitives/text-effect";
import { HaloButton } from "@/components/ui/halo-button";
import { cn } from "@/lib/utils";
import { SiteFooter } from "../components/site-footer";

const container = "mx-auto w-full max-w-[1200px] px-5 sm:px-8 lg:px-10";

const surface =
  "rounded-[1.5rem] border border-border/70 bg-white";

const sectionTitle =
  "text-[1.875rem] font-semibold leading-[1.2] tracking-[-0.04em] text-foreground sm:text-[2.5rem] lg:text-[2.875rem]";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary";

const heroDescription =
  "上传材料，AI 生成可预览的网站；预览不等于上线，首次公开发布前需开通托管服务。";

const heroDescriptionClass =
  "mx-auto mt-5 max-w-[20em] text-[17px] leading-[1.7] tracking-[-0.01em] text-[#6e6e73] sm:mt-6 sm:max-w-none sm:text-xl lg:text-[22px]";

const heroPoints = [
  "开通托管后发布",
  "不编造事实",
  "自带后台 + AI 助手",
] as const;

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
    title: "12 种风格预设",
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
  },
  {
    number: "02",
    title: "AI 生成网站",
    description:
      "AI 根据材料规划栏目、整理文案、编排图文，生成可以完整预览的网站。",
  },
  {
    number: "03",
    title: "开通托管后发布",
    description:
      "逐页检查并修改内容和图片，由你确认后再发布。生成和预览不等于上线；首次公开发布前需开通托管服务，再正式发布。",
  },
] as const;


const motionQuery = "(prefers-reduced-motion: no-preference)";

function subscribeToMotionPreference(onChange: () => void) {
  const query = window.matchMedia(motionQuery);

  query.addEventListener("change", onChange);

  return () => {
    query.removeEventListener("change", onChange);
  };
}

function getMotionPreference() {
  return window.matchMedia(motionQuery).matches;
}

function getStaticMotionPreference() {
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
        "group inline-flex min-h-11 items-center gap-1 rounded-sm text-[15px] font-medium text-[#0066cc] hover:underline hover:underline-offset-4 sm:text-base",
        focusRing,
        className,
      )}
    >
      {children}
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5"
        strokeWidth={2}
      />
    </a>
  );
}

function HeroBackground({ animated }: { animated: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  function togglePlayback() {
    const video = videoRef.current;

    if (!video) return;

    if (video.paused) {
      void video.play().catch(() => {
        setPlaying(false);
      });
    } else {
      video.pause();
    }
  }

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-background bg-[url('/hero-poster.jpg')] bg-cover bg-center"
      >
        {animated && !failed && (
          <video
            ref={videoRef}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            poster="/hero-poster.jpg"
            src="/hero.mp4"
            tabIndex={-1}
            onPlaying={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => setFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        )}

        <div className="absolute inset-x-0 bottom-0 h-[24%] bg-linear-to-b from-transparent to-background" />
      </div>

      {animated && !failed && (
        <button
          type="button"
          aria-label={playing ? "暂停背景视频" : "播放背景视频"}
          title={playing ? "暂停背景视频" : "播放背景视频"}
          onClick={togglePlayback}
          className={cn(
            "absolute right-5 bottom-[calc(var(--peek)+0.75rem)] inline-flex size-10 items-center justify-center rounded-full border border-black/10 bg-white text-muted-foreground transition-colors hover:border-black/20 hover:text-foreground sm:right-8 sm:bottom-[calc(var(--peek)+1rem)] lg:right-12",
            focusRing,
          )}
        >
          {playing ? (
            <Pause
              aria-hidden="true"
              className="size-3.5 fill-current"
              strokeWidth={1.5}
            />
          ) : (
            <Play
              aria-hidden="true"
              className="ml-0.5 size-3.5 fill-current"
              strokeWidth={1.5}
            />
          )}
        </button>
      )}
    </>
  );
}

function Hero({ animated }: { animated: boolean }) {
  const router = useRouter();

  return (
    <section
      aria-labelledby="hero-title"
      className="relative isolate flex flex-col items-center justify-center overflow-hidden px-5 pt-28 pb-[calc(var(--peek)+4rem)] text-center sm:min-h-screen sm:min-h-svh sm:px-8 sm:pt-32 sm:pb-[calc(var(--peek)+4.5rem)] lg:pt-36"
    >
      <HeroBackground animated={animated} />

      <div className="mx-auto w-full max-w-[1360px]">
        <p className="mb-4 text-sm font-semibold tracking-[0.12em] text-[#0066cc] sm:mb-5 sm:text-base">
          全自动托管建站
        </p>

        <h1
          id="hero-title"
          className="text-[clamp(1.875rem,10.4vw,4.5rem)] font-semibold leading-[1.16] tracking-[-0.045em] text-foreground lg:text-[clamp(3.75rem,5.95vw,5.5rem)] lg:leading-[1.12]"
        >
          <span className="block lg:inline">给材料，AI 建站，</span>
          <span className="block lg:inline">
            你确认<span className="text-primary">上线</span>。
          </span>
        </h1>

        {animated ? (
          <TextEffect
            as="p"
            per="line"
            preset="fade"
            className={heroDescriptionClass}
          >
            {heroDescription}
          </TextEffect>
        ) : (
          <p className={heroDescriptionClass}>{heroDescription}</p>
        )}

        <MoreLink
          href="/packages/"
          className="mt-1 min-h-8 text-[13px] text-[#0071e3] sm:hidden"
        >
          查看服务包
        </MoreLink>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 sm:mt-9 sm:gap-x-7 [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center [&>a]:whitespace-nowrap">
          <HaloButton
            type="button"
            onClick={() => router.push("/console")}
            className={cn(
              "inline-flex h-12 min-w-[132px] shrink-0 items-center justify-center overflow-hidden whitespace-nowrap rounded-full border-0 bg-[#0071e3] bg-none px-6 py-0 text-white shadow-none transition-colors duration-200 hover:bg-[#0068d1] active:bg-[#005ebd] sm:h-[52px] sm:min-w-[148px]",
              // 此实例仅含文字，内部装饰层不再生成独立的胶囊盒。
              "[&_*]:!contents",
              focusRing,
            )}
          >
            <span className="text-base font-medium leading-none text-white sm:text-[17px]">
              开始建站
            </span>
          </HaloButton>

          <MoreLink
            href="/process"
            className="text-base sm:text-[17px]"
          >
            了解运作方式
          </MoreLink>
        </div>

        <ul
          aria-label="建站服务要点"
          className="mt-7 flex flex-wrap items-center justify-center gap-x-3 gap-y-3 text-xs text-[#515154] sm:mt-8 sm:gap-x-7 sm:text-sm"
        >
          {heroPoints.map((point) => (
            <li
              key={point}
              className="inline-flex items-center gap-1 whitespace-nowrap sm:gap-1.5"
            >
              <Check
                aria-hidden="true"
                className="size-3.5 shrink-0 text-[#0066cc] sm:size-4"
                strokeWidth={2}
              />
              {point}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function WorkbenchPreview({ animated }: { animated: boolean }) {
  const preview = (
    <figure className="w-full overflow-hidden rounded-[1.125rem] border border-black/10 bg-white sm:rounded-[1.5rem]">
      <figcaption className="flex min-h-11 items-center justify-between gap-3 border-b border-border/60 px-4 text-[11px] sm:min-h-[52px] sm:px-6 sm:text-[13px]">
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          <LayoutDashboard
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.7}
          />
          控制台工作台
        </span>

        <span className="whitespace-nowrap text-muted-foreground">
          示意界面 / 演示站数据
        </span>
      </figcaption>

      <a
        href="/workbench-shot.webp"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="在新标签页查看控制台工作台示意原图"
        className="block focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-primary sm:hidden"
      >
        <div
          aria-hidden="true"
          className="bg-[#f5f5f7] p-3"
        >
          <div className="overflow-hidden rounded-xl border border-black/10 bg-white shadow-sm">
            <div className="flex h-12 items-center justify-between gap-2 border-b border-black/10 bg-white px-3">
              <span className="inline-flex min-w-0 items-center gap-2 text-[13px] font-medium text-[#1d1d1f]">
                <LayoutDashboard
                  className="size-4 shrink-0 text-[#6e6e73]"
                  strokeWidth={1.7}
                />
                工作台
              </span>

              <span className="inline-flex items-center gap-2">
                <span className="inline-flex size-8 items-center justify-center rounded-lg border border-black/10 bg-white text-[#6e6e73]">
                  <Search className="size-4" strokeWidth={1.8} />
                </span>
                <span className="inline-flex h-8 items-center rounded-lg bg-[#0071e3] px-3 text-xs font-medium text-white">
                  预览网站
                </span>
              </span>
            </div>

            <div className="p-3">
              <article className="rounded-lg border border-black/10 bg-white p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-sm font-semibold tracking-[-0.02em] text-[#1d1d1f]">
                    网站首页
                  </p>

                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#f5f5f7] px-2.5 py-1 text-[11px] font-medium text-[#6e6e73]">
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-[#ae8a4c]"
                    />
                    待确认
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-end gap-2 border-t border-black/10 pt-3">
                  <span className="inline-flex h-8 items-center rounded-lg border border-black/10 px-3 text-xs font-medium text-[#1d1d1f]">
                    预览
                  </span>
                  <span className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0071e3] px-3 text-xs font-medium text-white">
                    编辑
                    <ArrowRight className="size-3.5" strokeWidth={1.8} />
                  </span>
                </div>
              </article>
            </div>
          </div>
        </div>
      </a>

      <a
        href="/workbench-shot.webp"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="在新标签页查看控制台工作台原图"
        className="group relative hidden cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-primary sm:block"
      >
        <img
          src="/workbench-shot.webp"
          alt="衡图控制台工作台截图，展示演示站的项目和内容管理界面"
          loading="eager"
          decoding="async"
          className="mx-auto block h-auto w-full max-w-[960px] sm:[aspect-ratio:auto_16/10]"
        />

        <span
          aria-hidden="true"
          className="absolute right-4 bottom-4 hidden size-10 items-center justify-center rounded-full border border-border/70 bg-white text-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 sm:inline-flex"
        >
          <Maximize2 className="size-4" strokeWidth={1.7} />
        </span>
      </a>
    </figure>
  );

  return (
    <div
      className={cn(
        container,
        "relative z-10 -mt-[var(--peek)]",
      )}
    >
      <div className="overflow-hidden rounded-[1.25rem] bg-white shadow-[0_24px_80px_-30px_rgba(29,38,56,0.23)] sm:rounded-[1.625rem] [&>*]:max-w-full [&>*]:w-full">
        {animated ? (
          <BorderBeam colorVariant="ice" size="line" theme="light">
            {preview}
          </BorderBeam>
        ) : (
          preview
        )}
      </div>
    </div>
  );
}

function Capabilities({ animated }: { animated: boolean }) {
  return (
    <section
      aria-labelledby="capabilities-title"
      className={cn(container, "py-24 sm:py-28 lg:py-36")}
    >
      <div className="mb-8 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 sm:mb-11">
        <h2 id="capabilities-title" className={sectionTitle}>
          能力总览
        </h2>

        <MoreLink href="/capabilities">查看全部能力</MoreLink>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
        {capabilities.map((capability, index) => {
          const Icon = capability.icon;

          const card = (
            <article
              className={cn(
                surface,
                "relative flex h-full min-h-[232px] flex-col overflow-hidden p-6 sm:min-h-[256px] sm:p-7 lg:p-8",
              )}
            >
              <div className="flex min-h-9 items-center justify-between gap-3">
                <Icon
                  aria-hidden="true"
                  className="size-7 shrink-0 text-primary"
                  strokeWidth={1.6}
                />

                {capability.status !== null && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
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

              <h3 className="mt-5 text-[21px] font-semibold leading-snug tracking-[-0.025em] sm:mt-10 sm:text-[23px]">
                {capability.title}
              </h3>

              <p className="mt-3 text-[15px] leading-[1.8] text-muted-foreground">
                {capability.description}
              </p>
            </article>
          );

          if (!animated) {
            return (
              <div key={capability.title} className="h-full min-w-0">
                {card}
              </div>
            );
          }

          return (
            <div key={capability.title} className="h-full min-w-0">
              <InView
                variants={{
                  hidden: { opacity: 0, y: 14 },
                  visible: { opacity: 1, y: 0 },
                }}
                transition={{
                  duration: 0.45,
                  delay: (index % 3) * 0.07,
                  ease: "easeOut",
                }}
                viewOptions={{ once: true, amount: 0.15 }}
              >
                {card}
              </InView>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Discovery() {
  return (
    <div className="border-y border-border/60 bg-white">
      <div
        className={cn(
          container,
          "grid divide-y divide-border/70 lg:grid-cols-2 lg:divide-x lg:divide-y-0 lg:py-24",
        )}
      >
        <section
          aria-labelledby="geo-title"
          className="flex flex-col py-16 sm:py-20 lg:py-0 lg:pr-14 xl:pr-20"
        >
          <p className="text-sm font-semibold tracking-[0.04em] text-[#0066cc]">
            GEO · AI 搜索可见度
          </p>

          <h2
            id="geo-title"
            className="mt-4 text-[28px] font-semibold leading-[1.3] tracking-[-0.035em] sm:text-[34px]"
          >
            AI 如何提到你的品牌？
          </h2>

          <p className="mt-4 text-base leading-[1.8] text-muted-foreground">
            通过演示数据，查看不同平台的 AI 回答中，品牌和产品信息会怎样呈现。
          </p>

          <ul
            aria-label="GEO 演示平台"
            className="mt-7 grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60"
          >
            {geoPlatforms.map((platform) => (
              <li
                key={platform}
                className="flex min-h-[54px] items-center justify-center bg-white px-1 text-center text-[13px] font-medium text-foreground sm:min-h-[58px] sm:text-[15px]"
              >
                {platform}
              </li>
            ))}
          </ul>

          <p className="mt-5 text-[13px] leading-[1.8] text-muted-foreground">
            目前仅展示演示数据，接口已预留。开通前不收费，不承诺排名。
          </p>

          <div className="mt-auto pt-5">
            <MoreLink href="/geo">查看 GEO 演示</MoreLink>
          </div>
        </section>

        <section
          aria-labelledby="styles-title"
          className="flex flex-col py-16 sm:py-20 lg:py-0 lg:pl-14 xl:pl-20"
        >
          <p className="text-sm font-semibold tracking-[0.04em] text-[#0066cc]">
            风格与行业
          </p>

          <h2
            id="styles-title"
            className="mt-4 text-[28px] font-semibold leading-[1.3] tracking-[-0.035em] sm:text-[34px]"
          >
            找到适合你的呈现方式
          </h2>

          <p className="mt-4 text-base leading-[1.8] text-muted-foreground">
            从行业示例了解如何组织业务内容，再选择与品牌相符的配色和版式。
          </p>

          <div className="mt-7 divide-y divide-border/60 border-y border-border/60">
            <a
              href="/styles"
              className={cn(
                "group flex items-center gap-4 rounded-sm py-5 sm:gap-5 sm:py-6",
                focusRing,
              )}
            >
              <div
                aria-hidden="true"
                className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-[#edf4fc]"
              >
                <Layers
                  className="size-6 text-[#326da9]"
                  strokeWidth={1.6}
                />
              </div>

              <div className="min-w-0 flex-1">
                <h3 className="text-[17px] font-semibold tracking-[-0.02em] group-hover:text-[#0066cc]">
                  浏览 12 种风格预设
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  看看不同的配色、布局和视觉气质。
                </p>
              </div>

              <ChevronRight
                aria-hidden="true"
                className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 motion-safe:group-hover:translate-x-1"
                strokeWidth={1.7}
              />
            </a>

            <a
              href="/industries"
              className={cn(
                "group flex items-center gap-4 rounded-sm py-5 sm:gap-5 sm:py-6",
                focusRing,
              )}
            >
              <div
                aria-hidden="true"
                className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-[#edf3ef]"
              >
                <LayoutGrid
                  className="size-6 text-[#46715d]"
                  strokeWidth={1.6}
                />
              </div>

              <div className="min-w-0 flex-1">
                <h3 className="text-[17px] font-semibold tracking-[-0.02em] group-hover:text-[#0066cc]">
                  按行业查看
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  了解产品、服务和联系方式如何安排。
                </p>
              </div>

              <ChevronRight
                aria-hidden="true"
                className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 motion-safe:group-hover:translate-x-1"
                strokeWidth={1.7}
              />
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}

function Process() {
  return (
    <section
      aria-labelledby="process-title"
      className={cn(container, "pt-24 sm:pt-28 lg:pt-36")}
    >
      <div className="mb-8 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 sm:mb-11">
        <h2 id="process-title" className={sectionTitle}>
          从材料到上线
        </h2>

        <MoreLink href="/process">了解完整流程</MoreLink>
      </div>

      <ol className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-3">
        {steps.map((step) => (
          <li
            key={step.number}
            className={cn(
              surface,
              "flex h-full flex-col p-7 lg:p-8",
            )}
          >
            <span
              aria-hidden="true"
              className="text-[15px] font-semibold tracking-[0.06em] text-[#0066cc] tabular-nums"
            >
              {step.number}
            </span>

            <h3 className="mt-7 text-[22px] font-semibold leading-snug tracking-[-0.025em] sm:mt-9 sm:text-2xl">
              {step.title}
            </h3>

            <p className="mt-3 text-[15px] leading-[1.8] text-muted-foreground">
              {step.description}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function DemoSite() {
  return (
    <section
      aria-labelledby="demo-title"
      className={cn(container, "py-20 sm:py-24 lg:py-32")}
    >
      <div
        className={cn(
          surface,
          "grid overflow-hidden lg:grid-cols-[0.85fr_1.15fr] lg:items-center",
        )}
      >
        <div className="px-7 pt-10 pb-8 sm:px-12 sm:py-14 lg:px-12 lg:py-20 xl:px-16">
          <p className="text-sm font-semibold tracking-[0.04em] text-[#0066cc]">
            演示站
          </p>

          <h2
            id="demo-title"
            className="mt-4 text-[30px] font-semibold leading-[1.3] tracking-[-0.04em] sm:text-[38px]"
          >
            看看上线后的网站
          </h2>

          <p className="mt-5 max-w-md text-base leading-[1.8] text-muted-foreground">
            打开岚峰演示站，实际浏览首页、栏目和内容页面，看看访问者能看到什么。
          </p>

          <p className="mt-3 text-sm leading-[1.8] text-muted-foreground">
            岚峰为虚构演示站，非客户案例。
          </p>

          <a
            href="https://lanfeng.atcode.asia/"
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "group mt-6 inline-flex min-h-11 items-center gap-1.5 rounded-sm text-base font-medium text-[#0066cc] hover:underline hover:underline-offset-4",
              focusRing,
            )}
          >
            lanfeng.atcode.asia
            <ArrowUpRight
              aria-hidden="true"
              className="size-4 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
              strokeWidth={1.8}
            />
            <span className="sr-only">（在新标签页打开）</span>
          </a>
        </div>

        <div className="flex min-w-0 items-center self-stretch bg-[#edf0f3] px-5 py-7 sm:p-10">
          <a
            href="https://lanfeng.atcode.asia/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="在新标签页打开岚峰虚构演示站"
            className="block w-full min-w-0 overflow-hidden rounded-xl border border-black/10 bg-white shadow-[0_12px_36px_rgba(29,38,56,0.12)] focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-primary sm:rounded-2xl"
          >
            <img
              src="/lanfeng-shot.webp"
              alt="岚峰虚构演示站首页截图"
              loading="lazy"
              decoding="async"
              className="block h-auto w-full object-contain"
            />
          </a>
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  // 静态导出时保留海报和完整正文，浏览器确认动效偏好后再启用视频与动画。
  const animated = useSyncExternalStore(
    subscribeToMotionPreference,
    getMotionPreference,
    getStaticMotionPreference,
  );

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:shadow-lg"
      >
        跳至主要内容
      </a>

      <div className="fixed inset-x-0 top-0 z-50">
        <SiteHeader />
      </div>

      <main
        id="main-content"
        className="[--peek:clamp(5rem,13svh,9rem)] md:[--peek:clamp(7rem,18svh,13rem)]"
      >
        <Hero animated={animated} />
        <WorkbenchPreview animated={animated} />
        <Capabilities animated={animated} />
        <Discovery />
        <Process />
        <DemoSite />
      </main>

      <SiteFooter />
    </div>
  );
}
