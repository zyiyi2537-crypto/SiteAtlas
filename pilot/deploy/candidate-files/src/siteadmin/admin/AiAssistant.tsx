'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'

import { DiffTable, Icon, NAV_GROUPS, STATUS_LABELS, api, isNavActive } from './shared'

type Task = {
  id: string; instruction: string; status: string; kind?: string; summary?: string
  diff?: { label: string; before: string; after: string }[]
  needsMaterial?: string[]; createdAt: string
}
type ImportItem = {
  type: 'product' | 'article'; name: string; description: string; body: string
  specs: { label: string; value: string }[]
  imageFileName: string; imageMediaId?: string; imageKind?: 'real' | 'virtual' | ''
  warnings?: string[]; include: boolean
}
type UploadedImage = { id: string; fileName: string; kind: 'real' | 'virtual'; url?: string }

const EXAMPLES = [
  '首页主标题改成：面向全球采购商的户外露营装备',
  '新增产品：折叠月亮椅，轻量铝合金框架，适合露营与庭院使用',
  '联系邮箱改成 sales@example.com',
  '新增横幅：春季新品发布 | 欢迎询价',
  '把网站风格换成工业专业',
]

const fmtDate = (value?: string) => {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false })
}

function TaskCard({ task, onChanged }: { task: Task; onChanged: (note: string) => void }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const act = async (action: 'confirm' | 'reject' | 'undo') => {
    if (action === 'confirm' && !window.confirm('将这些修改保存到草稿？不会影响当前网站，发布需另行手动确认。')) return
    if (action === 'undo' && !window.confirm('撤销这次修改，恢复到修改前的草稿？')) return
    setBusy(action); setError('')
    try {
      const r = await api(`/api/site-admin/agent/tasks/${task.id}/${action}`, { method: 'POST', body: '{}' })
      onChanged(r.note || '已完成')
    } catch (e: any) { setError(e.message) } finally { setBusy('') }
  }
  return (
    <article className="sa-panel sa-task-card">
      <header>
        <span className={`sa-badge sa-badge-${task.status}`}>{STATUS_LABELS[task.status] || task.status}</span>
        <span className="sa-task-kind">{task.kind === 'bulk' ? '批量导入' : 'AI 指令'}</span>
        <em>{fmtDate(task.createdAt)}</em>
      </header>
      <p className="sa-task-instruction">{task.instruction}</p>
      {task.summary ? <p className="sa-note">{task.summary}</p> : null}
      <DiffTable diff={task.diff} />
      {task.needsMaterial?.length ? (
        <ul className="sa-warnings">
          {task.needsMaterial.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      ) : null}
      {error ? <div className="sa-alert sa-alert-error">{error}</div> : null}
      <div className="sa-actions">
        {task.status === 'awaiting_confirmation' ? (
          <>
            <button className="sa-btn sa-btn-primary" disabled={Boolean(busy)} onClick={() => act('confirm')}>
              {busy === 'confirm' ? '保存中…' : '保存到草稿'}
            </button>
            <button className="sa-btn" disabled={Boolean(busy)} onClick={() => act('reject')}>放弃本次修改</button>
            <span className="sa-note">不会影响当前网站</span>
          </>
        ) : null}
        {task.status === 'confirmed' ? (
          <>
            <a className="sa-btn" href="/admin/globals/site-content">去检查草稿并发布</a>
            <button className="sa-btn" disabled={Boolean(busy)} onClick={() => act('undo')}>
              {busy === 'undo' ? '撤销中…' : '撤销这次修改'}
            </button>
          </>
        ) : null}
      </div>
    </article>
  )
}

function NlTab({ onChanged }: { onChanged: (note: string) => void }) {
  const [instruction, setInstruction] = useState('')
  const [task, setTask] = useState<Task | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (!instruction.trim()) return
    setBusy(true); setError(''); setTask(null)
    try {
      const r = await api('/api/site-admin/agent/tasks', {
        method: 'POST', body: JSON.stringify({ instruction }),
      })
      setTask(r.task)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <section className="sa-panel">
      <p className="sa-note sa-note-lead">
        用一句话说明要改的内容。AI 先生成修改预览，你确认后才保存到草稿；价格、认证等资料没提供时，助手会请你补充，不会编造。
      </p>
      <textarea
        className="sa-textarea" rows={4} value={instruction}
        placeholder="例如：首页主标题改成……；新增产品：名称，介绍……；联系电话改成……"
        onChange={(e) => setInstruction(e.target.value)}
      />
      <div className="sa-examples">
        {EXAMPLES.map((ex) => (
          <button key={ex} className="sa-chip" onClick={() => setInstruction(ex)}>{ex}</button>
        ))}
      </div>
      <div className="sa-actions">
        <button className="sa-btn sa-btn-primary" disabled={busy || !instruction.trim()} onClick={submit}>
          {busy ? '正在生成预览…' : '生成修改预览'}
        </button>
      </div>
      {error ? <div className="sa-alert sa-alert-error">{error}</div> : null}
      {task ? (
        <div className="sa-preview">
          <h3 className="sa-preview-title">查看修改前后</h3>
          <TaskCard task={task} onChanged={(note) => { setTask(null); setInstruction(''); onChanged(note) }} />
        </div>
      ) : null}
    </section>
  )
}

function BulkTab({ onChanged }: { onChanged: (note: string) => void }) {
  const [text, setText] = useState('')
  const [sourceFile, setSourceFile] = useState('')
  const [images, setImages] = useState<UploadedImage[]>([])
  const [defaultKind, setDefaultKind] = useState<'real' | 'virtual'>('real')
  const [items, setItems] = useState<ImportItem[]>([])
  const [summary, setSummary] = useState<any>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const imageInput = useRef<HTMLInputElement>(null)
  const textInput = useRef<HTMLInputElement>(null)

  const uploadImages = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy('upload'); setError('')
    try {
      const uploaded: UploadedImage[] = []
      for (const file of Array.from(files).slice(0, 60)) {
        const form = new FormData()
        form.append('file', file)
        form.append('_payload', JSON.stringify({ alt: file.name.replace(/\.[^.]+$/, '') }))
        const res = await fetch('/api/media', { method: 'POST', credentials: 'include', body: form })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json?.errors?.[0]?.message || `图片 ${file.name} 上传失败`)
        uploaded.push({ id: String(json.doc.id), fileName: file.name, kind: defaultKind, url: json.doc.url })
      }
      setImages((prev) => [...prev, ...uploaded])
    } catch (e: any) { setError(e.message) } finally { setBusy('') }
  }

  const readTextFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setError('')
    try {
      const parts: string[] = []
      const names: string[] = []
      for (const file of Array.from(files)) {
        if (!/\.(txt|csv|md|markdown)$/i.test(file.name)) {
          throw new Error(`暂不支持 ${file.name}，请使用 txt / csv / md 文件（Word 请另存为 txt 或直接粘贴）`)
        }
        parts.push(await file.text())
        names.push(file.name)
      }
      setText((prev) => [prev, ...parts].filter(Boolean).join('\n---\n'))
      setSourceFile(names.join(', '))
    } catch (e: any) { setError(e.message) }
  }

  const preview = async () => {
    setBusy('preview'); setError('')
    try {
      const r = await api('/api/site-admin/bulk-import/preview', {
        method: 'POST',
        body: JSON.stringify({ text, sourceFile, images }),
      })
      setItems((r.items || []).map((item: any) => ({ ...item, include: true })))
      setSummary(r.summary)
    } catch (e: any) { setError(e.message) } finally { setBusy('') }
  }

  const included = items.filter((i) => i.include)
  const confirm = async () => {
    if (!included.length) return
    if (!window.confirm(`将 ${included.length} 条保存到草稿？不会影响当前网站，之后可在任务记录中整批撤销。`)) return
    setBusy('confirm'); setError('')
    try {
      const r = await api('/api/site-admin/bulk-import/confirm', {
        method: 'POST', body: JSON.stringify({ items: included }),
      })
      setItems([]); setSummary(null); setText(''); setImages([])
      onChanged(r.note || '已保存到草稿')
    } catch (e: any) { setError(e.message) } finally { setBusy('') }
  }

  const patchItem = (index: number, patch: Partial<ImportItem>) =>
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)))

  return (
    <section className="sa-panel">
      <p className="sa-note sa-note-lead">
        上传多张图片，再粘贴或上传资料（txt / csv / md）。CSV 请包含「名称」列，可带介绍、规格、图片文件名、类型；
        文本用 --- 分隔每条。系统按文件名匹配图片，预览可逐条修改，确认后只保存到草稿。
      </p>

      <div className="sa-field">
        <label>1. 产品图片（可多选）</label>
        <div className="sa-actions">
          <button className="sa-btn" onClick={() => imageInput.current?.click()} disabled={busy === 'upload'}>
            {busy === 'upload' ? '上传中…' : '选择图片上传到媒体库'}
          </button>
          <label className="sa-inline">
            这批图片是
            <select value={defaultKind} onChange={(e) => setDefaultKind(e.target.value as any)}>
              <option value="real">实拍图</option>
              <option value="virtual">AI 生成图（虚拟产品仅供浏览）</option>
            </select>
          </label>
          <input ref={imageInput} type="file" accept="image/*" multiple hidden
            onChange={(e) => uploadImages(e.target.files)} />
        </div>
        {images.length ? (
          <ul className="sa-image-list">
            {images.map((img) => (
              <li key={img.id}>
                {img.url ? <img src={img.url} alt="" /> : null}
                <span>{img.fileName}</span>
                <select
                  value={img.kind}
                  onChange={(e) => setImages((prev) => prev.map((x) => x.id === img.id ? { ...x, kind: e.target.value as any } : x))}
                >
                  <option value="real">实拍图</option>
                  <option value="virtual">AI 生成图</option>
                </select>
              </li>
            ))}
          </ul>
        ) : <p className="sa-note">未上传图片也可以导入，产品会保留虚拟图并标注“虚拟产品仅供浏览”。</p>}
      </div>

      <div className="sa-field">
        <label>2. 产品 / 文章资料</label>
        <textarea
          className="sa-textarea" rows={8} value={text}
          placeholder={'名称,介绍,规格,图片\n折叠月亮椅,轻量铝合金框架,承重:120kg,chair.jpg\n---\n或文本格式：\n产品名称：折叠月亮椅\n介绍：轻量铝合金框架\n承重：120kg'}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="sa-actions">
          <button className="sa-btn" onClick={() => textInput.current?.click()}>上传 txt / csv / md 文件</button>
          <input ref={textInput} type="file" accept=".txt,.csv,.md,.markdown" multiple hidden
            onChange={(e) => readTextFiles(e.target.files)} />
          <button className="sa-btn sa-btn-primary" disabled={busy === 'preview' || !text.trim()} onClick={preview}>
            {busy === 'preview' ? '正在识别…' : '生成导入预览'}
          </button>
        </div>
      </div>

      {error ? <div className="sa-alert sa-alert-error">{error}</div> : null}

      {items.length ? (
        <div className="sa-preview">
          <h3 className="sa-preview-title">导入预览（可逐条修改）</h3>
          {summary ? (
            <p className="sa-note">
              共 {summary.total} 条：产品 {summary.products} · 文章 {summary.articles} ·
              有提醒 {summary.withWarnings} · 图片未匹配 {summary.unmatchedImages}。
              已有同名产品会被更新，不会重复新增；取消勾选的条目不会导入。
            </p>
          ) : null}
          <div className="sa-table-wrap">
            <table className="sa-table">
              <thead>
                <tr><th>导入</th><th>类型</th><th>名称</th><th>介绍 / 摘要</th><th>图片</th><th>图片来源</th><th>提醒</th></tr>
              </thead>
              <tbody>
                {items.map((item, i) => (
                  <tr key={i} className={item.include ? '' : 'sa-row-off'}>
                    <td><input type="checkbox" checked={item.include}
                      onChange={(e) => patchItem(i, { include: e.target.checked })} /></td>
                    <td>
                      <select value={item.type} onChange={(e) => patchItem(i, { type: e.target.value as any })}>
                        <option value="product">产品</option>
                        <option value="article">文章</option>
                      </select>
                    </td>
                    <td><input className="sa-input" value={item.name}
                      onChange={(e) => patchItem(i, { name: e.target.value })} /></td>
                    <td><textarea className="sa-input" rows={2} value={item.description}
                      onChange={(e) => patchItem(i, { description: e.target.value })} /></td>
                    <td>
                      <select
                        value={item.imageMediaId || ''}
                        onChange={(e) => {
                          const img = images.find((x) => x.id === e.target.value)
                          patchItem(i, {
                            imageMediaId: img?.id || '', imageFileName: img?.fileName || '',
                            imageKind: img?.kind || '',
                          })
                        }}
                      >
                        <option value="">未匹配（虚拟图）</option>
                        {images.map((img) => <option key={img.id} value={img.id}>{img.fileName}</option>)}
                      </select>
                    </td>
                    <td>
                      <select value={item.imageKind || 'virtual'}
                        onChange={(e) => patchItem(i, { imageKind: e.target.value as any })}>
                        <option value="real">实拍图</option>
                        <option value="virtual">AI 生成图</option>
                      </select>
                    </td>
                    <td className="sa-cell-warn">{(item.warnings || []).join('；') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="sa-actions">
            <button className="sa-btn sa-btn-primary" disabled={busy === 'confirm' || !included.length} onClick={confirm}>
              {busy === 'confirm' ? '保存中…' : `将 ${included.length} 条保存到草稿`}
            </button>
            <span className="sa-note">不会影响当前网站；整批可撤销</span>
          </div>
        </div>
      ) : null}
    </section>
  )
}

function TasksTab({ refreshKey, onChanged }: { refreshKey: number; onChanged: (note: string) => void }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api('/api/site-agent-tasks?limit=30&sort=-createdAt&depth=0')
      .then((r) => setTasks(r.docs || []))
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load, refreshKey])
  return (
    <div className="sa-stack">
      {error ? <div className="sa-alert sa-alert-error">{error}</div> : null}
      {!tasks.length && !error ? (
        <section className="sa-panel"><p className="sa-empty">还没有 AI 修改记录。用一句话告诉 AI 你想改什么，或批量导入产品资料。</p></section>
      ) : tasks.map((task) => (
        <TaskCard key={task.id} task={task} onChanged={(note) => { load(); onChanged(note) }} />
      ))}
    </div>
  )
}

/**
 * AI 助手 custom view. Payload renders top-level custom views without
 * the default template, so this page carries its own grouped shell:
 * frosted-glass sidebar (functional layer), solid white panels.
 */
export default function AiAssistant() {
  const [tab, setTab] = useState<'nl' | 'bulk' | 'tasks'>('nl')
  const [notice, setNotice] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('tab')
    if (param === 'bulk' || param === 'tasks') setTab(param)
  }, [])
  const onChanged = (note: string) => { setNotice(note); setRefreshKey((k) => k + 1) }
  const switchTab = (next: 'nl' | 'bulk' | 'tasks') => {
    setTab(next)
    window.history.replaceState(null, '', next === 'nl' ? '/admin/ai-assistant' : `/admin/ai-assistant?tab=${next}`)
  }
  return (
    <div className="sa-shell">
      <aside className="sa-sidebar">
        <a className="sa-brand" href="/admin">
          <span className="sa-brand-mark"><Icon name="sparkles" size={15} /></span>
          站点后台
        </a>
        <nav className="sa-nav" aria-label="后台导航">
          {NAV_GROUPS.map((group) => (
            <div className="sa-nav-group" key={group.title}>
              <p className="sa-nav-title">{group.title}</p>
              {group.links.map((link) => {
                const active = isNavActive(
                  link.href,
                  tab === 'bulk' ? '/admin/ai-assistant?tab=bulk' : '/admin/ai-assistant',
                )
                return (
                  <a
                    key={link.href + link.label} href={link.href}
                    className={active ? 'sa-nav-link sa-nav-active' : 'sa-nav-link'}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon name={link.icon} />
                    <span className="sa-nav-label">{link.label}</span>
                    {link.hint ? <em className="sa-nav-hint">{link.hint}</em> : null}
                  </a>
                )
              })}
            </div>
          ))}
        </nav>
      </aside>
      <div className="sa-main">
        <header className="sa-page-head">
          <div>
            <h1>让 AI 帮你改网站</h1>
            <p className="sa-sub">所有修改先保存到草稿，不会影响当前网站；发布始终由你手动确认。</p>
          </div>
          <div className="sa-head-actions">
            <a className="sa-btn" href="/" target="_blank" rel="noreferrer">
              查看线上网站<Icon name="arrow-up-right" size={14} />
            </a>
          </div>
        </header>
        {notice ? <div className="sa-alert sa-alert-ok">{notice}</div> : null}
        <div className="sa-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'nl'} className={tab === 'nl' ? 'sa-tab sa-tab-active' : 'sa-tab'}
            onClick={() => switchTab('nl')}>告诉 AI 你想改什么</button>
          <button role="tab" aria-selected={tab === 'bulk'} className={tab === 'bulk' ? 'sa-tab sa-tab-active' : 'sa-tab'}
            onClick={() => switchTab('bulk')}>批量导入</button>
          <button role="tab" aria-selected={tab === 'tasks'} className={tab === 'tasks' ? 'sa-tab sa-tab-active' : 'sa-tab'}
            onClick={() => switchTab('tasks')}>修改记录</button>
        </div>
        {tab === 'nl' ? <NlTab onChanged={onChanged} /> : null}
        {tab === 'bulk' ? <BulkTab onChanged={onChanged} /> : null}
        {tab === 'tasks' ? <TasksTab refreshKey={refreshKey} onChanged={onChanged} /> : null}
      </div>
    </div>
  )
}
