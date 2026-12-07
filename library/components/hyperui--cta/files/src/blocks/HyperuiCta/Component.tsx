import React from 'react'

import type { Media as MediaType } from '@/payload-types'

import { Media } from '@/components/Media'
import { cn } from '@/utilities/ui'

// Converted from markmead/hyperui (MIT)
// public/examples/marketing/ctas/1.html ("Split with image"): HTML -> JSX,
// copy parameterized as block fields, the remote stock <img> replaced with
// the template Media component. See component.json adaptations.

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
  primaryLink?: LinkValue | null
  secondaryLink?: LinkValue | null
  footnote?: string | null
  image?: MediaType | string | number | null
}

export const HyperuiCtaBlock: React.FC<Props> = ({
  className,
  description,
  footnote,
  heading,
  id,
  image,
  primaryLink,
  secondaryLink,
}) => {
  return (
    <section
      className={cn('mx-auto max-w-screen-2xl px-4 py-12 sm:px-6 lg:px-8', className)}
      id={id ? `block-${id}` : undefined}
    >
      <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-pretty text-gray-900 sm:text-4xl">
            {heading}
          </h2>
          {description ? (
            <p className="mt-4 max-w-lg text-lg text-pretty text-gray-600">{description}</p>
          ) : null}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            {primaryLink?.label && primaryLink?.href ? (
              <a
                href={primaryLink.href}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-3 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                {primaryLink.label}
              </a>
            ) : null}
            {secondaryLink?.label && secondaryLink?.href ? (
              <a
                href={secondaryLink.href}
                className="inline-flex items-center justify-center rounded-lg px-5 py-3 text-sm font-medium text-gray-900 ring-1 ring-gray-300 ring-inset hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                {secondaryLink.label}
              </a>
            ) : null}
          </div>
          {footnote ? <p className="mt-4 text-sm text-gray-500">{footnote}</p> : null}
        </div>
        {image ? (
          <Media
            resource={image}
            htmlElement={null}
            imgClassName="aspect-4/3 w-full rounded-2xl object-cover"
          />
        ) : null}
      </div>
    </section>
  )
}
