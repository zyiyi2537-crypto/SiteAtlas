import React from 'react'

import type { Media as MediaType } from '@/payload-types'

import { Media } from '@/components/Media'
import { cn } from '@/utilities/ui'

// Converted from themesberg/landwind (MIT) index.html hero section:
// HTML -> JSX, copy parameterized as block fields, brand SVG icons dropped,
// static <img> replaced with the template Media component. See
// component.json adaptations.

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
  image?: MediaType | string | number | null
}

export const LandwindHeroBlock: React.FC<Props> = ({
  className,
  description,
  heading,
  id,
  image,
  primaryLink,
  secondaryLink,
}) => {
  return (
    <section className={cn('bg-white dark:bg-gray-900', className)} id={id ? `block-${id}` : undefined}>
      <div className="mx-auto grid max-w-screen-xl px-4 pt-20 pb-8 lg:grid-cols-12 lg:gap-8 lg:py-16 lg:pt-28 xl:gap-0">
        <div className="mr-auto place-self-center lg:col-span-7">
          <h1 className="mb-4 max-w-2xl text-4xl leading-none font-extrabold tracking-tight md:text-5xl xl:text-6xl dark:text-white">
            {heading}
          </h1>
          {description ? (
            <p className="mb-6 max-w-2xl font-light text-gray-500 md:text-lg lg:mb-8 lg:text-xl dark:text-gray-400">
              {description}
            </p>
          ) : null}
          <div className="space-y-4 sm:flex sm:space-y-0 sm:space-x-4">
            {primaryLink?.label && primaryLink?.href ? (
              <a
                className="inline-flex w-full items-center justify-center rounded-lg border border-gray-200 px-5 py-3 text-center text-sm font-medium text-gray-900 hover:bg-gray-100 focus:ring-4 focus:ring-gray-100 sm:w-auto dark:border-gray-700 dark:text-white dark:hover:bg-gray-700 dark:focus:ring-gray-800"
                href={primaryLink.href}
              >
                {primaryLink.label}
              </a>
            ) : null}
            {secondaryLink?.label && secondaryLink?.href ? (
              <a
                className="inline-flex w-full items-center justify-center rounded-lg border border-gray-200 bg-white px-5 py-3 text-center text-sm font-medium text-gray-900 hover:bg-gray-100 hover:text-blue-700 focus:z-10 focus:ring-4 focus:ring-gray-200 focus:outline-none sm:w-auto dark:border-gray-600 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white dark:focus:ring-gray-700"
                href={secondaryLink.href}
              >
                {secondaryLink.label}
              </a>
            ) : null}
          </div>
        </div>
        {image ? (
          <div className="hidden lg:col-span-5 lg:mt-0 lg:flex">
            <Media resource={image} imgClassName="w-full" />
          </div>
        ) : null}
      </div>
    </section>
  )
}
