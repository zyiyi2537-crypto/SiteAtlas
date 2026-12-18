'use client'

import React from 'react'

export type NavLink = { label: string; href: string; hint?: string }
export type NavGroup = { title: string; links: NavLink[] }

/** BAFANG-style grouped entry points, shared by dashboard / nav / AI shell. */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: '仪表盘与概览',
    links: [
      { label: '工作台', href: '/admin' },
      { label: '查看线上网站', href: '/', hint: '前台' },
    ],
  },
  {
    title: '内容管理',
    links: [
      { label: '站点内容', href: '/admin/globals/site-content', hint: '草稿 / 发布' },
      { label: '文章管理', href: '/admin/collections/site-articles' },
      { label: '栏目管理', href: '/admin/collections/site-columns' },
      { label: '标签管理', href: '/admin/collections/site-tags' },
      { label: '广告 / Banner', href: '/admin/collections/site-banners' },
      { label: '友情链接', href: '/admin/collections/site-links' },
      { label: '媒体库', href: '/admin/collections/media' },
      { label: '页面管理', href: '/admin/collections/pages' },
    ],
  },
  {
    title: 'AI助手',
    links: [
      { label: '告诉 AI 你想改什么', href: '/admin/ai-assistant' },
      { label: '批量导入', href: '/admin/ai-assistant?tab=bulk' },
      { label: 'AI 草稿任务', href: '/admin/collections/site-agent-tasks' },
    ],
  },
  {
    title: '客户咨询',
    links: [
      { label: '询价 / 表单提交', href: '/admin/collections/form-submissions' },
      { label: '表单管理', href: '/admin/collections/forms' },
    ],
  },
  {
    title: '系统设置',
    links: [
      { label: '页眉设置', href: '/admin/globals/header' },
      { label: '页脚设置', href: '/admin/globals/footer' },
      { label: '重定向', href: '/admin/collections/redirects' },
      { label: '日志审计', href: '/admin/collections/site-audit-events' },
    ],
  },
  {
    title: '用户与权限',
    links: [
      { label: '用户管理', href: '/admin/collections/users' },
      { label: '我的账号', href: '/admin/account' },
    ],
  },
]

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

export function GroupedLinks({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'sa-groups sa-groups-compact' : 'sa-groups'}>
      {NAV_GROUPS.map((group) => (
        <section className="sa-card sa-group" key={group.title}>
          <h3>{group.title}</h3>
          <ul>
            {group.links.map((link) => (
              <li key={link.href + link.label}>
                <a href={link.href}>
                  <span>{link.label}</span>
                  {link.hint ? <em>{link.hint}</em> : null}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
