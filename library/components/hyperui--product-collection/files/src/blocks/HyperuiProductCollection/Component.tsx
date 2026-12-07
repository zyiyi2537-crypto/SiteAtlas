import React from 'react'

import type { Media as MediaType } from '@/payload-types'

import { Media } from '@/components/Media'
import { cn } from '@/utilities/ui'

// Converted from markmead/hyperui (MIT)
// public/examples/marketing/product-collections/1.html ("Base"): HTML ->
// JSX, the repeated product cards parameterized as an array field, the
// remote stock <img> replaced with the template Media component. A card
// renders as a link only when its href field is set. See component.json
// adaptations.

type Product = {
  id?: string | null
  name: string
  price?: string | null
  image?: MediaType | string | number | null
  href?: string | null
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  heading: string
  description?: string | null
  products: Product[]
}

export const HyperuiProductCollectionBlock: React.FC<Props> = ({
  className,
  description,
  heading,
  id,
  products,
}) => {
  return (
    <section className={cn('bg-white', className)} id={id ? `block-${id}` : undefined}>
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <header>
          <h2 className="text-xl font-bold text-gray-900 sm:text-3xl">{heading}</h2>

          {description ? <p className="mt-4 max-w-md text-gray-500">{description}</p> : null}
        </header>

        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(products || []).map((product, index) => {
            const card = (
              <>
                {product.image ? (
                  <Media
                    resource={product.image}
                    htmlElement={null}
                    imgClassName="h-87.5 w-full object-cover transition duration-500 group-hover:scale-105 sm:h-112.5"
                  />
                ) : null}

                <div className="relative bg-white pt-3">
                  <h3 className="text-xs text-gray-700 group-hover:underline group-hover:underline-offset-4">
                    {product.name}
                  </h3>

                  {product.price ? (
                    <p className="mt-2">
                      <span className="sr-only"> Regular Price </span>

                      <span className="tracking-wider text-gray-900"> {product.price} </span>
                    </p>
                  ) : null}
                </div>
              </>
            )
            return (
              <li key={product.id || index}>
                {product.href ? (
                  <a href={product.href} className="group block overflow-hidden">
                    {card}
                  </a>
                ) : (
                  <div className="group block overflow-hidden">{card}</div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
