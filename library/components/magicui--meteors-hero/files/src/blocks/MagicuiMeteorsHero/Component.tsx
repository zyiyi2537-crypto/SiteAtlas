'use client'

import React, { useEffect, useState } from 'react'

import { cn } from '@/utilities/ui'

// Converted from magicuidesign/magicui (MIT)
// apps/www/registry/magicui/meteors.tsx: the Meteors effect (a client
// component that scatters randomly positioned meteor spans) is embedded
// in a dark hero block. Upstream animates with the `animate-meteor`
// utility, whose keyframes live in the consumer's Tailwind theme; the
// target template has no such keyframes, so equivalent keyframes ship in
// an embedded <style> element. Angle and timing ranges keep the upstream
// defaults. See component.json adaptations.

type LinkValue = {
  label?: string | null
  href?: string | null
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  heading: string
  description?: string | null
  link?: LinkValue | null
  meteorCount?: number | null
}

const meteorCss = `
@keyframes siteatlas-meteor {
  0% {
    transform: rotate(var(--angle)) translateX(0);
    opacity: 1;
  }
  70% {
    opacity: 1;
  }
  100% {
    transform: rotate(var(--angle)) translateX(-500px);
    opacity: 0;
  }
}
.siteatlas-meteor {
  animation-name: siteatlas-meteor;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
}
`

const METEOR_ANGLE = 215
const MIN_DELAY = 0.2
const MAX_DELAY = 1.2
const MIN_DURATION = 2
const MAX_DURATION = 10

export const MagicuiMeteorsHeroBlock: React.FC<Props> = ({
  className,
  description,
  heading,
  id,
  link,
  meteorCount,
}) => {
  const number = meteorCount ?? 20
  const [meteorStyles, setMeteorStyles] = useState<Array<React.CSSProperties>>([])

  useEffect(() => {
    const styles = [...new Array(number)].map(
      () =>
        ({
          '--angle': -METEOR_ANGLE + 'deg',
          top: '-5%',
          left: `calc(0% + ${Math.floor(Math.random() * window.innerWidth)}px)`,
          animationDelay: Math.random() * (MAX_DELAY - MIN_DELAY) + MIN_DELAY + 's',
          animationDuration:
            Math.floor(Math.random() * (MAX_DURATION - MIN_DURATION) + MIN_DURATION) + 's',
        }) as React.CSSProperties,
    )
    setMeteorStyles(styles)
  }, [number])

  return (
    <section
      className={cn(
        'relative flex w-full flex-col items-center justify-center overflow-hidden bg-gray-950 py-24',
        className,
      )}
      id={id ? `block-${id}` : undefined}
    >
      <style>{meteorCss}</style>
      {meteorStyles.map((style, idx) => (
        <span
          key={idx}
          style={{ ...style }}
          className="siteatlas-meteor pointer-events-none absolute size-0.5 rounded-full bg-zinc-500 shadow-[0_0_0_1px_#ffffff10]"
        >
          <span className="pointer-events-none absolute top-1/2 -z-10 h-px w-12.5 -translate-y-1/2 bg-linear-to-r from-zinc-500 to-transparent" />
        </span>
      ))}
      <div className="relative z-10 mx-auto max-w-3xl px-4 text-center sm:px-6">
        <h1 className="text-4xl font-bold tracking-tight text-balance text-white sm:text-5xl">
          {heading}
        </h1>
        {description ? (
          <p className="mt-6 text-lg text-pretty text-gray-400">{description}</p>
        ) : null}
        {link?.label && link?.href ? (
          <div className="mt-10">
            <a
              href={link.href}
              className="inline-block rounded-md bg-white px-8 py-3 text-sm font-medium text-gray-950 transition hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {link.label}
            </a>
          </div>
        ) : null}
      </div>
    </section>
  )
}
