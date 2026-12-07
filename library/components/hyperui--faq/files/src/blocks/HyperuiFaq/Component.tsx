import React from 'react'

import { cn } from '@/utilities/ui'

// Converted from markmead/hyperui (MIT)
// public/examples/marketing/faqs/1.html ("Base with chevrons"): HTML ->
// JSX, the repeated <details> items parameterized as an array field. The
// upstream block is pure native disclosure markup (no JavaScript); the
// first item renders open, as upstream. See component.json adaptations.

type FaqItem = {
  id?: string | null
  question: string
  answer: string
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  items: FaqItem[]
}

export const HyperuiFaqBlock: React.FC<Props> = ({ className, id, items }) => {
  return (
    <section className={cn('bg-white', className)} id={id ? `block-${id}` : undefined}>
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="space-y-4">
          {(items || []).map((item, index) => (
            <details
              key={item.id || index}
              className="group [&_summary::-webkit-details-marker]:hidden"
              open={index === 0}
            >
              <summary className="flex items-center justify-between gap-1.5 rounded-md border border-gray-100 bg-gray-50 p-4 text-gray-900">
                <h2 className="text-lg font-medium">{item.question}</h2>

                <svg
                  aria-hidden="true"
                  className="size-5 shrink-0 transition-transform duration-300 group-open:-rotate-180"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
              </summary>

              <p className="px-4 pt-4 text-gray-900">{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
