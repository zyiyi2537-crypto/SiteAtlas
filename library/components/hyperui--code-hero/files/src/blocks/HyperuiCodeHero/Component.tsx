import React from 'react'

import { cn } from '@/utilities/ui'

// Converted from markmead/hyperui (MIT)
// public/examples/marketing/sections/6.html ("Hero with install command
// and code sample"): HTML -> JSX, copy parameterized as block fields.
// The upstream language tabs and copy-to-clipboard scripts are client
// JavaScript and were not ported; the code sample is a single plain-text
// field rendered without syntax highlighting. See component.json
// adaptations.

type LinkValue = {
  label?: string | null
  href?: string | null
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  eyebrow?: string | null
  heading: string
  description?: string | null
  primaryLink?: LinkValue | null
  secondaryLink?: LinkValue | null
  installCommand?: string | null
  codeLabel?: string | null
  codeSample?: string | null
}

export const HyperuiCodeHeroBlock: React.FC<Props> = ({
  className,
  codeLabel,
  codeSample,
  description,
  eyebrow,
  heading,
  id,
  installCommand,
  primaryLink,
  secondaryLink,
}) => {
  return (
    <section className={cn('bg-gray-50', className)} id={id ? `block-${id}` : undefined}>
      <div className="mx-auto grid max-w-7xl gap-12 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:items-center lg:px-8 lg:py-24">
        <div className="min-w-0">
          {eyebrow ? <p className="text-sm font-semibold text-indigo-600">{eyebrow}</p> : null}

          <h1 className="mt-2 text-4xl font-bold tracking-tight text-gray-900 sm:text-5xl">
            {heading}
          </h1>

          {description ? (
            <p className="mt-4 text-lg text-pretty text-gray-600">{description}</p>
          ) : null}

          <div className="mt-8 flex flex-wrap gap-4">
            {primaryLink?.label && primaryLink?.href ? (
              <a
                href={primaryLink.href}
                className="rounded-md bg-indigo-600 px-6 py-3 text-sm font-medium text-white transition hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                {primaryLink.label}
              </a>
            ) : null}
            {secondaryLink?.label && secondaryLink?.href ? (
              <a
                href={secondaryLink.href}
                className="rounded-md border border-gray-300 bg-white px-6 py-3 text-sm font-medium text-gray-900 transition hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                {secondaryLink.label}
              </a>
            ) : null}
          </div>

          {installCommand ? (
            <div className="mt-8 max-w-md">
              <div
                dir="ltr"
                className="flex items-center gap-3 rounded-lg border border-gray-800 bg-gray-950 py-2 ps-4 pe-2"
              >
                <pre
                  tabIndex={0}
                  className="min-w-0 flex-1 overflow-x-auto py-1 text-start font-mono text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <code>
                    <span className="text-gray-400 select-none" aria-hidden="true">
                      ${' '}
                    </span>
                    <span>{installCommand}</span>
                  </code>
                </pre>
              </div>
            </div>
          ) : null}
        </div>

        {codeSample ? (
          <div
            dir="ltr"
            className="overflow-hidden rounded-lg border border-gray-800 bg-gray-950 shadow-xl"
          >
            {codeLabel ? (
              <div className="flex gap-1 border-b border-gray-800 px-2">
                <span className="-mb-px border-b-2 border-indigo-400 px-3 py-2.5 text-sm font-medium text-white">
                  {codeLabel}
                </span>
              </div>
            ) : null}
            <div className="overflow-x-auto p-4 text-start">
              <pre className="font-mono text-sm/6 text-gray-100">
                <code>{codeSample}</code>
              </pre>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  )
}
