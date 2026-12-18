'use client'

import React, { useEffect, useState } from 'react'

import { Icon, NAV_GROUPS, isNavActive } from './shared'

/**
 * Grouped sidebar navigation (beforeNavLinks) — the single index for
 * the Payload sidebar. custom.css hides Payload's native duplicate
 * collection groups while this nav is present, and styles the
 * sidebar itself as the frosted functional layer.
 */
export default function NavLinks() {
  const [path, setPath] = useState('')
  useEffect(() => { setPath(window.location.pathname + window.location.search) }, [])
  return (
    <nav className="sa-nav" aria-label="后台导航">
      {NAV_GROUPS.map((group) => (
        <div className="sa-nav-group" key={group.title}>
          <p className="sa-nav-title">{group.title}</p>
          {group.links.map((link) => (
            <a
              key={link.href + link.label}
              href={link.href}
              className={isNavActive(link.href, path) ? 'sa-nav-link sa-nav-active' : 'sa-nav-link'}
              aria-current={isNavActive(link.href, path) ? 'page' : undefined}
            >
              <Icon name={link.icon} />
              <span className="sa-nav-label">{link.label}</span>
              {link.hint ? <em className="sa-nav-hint">{link.hint}</em> : null}
            </a>
          ))}
        </div>
      ))}
    </nav>
  )
}
