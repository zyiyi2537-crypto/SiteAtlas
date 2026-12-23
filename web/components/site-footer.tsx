import Link from "next/link";

import { BrandMark } from "@/components/brand-logo";

const container = "mx-auto w-full max-w-[1200px] px-5 sm:px-8 lg:px-10";

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]";

const footerGroups = [
  {
    title: "产品",
    links: [
      ["能力", "/capabilities/"],
      ["风格", "/styles/"],
      ["行业", "/industries/"],
      ["GEO", "/geo/"],
    ],
  },
  {
    title: "开始使用",
    links: [
      ["流程", "/process/"],
      ["对比", "/compare/"],
      ["服务包", "/packages/"],
      ["进入控制台", "/console/"],
    ],
  },
  {
    title: "帮助",
    links: [
      ["FAQ", "/faq/"],
      ["回到首页", "/"],
    ],
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t border-black/[0.07] bg-[#f5f5f7] text-[#1d1d1f] [color-scheme:light]">
      <div className={container}>
        <div className="grid gap-12 py-12 sm:py-16 lg:grid-cols-[0.9fr_1.4fr] lg:gap-16">
          <div className="max-w-sm">
            <Link
              href="/"
              aria-label="衡图 SiteAtlas 首页"
              className={`inline-flex items-center gap-2.5 rounded-lg ${focusRing}`}
            >
              <BrandMark className="size-10" />
              <span className="flex flex-col">
                <span className="text-lg font-semibold leading-tight tracking-tight">
                  衡图
                </span>
                <span className="mt-0.5 text-[10px] font-semibold tracking-[0.16em] text-[#6e6e73]">
                  SITEATLAS
                </span>
              </span>
            </Link>

            <div className="mt-5 flex items-end gap-3">
              <p className="text-sm font-medium leading-6 text-[#1d1d1f]">
                全自动托管建站：给材料，AI 建站，你确认上线。
              </p>
              {/* 吉祥物衡小匠（抱页面） */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/brand/mascot-holding.svg"
                alt=""
                aria-hidden="true"
                width={72}
                height={66}
                className="w-[72px] shrink-0 select-none"
                loading="lazy"
              />
            </div>
            <p className="mt-2 text-sm leading-6 text-[#6e6e73]">
              为中小企业而建：AI 生成网站、CMS 后台与 AI 助手、托管与询盘一站完成。
            </p>
          </div>

          <nav
            aria-label="页脚导航"
            className="grid grid-cols-[auto_auto_auto] justify-between gap-x-2 text-[13px] sm:grid-cols-3 sm:gap-x-6 sm:text-sm"
          >
            {footerGroups.map((group) => (
              <div key={group.title}>
                <h2 className="whitespace-nowrap font-semibold text-[#1d1d1f]">
                  {group.title}
                </h2>
                <ul className="mt-4 space-y-2.5">
                  {group.links.map(([label, href]) => (
                    <li key={href}>
                      <Link
                        href={href}
                        className={`inline-block whitespace-nowrap rounded-sm leading-6 text-[#6e6e73] transition-colors hover:text-[#0071e3] ${focusRing}`}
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
          <span className="whitespace-nowrap">© 2026 衡图 SiteAtlas</span>
          {" · "}
          GEO 中标注「演示数据」的内容仅用于演示。岚峰演示站为虚构试点，非客户案例。标注「价格待定」的服务开通前会在控制台确认。
        </p>
      </div>
    </footer>
  );
}
