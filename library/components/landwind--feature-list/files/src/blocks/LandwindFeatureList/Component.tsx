import React from 'react'

import type { Media as MediaType } from '@/payload-types'

import { Media } from '@/components/Media'
import { cn } from '@/utilities/ui'

// Converted from themesberg/landwind (MIT) index.html feature section:
// HTML -> JSX, copy and checklist items parameterized as block fields,
// static <img> replaced with the template Media component, image side
// selectable (the upstream page alternates two rows). See component.json
// adaptations.

type FeatureItem = {
  id?: string | null
  text: string
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  heading: string
  description?: string | null
  items?: FeatureItem[] | null
  footnote?: string | null
  image?: MediaType | string | number | null
  imagePosition?: 'left' | 'right' | null
}

const CheckIcon: React.FC = () => (
  <svg
    className="h-5 w-5 flex-shrink-0 text-purple-500 dark:text-purple-400"
    fill="currentColor"
    viewBox="0 0 20 20"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      clipRule="evenodd"
      d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
      fillRule="evenodd"
    />
  </svg>
)

export const LandwindFeatureListBlock: React.FC<Props> = ({
  className,
  description,
  footnote,
  heading,
  id,
  image,
  imagePosition,
  items,
}) => {
  const imageFirst = imagePosition === 'left'
  return (
    <section className={cn('bg-gray-50 dark:bg-gray-800', className)} id={id ? `block-${id}` : undefined}>
      <div className="mx-auto max-w-screen-xl px-4 py-8 lg:px-6 lg:py-24">
        <div className="items-center gap-8 lg:grid lg:grid-cols-2 xl:gap-16">
          <div className={cn('text-gray-500 sm:text-lg dark:text-gray-400', { 'lg:order-2': imageFirst })}>
            <h2 className="mb-4 text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">{heading}</h2>
            {description ? <p className="mb-8 font-light lg:text-xl">{description}</p> : null}
            {items && items.length > 0 ? (
              <ul role="list" className="my-7 space-y-5 border-t border-gray-200 pt-8 dark:border-gray-700">
                {items.map((item, index) => (
                  <li className="flex space-x-3" key={item.id ?? `${item.text}-${index}`}>
                    <CheckIcon />
                    <span className="text-base leading-tight font-medium text-gray-900 dark:text-white">
                      {item.text}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {footnote ? <p className="font-light lg:text-xl">{footnote}</p> : null}
          </div>
          {image ? (
            <div className={cn({ 'lg:order-1': imageFirst })}>
              <Media resource={image} imgClassName="mb-4 hidden w-full rounded-lg lg:mb-0 lg:flex" />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
