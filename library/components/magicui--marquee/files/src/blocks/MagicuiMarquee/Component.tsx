import React from 'react'

import { cn } from '@/utilities/ui'

// Converted from magicuidesign/magicui (MIT)
// apps/www/registry/magicui/marquee.tsx: the generic Marquee wrapper is
// specialized into a Payload block whose children are a CMS text-item
// array. Upstream animates with the `animate-marquee` utility, whose
// keyframes live in the consumer's Tailwind theme; the target template
// has no such keyframes, so the block carries equivalent keyframes in an
// embedded <style> element and stays self-contained. The vertical mode
// is not exposed; the repeat count keeps the upstream default of 4. See
// component.json adaptations.

type MarqueeItem = {
  id?: string | null
  text: string
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  items: MarqueeItem[]
  pauseOnHover?: boolean | null
  reverse?: boolean | null
}

const marqueeCss = `
@keyframes siteatlas-marquee {
  to {
    transform: translateX(calc(-100% - var(--gap, 1rem)));
  }
}
.siteatlas-marquee-track {
  animation: siteatlas-marquee var(--duration, 40s) linear infinite;
}
`

export const MagicuiMarqueeBlock: React.FC<Props> = ({
  className,
  id,
  items,
  pauseOnHover,
  reverse,
}) => {
  return (
    <section className={cn('bg-white', className)} id={id ? `block-${id}` : undefined}>
      <style>{marqueeCss}</style>
      <div className="group flex gap-(--gap) overflow-hidden p-2 [--duration:40s] [--gap:1rem]">
        {Array(4)
          .fill(0)
          .map((_, copy) => (
            <div
              key={copy}
              aria-hidden={copy > 0}
              className={cn('siteatlas-marquee-track flex shrink-0 justify-around gap-(--gap)', {
                'group-hover:[animation-play-state:paused]': Boolean(pauseOnHover),
                '[animation-direction:reverse]': Boolean(reverse),
              })}
            >
              {(items || []).map((item, index) => (
                <span
                  key={item.id || index}
                  className="mx-4 flex items-center text-lg font-medium whitespace-nowrap text-gray-800"
                >
                  {item.text}
                </span>
              ))}
            </div>
          ))}
      </div>
    </section>
  )
}
