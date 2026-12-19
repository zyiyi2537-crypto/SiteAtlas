import type { ReactNode } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { InView } from '@/components/motion-primitives/in-view';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export const metadata = {
  title: '服务包 — 衡图 SiteAtlas：建站包、托管年费、GEO 增项（价格待定）',
  description: '建站、托管、按需增项三部分。价格待定，不在页面上编数字；开通前控制台会先说清。',
};

const packages = [
  {
    id: 'build',
    step: '01 建站',
    title: '建站包',
    type: '一次性',
    features: [
      'AI 根据材料生成完整网站',
      '风格预设任选，可重新生成',
      '预览确认后一键发布',
      '自带 CMS 内容后台',
    ],
    action: '先去控制台建站',
    href: '/console',
  },
  {
    id: 'hosting',
    step: '02 托管',
    title: '托管年费',
    type: '持续托管',
    features: [
      '网站持续托管与访问保障',
      'AI 运营助手改站、导入产品',
      '询盘收件箱',
      '内容修改先预览、后发布',
    ],
    action: '查看托管说明',
    href: '/capabilities',
  },
  {
    id: 'geo',
    step: '03 按需增项',
    title: 'GEO 增项',
    type: '可选增项',
    features: [
      'GEO 可见度报告（演示数据）',
      '真实数据接口预留，开通后切换',
      '真实数据开通前不收费',
      '不承诺效果数字',
    ],
    action: '控制台内关注开通通知',
    href: '/console',
  },
] as const;

const pricingNotes = [
  {
    title: '先看生成结果',
    description: '进控制台上传材料、先看 AI 生成的网站，再决定要不要发布与开通。',
    action: '开始建站 →',
    href: '/console',
  },
  {
    title: 'GEO 真实数据开通前不收费',
    description: '现阶段 GEO 为演示数据、接口预留；真实数据开通前不收费，也不承诺效果数字。',
    action: '查看 GEO →',
    href: '/geo',
  },
  {
    title: '数据可导出',
    description: '网站内容与询盘数据可从控制台导出，你的材料和内容是你的，不被平台绑死。',
    action: '常见问题 →',
    href: '/faq',
  },
] as const;

const footerGroups = [
  {
    title: '产品',
    links: [
      ['能力', '/capabilities'],
      ['风格预设', '/styles'],
      ['适用行业', '/industries'],
      ['GEO 可见度', '/geo'],
    ],
  },
  {
    title: '开始使用',
    links: [
      ['自助流程', '/process'],
      ['为什么选衡图', '/compare'],
      ['服务包', '/packages'],
      ['开始建站', '/console'],
      ['登录控制台', '/console'],
    ],
  },
  {
    title: '帮助',
    links: [
      ['常见问题', '/faq'],
      ['咨询留言', '/#contact'],
      ['演示站（虚构试点）', 'https://lanfeng.atcode.asia/'],
      ['回到首页', '/'],
    ],
  },
] as const;

const eyebrowClass = 'text-sm font-semibold tracking-[0.08em] text-[#0071e3] sm:text-base';
const headingClass = 'text-[clamp(1.875rem,8.2vw,3.5rem)] leading-[1.16] font-semibold tracking-[-0.045em]';
const actionClass = 'inline-flex min-h-12 items-center justify-center rounded-full px-5 py-3 text-center text-[15px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]';
const primaryClass = `${actionClass} bg-[#0071e3] text-white hover:bg-[#0077ed]`;
const secondaryClass = `${actionClass} bg-[#f0f6ff] text-[#0071e3] hover:bg-[#e3efff]`;
const linkClass = 'font-medium text-[#0071e3] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]';

function Reveal({ children, order = 0 }: { children: ReactNode; order?: number }) {
  return (
    <InView
      viewOptions={{ once: true }}
      variants={{
        hidden: { opacity: 0, y: 16 },
        visible: { opacity: 1, y: 0 },
      }}
      transition={{ duration: 0.5, delay: order * 0.08, ease: 'easeOut' }}
    >
      {children}
    </InView>
  );
}

function PackageNavigation() {
  return (
    <nav
      aria-label='服务包'
      className='mx-auto mt-9 flex w-fit max-w-full items-center justify-center rounded-full border border-black/[0.075] bg-white px-2 py-1.5 shadow-[0_2px_10px_rgba(0,0,0,0.025)] sm:mt-12 sm:px-3 sm:py-2'
    >
      {packages.map((item, index) => (
        <span key={item.id} className='flex items-center'>
          {index > 0 && (
            <span className='px-0.5 text-sm font-light text-[#6e6e73] sm:px-2 sm:text-lg'>+</span>
          )}
          <a
            href={`#${item.id}`}
            className='inline-flex min-h-10 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap transition-colors hover:bg-[#f5f5f7] hover:text-[#0071e3] focus-visible:outline-2 focus-visible:outline-[#0071e3] sm:px-4 sm:text-[15px]'
          >
            {item.step}
          </a>
        </span>
      ))}
    </nav>
  );
}

function PackageCards() {
  return (
    <div className='mx-auto grid max-w-xl gap-5 lg:max-w-none lg:grid-cols-3'>
      {packages.map((item, index) => (
        <Reveal key={item.id} order={index}>
          <Card
            id={item.id}
            aria-labelledby={`${item.id}-heading`}
            className='flex h-full scroll-mt-28 flex-col gap-0 rounded-[28px] border-black/[0.075] bg-white p-6 text-[#1d1d1f] shadow-[0_4px_24px_rgba(0,0,0,0.025)] sm:p-8 lg:p-6 xl:p-8'
          >
            <p className='text-sm font-semibold tracking-[0.035em] text-[#0071e3]'>
              {item.step}
            </p>
            <div className='mt-6 flex flex-wrap items-center justify-between gap-3'>
              <h2
                id={`${item.id}-heading`}
                className='text-[29px] leading-tight font-semibold tracking-[-0.045em] sm:text-[32px] lg:text-[28px] xl:text-[32px]'
              >
                {item.title}
              </h2>
              <Badge
                variant='secondary'
                className='rounded-full border-0 bg-[#f5f5f7] px-3 py-1.5 text-xs font-medium text-[#6e6e73]'
              >
                {item.type}
              </Badge>
            </div>
            <p className='mt-4 text-[15px] leading-6 font-medium text-[#6e6e73]'>
              价格待定 · 开通前确认
            </p>
            <ul className='mt-7 flex-1 space-y-4 border-t border-black/[0.075] pt-7 pb-9'>
              {item.features.map((feature) => (
                <li key={feature} className='flex items-start gap-3 text-[15px] leading-6'>
                  <span
                    aria-hidden='true'
                    className='mt-[9px] size-1.5 shrink-0 rounded-full bg-[#0071e3]'
                  />
                  <span className='text-pretty'>{feature}</span>
                </li>
              ))}
            </ul>
            <Link href={item.href} className={index === 0 ? primaryClass : secondaryClass}>
              {item.action}
            </Link>
          </Card>
        </Reveal>
      ))}
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className='border-t border-black/[0.08] bg-[#f5f5f7]'>
      <div className='mx-auto max-w-6xl px-5 pt-12 pb-8 sm:px-8 sm:pt-16'>
        <div className='grid gap-12 lg:grid-cols-[1fr_1.55fr] lg:gap-20'>
          <div>
            <Link href='/' className='inline-flex items-center gap-2.5'>
              <span aria-hidden='true' className='grid size-10 place-items-center rounded-xl bg-[#1d1d1f] text-lg font-semibold text-white'>
                衡
              </span>
              <span className='flex flex-col gap-1'>
                <span className='text-lg leading-none font-semibold tracking-[-0.03em]'>衡图</span>
                <span className='text-[10px] leading-none font-semibold tracking-[0.16em] text-[#6e6e73]'>SITEATLAS</span>
              </span>
            </Link>
            <p className='mt-5 text-sm leading-6 font-medium'>
              全自动托管建站：给材料，AI 建站，你确认上线。
            </p>
            <p className='mt-2 max-w-sm text-[13px] leading-6 text-[#6e6e73]'>
              为中小企业而建：AI 生成网站、自带后台与 AI 助手、托管与询盘一站完成。
            </p>
          </div>
          <nav className='grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3'>
            {footerGroups.map((group) => (
              <div key={group.title}>
                <h2 className='text-sm font-semibold'>{group.title}</h2>
                <ul className='mt-4 space-y-3 text-[13px] leading-5 text-[#6e6e73]'>
                  {group.links.map(([label, href]) => (
                    <li key={label}>
                      <Link href={href} className='transition-colors hover:text-[#0071e3]'>
                        {label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <p className='mt-12 border-t border-black/[0.08] pt-6 text-xs leading-6 text-[#6e6e73]'>
          © 2026 衡图 SiteAtlas · 标注「演示数据」的内容为演示用途，「价格待定」的服务开通前会在控制台确认。演示站为虚构试点，非客户案例。
        </p>
      </div>
    </footer>
  );
}

export default function PackagesPage() {
  return (
    <div className='min-h-screen bg-[#f5f5f7] text-[#1d1d1f] antialiased'>
      <SiteHeader />
      <main className='mx-auto max-w-6xl px-5 pb-20 sm:px-8 sm:pb-28'>
        <header className='mx-auto max-w-4xl pt-24 pb-10 text-center sm:pt-32 sm:pb-14 lg:pt-36 lg:pb-16'>
          <p className={eyebrowClass}>服务包</p>
          <h1 className='mt-5 text-[clamp(2.125rem,10.2vw,5rem)] leading-[1.12] font-semibold tracking-[-0.05em]'>
            先看结构，
            <br />
            <span className='text-[#6e6e73]'>价格开通前确认。</span>
          </h1>
          <p className='mx-auto mt-6 max-w-[40rem] text-[17px] leading-[1.75] font-normal text-balance text-[#6e6e73] sm:mt-8 sm:text-xl'>
            {metadata.description}
          </p>
          <PackageNavigation />
        </header>

        <section aria-label='服务包'>
          <PackageCards />
        </section>

        <section
          id='pricing'
          aria-labelledby='pricing-heading'
          className='mt-24 scroll-mt-28 sm:mt-32 lg:mt-40'
        >
          <Reveal>
            <div className='mx-auto max-w-3xl text-center'>
              <p className={eyebrowClass}>价格说明</p>
              <h2 id='pricing-heading' className={`mt-4 ${headingClass}`}>
                价格待定，
                <br />
                <span className='text-[#6e6e73]'>开通前先说清。</span>
              </h2>
              <p className='mx-auto mt-6 max-w-[42rem] text-base leading-[1.85] text-pretty text-[#6e6e73] sm:text-lg'>
                我们还没把价格正式公布，所以页面统一标注「价格待定」。任何服务开通前，控制台会先明确告诉你价格，你确认了再开通，不会先斩后奏。
              </p>
            </div>
          </Reveal>

          <div className='mx-auto mt-10 grid max-w-xl gap-5 sm:mt-14 lg:max-w-none lg:grid-cols-3'>
            {pricingNotes.map((note, index) => (
              <Reveal key={note.title} order={index}>
                <Card className='flex h-full flex-col gap-0 rounded-[26px] border-black/[0.075] bg-white p-7 text-[#1d1d1f] shadow-[0_4px_24px_rgba(0,0,0,0.025)] sm:p-8 lg:p-6 xl:p-8'>
                  <div aria-hidden='true' className='mb-7 h-1 w-8 rounded-full bg-[#0071e3]' />
                  <h3 className='text-[22px] leading-[1.4] font-semibold tracking-[-0.035em] text-balance sm:text-2xl lg:text-[22px]'>
                    {note.title}
                  </h3>
                  <p className='mt-4 flex-1 text-[15px] leading-[1.85] text-pretty text-[#6e6e73]'>
                    {note.description}
                  </p>
                  <div className='mt-7 text-[15px]'>
                    <Link href={note.href} className={linkClass}>
                      {note.action}
                    </Link>
                  </div>
                </Card>
              </Reveal>
            ))}
          </div>
        </section>

        <section aria-labelledby='cta-heading' className='mt-24 sm:mt-32'>
          <Reveal>
            <div className='rounded-[32px] border border-black/[0.065] bg-[linear-gradient(180deg,#ffffff_35%,#edf6ff_100%)] px-5 py-16 text-center sm:px-12 sm:py-24'>
              <h2 id='cta-heading' className={headingClass}>
                给材料，AI 建站，
                <br />
                <span className='text-[#6e6e73]'>你确认上线。</span>
              </h2>
              <p className='mx-auto mt-6 max-w-[35rem] text-base leading-[1.8] text-balance text-[#6e6e73] sm:text-lg'>
                不用等排期，不用学建站工具。进控制台上传材料，先看生成结果，再决定要不要发布。
              </p>
              <div className='mt-8'>
                <Link href='/console' className={`${primaryClass} px-7`}>开始建站</Link>
              </div>
            </div>
          </Reveal>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
