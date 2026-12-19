import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight, Plus } from "lucide-react";

import { SiteHeader } from "@/components/site-header";
import { InView } from "@/components/motion-primitives/in-view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const metadata = {
  title: "常见问题 — 衡图 SiteAtlas：材料、价格、GEO、域名与数据导出",
  description:
    "材料、价格、GEO、域名、数据导出——页面上写的，就是现在能用的；没上线的会明确标注。",
};

const questions = [
  {
    question: "我需要准备什么材料？",
    answer:
      "公司介绍、主营产品或服务、联系方式，有图片更好。材料不齐也能先开始，缺的部分网站会留白或用明确标注的虚拟图补位，不会替你编。",
  },
  {
    question: "生成的网站不满意怎么办？",
    answer:
      "发布前你可以反复预览：换一种风格重新生成，或直接告诉 AI 助手改哪里。没经你确认，网站不会上线。",
  },
  {
    question: "上线之后怎么改内容？",
    answer:
      "两个办法：在 CMS 后台里自己改，或者对 AI 助手说一句话、批量导入产品图片和文字，它生成修改预览，你确认后发布。",
  },
  {
    question: "访客留言我去哪看？",
    answer:
      "网站上的询盘会进控制台的收件箱，登录就能查看和跟进，不用另外装工具。",
  },
  {
    question: "多少钱？",
    answer:
      "价格尚未正式公布，页面上统一标注「价格待定」。开通任何服务前，控制台会先明确告诉你价格，你确认了再开通。",
  },
  {
    question: "GEO 现在能用吗？",
    answer:
      "报告页已经上线，可以先看结构和用法；真实数据接口预留中，现阶段页面明确标注「演示数据」，不会冒充真实监测。真实数据开通前不收费，也不承诺排名或引用量之类的效果数字。",
  },
  {
    question: "已有网站，能用衡图重做吗？",
    answer:
      "可以。把现有网站的内容和产品资料整理成材料上传，AI 会重新规划生成；旧站内容里没有依据的说法不会被照搬，缺什么会先提醒你。",
  },
  {
    question: "发布在哪里，能绑自己域名吗？",
    answer:
      "发布后先在平台子域名上访问，带 HTTPS 证书。自有域名绑定正在逐步开通，控制台里会显示当前状态；开通前不会假装已经绑好。",
  },
  {
    question: "SEO 具体能做什么？",
    answer:
      "生成时带规范标题、结构与站点地图；上线后控制台有 19 项审计、逐页检查和一键修复（先预览、确认后发布），还能配置目标关键词、检查文章内容。搜索排名不做承诺。",
  },
  {
    question: "数据能导出吗，会被绑死吗？",
    answer:
      "可以导出网站内容与询盘数据。你的材料和内容是你的，导出入口在控制台里，不需要找客服申请。",
  },
] as const;

const contactFields = [
  {
    name: "company",
    label: "公司名称",
    autoComplete: "organization",
  },
  {
    name: "name",
    label: "联系人",
    autoComplete: "name",
  },
  {
    name: "contact",
    label: "手机号或邮箱",
    autoComplete: "off",
  },
] as const;

const contactNeeds = [
  "建网站",
  "GEO 可见度",
  "网站 + GEO",
  "还不确定，想先聊聊",
] as const;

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
      ["咨询留言", "/faq#contact"],
      ["演示站（虚构试点）", null],
      ["回到首页", "/"],
    ],
  },
] as const;

const primaryButton =
  "group inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#0071e3] px-6 py-3 text-[15px] font-medium text-white transition-colors duration-200 hover:bg-[#0077ed] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]";

const fieldClass =
  "mt-2 block w-full min-w-0 rounded-xl border border-black/10 bg-[#f5f5f7]/70 px-4 text-base font-normal text-[#1d1d1f] shadow-none outline-none transition-[background-color,border-color,box-shadow] focus-visible:border-[#0071e3] focus-visible:bg-white focus-visible:ring-4 focus-visible:ring-[#0071e3]/10 disabled:cursor-not-allowed disabled:opacity-60 md:text-base";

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
    <Link href="/console" className={primaryButton}>
      开始建站
      <ArrowRight
        aria-hidden="true"
        className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
      />
    </Link>
  );
}

function ContactForm() {
  // 静态导出时注入现网表单的 POST 地址，未配置时不提交个人信息。
  const action =
    process.env.NEXT_PUBLIC_SITEATLAS_CONTACT_ACTION?.trim() || undefined;

  return (
    <form
      action={action}
      method="post"
      aria-labelledby="contact-heading"
      className="min-w-0"
    >
      <fieldset
        disabled={!action}
        className="grid min-w-0 gap-x-5 gap-y-6 sm:grid-cols-2"
      >
        {contactFields.map((field) => (
          <label
            key={field.name}
            className="block min-w-0 text-sm font-medium text-[#1d1d1f]"
          >
            {field.label}
            <span aria-hidden="true" className="ml-1 text-[#0071e3]">
              *
            </span>
            <Input
              type="text"
              name={field.name}
              autoComplete={field.autoComplete}
              required
              className={`${fieldClass} h-12`}
            />
          </label>
        ))}

        <label className="block min-w-0 text-sm font-medium text-[#1d1d1f]">
          你需要什么
          <span aria-hidden="true" className="ml-1 text-[#0071e3]">
            *
          </span>
          <select
            name="need"
            required
            defaultValue=""
            className={`${fieldClass} h-12`}
          >
            <option value="" disabled>
              请选择
            </option>
            {contactNeeds.map((need) => (
              <option key={need} value={need}>
                {need}
              </option>
            ))}
          </select>
        </label>

        <label className="block min-w-0 text-sm font-medium text-[#1d1d1f] sm:col-span-2">
          留言
          <textarea
            name="message"
            rows={4}
            className={`${fieldClass} min-h-32 resize-y py-3 leading-7`}
          />
        </label>

        <label className="block min-w-0 text-sm font-medium text-[#1d1d1f] sm:col-span-2">
          网站地址
          <Input
            type="url"
            name="website"
            inputMode="url"
            autoComplete="url"
            className={`${fieldClass} h-12`}
          />
        </label>

        <div className="flex flex-col gap-6 border-t border-black/[0.07] pt-6 sm:col-span-2 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex items-start gap-2.5 text-sm leading-6 text-[#6e6e73]">
            <input
              type="checkbox"
              name="consent"
              required
              className="mt-1 size-4 shrink-0 cursor-pointer rounded accent-[#0071e3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
            />
            <span>
              我同意{" "}
              <span className="font-medium text-[#1d1d1f]">SiteAtlas</span>{" "}
              就本次咨询联系我。
            </span>
          </label>

          <Button
            type="submit"
            disabled={!action}
            className="h-12 shrink-0 rounded-full bg-[#0071e3] px-6 text-[15px] font-medium text-white shadow-none hover:bg-[#0077ed] disabled:cursor-not-allowed disabled:opacity-50"
          >
            提交留言
            <ArrowRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

function SiteFooter() {
  return (
    <footer className="border-t border-black/[0.08] bg-[#f5f5f7]">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="grid gap-12 py-14 sm:py-16 lg:grid-cols-[1fr_1.4fr] lg:gap-20">
          <div className="max-w-sm">
            <Link href="/" className="inline-flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-xl bg-[#1d1d1f] text-lg font-semibold text-white">
                衡
              </span>
              <span className="flex flex-col">
                <span className="text-lg font-semibold leading-tight tracking-tight">
                  衡图
                </span>
                <span className="mt-0.5 text-[10px] font-medium tracking-[0.18em] text-[#6e6e73]">
                  SITEATLAS
                </span>
              </span>
            </Link>

            <p className="mt-5 text-sm font-medium leading-7">
              全自动托管建站：给材料，AI 建站，你确认上线。
            </p>
            <p className="mt-2 text-sm leading-7 text-[#6e6e73]">
              为中小企业而建：AI 生成网站、自带后台与 AI 助手、托管与询盘一站完成。
            </p>
          </div>

          <nav className="grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3">
            {footerGroups.map((group) => (
              <div key={group.title}>
                <h2 className="text-sm font-semibold">{group.title}</h2>
                <ul className="mt-4 space-y-3">
                  {group.links.map(([label, href]) => (
                    <li
                      key={label}
                      className="text-[13px] leading-5 text-[#6e6e73]"
                    >
                      {href ? (
                        <Link
                          href={href}
                          className="transition-colors hover:text-[#0071e3]"
                        >
                          {label}
                        </Link>
                      ) : (
                        <span>{label}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <p className="border-t border-black/[0.08] py-6 text-xs leading-6 text-[#6e6e73]">
          © 2026 衡图 SiteAtlas · 标注「演示数据」的内容为演示用途，「价格待定」的服务开通前会在控制台确认。演示站为虚构试点，非客户案例。
        </p>
      </div>
    </footer>
  );
}

export default function FAQPage() {
  return (
    <div className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f] antialiased selection:bg-[#0071e3]/15">
      <SiteHeader />

      <main className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="grid items-start gap-12 pt-20 sm:gap-16 sm:pt-28 lg:grid-cols-[0.85fr_1.15fr] lg:gap-14 lg:pt-32 xl:gap-20">
          <header className="lg:sticky lg:top-32">
            <p className="flex items-center gap-3 text-[15px] font-semibold text-[#0071e3]">
              <span
                aria-hidden="true"
                className="h-px w-8 bg-[#0071e3]/50"
              />
              常见问题
            </p>

            <h1 className="mt-5 text-[clamp(2.35rem,11.3vw,4.75rem)] font-semibold leading-[1.12] tracking-[-0.055em] lg:text-[clamp(3.5rem,6.1vw,4.75rem)]">
              先把疑问
              <span className="text-[#0071e3] lg:block">说清。</span>
            </h1>

            <p className="mt-6 max-w-md text-[17px] leading-[1.85] text-[#6e6e73] sm:mt-7 sm:text-lg">
              {metadata.description}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4 sm:mt-10">
              <ConsoleLink />

              <a
                href="#contact"
                className="group inline-flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-[#0071e3] transition-colors hover:text-[#005bb5]"
              >
                咨询留言
                <ArrowDown
                  aria-hidden="true"
                  className="size-4 transition-transform duration-200 group-hover:translate-y-0.5"
                />
              </a>
            </div>
          </header>

          <section aria-label="常见问题" className="min-w-0 space-y-3">
            {questions.map(({ question, answer }, index) => (
              <Reveal key={question} order={index % 5}>
                <details
                  open={index === 0}
                  className="group rounded-[22px] border border-black/[0.065] bg-white transition-[border-color,box-shadow] duration-300 hover:border-black/[0.12] open:shadow-[0_12px_36px_-20px_rgba(29,29,31,0.16)] sm:rounded-[26px]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-5 rounded-[inherit] px-5 py-5 text-[17px] font-semibold leading-[1.55] tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] sm:px-7 sm:py-6 sm:text-[19px] [&::-webkit-details-marker]:hidden">
                    <span>{question}</span>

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
          </section>
        </div>

        <section
          id="contact"
          aria-labelledby="contact-heading"
          className="mt-24 scroll-mt-28 sm:mt-32 lg:mt-40"
        >
          <Reveal>
            <div className="relative isolate overflow-hidden rounded-[30px] border border-black/[0.065] bg-white p-6 sm:rounded-[36px] sm:p-10 lg:p-14">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-56 -left-48 -z-10 size-[520px] rounded-full bg-[radial-gradient(circle,rgba(0,113,227,0.075),transparent_70%)]"
              />

              <div className="grid items-start gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
                <div>
                  <p className="text-[15px] font-semibold text-[#0071e3]">
                    咨询
                  </p>

                  <h2
                    id="contact-heading"
                    className="mt-4 text-[clamp(1.8rem,7.5vw,3rem)] font-semibold leading-[1.2] tracking-[-0.045em]"
                  >
                    想先聊聊？
                    <br className="hidden lg:block" />
                    留个言。
                  </h2>

                  <p className="mt-5 max-w-md text-base leading-[1.85] text-[#6e6e73] sm:text-[17px]">
                    建站本身在
                    <Link
                      href="/console"
                      className="text-[#0071e3] hover:underline"
                    >
                      控制台
                    </Link>
                    自助完成；如果你想先问清楚再开始，或者对 GEO 感兴趣，在这里留言即可。
                  </p>
                </div>

                <ContactForm />
              </div>
            </div>
          </Reveal>
        </section>

        <Reveal>
          <section className="py-24 text-center sm:py-32 lg:py-40">
            <h2 className="text-[clamp(2rem,8.5vw,4.25rem)] font-semibold leading-[1.15] tracking-[-0.055em]">
              给材料，AI 建站，
              <br />
              <span className="text-[#0071e3]">你确认上线。</span>
            </h2>

            <p className="mx-auto mt-6 max-w-[560px] text-[17px] leading-[1.85] text-[#6e6e73] sm:text-lg">
              不用等排期，不用学建站工具。进控制台上传材料，先看生成结果，再决定要不要发布。
            </p>

            <div className="mt-8">
              <ConsoleLink />
            </div>
          </section>
        </Reveal>
      </main>

      <SiteFooter />
    </div>
  );
}
