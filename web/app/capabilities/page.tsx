import type { ReactNode } from 'react'
import Link from 'next/link'
import { Bot, Check, Globe, Inbox, LayoutDashboard, Search, Sparkles } from 'lucide-react'
import { SiteHeader } from '@/components/site-header'
import { InView } from '@/components/motion-primitives/in-view'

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

function FeatureCard({ title, icon: Icon, description, points, example, geo }: Feature) {
  return (
    <article className={`${surface} flex h-full flex-col p-6 sm:p-7 lg:p-6 xl:p-8`}>
      <div className='flex items-center justify-between gap-3'>
        <div className='grid size-11 shrink-0 place-items-center rounded-[14px] bg-[#eaf3ff] text-[#0071e3]'>
          <Icon aria-hidden='true' size={23} strokeWidth={1.7} />
        </div>
        <Status tone={geo ? 'demo' : 'live'}>
          {geo ? '演示数据 · 接口预留' : '已上线'}
        </Status>
      </div>
      <h2 className='mt-7 text-[25px] font-semibold leading-tight tracking-[-0.035em] sm:text-[27px]'>
        {title}
      </h2>
      <p className='mt-3 text-[15px] leading-[1.8] text-[#6e6e73]'>{description}</p>
      <ul className='mt-6 space-y-3'>
        {points.map((point) => (
          <li key={point} className='flex items-start gap-2.5 text-[14px] leading-6'>
            <Check aria-hidden='true' className='mt-1 size-4 shrink-0 text-[#0071e3]' strokeWidth={2} />
            <span>{point}</span>
          </li>
        ))}
      </ul>
      {(example || geo) && (
        <div className='mt-auto pt-7'>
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
    </article>
  )
}

type StoryProps = {
  label: string
  title: ReactNode
  description: string
  points: [string, string][]
  panelTitle: string
  children: ReactNode
  reverse?: boolean
}

function Story({ label, title, description, points, panelTitle, children, reverse = false }: StoryProps) {
  return (
    <section className='grid items-center gap-10 lg:grid-cols-2 lg:gap-14 xl:gap-20'>
      <Reveal>
        <div className='max-w-[560px]'>
          <p className={eyebrow}>{label}</p>
          <h2 className='mt-4 text-balance text-[clamp(1.75rem,7.6vw,2.875rem)] font-semibold leading-[1.22] tracking-[-0.045em] lg:text-[35px] xl:text-[41px]'>
            {title}
          </h2>
          <p className='mt-5 text-[17px] leading-[1.85] text-[#6e6e73]'>{description}</p>
          <ul className='mt-8 space-y-4'>
            {points.map(([name, detail]) => (
              <li key={name} className='text-[15px] leading-[1.8]'>
                <strong className='font-semibold'>{name}</strong>
                <span className='text-[#6e6e73]'>——{detail}</span>
              </li>
            ))}
          </ul>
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
    description: 'AI 建站、CMS 后台、AI 运营助手、托管与询盘、SEO 优化，现已在控制台可用。',
    href: '/console',
    action: '进控制台使用 →',
  },
  {
    tone: 'demo',
    label: '演示数据 · 接口预留',
    description: 'GEO 报告页已上线，真实监测数据接口预留中，页面数字为演示数据。',
    href: '/geo',
    action: '查看 GEO 专页 →',
  },
  {
    tone: 'price',
    label: '价格待定',
    description: '服务包结构已公布，价格尚未正式公布，开通前会在控制台确认。',
    href: '/packages',
    action: '查看服务包 →',
  },
] as const

const footerGroups = [
  ['产品', [
    ['能力', '/capabilities'],
    ['风格预设', '/styles'],
    ['适用行业', '/industries'],
    ['GEO 可见度', '/geo'],
  ]],
  ['开始使用', [
    ['自助流程', '/process'],
    ['为什么选衡图', '/compare'],
    ['服务包', '/packages'],
    ['开始建站', '/console'],
    ['登录控制台', '/console'],
  ]],
  ['帮助', [
    ['常见问题', '/faq'],
    ['咨询留言', null],
    ['演示站（虚构试点）', null],
    ['回到首页', '/'],
  ]],
] as const

function SiteFooter() {
  return (
    <footer className='border-t border-black/[0.08]'>
      <div className={container}>
        <div className='grid gap-12 py-12 sm:py-16 lg:grid-cols-[1fr_1.4fr] lg:gap-16'>
          <div className='max-w-sm'>
            <Link href='/' className='inline-flex items-center gap-3'>
              <span className='grid size-10 place-items-center rounded-[12px] bg-[#1d1d1f] text-lg font-semibold text-white'>衡</span>
              <span className='flex flex-col'>
                <span className='text-lg font-semibold leading-6'>衡图</span>
                <span className='text-[10px] font-semibold tracking-[0.16em] text-[#6e6e73]'>SITEATLAS</span>
              </span>
            </Link>
            <p className='mt-5 text-sm font-medium leading-6'>全自动托管建站：给材料，AI 建站，你确认上线。</p>
            <p className='mt-2 text-sm leading-6 text-[#6e6e73]'>为中小企业而建：AI 生成网站、自带后台与 AI 助手、托管与询盘一站完成。</p>
          </div>
          <nav className='grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3'>
            {footerGroups.map(([heading, links]) => (
              <div key={heading}>
                <h2 className='text-sm font-semibold'>{heading}</h2>
                <ul className='mt-4 space-y-3 text-[13px] leading-5 text-[#6e6e73]'>
                  {links.map(([label, href]) => (
                    <li key={label}>
                      {href ? <Link href={href} className='transition-colors hover:text-[#0071e3]'>{label}</Link> : <span>{label}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <p className='border-t border-black/[0.08] py-6 text-xs leading-6 text-[#6e6e73]'>
          © 2026 衡图 SiteAtlas · 标注「演示数据」的内容为演示用途，「价格待定」的服务开通前会在控制台确认。演示站为虚构试点，非客户案例。
        </p>
      </div>
    </footer>
  )
}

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

        <section aria-label='能力' className='grid gap-5 sm:grid-cols-2 lg:grid-cols-3'>
          {features.map((feature, index) => (
            <Reveal key={feature.title} order={index % 3}>
              <FeatureCard {...feature} />
            </Reveal>
          ))}
        </section>

        <div className='mt-24 space-y-24 sm:mt-32 sm:space-y-32 lg:mt-40 lg:space-y-40'>
          <Story
            label='AI 建站'
            title={<>材料进来，网站出去。<br />中间不用你操心。</>}
            description='系统先读懂你的材料，再规划页面、组装组件、写文案、做检查。你要做的只有两件事：给材料，确认结果。'
            points={[
              ['只用你的事实', '文案引用材料出处，没有的资质和数字绝不编'],
              ['组件库组装', '从审核过的组件里搭站，不是 AI 自由发挥'],
              ['质量门禁', '生成结果过不了检查，就不会让你发布'],
            ]}
            panelTitle='生成进度 · 示意'
          >
            <GenerationPreview />
          </Story>

          <Story
            reverse
            label='后台 + AI 助手'
            title={<>上线不是结束，<br />日常运营也不求人。</>}
            description='每个网站自带完整 CMS 后台。会打字就能改站：自己在后台改，或者对 AI 助手说一句话、把一堆产品图和文字丢给它归档。'
            points={[
              ['一句话改站', '先生成修改预览，你确认才进草稿'],
              ['批量导入', '图片和文字一起导入，AI 自动对应到产品'],
              ['草稿 / 发布分离', '改到一半不影响线上，发布永远要你点头'],
            ]}
            panelTitle='AI 助手 · 示意对话'
          >
            <AssistantPreview />
          </Story>

          <Story
            label='GEO + SEO'
            title={<>网站建好之后，<br />还要被搜得到、被 AI 引用。</>}
            description='SEO 审计帮你把基础打牢；GEO 报告看你的品牌在 AI 搜索里的提及与引用。真实 GEO 数据接口预留中，现阶段页面明确标注演示数据，不冒充。'
            points={[
              ['SEO 19 项审计', '标题、结构、站点地图逐页检查，一键修复到草稿'],
              ['GEO 可见度报告', '提及、引用、竞品份额、引用来源'],
              ['文章草稿', '多平台草稿一次生成，发布由你决定'],
            ]}
            panelTitle='增长面板 · 示意'
          >
            <GrowthPreview />
          </Story>
        </div>

        <section className='mt-28 sm:mt-36 lg:mt-44'>
          <Reveal>
            <div className='mx-auto max-w-3xl text-center'>
              <p className={eyebrow}>状态说明</p>
              <h2 className='mt-4 text-[clamp(1.875rem,8.2vw,3.75rem)] font-semibold leading-[1.2] tracking-[-0.045em]'>
                每一项能力，<br />都标明现在的状态。
              </h2>
              <p className='mx-auto mt-5 max-w-2xl text-balance text-[17px] leading-[1.8] text-[#6e6e73] sm:text-lg'>
                已上线的可以直接在控制台使用；演示数据的会明确标注，不拿规划当现货。
              </p>
            </div>
          </Reveal>
          <div className='mt-10 grid gap-5 sm:mt-14 md:grid-cols-3'>
            {availability.map((item, index) => (
              <Reveal key={item.label} order={index}>
                <article className={`${surface} flex h-full flex-col items-start p-6 sm:p-8 md:p-6 xl:p-8`}>
                  <h3><Status tone={item.tone}>{item.label}</Status></h3>
                  <p className='mt-5 mb-7 text-[15px] leading-[1.8] text-[#6e6e73]'>{item.description}</p>
                  <Link href={item.href} className={`${inlineLink} mt-auto text-[15px]`}>{item.action}</Link>
                </article>
              </Reveal>
            ))}
          </div>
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
