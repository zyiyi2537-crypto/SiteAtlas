import React from 'react'
import { ArrowRight, Bell, Calendar, FileText, Globe, Share2 } from 'lucide-react'

import type { Media as MediaType } from '@/payload-types'

import { Media } from '@/components/Media'
import { Button } from '@/components/ui/button'
import { cn } from '@/utilities/ui'

// Converted from magicuidesign/magicui (MIT)
// apps/www/registry/magicui/bento-grid.tsx: the BentoGrid/BentoCard pair
// is specialized into a Payload block whose cards are a CMS feature
// array. Adaptations: the card Icon component prop becomes an icon
// select field mapped to lucide-react icons (the upstream
// @radix-ui/react-icons package is not in the template dependency set;
// lucide-react is, and the template Button API matches upstream usage:
// variant "link", size "sm", asChild); the ReactNode background becomes
// an optional Media image layer; the dual mobile/hover-reveal CTA rows
// collapse into one always-visible row. See component.json adaptations.

type FeatureIcon = 'bell' | 'calendar' | 'file-text' | 'globe' | 'share-2'

type Feature = {
  id?: string | null
  name: string
  description?: string | null
  icon?: FeatureIcon | null
  image?: MediaType | string | number | null
  href?: string | null
  cta?: string | null
  span?: 'standard' | 'wide' | null
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  features: Feature[]
}

const featureIcons: Record<FeatureIcon, React.ElementType> = {
  bell: Bell,
  calendar: Calendar,
  'file-text': FileText,
  globe: Globe,
  'share-2': Share2,
}

export const MagicuiBentoGridBlock: React.FC<Props> = ({ className, features, id }) => {
  return (
    <section className={cn('bg-white', className)} id={id ? `block-${id}` : undefined}>
      <div className="container py-12">
        <div className="grid w-full auto-rows-[22rem] grid-cols-1 gap-4 md:grid-cols-3">
          {(features || []).map((feature, index) => {
            const Icon = featureIcons[feature.icon || 'file-text']
            return (
              <div
                key={feature.id || index}
                className={cn(
                  'group relative col-span-1 flex flex-col justify-between overflow-hidden rounded-xl',
                  'bg-background [box-shadow:0_0_0_1px_rgba(0,0,0,.03),0_2px_4px_rgba(0,0,0,.05),0_12px_24px_rgba(0,0,0,.05)]',
                  'dark:bg-background transform-gpu dark:[box-shadow:0_-20px_80px_-20px_#ffffff1f_inset] dark:[border:1px_solid_rgba(255,255,255,.1)]',
                  { 'md:col-span-2': feature.span === 'wide' },
                )}
              >
                {feature.image ? (
                  <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                    <Media
                      resource={feature.image}
                      htmlElement={null}
                      imgClassName="h-full w-full object-cover opacity-30"
                    />
                  </div>
                ) : null}
                <div className="relative p-4">
                  <div className="pointer-events-none z-10 flex transform-gpu flex-col gap-1">
                    <Icon className="h-12 w-12 origin-left transform-gpu text-neutral-700 transition-all duration-300 ease-in-out group-hover:scale-75" />
                    <h3 className="text-xl font-semibold text-neutral-700 dark:text-neutral-300">
                      {feature.name}
                    </h3>
                    {feature.description ? (
                      <p className="max-w-lg text-neutral-400">{feature.description}</p>
                    ) : null}
                  </div>

                  {feature.href && feature.cta ? (
                    <div className="pointer-events-none flex w-full flex-row items-center pt-4">
                      <Button
                        variant="link"
                        asChild
                        size="sm"
                        className="pointer-events-auto p-0"
                      >
                        <a href={feature.href}>
                          {feature.cta}
                          <ArrowRight className="ms-2 h-4 w-4 rtl:rotate-180" />
                        </a>
                      </Button>
                    </div>
                  ) : null}
                </div>

                <div className="pointer-events-none absolute inset-0 transform-gpu transition-all duration-300 group-hover:bg-black/3 group-hover:dark:bg-neutral-800/10" />
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
