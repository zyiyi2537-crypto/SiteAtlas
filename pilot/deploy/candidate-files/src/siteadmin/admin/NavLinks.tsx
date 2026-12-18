'use client'

import React, { useEffect, useState } from 'react'

import { NAV_GROUPS } from './shared'

/**
 * BAFANG-style grouped quick navigation rendered above Payload's own
 * collection groups (beforeNavLinks). Compact on purpose: the default
 * grouped collection list below remains the full index.
 */
export default function NavLinks() {
  const [path, setPath] = useState('')
  useEffect(() => { setPath(window.location.pathname + window.location.search) }, [])
  const isActive = (href: string) =>
    href === '/admin' ? path === '/admin' : path.startsWith(href.split('?')[0]) && href !== '/'
  return (
    <nav className="sa-nav" aria-label="快捷入口">
      {NAV_GROUPS.map((group) => (
        <div className="sa-nav-group" key={group.title}>
          <p className="sa-nav-title">{group.title}</p>
          {group.links.slice(0, group.title === '内容管理' ? 4 : 3).map((link) => (
            <a
              key={link.href + link.label}
              href={link.href}
              className={isActive(link.href) ? 'sa-nav-link sa-nav-active' : 'sa-nav-link'}
            >
              {link.label}
            </a>
          ))}
        </div>
      ))}
    </nav>
  )
}
