'use client'

import React from 'react'

/**
 * Line icons (Lucide geometry, ISC): one 24 grid, one 1.75 stroke,
 * round caps/joins, currentColor. Grayscale by default; accent only
 * where the icon itself is the action.
 */
const ICON_PATHS = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </>
  ),
  'file-text': (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M9 13h6" />
      <path d="M9 17h6" />
    </>
  ),
  newspaper: (
    <>
      <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0V9" />
      <path d="M18 14h-8" />
      <path d="M15 18h-5" />
      <path d="M10 6h8v4h-8z" />
    </>
  ),
  folder: (
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  ),
  tag: (
    <>
      <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
      <circle cx="7.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  megaphone: (
    <>
      <path d="m3 11 18-5v12L3 14v-3z" />
      <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </>
  ),
  layout: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18" />
      <path d="M9 21V9" />
    </>
  ),
  sparkles: (
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
  ),
  upload: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m17 8-5-5-5 5" />
      <path d="M12 3v12" />
    </>
  ),
  clipboard: (
    <>
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M9 12h6" />
      <path d="M9 16h4" />
    </>
  ),
  inbox: (
    <>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </>
  ),
  list: (
    <>
      <path d="M8 6h13" />
      <path d="M8 12h13" />
      <path d="M8 18h13" />
      <path d="M3.5 6h.01" />
      <path d="M3.5 12h.01" />
      <path d="M3.5 18h.01" />
    </>
  ),
  'panel-top': (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18" />
    </>
  ),
  'panel-bottom': (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 15h18" />
    </>
  ),
  repeat: (
    <>
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
    </>
  ),
  scroll: (
    <>
      <path d="M15 12h-5" />
      <path d="M15 8h-5" />
      <path d="M19 17V5a2 2 0 0 0-2-2H4" />
      <path d="M8 21h12a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2z" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  'user-circle': (
    <>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="10" r="3" />
      <path d="M6.2 18.6a6 6 0 0 1 11.6 0" />
    </>
  ),
  'chevron-right': <path d="m9 6 6 6-6 6" />,
  'arrow-up-right': (
    <>
      <path d="M7 7h10v10" />
      <path d="M7 17 17 7" />
    </>
  ),
  pen: <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />,
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  'circle-alert': (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
} as const

export type IconName = keyof typeof ICON_PATHS

export function Icon({ name, size = 17 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="sa-icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name]}
    </svg>
  )
}

export type NavLink = { label: string; href: string; icon: IconName; hint?: string }
export type NavGroup = { title: string; links: NavLink[] }

/**
 * BAFANG-style grouped entry points, shared by the Payload sidebar
 * (NavLinks) and the AI assistant shell. This is the single sidebar
 * index; custom.css hides Payload's native duplicate groups when
 * this nav is present.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: '概览',
    links: [
      { label: '工作台', href: '/admin', icon: 'dashboard' },
      { label: '查看线上网站', href: '/', icon: 'globe', hint: '前台' },
    ],
  },
  {
    title: '内容管理',
    links: [
      { label: '站点内容', href: '/admin/globals/site-content', icon: 'file-text', hint: '草稿 / 发布' },
      { label: '文章管理', href: '/admin/collections/site-articles', icon: 'newspaper' },
      { label: '栏目管理', href: '/admin/collections/site-columns', icon: 'folder' },
      { label: '标签管理', href: '/admin/collections/site-tags', icon: 'tag' },
      { label: '广告 / Banner', href: '/admin/collections/site-banners', icon: 'megaphone' },
      { label: '友情链接', href: '/admin/collections/site-links', icon: 'link' },
      { label: '媒体库', href: '/admin/collections/media', icon: 'image' },
      { label: '页面管理', href: '/admin/collections/pages', icon: 'layout' },
    ],
  },
  {
    title: 'AI 助手',
    links: [
      { label: '告诉 AI 你想改什么', href: '/admin/ai-assistant', icon: 'sparkles' },
      { label: '批量导入', href: '/admin/ai-assistant?tab=bulk', icon: 'upload' },
      { label: 'AI 草稿任务', href: '/admin/collections/site-agent-tasks', icon: 'clipboard' },
    ],
  },
  {
    title: '客户咨询',
    links: [
      { label: '询价 / 表单提交', href: '/admin/collections/form-submissions', icon: 'inbox' },
      { label: '表单管理', href: '/admin/collections/forms', icon: 'list' },
    ],
  },
  {
    title: '系统设置',
    links: [
      { label: '页眉设置', href: '/admin/globals/header', icon: 'panel-top' },
      { label: '页脚设置', href: '/admin/globals/footer', icon: 'panel-bottom' },
      { label: '重定向', href: '/admin/collections/redirects', icon: 'repeat' },
      { label: '日志审计', href: '/admin/collections/site-audit-events', icon: 'scroll' },
    ],
  },
  {
    title: '用户与权限',
    links: [
      { label: '用户管理', href: '/admin/collections/users', icon: 'users' },
      { label: '我的账号', href: '/admin/account', icon: 'user-circle' },
    ],
  },
]

/** Exact-query aware active check (AI tabs share one pathname). */
export function isNavActive(href: string, path: string): boolean {
  if (href === '/') return false
  if (href === '/admin') return path === '/admin'
  const [base, query] = href.split('?')
  const [pathBase, pathQuery] = path.split('?')
  if (base === '/admin/ai-assistant') {
    return pathBase === base && (query || '') === (pathQuery || '')
  }
  return pathBase === base || pathBase.startsWith(`${base}/`)
}

export async function api(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    ...init,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.error || `请求失败（HTTP ${res.status}）`)
  return json
}

export const STATUS_LABELS: Record<string, string> = {
  awaiting_confirmation: '等你确认',
  needs_material: '还需补充资料',
  confirmed: '已保存到草稿',
  rejected: '已放弃',
  undone: '已撤销',
  failed: '失败',
}

export function DiffTable({ diff }: { diff?: { label: string; before: string; after: string }[] }) {
  if (!diff?.length) return null
  return (
    <div className="sa-diff">
      <div className="sa-diff-head"><span>修改项</span><span>修改前</span><span>修改后（草稿）</span></div>
      {diff.map((line, i) => (
        <div className="sa-diff-row" key={i}>
          <span className="sa-diff-label">{line.label}</span>
          <span className="sa-diff-before">{line.before || '—'}</span>
          <span className="sa-diff-after">{line.after || '—'}</span>
        </div>
      ))}
    </div>
  )
}
