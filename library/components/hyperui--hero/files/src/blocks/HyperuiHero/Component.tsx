import React from 'react'

import type { Media as MediaType } from '@/payload-types'

import { Media } from '@/components/Media'
import { cn } from '@/utilities/ui'

// Converted from markmead/hyperui (MIT)
// public/examples/marketing/sections/5.html ("Full-bleed image hero"):
// HTML -> JSX, copy parameterized as block fields, the remote stock <img>
// replaced with the template Media component. See component.json
// adaptations.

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
  image?: MediaType | string | number | null
}

export const HyperuiHeroBlock: React.FC<Props> = ({
  className,
  description,
  heading,
  id,
  image,
  link,
}) => {
  return (
    <section
      className={cn('overflow-hidden bg-gray-50 sm:grid sm:grid-cols-2', className)}
      id={id ? `block-${id}` : undefined}
    >
      <div className="p-8 md:p-12 lg:px-16 lg:py-24">
        <div className="mx-auto max-w-xl text-center sm:text-start">
          <h1 className="text-2xl font-bold text-balance text-gray-900 md:text-3xl">{heading}</h1>

          {description ? <p className="mt-4 text-pretty text-gray-600">{description}</p> : null}

          {link?.label && link?.href ? (
            <div className="mt-4 md:mt-8">
              <a
                href={link.href}
                className="inline-block rounded-sm bg-indigo-600 px-12 py-3 text-sm font-medium text-white transition hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                {link.label}
              </a>
            </div>
          ) : null}
        </div>
      </div>

      {image ? (
        <Media
          resource={image}
          htmlElement={null}
          imgClassName="h-56 w-full object-cover sm:h-full"
        />
      ) : null}
    </section>
  )
}
