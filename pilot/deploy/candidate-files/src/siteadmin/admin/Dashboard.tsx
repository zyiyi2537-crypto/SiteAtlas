'use client'

import React, { useEffect, useState } from 'react'

import { Icon, STATUS_LABELS, api } from './shared'
import type { IconName } from './shared'

type Stats = {
  site: {
    companyName: string; brandName: string; styleLabel: string
    hasUnpublishedChanges: boolean; draftUpdatedAt?: string; publishedUpdatedAt?: string
  }
  counts: Record<string, number>
  recentInquiries: { id: string; createdAt: string }[]
}

type Task = { id: string; instruction: string; status: string; kind?: string; createdAt: string }

const fmtDate = (value?: string) => {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false })
}

const QUICK_ACTIONS: { label: string; desc: string; href: string; icon: IconName }[] = [
  { label: '告诉 AI 你想改什么', desc: '一句话生成修改预览', href: '/admin/ai-assistant', icon: 'sparkles' },
  { label: '批量导入产品 / 文章', desc: '多张图片与资料一次导入', href: '/admin/ai-assistant?tab=bulk', icon: 'upload' },
  { label: '编辑站点内容并发布', desc: '检查草稿，手动确认发布', href: '/admin/globals/site-content', icon: 'pen' },
  { label: '发布一篇文章', desc: '新建文章草稿', href: '/admin/collections/site-articles/create', icon: 'plus' },
]

/**
 * 工作台：待处理与常用操作并排，运营概况为一块统一面板
 * （发丝线分隔，不再碎成卡片），入口只在侧栏出现一次。
 */
export default function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    api('/api/site-admin/stats').then(setStats).catch((e) => setError(e.message))
    api('/api/site-agent-tasks?limit=5&sort=-createdAt&depth=0')
      .then((r) => setTasks(r.docs || []))
      .catch(() => setTasks([]))
  }, [])

  const c = stats?.counts || {}
  const todos: { title: string; desc: string; href: string; icon: IconName }[] = []
  if ((c.pendingTasks || 0) > 0) {
    todos.push({
      title: `${c.pendingTasks} 项修改等你确认`,
      desc: '确认后只保存到草稿，不会影响当前网站',
      href: '/admin/ai-assistant?tab=tasks', icon: 'clipboard',
    })
  }
  if ((c.needsMaterialTasks || 0) > 0) {
    todos.push({
      title: `${c.needsMaterialTasks} 项还需补充资料`,
      desc: '助手不会编造价格、认证等事实，请补充真实资料',
      href: '/admin/ai-assistant?tab=tasks', icon: 'circle-alert',
    })
  }
  if (stats?.site.hasUnpublishedChanges) {
    todos.push({
      title: '有草稿修改尚未发布',
      desc: `草稿更新于 ${fmtDate(stats.site.draftUpdatedAt)}，检查后手动发布`,
      href: '/admin/globals/site-content', icon: 'pen',
    })
  }
  if ((c.inquiries || 0) > 0) {
    todos.push({
      title: `共 ${c.inquiries} 条客户询价`,
      desc: `最近一条 ${fmtDate(stats?.recentInquiries?.[0]?.createdAt)}`,
      href: '/admin/collections/form-submissions', icon: 'inbox',
    })
  }

  const statCells: { label: string; value: React.ReactNode; sub: string; href: string; text?: boolean }[] = [
    { label: '产品', value: c.products ?? '—', sub: `已上线 ${c.publishedProducts ?? '—'} · 草稿 ${c.products ?? '—'}`, href: '/admin/globals/site-content' },
    { label: '文章', value: c.articles ?? '—', sub: `草稿 ${c.articleDrafts ?? '—'} 篇`, href: '/admin/collections/site-articles' },
    { label: '客户询价', value: c.inquiries ?? '—', sub: '表单提交总数', href: '/admin/collections/form-submissions' },
    { label: '等你确认的修改', value: c.pendingTasks ?? '—', sub: `还需补充资料 ${c.needsMaterialTasks ?? '—'} 项`, href: '/admin/ai-assistant?tab=tasks' },
    { label: '媒体库', value: c.media ?? '—', sub: '图片与文件', href: '/admin/collections/media' },
    { label: '网站风格', value: stats?.site.styleLabel || '—', sub: '在 AI 助手中可切换', href: '/admin/ai-assistant', text: true },
  ]

  return (
    <div className="sa-page">
      <header className="sa-page-head">
        <div>
          <h1>{stats ? stats.site.companyName : '站点后台'}</h1>
          <p className="sa-sub">
            <span className="sa-status-dot" aria-hidden="true" />
            {stats
              ? stats.site.hasUnpublishedChanges
                ? '网站已上线 · 有修改尚未发布（草稿不会影响当前网站）'
                : '网站已上线 · 草稿与线上一致'
              : '正在加载站点状态…'}
          </p>
        </div>
        <div className="sa-head-actions">
          <a className="sa-btn" href="/" target="_blank" rel="noreferrer">
            查看线上网站<Icon name="arrow-up-right" size={14} />
          </a>
          <a className="sa-btn sa-btn-primary" href="/admin/ai-assistant">
            <Icon name="sparkles" size={15} />让 AI 修改网站
          </a>
        </div>
      </header>

      {error ? <div className="sa-alert sa-alert-error" role="alert">{error}，请刷新或重新登录。</div> : null}

      <div className="sa-columns">
        <section className="sa-panel" aria-labelledby="sa-todo-title">
          <div className="sa-panel-head">
            <h2 id="sa-todo-title">待处理事项</h2>
            {todos.length ? <span className="sa-count">{todos.length}</span> : null}
          </div>
          {stats && !todos.length ? (
            <p className="sa-empty">
              <Icon name="check" size={16} />
              暂时没有待处理事项。收到新询价或 AI 修改待确认时，会出现在这里。
            </p>
          ) : (
            <ul className="sa-row-list">
              {todos.map((todo) => (
                <li key={todo.title}>
                  <a href={todo.href}>
                    <span className="sa-row-icon"><Icon name={todo.icon} /></span>
                    <span className="sa-row-text">
                      <b>{todo.title}</b>
                      <span>{todo.desc}</span>
                    </span>
                    <Icon name="chevron-right" size={15} />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="sa-panel" aria-labelledby="sa-quick-title">
          <div className="sa-panel-head">
            <h2 id="sa-quick-title">常用操作</h2>
          </div>
          <ul className="sa-row-list">
            {QUICK_ACTIONS.map((action) => (
              <li key={action.href + action.label}>
                <a href={action.href}>
                  <span className="sa-row-icon"><Icon name={action.icon} /></span>
                  <span className="sa-row-text">
                    <b>{action.label}</b>
                    <span>{action.desc}</span>
                  </span>
                  <Icon name="chevron-right" size={15} />
                </a>
              </li>
            ))}
          </ul>
          <p className="sa-panel-foot">AI 和批量导入只会保存到草稿；正式发布始终由你在后台手动确认。</p>
        </section>
      </div>

      <section className="sa-panel sa-stats-panel" aria-labelledby="sa-stats-title">
        <div className="sa-panel-head">
          <h2 id="sa-stats-title">运营概况</h2>
        </div>
        <div className="sa-stats">
          {statCells.map((cell) => (
            <a className="sa-stat" href={cell.href} key={cell.label}>
              <span className="sa-stat-label">{cell.label}</span>
              <strong className={cell.text ? 'sa-stat-value sa-stat-value-text' : 'sa-stat-value'}>
                {cell.value}
              </strong>
              <span className="sa-stat-sub">{cell.sub}</span>
            </a>
          ))}
        </div>
      </section>

      {tasks.length ? (
        <section className="sa-panel" aria-labelledby="sa-recent-title">
          <div className="sa-panel-head">
            <h2 id="sa-recent-title">最近的 AI 修改</h2>
            <a className="sa-panel-link" href="/admin/ai-assistant?tab=tasks">全部记录</a>
          </div>
          <ul className="sa-row-list sa-task-list">
            {tasks.map((task) => (
              <li key={task.id}>
                <a href="/admin/ai-assistant?tab=tasks">
                  <span className={`sa-badge sa-badge-${task.status}`}>
                    {STATUS_LABELS[task.status] || task.status}
                  </span>
                  <span className="sa-task-title">{task.instruction}</span>
                  <em>{fmtDate(task.createdAt)}</em>
                  <Icon name="chevron-right" size={15} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
