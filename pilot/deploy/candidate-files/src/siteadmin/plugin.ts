import type { CollectionConfig, Endpoint, GlobalConfig, Plugin } from 'payload'

import { ADMIN_GROUPS, cmsCollections } from './collections'
import { defaultSiteContent, normalizeSiteContent } from './defaults'
import {
  CMS_LABELS,
  CMS_SLUGS,
  CONTENT_PATHS,
  STYLE_LABELS,
  clusterImportText,
  importItemsToOperations,
  inventedNumbers,
  matchImportImages,
  parseInstruction,
  sanitizeOperations,
  slugify,
  type Operation,
} from './ops'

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
      name: 'stylePreset', label: '网站风格', type: 'select', defaultValue: 'modern',
      admin: { description: 'AI 助手切换风格时记录在这里；前台风格应用随站点重新生成生效。' },
      options: Object.entries(STYLE_LABELS).map(([value, label]) => ({ label, value })),
    },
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
  labels: { singular: 'AI 草稿任务', plural: 'AI 草稿任务' },
  access: { create: authenticated, read: authenticated, update: authenticated, delete: authenticated },
  admin: { group: ADMIN_GROUPS.ai, useAsTitle: 'instruction', defaultColumns: ['status', 'kind', 'instruction', 'requestedBy', 'updatedAt'] },
  fields: [
    { name: 'instruction', label: '运营指令', type: 'textarea', required: true },
    {
      name: 'kind', label: '来源', type: 'select', defaultValue: 'nl',
      options: [
        { label: '自然语言指令', value: 'nl' },
        { label: '批量导入', value: 'bulk' },
      ],
      admin: { readOnly: true },
    },
    {
      name: 'status', label: '状态', type: 'select', required: true, defaultValue: 'awaiting_confirmation',
      options: [
        { label: '等待确认', value: 'awaiting_confirmation' },
        { label: '还需补充资料', value: 'needs_material' },
        { label: '已保存到草稿', value: 'confirmed' },
        { label: '已放弃', value: 'rejected' },
        { label: '已撤销', value: 'undone' },
        { label: '失败', value: 'failed' },
      ],
      admin: { readOnly: true },
    },
    { name: 'summary', label: '说明', type: 'textarea', admin: { readOnly: true } },
    { name: 'operations', label: '操作清单（JSON）', type: 'json', admin: { readOnly: true } },
    { name: 'diff', label: '修改前后（JSON）', type: 'json', admin: { readOnly: true } },
    { name: 'needsMaterial', label: '还需补充的资料（JSON）', type: 'json', admin: { readOnly: true } },
    { name: 'proposedContent', label: '建议内容（旧版 JSON）', type: 'json', admin: { readOnly: true } },
    { name: 'snapshot', label: '撤销快照（JSON）', type: 'json', admin: { readOnly: true } },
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

// ------------------------------------------------------------ content I/O
const CONTENT_FIELDS = Object.keys(CONTENT_PATHS)

function contentSubset(doc: any): Record<string, any> {
  const normalized = normalizeSiteContent(doc)
  const out: Record<string, any> = {}
  for (const field of CONTENT_FIELDS) out[field] = (normalized as any)[field]
  // Keep raw product rows (media ids, row ids) so draft writes do not
  // lose uploads; fall back to normalized defaults when empty.
  const rawProducts = Array.isArray(doc?.products) && doc.products.length ? doc.products : null
  out.products = (rawProducts || normalized.products).map((p: any) => ({
    name: p.name, slug: p.slug, description: p.description,
    specs: Array.isArray(p.specs) ? p.specs.map((s: any) => ({ label: s.label, value: s.value })) : [],
    imageKind: p.imageKind === 'real' ? 'real' : 'virtual',
    image: typeof p.image === 'string' ? p.image : p.image?.id || undefined,
    imageUrl: p.imageUrl || undefined,
    imageAlt: p.imageAlt || undefined,
  }))
  return out
}

async function loadDraftContent(payload: any) {
  const doc = await payload.findGlobal({ slug: 'site-content', draft: true, depth: 0, overrideAccess: true })
  return contentSubset(doc)
}

// ------------------------------------------------------------ diff preview
type DiffLine = { label: string; before: string; after: string }

function previewDiff(content: Record<string, any>, operations: Operation[]): { diff: DiffLine[]; warnings: string[] } {
  const diff: DiffLine[] = []
  const warnings: string[] = []
  const productNames = new Set((content.products || []).map((p: any) => p.name))
  for (const op of operations) {
    if (op.type === 'content.set') {
      const before = op.path === 'stylePreset' ? (STYLE_LABELS[content[op.path]] || content[op.path] || '') : (content[op.path] || '')
      const after = op.path === 'stylePreset' ? (STYLE_LABELS[op.value] || op.value) : op.value
      diff.push({ label: op.label, before: String(before).slice(0, 300), after: String(after).slice(0, 300) })
    } else if (op.type === 'product.add') {
      const exists = productNames.has(op.product.name)
      diff.push({
        label: exists ? `更新已有产品「${op.product.name}」` : op.label,
        before: exists ? '（已有同名产品，将更新其介绍/规格/图片）' : '',
        after: String(op.product.description || '（无介绍）').slice(0, 300),
      })
      if (!op.product.description) warnings.push(`产品「${op.product.name}」缺介绍，保存后请补齐再发布`)
      if (!op.product.imageMediaId) warnings.push(`产品「${op.product.name}」未匹配图片，将保留虚拟图并标注“虚拟产品仅供浏览”`)
      if (op.product.imageKind === 'virtual') warnings.push(`产品「${op.product.name}」图片为虚拟图，前台会标注“虚拟产品仅供浏览”`)
      productNames.add(op.product.name)
    } else if (op.type === 'product.update') {
      if (!productNames.has(op.name)) warnings.push(`产品「${op.name}」不存在，将跳过`)
      diff.push({ label: op.label, before: '', after: String(op.fields?.description || '').slice(0, 300) })
    } else if (op.type === 'product.delete') {
      if (!productNames.has(op.name)) warnings.push(`产品「${op.name}」不存在，将跳过`)
      diff.push({ label: op.label, before: op.name, after: '（从草稿删除，发布后前台下线）' })
    } else if (op.type === 'cms.add') {
      const item = op.item || {}
      diff.push({ label: op.label, before: '', after: String(item.summary || item.body || item.subtitle || item.url || item.description || '').slice(0, 300) })
      if (op.collection === 'articles' && !item.body) warnings.push(`文章「${item.title}」缺正文，保存为草稿后请补齐`)
    } else if (op.type === 'cms.update') {
      diff.push({ label: op.label, before: '', after: String(op.fields?.title || op.fields?.name || '').slice(0, 300) })
    } else if (op.type === 'cms.delete') {
      diff.push({ label: op.label, before: op.name, after: '（删除）' })
    }
  }
  if (productNames.size > 12) warnings.push(`产品总数将达到 ${productNames.size} 个，超过上限 12 个，超出的不会保存`)
  return { diff, warnings }
}

// ------------------------------------------------------------ apply engine
async function uniqueSlug(payload: any, collection: string, base: string): Promise<string> {
  let slug = base
  for (let i = 2; i < 50; i += 1) {
    const found = await payload.find({
      collection, where: { slug: { equals: slug } }, limit: 1, depth: 0, overrideAccess: true,
    }).catch(() => ({ docs: [] }))
    if (!found.docs?.length) return slug
    slug = `${base}-${i}`
  }
  return `${base}-${Date.now().toString(36)}`
}

async function findCmsDoc(payload: any, collectionKey: string, op: Operation) {
  const slug = CMS_SLUGS[collectionKey]
  if (op.id) {
    const doc = await payload.findByID({ collection: slug, id: op.id, depth: 0, overrideAccess: true }).catch(() => null)
    if (doc) return doc
  }
  if (op.name) {
    const field = collectionKey === 'articles' || collectionKey === 'banners' ? 'title' : 'name'
    const found = await payload.find({
      collection: slug, where: { [field]: { equals: op.name } }, limit: 1, depth: 0, overrideAccess: true,
    }).catch(() => ({ docs: [] }))
    return found.docs?.[0] || null
  }
  return null
}

function cmsCreateData(collectionKey: string, item: any, slug: string): Record<string, any> {
  if (collectionKey === 'articles') return {
    title: item.title, slug, summary: item.summary || undefined,
    body: item.body || undefined, cover: item.coverMediaId || undefined,
  }
  if (collectionKey === 'columns') return {
    name: item.name, slug, description: item.description || undefined,
    visible: item.visible !== false, sort: item.sort || 0,
  }
  if (collectionKey === 'tags') return { name: item.name, slug, description: item.description || undefined }
  if (collectionKey === 'links') return {
    name: item.name, url: item.url, visible: item.visible !== false, sort: item.sort || 0,
  }
  return {
    title: item.title, subtitle: item.subtitle || undefined,
    image: item.imageMediaId || undefined, linkUrl: item.linkUrl || undefined,
    visible: item.visible !== false, sort: item.sort || 0,
  }
}

function cmsUpdateData(collectionKey: string, fields: any): Record<string, any> {
  const data: Record<string, any> = { ...fields }
  if (data.coverMediaId !== undefined) { data.cover = data.coverMediaId || null; delete data.coverMediaId }
  if (data.imageMediaId !== undefined) { data.image = data.imageMediaId || null; delete data.imageMediaId }
  delete data.tags
  return data
}

type Snapshot = {
  content: Record<string, any>
  created: { collection: string; id: string }[]
  updated: { collection: string; id: string; before: Record<string, any> }[]
  deleted: { collection: string; before: Record<string, any> }[]
}

const stripDoc = (doc: any) => {
  const { id, createdAt, updatedAt, _status, ...rest } = doc || {}
  return JSON.parse(JSON.stringify(rest, (_k, v) => (v === undefined ? null : v)))
}

/**
 * Apply sanitized operations to drafts only. Returns a snapshot that
 * undo can replay. Never publishes anything.
 */
async function applyOperations(req: any, operations: Operation[]): Promise<{ snapshot: Snapshot; applied: string[]; skipped: string[] }> {
  const payload = req.payload
  const content = await loadDraftContent(payload)
  const snapshot: Snapshot = {
    content: JSON.parse(JSON.stringify(content)), created: [], updated: [], deleted: [],
  }
  const applied: string[] = []
  const skipped: string[] = []
  let contentDirty = false

  for (const op of operations) {
    try {
      if (op.type === 'content.set') {
        content[op.path] = op.value
        contentDirty = true
        applied.push(op.label)
      } else if (op.type === 'product.add') {
        const p = op.product
        const existing = content.products.find((x: any) => x.name === p.name)
        const row = {
          name: p.name,
          slug: existing?.slug || slugify(p.name, String(Date.now())),
          description: p.description || existing?.description || '待补充介绍',
          specs: p.specs?.length ? p.specs : (existing?.specs || []),
          imageKind: p.imageKind || existing?.imageKind || 'virtual',
          image: p.imageMediaId || existing?.image || undefined,
          imageUrl: existing?.imageUrl || undefined,
          imageAlt: p.imageAlt || existing?.imageAlt || p.name,
        }
        if (existing) Object.assign(existing, row)
        else if (content.products.length >= 12) { skipped.push(`产品已达上限 12 个，「${p.name}」未保存`); continue }
        else content.products.push(row)
        contentDirty = true
        applied.push(op.label)
      } else if (op.type === 'product.update') {
        const product = content.products.find((x: any) => x.name === op.name)
        if (!product) { skipped.push(`产品「${op.name}」不存在，已跳过`); continue }
        const f = op.fields || {}
        if (f.name) product.name = f.name
        if (f.description !== undefined && f.description) product.description = f.description
        if (f.specs?.length) product.specs = f.specs
        if (f.imageMediaId) product.image = f.imageMediaId
        if (f.imageKind) product.imageKind = f.imageKind
        if (f.imageAlt) product.imageAlt = f.imageAlt
        contentDirty = true
        applied.push(op.label)
      } else if (op.type === 'product.delete') {
        const idx = content.products.findIndex((x: any) => x.name === op.name)
        if (idx < 0) { skipped.push(`产品「${op.name}」不存在，已跳过`); continue }
        if (content.products.length <= 1) { skipped.push('至少保留 1 个产品，未删除'); continue }
        content.products.splice(idx, 1)
        contentDirty = true
        applied.push(op.label)
      } else if (op.type === 'cms.add') {
        const slug = CMS_SLUGS[op.collection]
        const title = op.item.title || op.item.name
        const needsSlug = ['articles', 'columns', 'tags'].includes(op.collection)
        const docSlug = needsSlug ? await uniqueSlug(payload, slug, slugify(title, String(Date.now()))) : ''
        const doc = await payload.create({
          collection: slug, user: req.user, overrideAccess: false,
          draft: op.collection === 'articles' ? true : undefined,
          data: cmsCreateData(op.collection, op.item, docSlug),
        })
        snapshot.created.push({ collection: slug, id: String(doc.id) })
        applied.push(op.label)
      } else if (op.type === 'cms.update') {
        const doc = await findCmsDoc(payload, op.collection, op)
        if (!doc) { skipped.push(`${CMS_LABELS[op.collection]}「${op.name}」不存在，已跳过`); continue }
        snapshot.updated.push({ collection: CMS_SLUGS[op.collection], id: String(doc.id), before: stripDoc(doc) })
        await payload.update({
          collection: CMS_SLUGS[op.collection], id: doc.id, user: req.user, overrideAccess: false,
          draft: op.collection === 'articles' ? true : undefined,
          data: cmsUpdateData(op.collection, op.fields || {}),
        })
        applied.push(op.label)
      } else if (op.type === 'cms.delete') {
        const doc = await findCmsDoc(payload, op.collection, op)
        if (!doc) { skipped.push(`${CMS_LABELS[op.collection]}「${op.name}」不存在，已跳过`); continue }
        snapshot.deleted.push({ collection: CMS_SLUGS[op.collection], before: stripDoc(doc) })
        await payload.delete({
          collection: CMS_SLUGS[op.collection], id: doc.id, user: req.user, overrideAccess: false,
        })
        applied.push(op.label)
      }
    } catch (error) {
      console.error('[siteadmin] apply op failed:', op.label, error)
      skipped.push(`${op.label} 失败：${error instanceof Error ? error.message : '未知错误'}`)
    }
  }

  if (contentDirty) {
    await payload.updateGlobal({
      slug: 'site-content', data: content, draft: true, user: req.user, overrideAccess: false,
    })
  }
  return { snapshot, applied, skipped }
}

async function undoSnapshot(req: any, snapshot: Snapshot): Promise<string[]> {
  const payload = req.payload
  const notes: string[] = []
  if (snapshot?.content) {
    await payload.updateGlobal({
      slug: 'site-content', data: snapshot.content, draft: true, user: req.user, overrideAccess: false,
    })
    notes.push('站点内容草稿已恢复到修改前')
  }
  for (const created of snapshot?.created || []) {
    await payload.delete({ collection: created.collection, id: created.id, user: req.user, overrideAccess: false })
      .then(() => notes.push(`已删除新建的 ${created.collection} 记录`))
      .catch(() => notes.push(`${created.collection} 记录已不存在，跳过`))
  }
  for (const updated of snapshot?.updated || []) {
    await payload.update({
      collection: updated.collection, id: updated.id, user: req.user, overrideAccess: false,
      data: updated.before,
    }).then(() => notes.push(`已恢复 ${updated.collection} 记录`))
      .catch(() => notes.push(`${updated.collection} 记录恢复失败，请手动检查`))
  }
  for (const deleted of snapshot?.deleted || []) {
    await payload.create({ collection: deleted.collection, user: req.user, overrideAccess: false, data: deleted.before })
      .then(() => notes.push(`已重新创建被删除的 ${deleted.collection} 记录`))
      .catch(() => notes.push(`${deleted.collection} 记录重建失败，请手动检查`))
  }
  return notes
}

// ------------------------------------------------------------ model propose
const FACT_WORDS = ['价格', '售价', '认证', '证书', '检测报告', '专利', '销量', '客户案例']
function unsupportedFacts(instruction: string, current: unknown): string[] {
  const currentText = JSON.stringify(current).toLowerCase()
  return FACT_WORDS.filter((word) =>
    instruction.toLowerCase().includes(word) && !currentText.includes(word))
}

async function proposeOperationsWithModel(instruction: string, current: unknown): Promise<Operation[] | null> {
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
        {
          role: 'system',
          content: [
            '你是站点运营 Agent，只能生成草稿操作。只输出 JSON 对象 {"operations":[...]}。',
            `可用操作：content.set（path 只能是 ${Object.keys(CONTENT_PATHS).join('/')}）、product.add {product:{name,description,specs:[{label,value}]}}、product.update {name,fields:{description}}、product.delete {name}、cms.add {collection:articles|columns|tags|links|banners,item:{...}}、cms.update、cms.delete、style.set {preset:现代商务|简约清爽|工业专业|经典稳重|活力零售|深色科技}。`,
            '不得编造价格、认证、数字、案例或客户未提供的事实；指令没给的内容不要写。虚拟产品图片标注必须保留。',
          ].join('\n'),
        },
        { role: 'user', content: `当前站点内容草稿：${JSON.stringify(current)}\n运营指令：${instruction}` },
      ],
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(120000),
  })
  if (!response.ok) throw new Error(`模型请求失败 HTTP ${response.status}`)
  const json: any = await response.json()
  const content = json?.choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new Error('模型返回格式异常')
  const parsed = JSON.parse(content.replace(/^```json\s*|\s*```$/g, ''))
  return sanitizeOperations(parsed?.operations ?? parsed)
}

// ------------------------------------------------------------ endpoints
async function createAgentTask(req: any) {
  if (!req.user) return respond(401, { ok: false, error: '请先登录站点后台' })
  const body = await req.json().catch(() => ({}))
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim().slice(0, 4000) : ''
  if (!instruction) return respond(400, { ok: false, error: '请填写你想改什么' })
  const content = await loadDraftContent(req.payload)
  const banners = await req.payload.find({
    collection: 'site-banners', limit: 20, depth: 0, overrideAccess: true,
  }).then((r: any) => r.docs).catch(() => [])

  let operations: Operation[] = []
  let needsMaterial: string[] = []
  let source = 'deterministic'

  try {
    const modelOps = await proposeOperationsWithModel(instruction, content)
    if (modelOps?.length) {
      const invented = inventedNumbers(modelOps, instruction, content)
      if (invented.length) {
        needsMaterial.push(`模型草稿包含资料中没有的数字（${invented.join('、')}），已拦截。请提供真实资料后重试，助手不会编造。`)
      } else {
        operations = modelOps
        source = 'model'
      }
    }
  } catch (error) {
    console.error('[siteadmin] model proposal failed, falling back:', error)
  }
  if (!operations.length) {
    const parsed = parseInstruction(instruction, { products: content.products, banners })
    operations = parsed.operations
    needsMaterial = [...needsMaterial, ...parsed.needsMaterial]
  }
  const unsupported = unsupportedFacts(instruction, content)
  if (unsupported.length && !/\d/.test(instruction)) {
    needsMaterial.push(`指令涉及当前资料没有的事实（${unsupported.join('、')}），请先补充真实资料，助手不会编造。`)
    if (!operations.length) { /* stay needs_material below */ }
  }

  const { diff, warnings } = previewDiff(content, operations)
  const status = operations.length ? 'awaiting_confirmation' : 'needs_material'
  const summary = operations.length
    ? `已生成 ${operations.length} 项修改预览（${source === 'model' ? '模型' : '规则'}解析）。确认后只保存到草稿，不会影响当前网站；发布需你在后台手动确认。`
    : '没有生成可执行的修改。请写明要改的字段和新内容，或补充资料后再试。'
  const task = await req.payload.create({
    collection: 'site-agent-tasks', user: req.user, overrideAccess: false,
    data: {
      instruction, kind: 'nl', status, summary,
      operations, diff, needsMaterial: [...needsMaterial, ...warnings],
      requestedBy: actorOf(req),
    },
  })
  await audit(req.payload, 'agent_task_created', actorOf(req), String(task.id), { status, source, ops: operations.length })
  return respond(201, { ok: true, task })
}

async function decideAgentTask(req: any, decision: 'confirm' | 'reject' | 'undo') {
  if (!req.user) return respond(401, { ok: false, error: '请先登录站点后台' })
  const id = String(req.routeParams?.id || '')
  const task = await req.payload.findByID({
    collection: 'site-agent-tasks', id, depth: 0, user: req.user, overrideAccess: false,
  }).catch(() => null)
  if (!task) return respond(404, { ok: false, error: 'AI 任务不存在' })

  if (decision === 'undo') {
    if (task.status !== 'confirmed' || !task.snapshot) {
      return respond(409, { ok: false, error: '只有已保存到草稿的任务可以撤销' })
    }
    const notes = await undoSnapshot(req, task.snapshot as Snapshot)
    const updated = await req.payload.update({
      collection: 'site-agent-tasks', id, user: req.user, overrideAccess: false,
      data: { status: 'undone', summary: `已撤销：${notes.join('；')}` },
    })
    await audit(req.payload, 'agent_draft_undone', actorOf(req), id, { notes })
    return respond(200, { ok: true, task: updated, note: `已撤销本次修改。${notes.join('；')}。当前网站不受影响。` })
  }

  if (task.status !== 'awaiting_confirmation') {
    return respond(409, { ok: false, error: `任务状态为 ${task.status}，不能${decision === 'confirm' ? '确认' : '放弃'}` })
  }
  if (decision === 'reject') {
    const updated = await req.payload.update({
      collection: 'site-agent-tasks', id, user: req.user, overrideAccess: false,
      data: { status: 'rejected', confirmedBy: actorOf(req) },
    })
    await audit(req.payload, 'agent_draft_rejected', actorOf(req), id)
    return respond(200, { ok: true, task: updated, note: '已放弃本次修改，未修改站点。' })
  }

  // confirm: apply operations (new) or legacy proposedContent.
  const operations = sanitizeOperations(task.operations)
  let snapshot: Snapshot | null = null
  let applied: string[] = []
  let skipped: string[] = []
  if (operations.length) {
    const result = await applyOperations(req, operations)
    snapshot = result.snapshot
    applied = result.applied
    skipped = result.skipped
  } else if (task.proposedContent) {
    const before = await loadDraftContent(req.payload)
    snapshot = { content: before, created: [], updated: [], deleted: [] }
    await req.payload.updateGlobal({
      slug: 'site-content', data: normalizeSiteContent(task.proposedContent),
      draft: true, user: req.user, overrideAccess: false,
    })
    applied = ['站点内容草稿']
  } else {
    return respond(409, { ok: false, error: '任务没有可确认的修改' })
  }
  const updated = await req.payload.update({
    collection: 'site-agent-tasks', id, user: req.user, overrideAccess: false,
    data: {
      status: 'confirmed', confirmedBy: actorOf(req), snapshot,
      summary: `已保存到草稿：${applied.join('、') || '无'}${skipped.length ? `；跳过：${skipped.join('；')}` : ''}。当前网站不受影响，请检查草稿后手动发布。`,
    },
  })
  await audit(req.payload, 'agent_draft_confirmed', actorOf(req), id, { applied, skipped })
  return respond(200, {
    ok: true, task: updated, applied, skipped,
    note: '已保存到草稿，当前网站不受影响。请在「站点内容」检查后手动发布。',
  })
}

async function bulkImportPreview(req: any) {
  if (!req.user) return respond(401, { ok: false, error: '请先登录站点后台' })
  const body = await req.json().catch(() => ({}))
  const text = typeof body?.text === 'string' ? body.text.slice(0, 200000) : ''
  const sourceFile = typeof body?.sourceFile === 'string' ? body.sourceFile.slice(0, 200) : ''
  const images = (Array.isArray(body?.images) ? body.images : []).slice(0, 60)
    .map((img: any) => ({
      id: String(img?.id || ''), fileName: String(img?.fileName || ''),
      kind: img?.kind === 'virtual' ? 'virtual' as const : 'real' as const,
    })).filter((img: any) => img.id && img.fileName)
  if (!text.trim()) return respond(400, { ok: false, error: '请粘贴或上传产品/文章资料（txt / csv / md）' })
  const items = matchImportImages(clusterImportText(text, sourceFile), images)
  if (!items.length) {
    return respond(422, {
      ok: false,
      error: '没有识别出产品或文章。CSV 请包含「名称」列；文本请用 --- 分隔每条，或以「产品名称：」开头。',
    })
  }
  const content = await loadDraftContent(req.payload)
  const existingProducts = new Set((content.products || []).map((p: any) => p.name))
  for (const item of items) {
    item.warnings = []
    if (item.type === 'product' && existingProducts.has(item.name)) {
      item.warnings.push('已有同名产品，确认后将更新它（不会重复新增）')
    }
    if (!item.description && item.type === 'product') item.warnings.push('缺介绍')
    if (item.type === 'article' && !item.body) item.warnings.push('缺正文')
    if (!item.imageMediaId) item.warnings.push('图片未匹配')
    else if (item.imageKind === 'virtual') item.warnings.push('虚拟图，前台标注“虚拟产品仅供浏览”')
  }
  await audit(req.payload, 'bulk_import_preview', actorOf(req), undefined, { items: items.length, images: images.length })
  return respond(200, {
    ok: true, items,
    summary: {
      total: items.length,
      products: items.filter((i) => i.type === 'product').length,
      articles: items.filter((i) => i.type === 'article').length,
      withWarnings: items.filter((i) => i.warnings?.length).length,
      unmatchedImages: items.filter((i) => !i.imageMediaId).length,
    },
  })
}

async function bulkImportConfirm(req: any) {
  if (!req.user) return respond(401, { ok: false, error: '请先登录站点后台' })
  const body = await req.json().catch(() => ({}))
  const items = Array.isArray(body?.items) ? body.items.slice(0, 60) : []
  const operations = importItemsToOperations(items)
  if (!operations.length) return respond(400, { ok: false, error: '没有可导入的条目，请先预览并保留至少一条' })
  const content = await loadDraftContent(req.payload)
  const { diff, warnings } = previewDiff(content, operations)
  const task = await req.payload.create({
    collection: 'site-agent-tasks', user: req.user, overrideAccess: false,
    data: {
      instruction: `批量导入 ${operations.length} 条（${operations.filter((o) => o.type === 'product.add').length} 个产品 / ${operations.filter((o) => o.type === 'cms.add').length} 篇文章）`,
      kind: 'bulk', status: 'awaiting_confirmation',
      summary: '批量导入预览已确认，正在保存到草稿。',
      operations, diff, needsMaterial: warnings, requestedBy: actorOf(req),
    },
  })
  // The editable preview table was the confirmation step; apply now and
  // keep the task + snapshot so the whole batch can be undone.
  const { snapshot, applied, skipped } = await applyOperations(req, operations)
  const updated = await req.payload.update({
    collection: 'site-agent-tasks', id: task.id, user: req.user, overrideAccess: false,
    data: {
      status: 'confirmed', confirmedBy: actorOf(req), snapshot,
      summary: `已保存到草稿：${applied.length} 条${skipped.length ? `；跳过：${skipped.join('；')}` : ''}。当前网站不受影响，请检查后手动发布。`,
    },
  })
  await audit(req.payload, 'bulk_import_confirmed', actorOf(req), String(task.id), { applied: applied.length, skipped })
  return respond(200, {
    ok: true, task: updated, applied, skipped,
    note: `已将 ${applied.length} 条保存到草稿，当前网站不受影响。可在任务记录中整批撤销。`,
  })
}

async function siteStats(req: any) {
  if (!req.user) return respond(401, { ok: false, error: '请先登录站点后台' })
  const payload = req.payload
  const count = async (collection: string, where?: any) => {
    try {
      const result = await payload.count({ collection, where, overrideAccess: true })
      return result?.totalDocs ?? 0
    } catch { return 0 }
  }
  const [draftDoc, publishedDoc] = await Promise.all([
    payload.findGlobal({ slug: 'site-content', draft: true, depth: 0, overrideAccess: true }).catch(() => null),
    payload.findGlobal({ slug: 'site-content', draft: false, depth: 0, overrideAccess: true }).catch(() => null),
  ])
  const draft = contentSubset(draftDoc)
  const published = contentSubset(publishedDoc)
  const hasUnpublishedChanges = JSON.stringify(draft) !== JSON.stringify(published)
  const [articles, articleDrafts, inquiries, pendingTasks, needsMaterialTasks, banners, media, users] = await Promise.all([
    count('site-articles'),
    count('site-articles', { _status: { equals: 'draft' } }),
    count('form-submissions'),
    count('site-agent-tasks', { status: { equals: 'awaiting_confirmation' } }),
    count('site-agent-tasks', { status: { equals: 'needs_material' } }),
    count('site-banners'),
    count('media'),
    count('users'),
  ])
  const recentInquiries = await payload.find({
    collection: 'form-submissions', limit: 5, sort: '-createdAt', depth: 0, overrideAccess: true,
  }).then((r: any) => r.docs.map((d: any) => ({ id: String(d.id), createdAt: d.createdAt }))).catch(() => [])
  return respond(200, {
    ok: true,
    site: {
      companyName: draft.companyName, brandName: draft.brandName,
      stylePreset: draft.stylePreset, styleLabel: STYLE_LABELS[draft.stylePreset] || draft.stylePreset,
      hasUnpublishedChanges,
      draftUpdatedAt: draftDoc?.updatedAt || null,
      publishedUpdatedAt: publishedDoc?.updatedAt || null,
    },
    counts: {
      products: draft.products.length,
      publishedProducts: published.products.length,
      articles, articleDrafts, inquiries, pendingTasks, needsMaterialTasks, banners, media, users,
    },
    recentInquiries,
  })
}

const endpoints: Endpoint[] = [
  { path: '/site-admin/stats', method: 'get', handler: siteStats },
  { path: '/site-admin/agent/tasks', method: 'post', handler: createAgentTask },
  { path: '/site-admin/agent/tasks/:id/confirm', method: 'post', handler: (req) => decideAgentTask(req, 'confirm') },
  { path: '/site-admin/agent/tasks/:id/reject', method: 'post', handler: (req) => decideAgentTask(req, 'reject') },
  { path: '/site-admin/agent/tasks/:id/undo', method: 'post', handler: (req) => decideAgentTask(req, 'undo') },
  { path: '/site-admin/bulk-import/preview', method: 'post', handler: bulkImportPreview },
  { path: '/site-admin/bulk-import/confirm', method: 'post', handler: bulkImportConfirm },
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

export const siteAdminPlugin = (): Plugin => (config) => {
  const admin: any = config.admin || {}
  const components: any = admin.components || {}
  return {
    ...config,
    admin: {
      ...admin,
      meta: { ...(admin.meta || {}), titleSuffix: '· 站点后台' },
      components: {
        ...components,
        beforeNavLinks: [...(components.beforeNavLinks || []), '@/siteadmin/admin/NavLinks'],
        views: {
          ...(components.views || {}),
          dashboard: { Component: '@/siteadmin/admin/Dashboard' },
          aiAssistant: {
            Component: '@/siteadmin/admin/AiAssistant',
            path: '/ai-assistant',
            meta: { title: 'AI助手' },
          },
        },
      },
    },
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
  }
}
