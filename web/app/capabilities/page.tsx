import type { ReactNode } from 'react'
import Link from 'next/link'
import { Bot, Check, ChevronDown, Globe, Inbox, LayoutDashboard, Search, Sparkles } from 'lucide-react'
import { SiteHeader } from '@/components/site-header'
import { InView } from '@/components/motion-primitives/in-view'
import { SiteFooter } from "../../components/site-footer";

export const metadata = {
  title: '能力 — 衡图 SiteAtlas：AI 建站、CMS 后台、AI 助手、托管、SEO 与 GEO',
  description: '从上传材料生成网站，到上线后改内容、收询盘、做 SEO 与 GEO，每一项都标明当前状态：已上线，或演示数据。',
}

const container = 'mx-auto w-full max-w-[1200px] px-5 sm:px-8 lg:px-10'
const surface = 'rounded-[28px] border border-black/[0.065] bg-white shadow-[0_4px_24px_rgba(0,0,0,0.025)]'
const eyebrow = 'text-[15px] font-semibold tracking-[0.04em] text-[#0071e3] sm:text-base'
const inlineLink = 'font-medium text-[#0071e3] underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]'

function Reveal({ children, order = 0, className = '' }: {
  children: ReactNode
  order?: number
  className?: string
}) {
  return (
    <div className={`sa-reveal min-w-0 [&>*]:h-full ${className}`}>
      <InView
        viewOptions={{ once: true }}
        variants={{
          hidden: { opacity: 0, y: 16 },
          visible: { opacity: 1, y: 0 },
        }}
        transition={{ duration: 0.55, delay: order * 0.075, ease: 'easeOut' }}
      >
        {children}
      </InView>
    </div>
  )
}

const tones = {
  live: 'bg-[#eaf7ef] text-[#1b7042]',
  demo: 'bg-[#fff3df] text-[#915600]',
  pending: 'bg-[#eaf3ff] text-[#0062c5]',
  price: 'bg-[#f0f0f2] text-[#58585d]',
}

function Status({ children, tone = 'live' }: {
  children: ReactNode
  tone?: keyof typeof tones
}) {
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium leading-none ${tones[tone]}`}>
      <span aria-hidden='true' className='size-1.5 rounded-full bg-current' />
      {children}
    </span>
  )
}

type Feature = {
  title: string
  icon: typeof Sparkles
  description: string
  points: string[]
  example?: string
  geo?: boolean
}

const features: Feature[] = [
  {
    title: 'AI 建站',
    icon: Sparkles,
    description: '上传公司材料，系统提取可用信息、规划页面结构，从经过审核的组件库里组装出完整网站，文案只引用你给的事实。',
    points: [
      '材料缺口先提醒，不齐也能开始',
      '7 种风格预设，不用自己配色',
      '生成后质量检查，不过关不发布',
    ],
  },
  {
    title: 'CMS 内容后台',
    icon: LayoutDashboard,
    description: '每个网站自带完整后台：改文字、换图片、上下架产品、看询盘，不用懂代码，也不用再找人改一行字。',
    points: [
      '页面 / 产品 / 文章 / 媒体管理',
      '草稿与发布分离，改错可回退',
      '虚拟产品图可换成实拍并去标注',
    ],
    example: '产品页 → 编辑标题 → 保存草稿 → 预览确认',
  },
  {
    title: 'AI 运营助手',
    icon: Bot,
    description: '告诉助手「把首页标题换成……」或批量导入产品图片和文字，它先生成修改预览，你确认后才进入草稿与发布。',
    points: [
      '一句话改站，先看差异预览',
      '批量导入图片 + 文字自动归档',
      '每一步有记录，可撤销',
    ],
    example: '「把首页标题换成……」→ 先看修改预览',
  },
  {
    title: '托管与询盘',
    icon: Inbox,
    description: '网站发布在平台地址上持续托管，访客留言直接进控制台的询盘收件箱，你登录就能看、就能回。',
    points: [
      '子域名地址 + HTTPS 证书',
      '询盘收件箱与未读提醒',
      '数据可导出，不被平台绑死',
    ],
  },
  {
    title: 'GEO 可见度',
    icon: Globe,
    description: '看你的公司在 AI 搜索里被提及、被引用的情况。报告页已上线，真实数据接口预留中，页面会明确标注演示数据。',
    points: [
      '品牌提及 / 引用 / 可见度 / 情感',
      '多平台表现与竞品份额',
      '5 个平台文章草稿，只出草稿不代发',
    ],
    geo: true,
  },
  {
    title: 'SEO 优化',
    icon: Search,
    description: '生成时就带规范的标题、结构与站点地图，上线后在控制台做审计、看问题、一键修复到草稿。',
    points: [
      '19 项站点审计与逐页检查',
      '修复先预览、确认后才发布',
      '关键词配置与内容检查器',
    ],
    example: '审计发现问题 → 一键修复到草稿 → 确认发布',
  },
]

const mobileDescriptions: Record<string, string> = {
  'AI 建站': 'AI 根据你上传的公司材料生成网站。',
  'CMS 内容后台': '在后台改图文、管理产品、查看询盘。',
  'AI 运营助手': '告诉 AI 要改什么，先看预览再确认。',
  '托管与询盘': '平台托管网站，访客留言进入询盘收件箱。',
  'GEO 可见度': '预览品牌在 AI 搜索中的提及与引用。',
  'SEO 优化': '检查 SEO 问题，一键修复到草稿。',
}

function FeatureCard({ title, icon: Icon, description, points, example, geo }: Feature) {
  const detailContent = (
    <>
      <ul className='mt-1 space-y-2 sm:mt-6 sm:space-y-3'>
        {points.map((point) => (
          <li key={point} className='flex items-start gap-2.5 text-[14px] leading-6'>
            <Check aria-hidden='true' className='mt-1 size-4 shrink-0 text-[#0071e3]' strokeWidth={2} />
            <span>{point}</span>
          </li>
        ))}
      </ul>
      {(example || geo) && (
        <div className='mt-auto pt-4 sm:pt-7'>
          <div className='border-t border-black/[0.07] pt-4'>
            <p className='mb-1.5 text-xs font-medium text-[#6e6e73]'>{geo ? '专页' : '示例'}</p>
            {geo ? (
              <Link href='/geo' className={`${inlineLink} text-sm`}>查看 GEO 可见度详情 →</Link>
            ) : (
              <p className='text-[13px] leading-6 text-[#525256]'>{example}</p>
            )}
          </div>
        </div>
      )}
    </>
  )

  return (
    <article className={`${surface} flex h-full flex-col px-4 pt-4 pb-2 sm:p-7 lg:p-6 xl:p-8`}>
      <div className='grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 sm:grid-cols-[1fr_auto] sm:gap-x-3'>
        <div className='grid size-9 shrink-0 place-items-center rounded-xl bg-[#eaf3ff] text-[#0071e3] sm:size-11 sm:rounded-[14px]'>
          <Icon aria-hidden='true' className='size-5 sm:size-[23px]' strokeWidth={1.7} />
        </div>
        <h2 className='min-w-0 text-lg font-semibold leading-tight tracking-[-0.035em] sm:order-last sm:col-span-2 sm:mt-7 sm:text-[27px]'>
          {title}
        </h2>
        <Status tone={geo ? 'demo' : 'live'}>
          {geo ? (
            <span>演示数据<span className='hidden sm:inline'> · 接口预留</span></span>
          ) : '已上线'}
        </Status>
      </div>
      <p className='mt-3 text-[15px] leading-6 text-[#6e6e73] sm:leading-[1.8]'>
        <span className='sm:hidden'>{mobileDescriptions[title] ?? description}</span>
        <span className='hidden sm:inline'>{description}</span>
      </p>
      <details className='group mt-1 open:pb-2 sm:hidden'>
        <summary className='flex min-h-11 cursor-pointer list-none items-center justify-between rounded-sm text-sm font-medium text-[#0071e3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3] [&::-webkit-details-marker]:hidden'>
          <span>查看详情<span className='sr-only'>：{title}</span></span>
          <ChevronDown aria-hidden='true' className='size-4 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none' />
        </summary>
        {detailContent}
      </details>
      <div className='hidden sm:contents'>
        {detailContent}
      </div>
    </article>
  )
}

type StoryProps = {
  label: string
  title: ReactNode
  panelTitle: string
  children: ReactNode
  reverse?: boolean
}

function Story({ label, title, panelTitle, children, reverse = false }: StoryProps) {
  return (
    <section className='grid items-center gap-6 sm:gap-10 lg:grid-cols-2 lg:gap-14 xl:gap-20'>
      <Reveal>
        <div className='max-w-[560px]'>
          <p className={eyebrow}>{label}</p>
          <h2 className='mt-4 text-balance text-[clamp(1.75rem,7.6vw,2.875rem)] font-semibold leading-[1.22] tracking-[-0.045em] lg:text-[35px] xl:text-[41px]'>
            {title}
          </h2>
        </div>
      </Reveal>
      <Reveal order={1} className={reverse ? 'lg:order-first' : ''}>
        <div className={`${surface} overflow-hidden p-5 sm:p-8 lg:p-7 xl:p-9`}>
          <h3 className='border-b border-black/[0.07] pb-5 text-[15px] font-semibold tracking-[-0.01em]'>
            {panelTitle}
          </h3>
          {children}
        </div>
      </Reveal>
    </section>
  )
}

const generationSteps = [
  ['1', '读取材料', '公司介绍 / 产品资料 / 图片', '完成'],
  ['2', '规划页面', '首页 / 产品 / 关于 / 联系', '完成'],
  ['3', '组装与文案', '组件绑定 + 事实引用', '完成'],
  ['4', '质量检查', '结构 / 视觉 / 内容核对', '等你确认'],
] as const

function GenerationPreview() {
  return (
    <ol className='pt-6'>
      {generationSteps.map(([number, title, detail, state]) => (
        <li key={number} className='group relative flex items-start gap-3 pb-7 last:pb-0 sm:gap-4'>
          <span aria-hidden='true' className='absolute top-8 bottom-0 left-4 w-px bg-[#dce9fa] group-last:hidden' />
          <span className={`relative grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${state === '完成' ? 'bg-[#eaf3ff] text-[#0071e3]' : 'bg-[#0071e3] text-white'}`}>
            {number}
          </span>
          <div className='min-w-0 flex-1 pt-0.5'>
            <p className='text-[15px] font-semibold'>{title}</p>
            <p className='mt-1 text-[13px] leading-5 text-[#6e6e73]'>{detail}</p>
          </div>
          <Status tone={state === '完成' ? 'live' : 'pending'}>{state}</Status>
        </li>
      ))}
    </ol>
  )
}

function AssistantPreview() {
  return (
    <div className='space-y-5 pt-6'>
      <div className='flex flex-col items-end gap-2'>
        <p className='text-xs font-medium text-[#6e6e73]'>你</p>
        <p className='max-w-[92%] rounded-[20px] rounded-br-md bg-[#0071e3] px-4 py-3 text-[15px] leading-6 text-white'>
          把新产品图和介绍加到产品页
        </p>
      </div>
      <div className='flex flex-col items-start gap-2'>
        <p className='text-xs font-medium text-[#6e6e73]'>AI</p>
        <div className='max-w-[96%] rounded-[20px] rounded-bl-md bg-[#f5f5f7] p-4'>
          <p className='text-[15px] font-semibold leading-6'>已整理成 3 个产品条目</p>
          <p className='mt-1.5 text-sm leading-6 text-[#6e6e73]'>图片与文字已对应，先看预览再确认</p>
          <div className='mt-3'><Status tone='pending'>待确认</Status></div>
        </div>
      </div>
      <div className='flex flex-col items-end gap-2'>
        <p className='text-xs font-medium text-[#6e6e73]'>你</p>
        <p className='rounded-[20px] rounded-br-md bg-[#0071e3] px-4 py-3 text-[15px] leading-6 text-white'>确认，发布</p>
        <Status>已发布</Status>
      </div>
    </div>
  )
}

const growthRows = [
  ['SEO 审计', '问题项可一键修复到草稿', '已上线'],
  ['GEO 可见度', '演示数据 · 真实接口预留', '演示'],
  ['月度报告', '网站 / 询盘 / SEO 汇总', '已上线'],
] as const

function GrowthPreview() {
  return (
    <ul className='divide-y divide-black/[0.065]'>
      {growthRows.map(([title, detail, state]) => (
        <li key={title} className='flex items-center justify-between gap-4 py-6 last:pb-1 sm:py-8'>
          <div>
            <p className='text-[17px] font-semibold tracking-[-0.025em]'>{title}</p>
            <p className='mt-1.5 text-sm leading-6 text-[#6e6e73]'>{detail}</p>
          </div>
          <Status tone={state === '演示' ? 'demo' : 'live'}>{state}</Status>
        </li>
      ))}
    </ul>
  )
}

const availability = [
  {
    tone: 'live',
    label: '已上线',
    description: '可直接在控制台使用。',
    href: '/console',
    action: '进控制台使用 →',
  },
  {
    tone: 'demo',
    label: 'GEO 演示数据',
    description: '报告页已上线，真实监测接口预留中。',
    href: '/geo',
    action: '查看 GEO 专页 →',
  },
  {
    tone: 'price',
    label: '价格待定',
    description: '开通前在控制台确认服务包价格。',
    href: '/packages',
    action: '查看服务包 →',
  },
] as const

export default function CapabilitiesPage() {
  return (
    <div className='min-h-screen bg-[#f5f5f7] text-[#1d1d1f] antialiased [color-scheme:light]'>
      <style>{`@media (prefers-reduced-motion: reduce), (scripting: none) { .sa-reveal > * { opacity: 1 !important; transform: none !important; filter: none !important; } }`}</style>
      <SiteHeader />
      <main className={container}>
        <header className='mx-auto max-w-4xl pt-24 pb-14 text-center sm:pt-32 sm:pb-20 lg:pt-36'>
          <p className={eyebrow}>能力</p>
          <h1 className='mt-5 text-[clamp(1.875rem,9.4vw,5rem)] font-semibold leading-[1.16] tracking-[-0.045em]'>
            建站、运营、增长，<br />
            都在同一个控制台。
          </h1>
          <p className='mx-auto mt-7 max-w-[700px] text-balance text-[17px] leading-[1.8] text-[#6e6e73] sm:text-xl sm:leading-[1.75]'>
            {metadata.description}
          </p>
        </header>

        <section aria-label='能力' className='grid gap-3 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3'>
          {features.map((feature, index) => (
            <Reveal key={feature.title} order={index % 3}>
              <FeatureCard {...feature} />
            </Reveal>
          ))}
        </section>

        <div className='mt-20 space-y-20 sm:mt-32 sm:space-y-32 lg:mt-40 lg:space-y-40'>
          <Story
            label='AI 建站'
            title={<>材料进来，网站出去。<br />中间不用你操心。</>}
            panelTitle='生成进度 · 示意'
          >
            <GenerationPreview />
          </Story>

          <Story
            reverse
            label='后台 + AI 助手'
            title={<>上线不是结束，<br />日常运营也不求人。</>}
            panelTitle='AI 助手 · 示意对话'
          >
            <AssistantPreview />
          </Story>

          <Story
            label='GEO + SEO'
            title={<>网站建好之后，<br />还要被搜得到、<span className='inline-block whitespace-nowrap'>被 AI 引用。</span></>}
            panelTitle='增长面板 · 示意'
          >
            <GrowthPreview />
          </Story>
        </div>

        <section aria-labelledby='availability-title' className='mt-16 sm:mt-20 lg:mt-24'>
          <Reveal>
            <div className={`${surface} px-4 py-5 sm:px-7 sm:py-6`}>
              <h2 id='availability-title' className='mb-2 text-base font-semibold tracking-tight'>
                状态说明
              </h2>
              <ul className='divide-y divide-black/[0.065]'>
                {availability.map((item) => (
                  <li key={item.label} className='grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-3 last:pb-0 sm:grid-cols-[7.5rem_1fr_auto] sm:gap-x-5'>
                    <Status tone={item.tone}>{item.label}</Status>
                    <span className='order-last col-span-full text-sm leading-6 text-[#6e6e73] sm:order-none sm:col-span-1'>
                      {item.description}
                    </span>
                    <Link href={item.href} className={`${inlineLink} inline-flex min-h-9 items-center justify-self-end whitespace-nowrap text-sm`}>
                      {item.action}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        </section>

        <section className='mx-auto max-w-3xl py-24 text-center sm:py-32 lg:py-40'>
          <h2 className='text-[clamp(1.875rem,8.6vw,4rem)] font-semibold leading-[1.18] tracking-[-0.045em]'>
            给材料，AI 建站，<br />你确认上线。
          </h2>
          <p className='mx-auto mt-6 max-w-[640px] text-balance text-[17px] leading-[1.8] text-[#6e6e73] sm:text-lg'>
            不用等排期，不用学建站工具。进控制台上传材料，先看生成结果，再决定要不要发布。
          </p>
          <Link href='/console' className='mt-8 inline-flex min-h-13 items-center justify-center rounded-full bg-[#0071e3] px-9 py-3 text-[17px] font-medium text-white transition-colors hover:bg-[#0077ed] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0071e3]'>
            开始建站
          </Link>
        </section>
      </main>
      <SiteFooter />
    </div>
  )
}
