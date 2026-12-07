import React from 'react'

import type { Media as MediaType } from '@/payload-types'

import { Media } from '@/components/Media'
import { cn } from '@/utilities/ui'

// Converted from magicuidesign/magicui (MIT)
// apps/www/registry/magicui/avatar-circles.tsx: remote avatar image URLs
// become Payload Media uploads rendered through the template Media
// component. Upstream declares "use client" but uses no client APIs, so
// the block renders on the server. The profile link is optional per
// avatar. See component.json adaptations.

type Avatar = {
  id?: string | null
  image: MediaType | string | number
  profileUrl?: string | null
}

type Props = {
  id?: string
  className?: string
  disableInnerContainer?: boolean
  avatars: Avatar[]
  numPeople?: number | null
}

export const MagicuiAvatarCirclesBlock: React.FC<Props> = ({
  avatars,
  className,
  id,
  numPeople,
}) => {
  return (
    <section className={cn('bg-white', className)} id={id ? `block-${id}` : undefined}>
      <div className="container py-6">
        <div className="z-10 flex -space-x-4 rtl:space-x-reverse">
          {(avatars || []).map((avatar, index) => {
            const image = (
              <Media
                resource={avatar.image}
                htmlElement={null}
                imgClassName="h-10 w-10 rounded-full border-2 border-white object-cover dark:border-gray-800"
              />
            )
            return avatar.profileUrl ? (
              <a key={avatar.id || index} href={avatar.profileUrl} target="_blank" rel="noopener noreferrer">
                {image}
              </a>
            ) : (
              <span key={avatar.id || index}>{image}</span>
            )
          })}
          {(numPeople ?? 0) > 0 ? (
            <span className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-white bg-black text-center text-xs font-medium text-white dark:border-gray-800 dark:bg-white dark:text-black">
              +{numPeople}
            </span>
          ) : null}
        </div>
      </div>
    </section>
  )
}
