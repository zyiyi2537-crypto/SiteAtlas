import type { ReactNode } from 'react'
import Link from 'next/link'
import { SiteHeader } from '@/components/site-header'
import { InView } from '@/components/motion-primitives/in-view'
import { SiteFooter } from "../../components/site-footer";
import { TailarkFaq } from '@/components/ui/tailark-faq'
import { StylesExplorer } from '@/components/style-gallery'

export const metadata = {
  title: '风格预设 — 衡图 SiteAtlas：13 种风格，选一张顺眼的',
  description: '建站时从风格卡片里选，排版配色交给系统。卡片与组件预览均为真实渲染、示例数据；生成后不满意，换一种风格重新生成。',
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

const selectionGuide = [
  {
    title: '1 · 先按行业筛',
    description: '选你的行业，风格卡和组件预览会一起收窄到常用的几种，不用从头翻。',
  },
  {
    title: '2 · 看卡片选',
    description: '每张卡都是该风格的真实预览图。挑顺眼的就行，不用自己配颜色、调字体。',
  },
  {
    title: '3 · 生成后可换',
    description: '生成结果不满意，可以换一种风格重新生成；内容来自你的材料，不用重写。',
  },
] as const

export default function StylesPage() {
  return (
    <div className='min-h-screen bg-[#f5f5f7] text-[#1d1d1f] antialiased [color-scheme:light]'>
      <style>{`@media (prefers-reduced-motion: reduce), (scripting: none) { .sa-reveal > * { opacity: 1 !important; transform: none !important; filter: none !important; } }`}</style>
      <SiteHeader />
      <main className={container}>
        <header className='mx-auto max-w-4xl pt-24 pb-12 text-center sm:pt-32 sm:pb-16 lg:pt-36'>
          <p className={eyebrow}>风格预设</p>
          <h1 className='mt-5 text-[clamp(1.875rem,9.4vw,5rem)] font-semibold leading-[1.16] tracking-[-0.045em]'>
            不用懂设计，<br />
            选一张顺眼的就行。
          </h1>
          <p className='mx-auto mt-7 max-w-[680px] text-balance text-[17px] leading-[1.8] text-[#6e6e73] sm:text-xl sm:leading-[1.75]'>
            13 种风格，全部是真实预览图。先按行业筛，再往下看组件库里每个模块长什么样。
          </p>
          <p className='mx-auto mt-4 max-w-[680px] text-[13px] leading-6 text-[#6e6e73] sm:text-sm'>
            预览图为真实渲染、示例数据：图里的企业是虚构的，不是客户网站；你的网站只用你提供的材料。
          </p>
        </header>

        <section aria-label='风格预设与组件预览'>
          <noscript>
            <p className='mx-auto mb-8 max-w-3xl text-center text-sm leading-7 text-[#6e6e73]'>
              风格预设共 13 种：现代商务 / 简约清爽 / 工业专业 / 经典稳重 / 活力零售 / 深色科技 / 集团动态 / 暖陶拱窗 / 黑白型录 / 明黄铭牌 / 雾紫轻透 / 空间画册 / 画廊拼贴。开启 JavaScript 可按行业筛选并查看真实预览图。
            </p>
          </noscript>
          <StylesExplorer />
        </section>

        <section className='mt-24 sm:mt-32 lg:mt-40'>
          <Reveal>
            <div className='text-center'>
              <p className={eyebrow}>怎么选</p>
              <h2 className='mt-4 text-balance text-[clamp(1.875rem,8.2vw,3.75rem)] font-semibold leading-[1.2] tracking-[-0.045em]'>
                选风格，不用懂设计。
              </h2>
            </div>
          </Reveal>
          <div className='mt-10 grid gap-5 sm:mt-14 md:grid-cols-3'>
            {selectionGuide.map((step, index) => (
              <Reveal key={step.title} order={index}>
                <article className={`${surface} flex h-full flex-col items-start p-7 sm:p-8 md:p-6 xl:p-9`}>
                  <h3 className='text-[23px] font-semibold leading-tight tracking-[-0.035em] lg:text-[25px]'>
                    {step.title}
                  </h3>
                  <p className='mt-4 text-[16px] leading-[1.8] text-[#6e6e73]'>{step.description}</p>
                  {index === 0 && (
                    <div className='mt-auto pt-6'>
                      <Link href='/industries' className={`${inlineLink} text-[15px]`}>按行业看推荐 →</Link>
                    </div>
                  )}
                </article>
              </Reveal>
            ))}
          </div>
        </section>

        <section className='mt-24 sm:mt-32'>
          <TailarkFaq
            title='选风格，常见问题'
            description='风格只决定版式与配色，网站内容始终只来自你提供的材料。'
            items={[
              { id: 'change', question: '生成后能换风格吗？', answer: '可以。在控制台材料中心切换风格预设后重新生成，材料不用重填，内容不会丢失。' },
              { id: 'color', question: '需要自己配颜色吗？', answer: '不用。每种风格的配色都由系统设计好并通过对比度检查，你只需要选一张顺眼的卡片。' },
              { id: 'industry', question: '不知道选哪种怎么办？', answer: '先在本页按行业筛：制造与设备多用工业专业、明黄铭牌或集团动态；家居建材适合暖陶拱窗、空间画册；科技服务适合雾紫轻透或深色科技。生成后不满意随时换。' },
              { id: 'preview', question: '预览图是真实的吗？', answer: '是真实渲染，但用的是虚构示例企业的数据，不是任何客户的网站。组件预览是把组件源码实际渲染出来截图的；你的网站内容只来自你提供的材料，不会编造客户、数字或价格。' },
            ]}
          />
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
