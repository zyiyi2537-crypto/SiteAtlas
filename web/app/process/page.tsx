import type { Metadata } from "next"
import Link from "next/link"
import type { ReactNode } from "react"
import { SiteHeader } from "@/components/site-header"
import { InView } from "@/components/motion-primitives/in-view"

export const metadata = {
  title: "自助流程 — 衡图 SiteAtlas：六步从材料到上线",
  description:
    "全程在控制台自助完成，不需要等任何人排期；第 5 步预览确认是硬门槛，没确认绝不发布。",
} satisfies Metadata

const phases = [
  { title: "准备材料", href: "#step-1" },
  { title: "生成与确认", href: "#step-4" },
  { title: "发布托管", href: "#step-6" },
] as const

const steps = [
  {
    number: 1,
    title: "注册账号",
    description:
      "进入控制台注册账号，创建一个网站项目，整个过程在浏览器里完成。",
  },
  {
    number: 2,
    title: "上传材料",
    description:
      "公司介绍、产品资料、图片、联系方式——有什么给什么，不齐也能先开始。",
  },
  {
    number: 3,
    title: "选风格",
    description:
      "从风格卡片里挑一种顺眼的，剩下的排版配色交给系统。",
  },
  {
    number: 4,
    title: "AI 生成",
    description:
      "系统提取材料里的事实、规划页面、用审核过的组件组装网站，并做一轮质量检查。",
  },
  {
    number: 5,
    title: "预览确认",
    description:
      "你逐页看生成结果，哪里不对就让 AI 助手改；没确认，绝不发布。",
  },
  {
    number: 6,
    title: "发布与运营",
    description:
      "一键发布到平台地址。之后用后台和 AI 助手日常维护，询盘在收件箱里等你。",
  },
] as const

const materials = [
  {
    title: "公司介绍",
    description:
      "公司是做什么的、主营业务、成立与所在地等基本信息，有现成文档直接上传。",
    icon: (
      <>
        <path d="M8 4h11l7 7v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
        <path d="M19 4v7h7M11 16h10m-10 5h10M11 11h3" />
      </>
    ),
  },
  {
    title: "产品或服务资料",
    description:
      "产品名称、规格、图片与介绍；图片不够可用明确标注的虚拟图先补位。",
    icon: (
      <>
        <rect x="4" y="5" width="24" height="22" rx="4" />
        <circle cx="11" cy="12" r="2.5" />
        <path d="m5 24 7-7 5 5 4-4 6 6" />
      </>
    ),
  },
  {
    title: "联系方式",
    description:
      "电话、邮箱、地址等访客询盘需要的信息，发布前你逐项核对确认。",
    icon: (
      <>
        <rect x="3" y="6" width="26" height="20" rx="4" />
        <path d="m4 9 10 8a3 3 0 0 0 4 0l10-8M4 24l8-8m16 8-8-8" />
      </>
    ),
  },
] as const

const footerGroups = [
  {
    title: "产品",
    links: [
      ["能力", "/capabilities"],
      ["风格预设", "/styles"],
      ["适用行业", "/industries"],
      ["GEO 可见度", "/geo"],
    ],
  },
  {
    title: "开始使用",
    links: [
      ["自助流程", "/process"],
      ["为什么选衡图", "/compare"],
      ["服务包", "/packages"],
      ["开始建站", "/console"],
      ["登录控制台", "/console"],
    ],
  },
  {
    title: "帮助",
    links: [
      ["常见问题", "/faq"],
      ["咨询留言", "/#contact"],
      ["演示站（虚构试点）", "/#demo"],
      ["回到首页", "/"],
    ],
  },
] as const

const container = "mx-auto w-full max-w-6xl px-5 sm:px-8 lg:px-10"

const eyebrow = "text-base font-semibold tracking-tight text-[#0071e3] sm:text-lg"

const sectionTitle =
  "text-[clamp(1.875rem,8.5vw,3.5rem)] font-semibold leading-[1.16] tracking-[-0.045em] text-[#1d1d1f]"

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]"

function Reveal({
  children,
  index = 0,
}: {
  children: ReactNode
  index?: number
}) {
  return (
    <div className="h-full motion-reduce:transform-none! motion-reduce:opacity-100! noscript:transform-none! noscript:opacity-100!">
      <InView
        variants={{
          hidden: { opacity: 0, y: 18 },
          visible: { opacity: 1, y: 0 },
        }}
        transition={{
          duration: 0.55,
          delay: (index % 3) * 0.08,
          ease: "easeOut",
        }}
        viewOptions={{ once: true }}
      >
        {children}
      </InView>
    </div>
  )
}

function StartLink() {
  return (
    <Link
      href="/console"
      className={`inline-flex min-h-13 items-center justify-center rounded-full bg-[#0071e3] px-8 text-[17px] font-medium text-white transition-[filter,transform] duration-200 hover:brightness-95 motion-safe:active:scale-[0.98] ${focusRing}`}
    >
      开始建站
    </Link>
  )
}

function PhaseNavigation() {
  return (
    <nav
      aria-label="自助流程"
      className="mx-auto mt-9 flex w-fit max-w-full items-center justify-center rounded-full border border-black/[0.07] bg-white p-1.5 shadow-[0_2px_5px_rgba(0,0,0,0.015)] sm:mt-11 sm:p-2"
    >
      {phases.map((phase, index) => (
        <div key={phase.href} className="flex items-center">
          {index > 0 && (
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3 shrink-0 text-[#6e6e73]/50 sm:mx-1 sm:size-4"
            >
              <path d="m6 3 5 5-5 5" />
            </svg>
          )}

          <a
            href={phase.href}
            className={`inline-flex min-h-10 items-center justify-center rounded-full px-2 text-[13px] font-medium whitespace-nowrap text-[#1d1d1f] transition-colors hover:bg-[#f5f5f7] hover:text-[#0071e3] min-[375px]:px-3 min-[375px]:text-sm sm:px-5 sm:text-base ${focusRing}`}
          >
            {phase.title}
          </a>
        </div>
      ))}
    </nav>
  )
}

function ProcessSteps() {
  return (
    <section aria-label="自助流程" className={container}>
      <ol className="grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
        {steps.map((step, index) => {
          const isConfirmation = step.number === 5

          return (
            <li
              key={step.number}
              id={`step-${step.number}`}
              className="min-w-0 scroll-mt-28"
            >
              <Reveal index={index}>
                <article
                  className={`flex h-full flex-col rounded-[28px] border bg-white p-6 transition-shadow duration-300 sm:p-7 lg:p-8 ${
                    isConfirmation
                      ? "border-[#0071e3]/30 shadow-[0_8px_32px_rgba(0,113,227,0.07)]"
                      : "border-black/[0.07] shadow-[0_2px_5px_rgba(0,0,0,0.015)] hover:shadow-[0_12px_36px_rgba(0,0,0,0.055)]"
                  }`}
                >
                  <div className="mb-8 flex items-center justify-between">
                    <span
                      aria-hidden="true"
                      className={`flex size-12 items-center justify-center rounded-full text-[22px] font-semibold tracking-tight tabular-nums ${
                        isConfirmation
                          ? "bg-[#0071e3] text-white"
                          : "bg-[#f5f5f7] text-[#1d1d1f]"
                      }`}
                    >
                      {step.number}
                    </span>

                    {isConfirmation && (
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 32 32"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="size-8 text-[#0071e3]"
                      >
                        <path d="M16 3c4 3 8 4 11 5v8c0 6-5 10-11 13C10 26 5 22 5 16V8c3-1 7-2 11-5Z" />
                        <path d="m11 16 3.5 3.5L21 13" />
                      </svg>
                    )}
                  </div>

                  <h2
                    className={`text-2xl font-semibold tracking-[-0.035em] ${
                      isConfirmation ? "text-[#0071e3]" : "text-[#1d1d1f]"
                    }`}
                  >
                    {step.title}
                  </h2>

                  <p className="mt-3 text-base leading-[1.8] text-pretty text-[#6e6e73]">
                    {step.description}
                  </p>
                </article>
              </Reveal>
            </li>
          )
        })}
      </ol>

      <div className="mt-10 text-center sm:mt-12">
        <StartLink />
      </div>
    </section>
  )
}

function PreparationSection() {
  return (
    <section
      aria-labelledby="preparation-title"
      className={`${container} pt-24 sm:pt-32 lg:pt-36`}
    >
      <div className="mb-10 sm:mb-14">
        <Reveal>
          <p className={eyebrow}>开始前准备</p>
          <h2 id="preparation-title" className={`${sectionTitle} mt-4`}>
            材料有什么给什么，
            <br />
            <span className="text-[#6e6e73]">不齐也能先开始。</span>
          </h2>
        </Reveal>
      </div>

      <ul className="grid gap-4 sm:gap-5 md:grid-cols-3">
        {materials.map((item, index) => (
          <li key={item.title} className="min-w-0">
            <Reveal index={index}>
              <article className="flex h-full flex-col rounded-[28px] border border-black/[0.07] bg-white p-6 shadow-[0_2px_5px_rgba(0,0,0,0.015)] transition-shadow duration-300 hover:shadow-[0_12px_36px_rgba(0,0,0,0.055)] sm:p-7 lg:p-8">
                <div className="mb-7 flex size-14 items-center justify-center rounded-[18px] bg-[#0071e3]/[0.065] text-[#0071e3]">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 32 32"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.7}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-8"
                  >
                    {item.icon}
                  </svg>
                </div>

                <h3 className="text-2xl font-semibold tracking-[-0.035em] text-[#1d1d1f]">
                  {item.title}
                </h3>
                <p className="mt-3 text-base leading-[1.8] text-pretty text-[#6e6e73]">
                  {item.description}
                </p>
              </article>
            </Reveal>
          </li>
        ))}
      </ul>
    </section>
  )
}

function OperationsSection() {
  return (
    <section
      aria-labelledby="operations-title"
      className={`${container} py-24 sm:py-32`}
    >
      <Reveal>
        <div className="grid gap-8 rounded-[32px] border border-black/[0.07] bg-white p-7 sm:gap-10 sm:p-12 lg:grid-cols-[1fr_1fr] lg:items-center lg:gap-16 lg:p-16">
          <div>
            <p className={eyebrow}>发布之后</p>
            <h2
              id="operations-title"
              className="mt-4 text-[clamp(1.75rem,7.6vw,3rem)] font-semibold leading-[1.2] tracking-[-0.045em] text-[#1d1d1f]"
            >
              上线不是结束，
              <br />
              日常运营也不求人。
            </h2>
          </div>

          <div>
            <p className="text-lg leading-[1.85] text-pretty text-[#6e6e73]">
              用 CMS 后台自己改，或对 AI
              助手说一句话、批量导入产品图与文字；修改先预览、你确认后才发布。访客询盘进控制台收件箱，登录就能看。
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4">
              <StartLink />

              <Link
                href="/capabilities"
                className={`group inline-flex min-h-12 items-center gap-1 rounded-sm text-[17px] font-medium text-[#0071e3] hover:underline hover:underline-offset-4 ${focusRing}`}
              >
                看全部能力
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-4 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5"
                >
                  <path d="m6 3 5 5-5 5" />
                </svg>
              </Link>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  )
}

function ClosingCTA() {
  return (
    <section
      aria-labelledby="cta-title"
      className="border-t border-black/[0.06] bg-white px-5 py-20 text-center sm:py-28 lg:py-32"
    >
      <Reveal>
        <h2 id="cta-title" className={sectionTitle}>
          给材料，AI 建站，
          <br />
          <span className="text-[#0071e3]">你确认上线。</span>
        </h2>
        <p className="mx-auto mt-6 max-w-xl text-lg leading-[1.8] text-balance text-[#6e6e73] sm:text-xl">
          不用等排期，不用学建站工具。进控制台上传材料，先看生成结果，再决定要不要发布。
        </p>
        <div className="mt-8">
          <StartLink />
        </div>
      </Reveal>
    </section>
  )
}

function SiteFooter() {
  return (
    <footer className="border-t border-black/[0.07] bg-[#f5f5f7]">
      <div className={container}>
        <div className="grid gap-12 py-12 sm:py-16 lg:grid-cols-[0.9fr_1.4fr] lg:gap-16">
          <div className="max-w-sm">
            <Link
              href="/"
              aria-label="衡图 SiteAtlas"
              className={`inline-flex items-center gap-2.5 rounded-lg ${focusRing}`}
            >
              <span
                aria-hidden="true"
                className="flex size-10 items-center justify-center rounded-[12px] bg-[#1d1d1f] text-lg font-semibold text-white"
              >
                衡
              </span>
              <span className="flex flex-col">
                <span className="text-lg font-semibold leading-tight tracking-tight">
                  衡图
                </span>
                <span className="mt-0.5 text-[10px] font-semibold tracking-[0.16em] text-[#6e6e73]">
                  SITEATLAS
                </span>
              </span>
            </Link>

            <p className="mt-5 text-sm font-medium leading-6 text-[#1d1d1f]">
              全自动托管建站：给材料，AI 建站，你确认上线。
            </p>
            <p className="mt-2 text-sm leading-6 text-[#6e6e73]">
              为中小企业而建：AI 生成网站、自带后台与 AI 助手、托管与询盘一站完成。
            </p>
          </div>

          <nav
            aria-label="衡图 SiteAtlas"
            className="grid grid-cols-[auto_auto_auto] justify-between gap-x-2 text-[13px] sm:grid-cols-3 sm:gap-x-6 sm:text-sm"
          >
            {footerGroups.map((group) => (
              <div key={group.title}>
                <h2 className="font-semibold text-[#1d1d1f]">
                  {group.title}
                </h2>
                <ul className="mt-4 space-y-2.5">
                  {group.links.map(([label, href]) => (
                    <li key={label}>
                      <Link
                        href={href}
                        className={`inline-block rounded-sm leading-6 text-[#6e6e73] transition-colors hover:text-[#0071e3] ${focusRing}`}
                      >
                        {label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <p className="border-t border-black/[0.09] py-6 text-xs leading-6 text-[#6e6e73]">
          © 2026 衡图 SiteAtlas ·
          标注「演示数据」的内容为演示用途，「价格待定」的服务开通前会在控制台确认。演示站为虚构试点，非客户案例。
        </p>
      </div>
    </footer>
  )
}

export default function ProcessPage() {
  return (
    <div className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f]">
      <SiteHeader />

      <main>
        <header
          className={`${container} pb-12 pt-20 text-center sm:pb-16 sm:pt-24 lg:pb-20 lg:pt-32`}
        >
          <p className={eyebrow}>自助流程</p>

          <h1 className="mt-5 text-[clamp(2.25rem,11.5vw,4rem)] font-semibold leading-[1.16] tracking-[-0.045em] sm:text-[clamp(3.25rem,9vw,4.5rem)]">
            六步，
            <span className="block sm:inline">从材料到上线。</span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-lg leading-[1.8] text-balance text-[#6e6e73] sm:mt-7 sm:text-xl">
            {metadata.description}
          </p>

          <PhaseNavigation />
        </header>

        <ProcessSteps />
        <PreparationSection />
        <OperationsSection />
        <ClosingCTA />
      </main>

      <SiteFooter />
    </div>
  )
}
