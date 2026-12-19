import type { Metadata } from "next"
import Link from "next/link"
import type { ReactNode } from "react"
import { SiteHeader } from "@/components/site-header"
import { InView } from "@/components/motion-primitives/in-view"

// 当前环境无法运行 next build。两页的组件导入路径及首页 #contact、#demo 锚点尚未在仓库中核实。

export const metadata = {
  title: "适用行业 — 衡图 SiteAtlas：制造、外贸、商贸、服务、科技与集团",
  description:
    "只要需要展示产品、让客户方便询盘，就适合衡图。每个行业附常用风格，点标签直达风格卡。",
} satisfies Metadata

const industries = [
  {
    title: "制造与工厂",
    description:
      "产品线、规格参数、工厂介绍。有材料才写，没材料标待补充，不虚构产能与认证。",
    styles: ["工业专业", "集团动态"],
    icon: (
      <>
        <path d="M4 27V12l8 4v-5l8 4 1-10h5l2 22H4Z" />
        <path d="M9 21h2m4 0h2m4 0h2" />
      </>
    ),
  },
  {
    title: "外贸与出口",
    description:
      "面向采购商的产品展示与询盘表单，虚拟产品图明确标注「虚拟产品仅供浏览」。",
    styles: ["现代商务", "经典稳重"],
    icon: (
      <>
        <circle cx="16" cy="16" r="12" />
        <ellipse cx="16" cy="16" rx="5.5" ry="12" />
        <path d="M4 16h24M6.5 9h19m-19 14h19" />
      </>
    ),
  },
  {
    title: "商贸与零售",
    description:
      "商品陈列、门店信息、活动文章，后台和 AI 助手随手更新，不用等外包排期。",
    styles: ["活力零售", "简约清爽"],
    icon: (
      <>
        <path d="M4 13 7 5h18l3 8v1a4 4 0 0 1-8 0 4 4 0 0 1-8 0 4 4 0 0 1-8 0v-1Z" />
        <path d="m12 14 1-9m7 9-1-9M6 18v9h20v-9M13 27v-6h6v6" />
      </>
    ),
  },
  {
    title: "专业服务",
    description:
      "服务项目、流程说明、联系方式。把「你能帮客户解决什么」讲在最前面。",
    styles: ["简约清爽", "现代商务"],
    icon: (
      <>
        <rect x="4" y="9" width="24" height="18" rx="3" />
        <path d="M11 9V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v3M4 16a32 32 0 0 0 24 0M16 16v4" />
      </>
    ),
  },
  {
    title: "科技与软件",
    description:
      "产品功能、应用场景、更新动态，深色科技风也能一键生成、随时换风格。",
    styles: ["深色科技", "现代商务"],
    icon: (
      <>
        <rect x="3" y="5" width="26" height="22" rx="4" />
        <path d="m11 12-4 4 4 4m10-8 4 4-4 4m-3-10-4 12" />
      </>
    ),
  },
  {
    title: "集团与多业务线",
    description:
      "多板块业务、新闻动态、子公司入口，动态横幅撑起集团官网的排面与更新感。",
    styles: ["集团动态", "经典稳重"],
    icon: (
      <>
        <path d="M3 28h26M6 28V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v22M20 12h5a2 2 0 0 1 2 2v14" />
        <path d="M10 9h1m4 0h1m-6 5h1m4 0h1m-6 5h1m4 0h1m7-2h1m-1 5h1M11 28v-5h4v5" />
      </>
    ),
  },
] as const

const principles = [
  {
    title: "材料不齐也能开始",
    description:
      "先给已有的公司介绍、产品资料与联系方式，缺口会先提醒，之后随时补充。",
    link: "看自助流程",
    href: "/process",
  },
  {
    title: "已有网站可重做",
    description:
      "把现有内容整理成材料上传，AI 重新规划生成；没有依据的说法不会照搬。",
    link: "常见问题",
    href: "/faq",
  },
  {
    title: "先看演示站",
    description:
      "岚峰户外是虚构试点演示站，跑的是同一套生成与运营系统，不是客户案例。",
    link: "看演示站",
    href: "/#demo",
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

function IndustryGrid() {
  return (
    <section aria-label="适用行业" className={container}>
      <ul className="grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
        {industries.map((industry, index) => (
          <li key={industry.title} className="min-w-0">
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
                    {industry.icon}
                  </svg>
                </div>

                <h2 className="text-2xl font-semibold tracking-[-0.035em] text-[#1d1d1f]">
                  {industry.title}
                </h2>

                <p className="mt-3 text-base leading-[1.8] text-pretty text-[#6e6e73]">
                  {industry.description}
                </p>

                <dl className="mt-auto pt-7">
                  <dt className="text-sm font-medium text-[#6e6e73]">
                    常用风格：
                  </dt>
                  <dd className="mt-3 flex flex-wrap gap-2">
                    {industry.styles.map((style) => (
                      // 风格卡 ID 未提供，使用浏览器原生文本片段定位对应标题。
                      <a
                        key={style}
                        href={`/styles#:~:text=${encodeURIComponent(style)}`}
                        className={`inline-flex min-h-10 items-center rounded-full border border-black/[0.04] bg-[#f5f5f7] px-4 text-sm font-medium text-[#1d1d1f] transition-colors duration-200 hover:border-[#0071e3]/15 hover:bg-[#0071e3]/[0.07] hover:text-[#0071e3] ${focusRing}`}
                      >
                        {style}
                      </a>
                    ))}
                  </dd>
                </dl>
              </article>
            </Reveal>
          </li>
        ))}
      </ul>
    </section>
  )
}

function MaterialsSection() {
  return (
    <section
      aria-labelledby="materials-title"
      className={`${container} grid gap-10 py-24 sm:py-32 lg:grid-cols-[0.95fr_1.05fr] lg:gap-20`}
    >
      <div>
        <Reveal>
          <div className="lg:pt-7">
            <p className={eyebrow}>材料诚实原则</p>
            <h2 id="materials-title" className={`${sectionTitle} mt-4`}>
              有什么材料，
              <br />
              就讲什么故事。
            </h2>
            <p className="mt-6 max-w-lg text-lg leading-[1.85] text-pretty text-[#6e6e73]">
              不管哪个行业，网站文案只写你材料里有的事实；没有的资质、产能、客户与数字不会替你编，虚拟产品图会明确标注「虚拟产品仅供浏览」。
            </p>
          </div>
        </Reveal>
      </div>

      <div className="grid gap-4">
        {principles.map((item, index) => (
          <Reveal key={item.title} index={index}>
            <article className="h-full rounded-[26px] border border-black/[0.07] bg-white p-6 sm:p-8">
              <h3 className="text-xl font-semibold tracking-[-0.025em] text-[#1d1d1f] sm:text-[22px]">
                {item.title}
              </h3>
              <p className="mt-2.5 text-base leading-[1.8] text-pretty text-[#6e6e73]">
                {item.description}
              </p>
              <Link
                href={item.href}
                className={`group mt-4 inline-flex min-h-9 items-center gap-1.5 rounded-sm text-base font-medium text-[#0071e3] hover:underline hover:underline-offset-4 ${focusRing}`}
              >
                {item.link}
                <span
                  aria-hidden="true"
                  className="transition-transform duration-200 motion-safe:group-hover:translate-x-1"
                >
                  →
                </span>
              </Link>
            </article>
          </Reveal>
        ))}
      </div>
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
        <Link
          href="/console"
          className={`mt-8 inline-flex min-h-13 items-center justify-center rounded-full bg-[#0071e3] px-8 text-[17px] font-medium text-white transition-[filter,transform] duration-200 hover:brightness-95 motion-safe:active:scale-[0.98] ${focusRing}`}
        >
          开始建站
        </Link>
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

export default function IndustriesPage() {
  return (
    <div className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f]">
      <SiteHeader />

      <main>
        <header
          className={`${container} pb-12 pt-20 text-center sm:pb-16 sm:pt-24 lg:pb-20 lg:pt-32`}
        >
          <p className={eyebrow}>适用行业</p>
          <h1 className="mt-5 text-[clamp(1.75rem,9vw,4.5rem)] font-semibold leading-[1.16] tracking-[-0.045em]">
            为中小企业而建，
            <br />
            把公司和产品讲清楚。
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-[1.8] text-balance text-[#6e6e73] sm:mt-7 sm:text-xl">
            {metadata.description}
          </p>
        </header>

        <IndustryGrid />
        <MaterialsSection />
        <ClosingCTA />
      </main>

      <SiteFooter />
    </div>
  )
}
