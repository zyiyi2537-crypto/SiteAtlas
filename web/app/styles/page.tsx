import type { ReactNode } from 'react'
import Link from 'next/link'
import { SiteHeader } from '@/components/site-header'
import { InView } from '@/components/motion-primitives/in-view'
import { SiteFooter } from "../../components/site-footer";
import { TailarkFaq } from '@/components/ui/tailark-faq'

export const metadata = {
  title: '风格预设 — 衡图 SiteAtlas：13 种风格，选一张顺眼的',
  description: '建站时从风格卡片里选，排版配色交给系统。生成后不满意，换一种风格重新生成。',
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

type Palette = {
  ink: string
  accent: string
}

function MiniNavigation({ ink, accent }: Palette) {
  return (
    <g>
      <path d='M20 24 26 11H32L26 24Z' fill={accent} />
      <path d='M29 24 35 11H40L34 24Z' fill={accent} opacity='.55' />
      <rect x='45' y='14' width='38' height='6' rx='2' fill={ink} opacity='.85' />
      {[166, 198, 230, 262].map((x) => (
        <rect key={x} x={x} y='16' width='21' height='3' rx='1.5' fill={ink} opacity='.45' />
      ))}
      <rect x='302' y='10' width='38' height='15' rx='4' fill={accent} />
    </g>
  )
}

function MiniCopy({ ink, accent, radius = 2 }: Palette & { radius?: number }) {
  return (
    <g>
      <rect width='108' height='9' rx={radius} fill={ink} />
      <rect y='15' width='78' height='9' rx={radius} fill={ink} />
      <rect y='35' width='124' height='3.5' rx='1.75' fill={ink} opacity='.36' />
      <rect y='43' width='97' height='3.5' rx='1.75' fill={ink} opacity='.26' />
      <rect y='58' width='51' height='17' rx={radius} fill={accent} />
    </g>
  )
}

function BusinessPreview({ ink, accent }: Palette) {
  return (
    <g>
      <defs>
        <linearGradient id='sa-business-sky' x1='0' y1='0' x2='1' y2='.5'>
          <stop stopColor='#f4f8ff' />
          <stop offset='1' stopColor='#d3e5ff' />
        </linearGradient>
        <linearGradient id='sa-business-glass' x1='.1' y1='0' x2='.8' y2='1'>
          <stop stopColor='#81beff' />
          <stop offset='1' stopColor='#1764c3' />
        </linearGradient>
      </defs>
      <rect y='35' width='360' height='151' fill='url(#sa-business-sky)' />
      <path d='M152 186 197 106 245 84 222 186Z' fill='#bad9ff' />
      <path d='M186 186 235 68 302 43 278 186Z' fill='url(#sa-business-glass)' />
      <path d='M302 43 360 86V186H278Z' fill='#174e9d' />
      <path d='M285 186 325 121 360 110V186Z' fill='#5796e7' />
      <g fill='none' stroke='#fff' strokeWidth='1' opacity='.58'>
        {Array.from({ length: 7 }, (_, i) => (
          <path key={i} d={`M${235 + i * 9.5} ${68 - i * 3.55} L${186 + i * 13.1} 186`} />
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <path key={i} d={`M${228 - i * 7} ${85 + i * 17} L${299 - i * 3.3} ${61 + i * 19}`} />
        ))}
        <path d='M315 53 298 186M328 62 318 186M341 72 338 186' />
      </g>
      <g transform='translate(22 72)'><MiniCopy ink={ink} accent={accent} /></g>
      {[22, 132, 242].map((x) => (
        <g key={x} transform={`translate(${x} 198)`}>
          <rect width='12' height='12' rx='3' fill={accent} opacity='.8' />
          <rect x='18' y='1' width='51' height='4' rx='2' fill={ink} opacity='.65' />
          <rect x='18' y='8' width='73' height='3' rx='1.5' fill={ink} opacity='.18' />
        </g>
      ))}
    </g>
  )
}

function MinimalPreview({ ink, accent }: Palette) {
  return (
    <g>
      <defs>
        <clipPath id='sa-minimal-window'>
          <path d='M183 190V116A72 72 0 0 1 327 116V190Z' />
        </clipPath>
        <linearGradient id='sa-minimal-sky' x1='0' y1='0' x2='0' y2='1'>
          <stop stopColor='#d9e9df' />
          <stop offset='1' stopColor='#f1ecdc' />
        </linearGradient>
      </defs>
      <rect x='18' y='38' width='324' height='162' rx='15' fill='#edf2e9' />
      <g clipPath='url(#sa-minimal-window)'>
        <rect x='182' y='42' width='146' height='150' fill='url(#sa-minimal-sky)' />
        <circle cx='278' cy='88' r='24' fill='#fff7d9' />
        <path d='M169 145Q212 93 260 134T345 105V198H169Z' fill='#a3bca9' />
        <path d='M170 157Q215 177 268 142T345 147V198H170Z' fill='#759985' />
        <path d='M170 186Q223 139 266 168T345 151V198H170Z' fill='#426b58' />
        <path d='M208 198Q237 162 268 166T319 146' fill='none' stroke='#e6ece0' strokeWidth='2' opacity='.7' />
      </g>
      <g transform='translate(34 80)'>
        <rect y='-12' width='25' height='2' rx='1' fill={accent} />
        <MiniCopy ink={ink} accent={accent} radius={8} />
      </g>
      <path d='M171 188Q184 151 169 123' fill='none' stroke='#618671' strokeWidth='1.5' />
      <path d='M173 153Q148 147 151 131Q172 132 173 153ZM174 165Q177 142 195 141Q195 159 174 165Z' fill='#7fa48d' />
      <rect x='150' y='209' width='60' height='3' rx='1.5' fill={ink} opacity='.2' />
    </g>
  )
}

function IndustrialPreview({ ink, accent }: Palette) {
  return (
    <g>
      <defs>
        <pattern id='sa-industrial-grid' width='15' height='15' patternUnits='userSpaceOnUse'>
          <path d='M15 0H0V15' fill='none' stroke='#b1c2d3' strokeWidth='.65' opacity='.22' />
        </pattern>
        <linearGradient id='sa-industrial-metal' x1='0' y1='0' x2='1' y2='1'>
          <stop stopColor='#e8eff3' />
          <stop offset='.5' stopColor='#8b9cac' />
          <stop offset='1' stopColor='#4c606f' />
        </linearGradient>
      </defs>
      <rect y='35' width='360' height='160' fill='#252f39' />
      <rect x='145' y='35' width='215' height='160' fill='url(#sa-industrial-grid)' />
      <path d='M0 35H360' stroke='#fff' strokeOpacity='.13' />
      <path d='M20 56H44' stroke={accent} strokeWidth='3' />
      <g transform='translate(20 77)'><MiniCopy ink={ink} accent={accent} radius={0} /></g>
      <g transform='translate(263 115)'>
        <circle r='68' fill='none' stroke={accent} strokeDasharray='3 5' opacity='.7' />
        <path d='M-80 0H80M0-78V78' stroke='#94a9ba' strokeWidth='.7' opacity='.5' />
        <g fill='#93a4b1'>
          {Array.from({ length: 12 }, (_, i) => (
            <rect key={i} x='-6.5' y='-57' width='13' height='19' rx='1.5' transform={`rotate(${i * 30})`} />
          ))}
        </g>
        <circle r='47' fill='url(#sa-industrial-metal)' />
        <circle r='35' fill='#344450' stroke='#c6d2da' strokeWidth='2' />
        <circle r='26' fill='#17222b' stroke='#637887' strokeWidth='5' />
        <circle r='16' fill='#344450' stroke={accent} strokeWidth='1.5' />
        {Array.from({ length: 6 }, (_, i) => (
          <circle key={i} cy='-40' r='2.4' fill='#425664' transform={`rotate(${i * 60})`} />
        ))}
      </g>
      <rect y='195' width='360' height='25' fill={accent} />
      <rect x='20' y='205' width='91' height='5' fill='#222b34' />
      {Array.from({ length: 8 }, (_, i) => (
        <path key={i} d={`M${241 + i * 15} 220l12-25h7l-12 25Z`} fill='#222b34' opacity='.8' />
      ))}
    </g>
  )
}

function ClassicPreview({ ink, accent }: Palette) {
  return (
    <g>
      <defs>
        <linearGradient id='sa-classic-sky' x1='0' y1='0' x2='0' y2='1'>
          <stop stopColor='#172f48' />
          <stop offset='1' stopColor='#34516a' />
        </linearGradient>
      </defs>
      <rect y='35' width='360' height='159' fill='url(#sa-classic-sky)' />
      <path d='M0 140 46 108 91 154 139 122 192 162 250 117 284 137 327 93 360 121V194H0Z' fill='#44617a' />
      <path d='M0 157 59 128 115 170 169 146 216 173 267 143 312 160 360 129V194H0Z' fill='#2a455d' />
      <path d='M0 170 56 157 107 180 145 168 208 182 272 157 323 170 360 151V194H0Z' fill='#172f48' />
      <g fill='none' stroke={accent} strokeWidth='.85' opacity='.85'>
        <path d='M15 76V49H47M313 49H345V76M15 153V180H47M313 180H345V153' />
        <path d='M126 74H163M197 74H234' />
        <path d='M180 65 189 74 180 83 171 74Z' />
      </g>
      <rect x='108' y='93' width='144' height='8' rx='1' fill='#f9f4e9' />
      <rect x='128' y='108' width='104' height='5' rx='1' fill='#f9f4e9' opacity='.8' />
      <rect x='125' y='125' width='110' height='3' rx='1' fill='#f9f4e9' opacity='.5' />
      <rect x='154' y='141' width='52' height='16' fill='none' stroke={accent} />
      <path d='M164 149H196' stroke={accent} strokeWidth='2' />
      {[50, 147, 244].map((x) => (
        <rect key={x} x={x} y='205' width='66' height='4' rx='1' fill={ink} opacity='.5' />
      ))}
    </g>
  )
}

function RetailPreview({ ink, accent }: Palette) {
  return (
    <g>
      <defs>
        <linearGradient id='sa-retail-bag' x1='0' y1='0' x2='1' y2='1'>
          <stop stopColor='#ff8d80' />
          <stop offset='1' stopColor='#f33e60' />
        </linearGradient>
      </defs>
      <rect x='12' y='36' width='336' height='150' rx='17' fill='#ffded0' />
      <circle cx='264' cy='109' r='68' fill='#ffbe53' />
      <circle cx='311' cy='67' r='13' fill='#ff8f91' />
      <path d='M167 172Q185 125 218 143T288 153Q315 146 348 162V169Q348 186 331 186H167Z' fill='#f4a0aa' />
      <g transform='translate(259 64) rotate(12)'>
        <path d='M5 30V15C5-3 42-3 42 15V30' fill='none' stroke='#7650b0' strokeWidth='5' />
        <path d='M-6 24H53L60 91H-12Z' fill='#a98ce2' />
        <path d='M45 24H53L60 91H44Z' fill='#7757af' />
      </g>
      <g transform='translate(208 84) rotate(-10)'>
        <path d='M8 24V13C8-6 40-6 40 13V24' fill='none' stroke='#eb4d5b' strokeWidth='5' />
        <path d='M-3 19H51L58 83H-10Z' fill='url(#sa-retail-bag)' />
        <path d='M43 19H51L58 83H44Z' fill='#d93853' />
        <path d='M13 43Q23 57 34 43' fill='none' stroke='#fff4e8' strokeLinecap='round' strokeWidth='3' />
      </g>
      <g transform='translate(29 73)'><MiniCopy ink={ink} accent={accent} radius={7} /></g>
      <path d='M171 63V81M162 72H180' stroke='#fff' strokeWidth='4' strokeLinecap='round' />
      <path d='M318 119V133M311 126H325' stroke='#fff' strokeWidth='3' strokeLinecap='round' />
      {['#ffe0d2', '#ecdffd', '#fff0b5'].map((color, i) => (
        <g key={color} transform={`translate(${17 + i * 111} 195)`}>
          <rect width='104' height='23' rx='7' fill={color} />
          <rect x='10' y='10' width='48' height='4' rx='2' fill={ink} opacity='.45' />
          <circle cx='89' cy='11.5' r='6' fill={accent} opacity='.75' />
        </g>
      ))}
    </g>
  )
}

function TechnologyPreview({ ink, accent }: Palette) {
  return (
    <g>
      <defs>
        <radialGradient id='sa-tech-glow'>
          <stop stopColor='#6253e8' stopOpacity='.55' />
          <stop offset='1' stopColor='#11162e' stopOpacity='0' />
        </radialGradient>
        <linearGradient id='sa-tech-orbit' x1='0' y1='0' x2='1' y2='1'>
          <stop stopColor='#54e7ff' />
          <stop offset='.48' stopColor='#8b9cff' />
          <stop offset='1' stopColor='#d27dff' />
        </linearGradient>
      </defs>
      <path d='M0 35H360' stroke='#8493d1' strokeOpacity='.2' />
      <circle cx='265' cy='111' r='107' fill='url(#sa-tech-glow)' />
      <g transform='translate(261 110) rotate(-24)' fill='none' stroke='url(#sa-tech-orbit)'>
        {Array.from({ length: 28 }, (_, i) => (
          <ellipse key={i} cx='12' rx='59' ry='25' transform={`rotate(${i * 12.857})`} strokeWidth='.95' opacity='.78' />
        ))}
        <circle r='76' strokeWidth='.65' strokeDasharray='1 5' opacity='.65' />
      </g>
      <circle cx='315' cy='63' r='3' fill='#70f3ff' />
      <circle cx='202' cy='151' r='2.5' fill='#d397ff' />
      <circle cx='312' cy='166' r='1.75' fill='#fff' />
      <g transform='translate(22 73)'><MiniCopy ink={ink} accent={accent} radius={5} /></g>
      {[21, 130, 239].map((x) => (
        <g key={x} transform={`translate(${x} 187)`}>
          <rect width='100' height='25' rx='5' fill='#1c2448' stroke='#36416c' strokeWidth='.7' />
          <circle cx='13' cy='12.5' r='4' fill={accent} />
          <rect x='25' y='10.5' width='46' height='4' rx='2' fill={ink} opacity='.55' />
        </g>
      ))}
    </g>
  )
}

function GroupPreview({ ink, accent }: Palette) {
  return (
    <g>
      <defs>
        <linearGradient id='sa-group-sky' x1='0' y1='0' x2='0' y2='1'>
          <stop stopColor='#a0c5df' />
          <stop offset='1' stopColor='#e1edf3' />
        </linearGradient>
      </defs>
      <rect y='34' width='360' height='15' fill={accent} />
      {[20, 68, 116, 164, 212, 260].map((x) => (
        <rect key={x} x={x} y='40' width='27' height='3' rx='1' fill='#fff' opacity='.8' />
      ))}
      <rect x='18' y='61' width='178' height='101' fill='url(#sa-group-sky)' />
      <path d='M18 116 42 111 42 101 60 101 60 121 85 121 85 106 103 106 103 115 133 115 133 98 157 98 157 107 196 107V162H18Z' fill='#8faabb' />
      <path d='M51 147V97L78 87V147ZM92 147V76L116 67V147ZM126 147V98L144 90V147ZM152 147V108L173 100V147Z' fill='#3f6d8e' />
      <path d='M78 87 87 97V147H78ZM116 67 126 79V147H116ZM144 90 152 100V147H144ZM173 100 183 110V147H173Z' fill='#254c6b' />
      <g stroke='#d4e2e9' strokeWidth='.8' opacity='.7'>
        <path d='M58 96V142M66 93V142M73 90V142M99 75V142M106 72V142M113 69V142M135 95V142M141 92V142' />
      </g>
      <rect x='18' y='140' width='178' height='22' fill='#152c43' opacity='.88' />
      <rect x='26' y='149' width='105' height='4' rx='1' fill='#fff' opacity='.9' />
      <rect x='209' y='61' width='52' height='6' rx='1' fill={accent} />
      <path d='M209 74H342' stroke='#d6dade' />
      {[83, 100, 117, 134, 151].map((y, i) => (
        <g key={y}>
          <rect x='209' y={y} width='4' height='4' fill={accent} />
          <rect x='218' y={y} width={i % 2 ? 85 : 101} height='4' rx='1' fill={ink} opacity='.6' />
          <rect x='324' y={y} width='18' height='4' rx='1' fill={ink} opacity='.2' />
        </g>
      ))}
      <path d='M18 176H342' stroke='#d6dade' />
      {[18, 130, 242].map((x) => (
        <g key={x} transform={`translate(${x} 185)`}>
          <rect width='32' height='23' fill='#dbe5eb' />
          <rect x='39' y='3' width='55' height='4' rx='1' fill={ink} opacity='.65' />
          <rect x='39' y='13' width='48' height='3' rx='1' fill={ink} opacity='.25' />
        </g>
      ))}
    </g>
  )
}

const presets = [
  { name: '现代商务', paper: '#ffffff', ink: '#143c70', accent: '#1866d6', Art: BusinessPreview },
  { name: '简约清爽', paper: '#fcfcf8', ink: '#2e5142', accent: '#6e997f', Art: MinimalPreview },
  { name: '工业专业', paper: '#1b242d', ink: '#f2f5f8', accent: '#ff942e', Art: IndustrialPreview },
  { name: '经典稳重', paper: '#faf7f0', ink: '#203a50', accent: '#b99b62', Art: ClassicPreview },
  { name: '活力零售', paper: '#fffaf5', ink: '#59304b', accent: '#ef4260', Art: RetailPreview },
  { name: '深色科技', paper: '#0c1024', ink: '#edf1ff', accent: '#8f87ff', Art: TechnologyPreview },
  { name: '集团动态', paper: '#ffffff', ink: '#23394e', accent: '#b52638', Art: GroupPreview },
] as const

// Preset pipeline batch 1 (2026-12-21): real-render previews from
// generated test sites, same images as the console style gallery.
const imagePresets = [
  { name: '暖陶拱窗', preview: '/style-previews/clay.png', suits: '家居、陶瓷、木作与纺织，材质与工艺表达', industries: ['家居建材', '制造', '品牌展览'], paper: '#fbf6ee', ink: '#30261f', accent: '#91452e' },
  { name: '黑白型录', preview: '/style-previews/catalog.png', suits: '品类丰富、型号清晰，采购快速找产品询价', industries: ['贸易', '制造', '品牌展览'], paper: '#ffffff', ink: '#202020', accent: '#171717' },
  { name: '明黄铭牌', preview: '/style-previews/nameplate.png', suits: '机械设备与专业工具，整机外观与选型咨询', industries: ['设备', '制造', '贸易'], paper: '#ffeea6', ink: '#20231d', accent: '#2b3025' },
  { name: '雾紫轻透', preview: '/style-previews/frost.png', suits: '数字化服务、软件产品与专业解决方案', industries: ['科技服务', '贸易', '品牌展览'], paper: '#f0ecff', ink: '#252239', accent: '#5845a8' },
  { name: '空间画册', preview: '/style-previews/vista.png', suits: '空间实景、完工案例与设计细节展示', industries: ['品牌展览', '家居建材', '制造'], paper: '#f5f6f2', ink: '#242b25', accent: '#40543e' },
  { name: '画廊拼贴', preview: '/style-previews/gallery.png', suits: '展览、品牌与家居文创，散图随滚动聚拢', industries: ['品牌展览', '家居建材'], paper: '#f5f2ec', ink: '#252420', accent: '#705a48' },
] as const

function ImageStyleCard({ preset }: { preset: (typeof imagePresets)[number] }) {
  return (
    <figure className={`${surface} group flex h-full flex-col p-3 sm:p-3.5`}>
      <div className='aspect-[4/3] overflow-hidden rounded-[17px] border border-black/[0.07]'>
        <img src={preset.preview} alt={`${preset.name}风格预览`} loading='lazy' className='h-full w-full object-cover object-top motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-out motion-safe:group-hover:scale-[1.025]' />
      </div>
      <figcaption className='flex flex-1 flex-col px-2 pt-5 pb-2.5'>
        <div className='flex items-center justify-between gap-3'>
          <h2 className='text-[19px] font-semibold tracking-[-0.035em] sm:text-xl'>{preset.name}</h2>
          <div aria-hidden='true' className='flex items-center gap-1.5'>
            {[preset.paper, preset.ink, preset.accent].map((color) => (
              <span key={color} className='size-3.5 rounded-full border border-black/[0.1]' style={{ backgroundColor: color }} />
            ))}
          </div>
        </div>
        <div className='mt-2.5 flex flex-wrap gap-1.5'>
          {preset.industries.map((industry) => (
            <span key={industry} className='rounded-full border border-black/[0.08] px-2 py-0.5 text-[11px] leading-4 text-[#6e6e73]'>{industry}</span>
          ))}
        </div>
        <p className='mt-2 text-[13px] leading-6 text-[#6e6e73]'>{preset.suits}</p>
      </figcaption>
    </figure>
  )
}

function StyleCard({ preset }: { preset: (typeof presets)[number] }) {
  const { name, paper, ink, accent, Art } = preset

  return (
    <figure className={`${surface} group flex h-full flex-col p-3 sm:p-3.5`}>
      <div className='overflow-hidden rounded-[17px] border border-black/[0.07]'>
        <svg
          aria-hidden='true'
          focusable='false'
          viewBox='0 0 360 220'
          className='block h-auto w-full motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-out motion-safe:group-hover:scale-[1.025]'
        >
          <rect width='360' height='220' fill={paper} />
          <Art ink={ink} accent={accent} />
          <MiniNavigation ink={ink} accent={accent} />
        </svg>
      </div>
      <figcaption className='flex flex-1 items-center justify-between gap-3 px-2 pt-5 pb-2.5'>
        <h2 className='text-[19px] font-semibold tracking-[-0.035em] sm:text-xl'>{name}</h2>
        <div aria-hidden='true' className='flex items-center gap-1.5'>
          {[paper, ink, accent].map((color) => (
            <span key={color} className='size-3.5 rounded-full border border-black/[0.1]' style={{ backgroundColor: color }} />
          ))}
        </div>
      </figcaption>
    </figure>
  )
}

const selectionGuide = [
  {
    title: '1 · 看卡片选',
    description: '每张卡都是该风格的示意预览。挑顺眼的就行，不用自己配颜色、调字体。',
  },
  {
    title: '2 · 生成后可换',
    description: '生成结果不满意，可以换一种风格重新生成；内容来自你的材料，不用重写。',
  },
  {
    title: '3 · 按行业参考',
    description: '不确定选哪种，先看你的行业常用哪几种风格，再回来挑。',
  },
] as const


export default function StylesPage() {
  return (
    <div className='min-h-screen bg-[#f5f5f7] text-[#1d1d1f] antialiased [color-scheme:light]'>
      <style>{`@media (prefers-reduced-motion: reduce), (scripting: none) { .sa-reveal > * { opacity: 1 !important; transform: none !important; filter: none !important; } }`}</style>
      <SiteHeader />
      <main className={container}>
        <header className='mx-auto max-w-4xl pt-24 pb-14 text-center sm:pt-32 sm:pb-20 lg:pt-36'>
          <p className={eyebrow}>风格预设</p>
          <h1 className='mt-5 text-[clamp(1.875rem,9.4vw,5rem)] font-semibold leading-[1.16] tracking-[-0.045em]'>
            不用懂设计，<br />
            选一张顺眼的就行。
          </h1>
          <p className='mx-auto mt-7 max-w-[680px] text-balance text-[17px] leading-[1.8] text-[#6e6e73] sm:text-xl sm:leading-[1.75]'>
            {metadata.description}
          </p>
        </header>

        <section aria-label='风格预设'>
          <noscript>
            <p className='mx-auto mb-8 max-w-3xl text-center text-sm leading-7 text-[#6e6e73]'>
              风格预设共 13 种：现代商务 / 简约清爽 / 工业专业 / 经典稳重 / 活力零售 / 深色科技 / 集团动态 / 暖陶拱窗 / 黑白型录 / 明黄铭牌 / 雾紫轻透 / 空间画册 / 画廊拼贴。开启 JavaScript 可查看示意预览。
            </p>
          </noscript>
          <div className='grid gap-5 sm:grid-cols-4 lg:grid-cols-12'>
            {presets.map((preset, index) => (
              <Reveal
                key={preset.name}
                order={index < 3 ? index : index - 3}
                className={index < 3
                  ? 'sm:col-span-2 lg:col-span-4'
                  : index === presets.length - 1
                    ? 'sm:col-span-2 sm:col-start-2 lg:col-span-3 lg:col-start-auto'
                    : 'sm:col-span-2 lg:col-span-3'}
              >
                <StyleCard preset={preset} />
              </Reveal>
            ))}
            {imagePresets.map((preset, index) => (
              <Reveal key={preset.name} order={index} className='sm:col-span-2 lg:col-span-3'>
                <ImageStyleCard preset={preset} />
              </Reveal>
            ))}
          </div>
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
                  {index === selectionGuide.length - 1 && (
                    <div className='mt-auto pt-6'>
                      <Link href='/industries' className={`${inlineLink} text-[15px]`}>按行业看推荐 →</Link>
                    </div>
                  )}
                </article>
              </Reveal>
            ))}
          </div>
          <p className='mx-auto mt-7 max-w-3xl text-center text-[13px] leading-6 text-[#6e6e73] sm:text-sm'>
            卡片为风格示意预览，不代表任何真实企业网站；你的网站内容只来自你提供的材料。
          </p>
        </section>

        <section className='mt-24 sm:mt-32'>
          <TailarkFaq
            title='选风格，常见问题'
            description='风格只决定版式与配色，网站内容始终只来自你提供的材料。'
            items={[
              { id: 'change', question: '生成后能换风格吗？', answer: '可以。在控制台材料中心切换风格预设后重新生成，材料不用重填，内容不会丢失。' },
              { id: 'color', question: '需要自己配颜色吗？', answer: '不用。每种风格的配色都由系统设计好并通过对比度检查，你只需要选一张顺眼的卡片。' },
              { id: 'industry', question: '不知道选哪种怎么办？', answer: '先按行业看：制造与设备多用工业专业、明黄铭牌或集团动态；家居建材适合暖陶拱窗、空间画册；科技服务适合雾紫轻透或深色科技。生成后不满意随时换。' },
              { id: 'preview', question: '卡片预览就是我的网站样子吗？', answer: '卡片是该风格用示例企业真实生成的预览，版式与配色一致；你的网站内容只来自你提供的材料，不会编造客户、数字或价格。' },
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
