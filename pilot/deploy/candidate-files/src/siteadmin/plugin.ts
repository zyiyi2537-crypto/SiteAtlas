import type { CollectionConfig, Endpoint, GlobalConfig, Plugin } from 'payload'

import { ADMIN_GROUPS, cmsCollections } from './collections'
import { defaultSiteContent, normalizeSiteContent } from './defaults'

const authenticated = ({ req }: { req: any }) => Boolean(req.user)
const actorOf = (req: any) => req.user?.email || String(req.user?.id || 'unknown')
const respond = (status: number, body: Record<string, unknown>) => Response.json(body, { status })

export const SiteContentGlobal: GlobalConfig = {
  slug: 'site-content',
  label: '站点内容',
  access: { read: () => true, update: authenticated },
  admin: {
    group: ADMIN_GROUPS.content,
    description: '编辑后先保存草稿，确认无误再发布；前台只读取已发布版本。虚拟产品图必须保留标注，换成真实图片后把图片类型改为真实图片。',
  },
  fields: [
    { name: 'companyName', label: '公司名称', type: 'text', required: true, defaultValue: defaultSiteContent.companyName },
    { name: 'brandName', label: '品牌名称', type: 'text', required: true, defaultValue: defaultSiteContent.brandName },
    { name: 'heroTitle', label: '首页主标题', type: 'text', required: true, defaultValue: defaultSiteContent.heroTitle },
    { name: 'heroIntro', label: '首页介绍', type: 'textarea', required: true, defaultValue: defaultSiteContent.heroIntro },
    { name: 'aboutTitle', label: '关于我们标题', type: 'text', required: true, defaultValue: defaultSiteContent.aboutTitle },
    { name: 'aboutIntro', label: '关于我们介绍', type: 'textarea', required: true, defaultValue: defaultSiteContent.aboutIntro },
    { name: 'contactTitle', label: '联系页标题', type: 'text', required: true, defaultValue: defaultSiteContent.contactTitle },
    { name: 'contactIntro', label: '联系页介绍', type: 'textarea', required: true, defaultValue: defaultSiteContent.contactIntro },
    { name: 'contactEmail', label: '联系邮箱（没有可留空）', type: 'email' },
    { name: 'contactPhone', label: '联系电话（没有可留空）', type: 'text' },
    { name: 'contactAddress', label: '公司地址（没有可留空）', type: 'textarea' },
    {
      name: 'products', label: '产品', type: 'array', minRows: 1, maxRows: 12,
      defaultValue: defaultSiteContent.products,
      fields: [
        { name: 'name', label: '产品名称', type: 'text', required: true },
        { name: 'slug', label: '产品标识', type: 'text', required: true },
        { name: 'description', label: '产品介绍', type: 'textarea', required: true },
        {
          name: 'specs', label: '规格', type: 'array', maxRows: 20,
          fields: [
            { name: 'label', label: '规格名称', type: 'text', required: true },
            { name: 'value', label: '规格值', type: 'text', required: true },
          ],
        },
        {
          name: 'imageKind', label: '图片类型', type: 'select', required: true, defaultValue: 'virtual',
          options: [
            { label: '虚拟产品（前台显示“虚拟产品仅供浏览”）', value: 'virtual' },
            { label: '真实图片（已替换为真实产品图）', value: 'real' },
          ],
        },
        { name: 'image', label: '产品图片（从媒体库选择或上传）', type: 'upload', relationTo: 'media' },
        { name: 'imageUrl', label: '图片地址（未选媒体时使用）', type: 'text' },
        { name: 'imageAlt', label: '图片说明', type: 'text' },
      ],
    },
  ],
  versions: { drafts: true },
}

export const AgentTasks: CollectionConfig = {
  slug: 'site-agent-tasks',
  labels: { singular: 'Agent 草稿任务', plural: 'Agent 草稿任务' },
  access: { create: authenticated, read: authenticated, update: authenticated, delete: authenticated },
  admin: { group: ADMIN_GROUPS.ai, useAsTitle: 'instruction', defaultColumns: ['status', 'instruction', 'requestedBy', 'updatedAt'] },
  fields: [
    { name: 'instruction', label: '运营指令', type: 'textarea', required: true },
    {
      name: 'status', label: '状态', type: 'select', required: true, defaultValue: 'awaiting_confirmation',
      options: [
        { label: '等待客户确认', value: 'awaiting_confirmation' },
        { label: '需要补充资料', value: 'needs_material' },
        { label: '已确认并写入草稿', value: 'confirmed' },
        { label: '已拒绝', value: 'rejected' },
        { label: '失败', value: 'failed' },
      ],
      admin: { readOnly: true },
    },
    { name: 'summary', label: '草稿说明', type: 'textarea', admin: { readOnly: true } },
    { name: 'proposedContent', label: '建议内容（JSON）', type: 'json', admin: { readOnly: true } },
    { name: 'requestedBy', label: '发起人', type: 'text', admin: { readOnly: true } },
    { name: 'confirmedBy', label: '确认人', type: 'text', admin: { readOnly: true } },
  ],
  timestamps: true,
}

export const SiteAudit: CollectionConfig = {
  slug: 'site-audit-events',
  labels: { singular: '站点审计记录', plural: '站点审计记录' },
  access: { create: () => false, read: authenticated, update: () => false, delete: () => false },
  admin: { group: ADMIN_GROUPS.audit, useAsTitle: 'type', defaultColumns: ['type', 'actor', 'taskId', 'createdAt'] },
  fields: [
    { name: 'type', label: '事件', type: 'text', required: true, index: true },
    { name: 'actor', label: '操作人', type: 'text', required: true },
    { name: 'taskId', label: '任务 ID', type: 'text', index: true },
    { name: 'data', label: '详情', type: 'json' },
  ],
  timestamps: true,
}

async function audit(payload: any, type: string, actor: string, taskId?: string, data?: unknown) {
  await payload.create({
    collection: 'site-audit-events', overrideAccess: true,
    data: { type, actor, taskId: taskId || null, data: data || {} },
  }).catch((error: unknown) => console.error('[siteadmin] audit failed:', error))
}

const FACT_WORDS = ['价格', '售价', '认证', '证书', 'ce', 'iso', '检测报告', '专利', '销量', '客户案例']
function unsupportedFacts(instruction: string, current: unknown) {
  const source = `${instruction}\n${JSON.stringify(current)}`.toLowerCase()
  return FACT_WORDS.filter((word) => instruction.toLowerCase().includes(word) && !JSON.stringify(current).toLowerCase().includes(word) && source.includes(word))
}

async function proposeWithModel(instruction: string, current: unknown) {
  const base = process.env.SITEOPS_MODEL_BASE_URL || process.env.MODEL_API_URL
  const key = process.env.SITEOPS_MODEL_API_KEY || process.env.MODEL_API_KEY
  const model = process.env.SITEOPS_MODEL || process.env.MODEL_NAME
  if (!base || !key || !model) return null
  const url = base.replace(/\/+$/, '').endsWith('/chat/completions')
    ? base.replace(/\/+$/, '') : `${base.replace(/\/+$/, '')}/chat/completions`
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: '你是站点运营 Agent，只能生成草稿。只输出 JSON 对象，字段与当前站点内容相同。不得编造价格、认证、数字、案例或客户未提供的事实；虚拟产品图片标注必须保留。' },
        { role: 'user', content: `当前内容：${JSON.stringify(current)}\n运营指令：${instruction}` },
      ],
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(120000),
  })
  if (!response.ok) throw new Error(`模型请求失败 HTTP ${response.status}`)
  const json: any = await response.json()
  const content = json?.choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new Error('模型返回格式异常')
  return JSON.parse(content.replace(/^```json\s*|\s*```$/g, ''))
}

async function createAgentTask(req: any) {
  if (!req.user) return respond(401, { ok: false, error: '请先登录站点后台' })
  const body = await req.json().catch(() => ({}))
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim().slice(0, 2000) : ''
  if (!instruction) return respond(400, { ok: false, error: '请填写运营指令' })
  const current = normalizeSiteContent(await req.payload.findGlobal({
    slug: 'site-content', draft: true, depth: 1, overrideAccess: true,
  }))
  const unsupported = unsupportedFacts(instruction, current)
  let proposed: unknown = null
  let status = 'awaiting_confirmation'
  let summary = ''
  if (unsupported.length) {
    status = 'needs_material'
    summary = `指令涉及当前资料没有的事实（${unsupported.join('、')}），请先补充真实资料，Agent 不会编造。`
  } else {
    try {
      proposed = await proposeWithModel(instruction, current)
    } catch (error) {
      console.error('[siteadmin] model proposal failed:', error)
    }
    if (!proposed) {
      const match = instruction.match(/(?:首页主标题|heroTitle)\s*(?:改成|改为|设置为|：|:)\s*(.+)$/i)
      if (match) {
        proposed = { ...current, heroTitle: match[1].trim().slice(0, 200) }
        summary = '已按明确指令生成首页主标题草稿，等待确认；确认后只写入草稿，不会自动发布。'
      } else {
        status = 'needs_material'
        summary = '当前没有可用模型，或指令不够具体。请写明要改的字段和新内容，或补充资料后再试。'
      }
    } else {
      proposed = normalizeSiteContent(proposed)
      summary = 'Agent 已生成内容草稿，等待客户确认；确认后只写入草稿，不会自动发布。'
    }
  }
  const task = await req.payload.create({
    collection: 'site-agent-tasks', user: req.user, overrideAccess: false,
    data: { instruction, status, summary, proposedContent: proposed, requestedBy: actorOf(req) },
  })
  await audit(req.payload, 'agent_task_created', actorOf(req), String(task.id), { status })
  return respond(201, { ok: true, task })
}

async function decideAgentTask(req: any, decision: 'confirm' | 'reject') {
  if (!req.user) return respond(401, { ok: false, error: '请先登录站点后台' })
  const id = String(req.routeParams?.id || '')
  const task = await req.payload.findByID({
    collection: 'site-agent-tasks', id, depth: 0, user: req.user, overrideAccess: false,
  }).catch(() => null)
  if (!task) return respond(404, { ok: false, error: 'Agent 任务不存在' })
  if (task.status !== 'awaiting_confirmation') return respond(409, { ok: false, error: `任务状态为 ${task.status}，不能${decision === 'confirm' ? '确认' : '拒绝'}` })
  if (decision === 'confirm') {
    if (!task.proposedContent) return respond(409, { ok: false, error: '任务没有可确认的草稿' })
    await req.payload.updateGlobal({
      slug: 'site-content', data: normalizeSiteContent(task.proposedContent),
      draft: true, user: req.user, overrideAccess: false,
    })
  }
  const updated = await req.payload.update({
    collection: 'site-agent-tasks', id, user: req.user, overrideAccess: false,
    data: { status: decision === 'confirm' ? 'confirmed' : 'rejected', confirmedBy: actorOf(req) },
  })
  await audit(req.payload, decision === 'confirm' ? 'agent_draft_confirmed' : 'agent_draft_rejected', actorOf(req), id)
  return respond(200, { ok: true, task: updated, note: decision === 'confirm' ? '已写入站点内容草稿；请在后台检查后手动发布。' : '草稿已拒绝，未修改站点。' })
}

const endpoints: Endpoint[] = [
  { path: '/site-admin/agent/tasks', method: 'post', handler: createAgentTask },
  { path: '/site-admin/agent/tasks/:id/confirm', method: 'post', handler: (req) => decideAgentTask(req, 'confirm') },
  { path: '/site-admin/agent/tasks/:id/reject', method: 'post', handler: (req) => decideAgentTask(req, 'reject') },
]

/**
 * Sidebar grouping + Chinese labels for collections/globals that come
 * from the Payload website template and its plugins (forms, redirects,
 * search...). This plugin must run LAST in the plugins array so those
 * plugin-added collections are already present to be grouped.
 * Only admin presentation is touched; slugs/fields/access are unchanged.
 */
const EXISTING_COLLECTION_ADMIN: Record<string, { group: string; singular: string; plural: string }> = {
  pages: { group: ADMIN_GROUPS.content, singular: '页面', plural: '页面管理' },
  posts: { group: ADMIN_GROUPS.content, singular: '博客文章（模板）', plural: '博客文章（模板）' },
  categories: { group: ADMIN_GROUPS.content, singular: '文章分类（模板）', plural: '文章分类（模板）' },
  media: { group: ADMIN_GROUPS.content, singular: '媒体文件', plural: '媒体库' },
  forms: { group: ADMIN_GROUPS.inquiries, singular: '表单', plural: '表单管理' },
  'form-submissions': { group: ADMIN_GROUPS.inquiries, singular: '询价 / 表单提交', plural: '询价 / 表单提交' },
  users: { group: ADMIN_GROUPS.users, singular: '用户', plural: '用户管理' },
  redirects: { group: ADMIN_GROUPS.system, singular: '重定向', plural: '重定向' },
  search: { group: ADMIN_GROUPS.system, singular: '站内搜索索引', plural: '站内搜索索引' },
}

const EXISTING_GLOBAL_ADMIN: Record<string, { group: string; label: string }> = {
  header: { group: ADMIN_GROUPS.system, label: '页眉设置' },
  footer: { group: ADMIN_GROUPS.system, label: '页脚设置' },
}

export const siteAdminPlugin = (): Plugin => (config) => ({
  ...config,
  collections: [
    ...(config.collections || []).map((collection) => {
      const presentation = EXISTING_COLLECTION_ADMIN[collection.slug]
      if (!presentation) return collection
      return {
        ...collection,
        labels: { singular: presentation.singular, plural: presentation.plural },
        admin: { ...(collection.admin || {}), group: presentation.group },
      }
    }),
    ...cmsCollections,
    AgentTasks,
    SiteAudit,
  ],
  globals: [
    ...(config.globals || []).map((global) => {
      const presentation = EXISTING_GLOBAL_ADMIN[global.slug]
      if (!presentation) return global
      return {
        ...global,
        label: presentation.label,
        admin: { ...(global.admin || {}), group: presentation.group },
      }
    }),
    SiteContentGlobal,
  ],
  endpoints: [...(config.endpoints || []), ...endpoints],
  onInit: async (payload) => {
    if (config.onInit) await config.onInit(payload)
    try {
      const existing: any = await (payload as any).findGlobal({
        slug: 'site-content', draft: false, depth: 0, overrideAccess: true,
      } as never)
      if (!existing?.id && !existing?.createdAt) {
        await (payload as any).updateGlobal({
          slug: 'site-content', data: defaultSiteContent, draft: false, overrideAccess: true,
        } as never)
        console.log('[siteadmin] seeded published site content')
      }
    } catch (error) {
      console.error('[siteadmin] seed check failed:', error)
    }
  },
})
