import type { ReactNode } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { InView } from '@/components/motion-primitives/in-view';
import { Card } from '@/components/ui/card';

export const metadata = {
  title: '为什么选衡图 — 衡图 SiteAtlas：与外包、自助建站工具对比',
  description: '不用等外包排期，也不用自己拖拽拼页面：给材料，AI 生成完整网站，你确认后上线。',
};

const demoUrl = 'https://lanfeng.atcode.asia/';

const approaches = ['找外包建站', '自助建站工具', '衡图 SiteAtlas'] as const;

const comparisons = [
  [
    '谁来做',
    '等外包排期、反复对需求',
    '自己拖拽拼页面、写文案',
    '给材料，AI 自动生成完整网站',
  ],
  [
    '内容真实性',
    '靠人工核对，容易写过头',
    '模板文案自己改',
    '只引用你的材料事实，不编造',
  ],
  [
    '上线后改站',
    '再找外包，按次沟通',
    '自己进编辑器慢慢改',
    '后台自助改，或一句话让 AI 改',
  ],
  [
    '发布把关',
    '对方上线，你事后看',
    '自己点发布，无人检查',
    '质量检查 + 你确认后才发布',
  ],
  [
    '增长能力',
    '另找服务商',
    '插件另购、自己研究',
    'SEO 审计内置，GEO 报告逐步开通',
  ],
] as const;

const principles = [
  {
    title: '不编造',
    description: '网站文案只写你材料里有的事实。没有的资质、客户、数字，AI 不会替你编——宁可留白，也不造假。',
  },
  {
    title: '虚拟图有标注',
    description: '产品图不够时可以用 AI 生成的示意图补位，但会明确标注「虚拟产品仅供浏览」，不冒充实拍。',
  },
  {
    title: '发布需你确认',
    description: '生成、修改都先给你看预览。你点了确认才会发布；AI 助手改的每一处，也都走同样的确认流程。',
  },
  {
    title: '状态说实话',
    description: '没上线的能力标「建设中」，价格没定就写「价格待定」。页面上写的，就是现在能用的。',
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
      ['演示站（虚构试点）', demoUrl],
      ['回到首页', '/'],
    ],
  },
] as const;

const eyebrowClass = 'text-sm font-semibold tracking-[0.08em] text-[#0071e3] sm:text-base';
const headingClass = 'text-[clamp(1.875rem,8.2vw,3.5rem)] leading-[1.16] font-semibold tracking-[-0.045em]';
const primaryClass = 'inline-flex min-h-12 items-center justify-center rounded-full bg-[#0071e3] px-7 py-3 text-[15px] font-medium text-white transition-colors hover:bg-[#0077ed] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]';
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

function ComparisonTable() {
  return (
    <div className='md:overflow-hidden md:rounded-[28px] md:border md:border-black/[0.075] md:bg-white md:shadow-[0_4px_24px_rgba(0,0,0,0.025)]'>
      <table className='block w-full table-fixed border-collapse text-left text-[15px] leading-6 md:table'>
        <caption className='sr-only'>和传统做法，有什么不一样。</caption>
        <thead className='sr-only md:not-sr-only'>
          <tr>
            <th scope='col' className='w-[16%]'>
              <span className='sr-only'>对比</span>
            </th>
            {approaches.map((approach) => (
              <th
                key={approach}
                scope='col'
                className='px-5 py-7 text-base font-semibold tracking-[-0.02em] last:bg-[#edf6ff] last:text-[#0071e3] lg:px-7 lg:text-lg'
              >
                {approach}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className='grid gap-4 md:table-row-group'>
          {comparisons.map(([label, ...values]) => (
            <tr
              key={label}
              className='block overflow-hidden rounded-3xl border border-black/[0.075] bg-white md:table-row md:rounded-none md:border-x-0 md:border-b-0'
            >
              <th
                scope='row'
                className='block px-5 pt-5 pb-2 text-lg font-semibold tracking-[-0.02em] md:table-cell md:py-7 md:text-[15px] lg:px-7 lg:text-base'
              >
                {label}
              </th>
              {values.map((value, index) => (
                <td
                  key={approaches[index]}
                  className='grid grid-cols-[6.25rem_minmax(0,1fr)] items-start gap-3 px-5 py-4 text-[#6e6e73] last:bg-[#f0f7ff] last:font-medium last:text-[#1d1d1f] md:table-cell md:py-7 lg:px-7'
                >
                  <span
                    aria-hidden='true'
                    className={index === 2
                      ? 'text-[13px] font-semibold text-[#0071e3] md:hidden'
                      : 'text-[13px] font-medium md:hidden'}
                  >
                    {approaches[index]}
                  </span>
                  <span>{value}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DemoPreview() {
  return (
    <figure className='overflow-hidden rounded-[26px] border border-black/[0.08] bg-white shadow-[0_12px_40px_rgba(0,0,0,0.055)]'>
      <div className='relative isolate'>
        <div className='flex items-center justify-between gap-3 border-b border-black/[0.06] px-4 py-4 sm:px-6'>
          <a
            href={demoUrl}
            target='_blank'
            rel='noopener noreferrer'
            aria-describedby='demo-caption'
            className='text-[13px] font-medium tracking-[-0.01em] after:absolute after:inset-0 after:z-10 hover:text-[#0071e3] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3] sm:text-sm'
          >
            lanfeng.atcode.asia
          </a>
          <span className='shrink-0 rounded-full bg-[#f5f5f7] px-3 py-1.5 text-xs font-medium text-[#6e6e73]'>
            虚构演示站
          </span>
        </div>
        <div className='pointer-events-none relative aspect-[16/10] overflow-hidden bg-[#f5f5f7]'>
          <iframe
            src={demoUrl}
            title='岚峰户外'
            loading='lazy'
            sandbox='allow-scripts'
            referrerPolicy='no-referrer'
            tabIndex={-1}
            aria-hidden='true'
            className='absolute top-0 left-0 h-[300%] w-[300%] origin-top-left scale-[0.333334] border-0 sm:h-[200%] sm:w-[200%] sm:scale-50'
          />
        </div>
      </div>
      <figcaption
        id='demo-caption'
        className='border-t border-black/[0.06] px-5 py-4 text-xs leading-5 text-[#6e6e73] sm:px-6 sm:text-[13px]'
      >
        演示站真实首屏（虚构试点 · 虚拟产品图已标注），点图打开。
      </figcaption>
    </figure>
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

export default function ComparePage() {
  return (
    <div className='min-h-screen bg-[#f5f5f7] text-[#1d1d1f] antialiased'>
      <SiteHeader />
      <main className='mx-auto max-w-6xl px-5 pb-20 sm:px-8 sm:pb-28'>
        <header className='mx-auto max-w-4xl pt-24 pb-12 text-center sm:pt-32 sm:pb-16 lg:pt-36 lg:pb-20'>
          <p className={eyebrowClass}>对比</p>
          <h1 className='mt-5 text-[clamp(2.125rem,10.2vw,5rem)] leading-[1.12] font-semibold tracking-[-0.05em]'>
            和传统做法，
            <br />
            <span className='text-[#6e6e73]'>有什么不一样。</span>
          </h1>
          <p className='mx-auto mt-6 max-w-[40rem] text-[17px] leading-[1.75] font-normal text-balance text-[#6e6e73] sm:mt-8 sm:text-xl'>
            {metadata.description}
          </p>
        </header>

        <section aria-label='对比'>
          <Reveal>
            <ComparisonTable />
          </Reveal>
          <Reveal order={1}>
            <p className='mt-7 text-center text-[15px] leading-7 text-[#6e6e73] sm:mt-9 sm:text-base'>
              看完了？{' '}
              <a href={demoUrl} target='_blank' rel='noopener noreferrer' className={linkClass}>
                去岚峰演示站点一遍 →
              </a>
            </p>
          </Reveal>
        </section>

        <section
          aria-labelledby='demo-heading'
          className='mt-24 grid items-center gap-10 sm:mt-32 lg:mt-40 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12'
        >
          <Reveal>
            <div className='max-w-xl'>
              <p className={eyebrowClass}>演示站</p>
              <h2
                id='demo-heading'
                className='mt-4 text-[clamp(1.55rem,7.3vw,2.625rem)] leading-[1.22] font-semibold tracking-[-0.04em] lg:text-[clamp(2rem,3.6vw,2.625rem)]'
              >
                先看一个真实生成的站，
                <br />
                <span className='text-[#6e6e73]'>再决定要不要开始。</span>
              </h2>
              <p className='mt-6 text-base leading-[1.85] text-pretty text-[#6e6e73] sm:text-[17px]'>
                岚峰户外是我们用来验证全流程的演示站（虚构试点，不是客户案例）：从材料生成、后台运营到询盘收件箱，跑的是和你将要用的同一套系统。虚拟产品图在站内有明确标注。
              </p>
              <div className='mt-8 flex flex-wrap items-center gap-x-6 gap-y-4'>
                <a href={demoUrl} target='_blank' rel='noopener noreferrer' className={primaryClass}>
                  看演示站
                </a>
                <Link href='/console' className={linkClass}>开始建站</Link>
              </div>
            </div>
          </Reveal>
          <Reveal order={1}>
            <DemoPreview />
          </Reveal>
        </section>

        <section aria-labelledby='principles-heading' className='mt-24 sm:mt-32 lg:mt-40'>
          <Reveal>
            <div className='text-center'>
              <p className={eyebrowClass}>我们的规矩</p>
              <h2 id='principles-heading' className={`mt-4 ${headingClass}`}>
                AI 可以快，
                <br />
                <span className='text-[#6e6e73]'>但不能替你说假话。</span>
              </h2>
            </div>
          </Reveal>
          <div className='mt-10 grid gap-4 sm:mt-14 sm:grid-cols-2 sm:gap-5'>
            {principles.map((principle, index) => (
              <Reveal key={principle.title} order={index}>
                <Card className='h-full gap-0 rounded-[26px] border-black/[0.075] bg-white p-7 text-[#1d1d1f] shadow-[0_4px_24px_rgba(0,0,0,0.025)] sm:p-9 lg:p-10'>
                  <div aria-hidden='true' className='mb-7 h-1 w-8 rounded-full bg-[#0071e3]' />
                  <h3 className='text-[23px] leading-tight font-semibold tracking-[-0.035em] sm:text-[27px]'>
                    {principle.title}
                  </h3>
                  <p className='mt-4 text-[15px] leading-[1.85] text-pretty text-[#6e6e73] sm:text-base'>
                    {principle.description}
                  </p>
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
                <Link href='/console' className={primaryClass}>开始建站</Link>
              </div>
            </div>
          </Reveal>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
