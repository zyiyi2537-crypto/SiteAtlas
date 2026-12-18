'use client'

import React, { useEffect, useState } from 'react'

import { GroupedLinks, STATUS_LABELS, api } from './shared'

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

/** 工作台：待处理优先，其次运营概况与常用操作，最后分组入口。 */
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
  const pending = (c.pendingTasks || 0) + (c.needsMaterialTasks || 0)

  return (
    <div className="sa-page">
      <header className="sa-hero">
        <div>
          <p className="sa-eyebrow">工作台</p>
          <h1>{stats ? stats.site.companyName : '站点后台'}</h1>
          <p className="sa-sub">
            {stats
              ? stats.site.hasUnpublishedChanges
                ? '网站已上线 · 有修改尚未发布（草稿不会影响当前网站）'
                : '网站已上线 · 草稿与线上一致'
              : '正在加载站点状态…'}
          </p>
        </div>
        <div className="sa-hero-actions">
          <a className="sa-btn sa-btn-ghost" href="/" target="_blank" rel="noreferrer">查看线上网站</a>
          <a className="sa-btn sa-btn-primary" href="/admin/ai-assistant">让 AI 修改网站</a>
        </div>
      </header>

      {error ? <div className="sa-alert sa-alert-error">{error}，请刷新或重新登录。</div> : null}

      <section className="sa-card sa-todo">
        <h2>待处理事项</h2>
        {stats && pending === 0 && !stats.site.hasUnpublishedChanges ? (
          <p className="sa-empty">暂时没有待处理事项。收到新询价或 AI 修改待确认时，会出现在这里。</p>
        ) : (
          <ul className="sa-todo-list">
            {(c.pendingTasks || 0) > 0 ? (
              <li><a href="/admin/ai-assistant?tab=tasks"><b>{c.pendingTasks} 项修改等你确认</b><span>确认后只保存到草稿，不会影响当前网站</span></a></li>
            ) : null}
            {(c.needsMaterialTasks || 0) > 0 ? (
              <li><a href="/admin/ai-assistant?tab=tasks"><b>{c.needsMaterialTasks} 项还需补充资料</b><span>助手不会编造价格、认证等事实，请补充真实资料</span></a></li>
            ) : null}
            {stats?.site.hasUnpublishedChanges ? (
              <li><a href="/admin/globals/site-content"><b>有草稿修改尚未发布</b><span>草稿更新于 {fmtDate(stats.site.draftUpdatedAt)}，检查后手动发布</span></a></li>
            ) : null}
            {(c.inquiries || 0) > 0 ? (
              <li><a href="/admin/collections/form-submissions"><b>共 {c.inquiries} 条客户询价</b><span>最近一条 {fmtDate(stats?.recentInquiries?.[0]?.createdAt)}</span></a></li>
            ) : null}
          </ul>
        )}
      </section>

      <section className="sa-stats" aria-label="运营概况">
        <a className="sa-card sa-stat" href="/admin/globals/site-content">
          <span>产品</span><strong>{c.products ?? '—'}</strong>
          <em>已上线 {c.publishedProducts ?? '—'} · 草稿 {c.products ?? '—'}</em>
        </a>
        <a className="sa-card sa-stat" href="/admin/collections/site-articles">
          <span>文章</span><strong>{c.articles ?? '—'}</strong>
          <em>草稿 {c.articleDrafts ?? '—'} 篇</em>
        </a>
        <a className="sa-card sa-stat" href="/admin/collections/form-submissions">
          <span>客户询价</span><strong>{c.inquiries ?? '—'}</strong>
          <em>表单提交总数</em>
        </a>
        <a className="sa-card sa-stat" href="/admin/ai-assistant?tab=tasks">
          <span>等你确认的修改</span><strong>{c.pendingTasks ?? '—'}</strong>
          <em>还需补充资料 {c.needsMaterialTasks ?? '—'} 项</em>
        </a>
        <a className="sa-card sa-stat" href="/admin/collections/media">
          <span>媒体库</span><strong>{c.media ?? '—'}</strong>
          <em>图片与文件</em>
        </a>
        <a className="sa-card sa-stat" href="/admin/globals/site-content">
          <span>网站风格</span><strong className="sa-stat-text">{stats?.site.styleLabel || '—'}</strong>
          <em>在 AI 助手中可切换</em>
        </a>
      </section>

      <section className="sa-card">
        <h2>常用操作</h2>
        <div className="sa-quick">
          <a className="sa-btn sa-btn-primary" href="/admin/ai-assistant">告诉 AI 你想改什么</a>
          <a className="sa-btn" href="/admin/ai-assistant?tab=bulk">批量导入产品 / 文章</a>
          <a className="sa-btn" href="/admin/globals/site-content">编辑站点内容并发布</a>
          <a className="sa-btn" href="/admin/collections/site-articles/create">发布一篇文章</a>
        </div>
        <p className="sa-note">AI 和批量导入只会保存到草稿；正式发布始终由你在后台手动确认。</p>
      </section>

      {tasks.length ? (
        <section className="sa-card">
          <h2>最近的 AI 修改</h2>
          <ul className="sa-task-list">
            {tasks.map((task) => (
              <li key={task.id}>
                <a href="/admin/ai-assistant?tab=tasks">
                  <span className={`sa-badge sa-badge-${task.status}`}>{STATUS_LABELS[task.status] || task.status}</span>
                  <span className="sa-task-title">{task.instruction}</span>
                  <em>{fmtDate(task.createdAt)}</em>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <h2 className="sa-section-title">全部功能</h2>
      <GroupedLinks />
    </div>
  )
}
