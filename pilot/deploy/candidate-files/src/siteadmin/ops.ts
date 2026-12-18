/**
 * AI-assistant operations for the Payload site admin.
 *
 * Ported/adapted from the SiteAtlas console reference
 * (console/ai-ops.mjs) to the Payload data shapes of this site:
 * flat site-content global fields, products array on the global, and
 * site-articles / site-columns / site-tags / site-links / site-banners
 * collections.
 *
 * The assistant never edits directly: natural-language instructions and
 * bulk imports are parsed (model first, deterministic fallback) into a
 * whitelist of structured operations, previewed as a diff, and only
 * applied to DRAFTS after the customer confirms. Publishing stays a
 * manual step in the Payload admin. Operations may only carry facts
 * from the current draft, the customer instruction, or imported
 * material — invented prices / certifications / numbers are rejected.
 */

const str = (v: unknown, max = 2000): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : ''
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : [])

export const CONTENT_PATHS: Record<string, string> = {
  companyName: '公司名称',
  brandName: '品牌名称',
  heroTitle: '首页主标题',
  heroIntro: '首页介绍',
  aboutTitle: '关于我们标题',
  aboutIntro: '关于我们介绍',
  contactTitle: '联系页标题',
  contactIntro: '联系页介绍',
  contactEmail: '联系邮箱',
  contactPhone: '联系电话',
  contactAddress: '公司地址',
  stylePreset: '网站风格',
}

export const STYLE_PRESETS: Record<string, string> = {
  现代商务: 'modern', 简约清爽: 'minimal', 工业专业: 'industrial',
  经典稳重: 'classic', 活力零售: 'retail', 深色科技: 'tech',
  modern: 'modern', minimal: 'minimal', industrial: 'industrial',
  classic: 'classic', retail: 'retail', tech: 'tech',
}
export const STYLE_LABELS: Record<string, string> = {
  modern: '现代商务', minimal: '简约清爽', industrial: '工业专业',
  classic: '经典稳重', retail: '活力零售', tech: '深色科技',
}

/** Console collection key -> Payload collection slug. */
export const CMS_SLUGS: Record<string, string> = {
  articles: 'site-articles',
  columns: 'site-columns',
  tags: 'site-tags',
  links: 'site-links',
  banners: 'site-banners',
}
export const CMS_LABELS: Record<string, string> = {
  articles: '文章', columns: '栏目', tags: '标签', links: '友情链接', banners: '横幅',
}

export type Operation = Record<string, any> & { type: string; label: string }

function sanitizeSpecs(value: unknown): { label: string; value: string }[] {
  if (typeof value === 'string') {
    return value.split(/[\n;；]/).map((line) => {
      const m = line.match(/^([^:：=]+)[:：=]\s*(.*)$/)
      return m ? { label: str(m[1], 120), value: str(m[2], 300) } : null
    }).filter((s): s is { label: string; value: string } => Boolean(s && (s.label || s.value))).slice(0, 20)
  }
  return arr(value).slice(0, 20)
    .map((s) => ({ label: str(s?.label, 120), value: str(s?.value, 300) }))
    .filter((s) => s.label || s.value)
}

function sanitizeProductInput(p: any = {}) {
  return {
    name: str(p.name, 200),
    description: str(p.description, 2000),
    specs: sanitizeSpecs(p.specs),
    imageMediaId: str(p.imageMediaId ?? p.imageAssetId ?? p.assetId, 80),
    imageKind: ['real', 'virtual'].includes(p.imageKind) ? p.imageKind : '',
    imageAlt: str(p.imageAlt, 200),
  }
}

function sanitizeCmsItemInput(collection: string, item: any = {}) {
  if (collection === 'articles') return {
    title: str(item.title, 200), summary: str(item.summary, 1000),
    body: typeof item.body === 'string' ? item.body.slice(0, 50000) : '',
    coverMediaId: str(item.coverMediaId ?? item.coverAssetId, 80),
    tags: arr(item.tags).map((t) => str(t, 60)).filter(Boolean).slice(0, 20),
  }
  if (collection === 'columns') return {
    name: str(item.name, 120), description: str(item.description, 1000),
    visible: item.visible !== false,
    sort: Number.isFinite(Number(item.sort)) ? Math.trunc(Number(item.sort)) : 0,
  }
  if (collection === 'tags') return { name: str(item.name, 60), description: str(item.description, 1000) }
  if (collection === 'links') return {
    name: str(item.name, 120), url: str(item.url, 500), visible: item.visible !== false,
    sort: Number.isFinite(Number(item.sort)) ? Math.trunc(Number(item.sort)) : 0,
  }
  return {
    title: str(item.title, 200), subtitle: str(item.subtitle, 500),
    imageMediaId: str(item.imageMediaId ?? item.assetId, 80), linkUrl: str(item.linkUrl, 500),
    visible: item.visible !== false,
    sort: Number.isFinite(Number(item.sort)) ? Math.trunc(Number(item.sort)) : 0,
  }
}

/** Whitelist-sanitize operations from any source (model / client / parser). */
export function sanitizeOperations(input: unknown): Operation[] {
  const out: Operation[] = []
  for (const raw of arr(input).slice(0, 100)) {
    if (!raw || typeof raw !== 'object') continue
    const type = str(raw.type, 40)
    if (type === 'content.set' && Object.hasOwn(CONTENT_PATHS, raw.path)) {
      let value = str(raw.value, 4000)
      if (raw.path === 'stylePreset') {
        value = STYLE_PRESETS[value] || ''
        if (!value) continue
      }
      out.push({ type, path: raw.path, value, label: `修改${CONTENT_PATHS[raw.path]}` })
    } else if (type === 'product.add') {
      const product = sanitizeProductInput(raw.product || raw)
      if (product.name) out.push({ type, product, label: `新增产品「${product.name}」` })
    } else if (type === 'product.update') {
      const fields: Record<string, any> = {}
      const src = raw.fields && typeof raw.fields === 'object' ? raw.fields : raw
      if (src.name !== undefined) fields.name = str(src.name, 200)
      if (src.description !== undefined) fields.description = str(src.description, 2000)
      if (src.specs !== undefined) fields.specs = sanitizeSpecs(src.specs)
      if (src.imageMediaId !== undefined || src.imageAssetId !== undefined) {
        fields.imageMediaId = str(src.imageMediaId ?? src.imageAssetId, 80)
      }
      if (['real', 'virtual'].includes(src.imageKind)) fields.imageKind = src.imageKind
      if (src.imageAlt !== undefined) fields.imageAlt = str(src.imageAlt, 200)
      const name = str(raw.name ?? raw.productName, 200)
      out.push({ type, name, fields, label: `更新产品「${name}」` })
    } else if (type === 'product.delete') {
      const name = str(raw.name ?? raw.productName, 200)
      if (name) out.push({ type, name, label: `删除产品「${name}」` })
    } else if (type === 'cms.add' && CMS_SLUGS[raw.collection]) {
      const item = sanitizeCmsItemInput(raw.collection, raw.item || raw)
      const title = (item as any).title || (item as any).name
      if (title) out.push({
        type, collection: raw.collection, item,
        label: `新增${CMS_LABELS[raw.collection]}「${title}」`,
      })
    } else if (type === 'cms.update' && CMS_SLUGS[raw.collection]) {
      const sent = raw.fields || raw.item || {}
      const item: Record<string, any> = sanitizeCmsItemInput(raw.collection, sent)
      for (const key of Object.keys(item)) if (!(key in sent)) delete item[key]
      const name = str(raw.name ?? raw.title, 200)
      out.push({
        type, collection: raw.collection, id: str(raw.id, 80), name, fields: item,
        label: `更新${CMS_LABELS[raw.collection]}「${name}」`,
      })
    } else if (type === 'cms.delete' && CMS_SLUGS[raw.collection]) {
      const name = str(raw.name ?? raw.title, 200)
      out.push({
        type, collection: raw.collection, id: str(raw.id, 80), name,
        label: `删除${CMS_LABELS[raw.collection]}「${name}」`,
      })
    } else if (type === 'style.set') {
      const preset = STYLE_PRESETS[str(raw.preset ?? raw.value, 40)]
      if (preset) out.push({
        type: 'content.set', path: 'stylePreset', value: preset,
        label: `切换网站风格为「${STYLE_LABELS[preset]}」`,
      })
    }
  }
  return out
}

/**
 * Evidence check for model-proposed operations: any number appearing in
 * an operation value must already exist in the instruction or the
 * current content. Returns the offending numbers.
 */
export function inventedNumbers(operations: Operation[], instruction: string, current: unknown): string[] {
  const source = `${instruction}\n${JSON.stringify(current)}`
  const nums = (s: string) => s.match(/\d+(?:\.\d+)?/g) || []
  const known = new Set(nums(source))
  const bad = new Set<string>()
  for (const op of operations) {
    for (const n of nums(JSON.stringify(op))) if (!known.has(n)) bad.add(n)
  }
  return [...bad]
}

// ------------------------------------------------ deterministic NL parse
export function parseInstruction(
  text: string,
  { products = [], banners = [] }: { products?: any[]; banners?: any[] } = {},
): { operations: Operation[]; needsMaterial: string[] } {
  const ops: Operation[] = []
  const needsMaterial: string[] = []
  const t = String(text || '').trim()
  const after = (pattern: RegExp): string => {
    const m = t.match(pattern)
    if (!m) return ''
    return m[1].trim()
      .split(/。(?=(?:把|新增|添加|加一个|换成|切换|删除|下架|写一|联系|公司名称|首页|关于))/)
      .at(0)!.replace(/[。；;]$/, '').trim()
  }
  const setOp = (path: string, value: string) => {
    if (value) ops.push({ type: 'content.set', path, value, label: `修改${CONTENT_PATHS[path]}` })
  }

  setOp('heroTitle',
    after(/(?:首页主标题|首页标题|主标题|hero\s*title)[^:：\n]*[:：]\s*(.+)/i)
    || after(/(?:首页主标题|首页标题|主标题)(?:改成|改为|换成|设为)\s*[「《"]?([^」》"\n]+)/))
  setOp('heroIntro',
    after(/(?:首页介绍|首页简介)[^:：\n]*[:：]\s*(.+)/)
    || after(/(?:首页介绍|首页简介)(?:改成|改为|换成|设为)\s*(.+)/))
  setOp('aboutTitle',
    after(/(?:关于我们标题|关于标题)[^:：\n]*[:：]\s*(.+)/)
    || after(/(?:关于我们标题|关于标题)(?:改成|改为|换成|设为)\s*(.+)/))
  setOp('aboutIntro',
    after(/(?:关于我们介绍|关于介绍|公司简介|公司介绍)[^:：\n]*[:：]\s*(.+)/)
    || after(/(?:关于我们介绍|关于介绍|公司简介|公司介绍)(?:改成|改为|换成|设为)\s*(.+)/))
  setOp('companyName', after(/(?:公司名称|公司名)(?:改成|改为|换成|设为|[:：])\s*(.+)/))
  setOp('brandName', after(/(?:品牌名称|品牌名)(?:改成|改为|换成|设为|[:：])\s*(.+)/))
  setOp('contactTitle', after(/(?:联系页标题|联系标题)(?:改成|改为|换成|设为|[:：])\s*(.+)/))
  setOp('contactIntro', after(/(?:联系页介绍|联系介绍)(?:改成|改为|换成|设为|[:：])\s*(.+)/))
  if (/邮箱|email/i.test(t)) {
    const email = t.match(/[^\s@，。；;]+@[^\s@，。；;]+\.[^\s@，。；;]+/)
    if (email) setOp('contactEmail', email[0])
  }
  if (/电话|phone/i.test(t)) {
    const phone = t.match(/(?:\+?\d[\d\s-]{6,}\d)/)
    if (phone) setOp('contactPhone', phone[0].trim())
  }
  setOp('contactAddress', after(/(?:公司地址|联系地址|地址)[^:：\n]*[:：]\s*(.+)/)
    || after(/(?:公司地址|联系地址|地址)(?:改成|改为|换成|设为)\s*(.+)/))

  for (const [name, preset] of Object.entries(STYLE_PRESETS)) {
    if (name.length >= 3 && t.includes(name) && /风格|样式|换|切换|改/.test(t)) {
      ops.push({
        type: 'content.set', path: 'stylePreset', value: preset,
        label: `切换网站风格为「${STYLE_LABELS[preset]}」`,
      })
      break
    }
  }

  const addProduct = t.match(/(?:新增|添加|加一个|加个|上架)产品\s*[:：]?\s*[「《"]?([^」》"，,：:\n]+)[」》"]?\s*(?:[:：，,]\s*([\s\S]+))?/)
  if (addProduct) {
    const rest = (addProduct[2] || '').trim()
      .split(/。(?=(?:把|新增|添加|换成|切换|删除|写一|联系|首页|关于))/).at(0)!
    const specLines = rest.split(/\n/).filter((l) => /[:：]/.test(l) && l.length < 80)
    const description = rest.split(/\n/).filter((l) => !specLines.includes(l)).join(' ').trim()
    const name = addProduct[1].trim()
    ops.push({
      type: 'product.add', label: `新增产品「${name}」`,
      product: { name, description, specs: sanitizeSpecs(specLines.join('\n')), imageMediaId: '', imageKind: '', imageAlt: '' },
    })
    if (!description) needsMaterial.push(`产品「${name}」缺介绍，请补充产品说明或用批量导入提供资料`)
  }
  const deleteProduct = t.match(/(?:删除|下架|移除)产品\s*[:：]?\s*[「《"]?([^」》"，,。\n]+)/)
  if (deleteProduct) {
    const name = deleteProduct[1].trim()
    ops.push({ type: 'product.delete', name, label: `删除产品「${name}」` })
  }
  for (const product of products) {
    if (!product?.name || !t.includes(product.name) || addProduct?.[1]?.trim() === product.name) continue
    const esc = product.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const desc = after(new RegExp(`${esc}[^:：\\n]*(?:介绍|描述)[^:：\\n]*[:：]\\s*(.+)`))
    if (desc) ops.push({
      type: 'product.update', name: product.name, fields: { description: desc },
      label: `更新产品「${product.name}」`,
    })
  }

  const addBanner = t.match(/(?:新增|添加|加一个|加个)(?:横幅|Banner|banner|广告)\s*[:：]?\s*([^|｜\n]+)(?:[|｜]\s*([^\n]+))?/)
  if (addBanner) {
    const title = addBanner[1].trim()
    ops.push({
      type: 'cms.add', collection: 'banners', label: `新增横幅「${title}」`,
      item: { title, subtitle: (addBanner[2] || '').trim(), visible: true },
    })
  } else if (/(?:横幅|Banner|banner)/.test(t) && banners.length) {
    const title = after(/(?:横幅|Banner|banner)(?:标题)?(?:改成|改为|换成|设为|[:：])\s*(.+)/)
    if (title) ops.push({
      type: 'cms.update', collection: 'banners', id: String(banners[0].id), name: banners[0].title,
      fields: { title }, label: `更新横幅「${banners[0].title}」`,
    })
  }

  const addArticle = t.match(/(?:写一?篇|新增|添加|发布一?篇)文章\s*[:：]?\s*[《「"]?([^》」"，,：:\n]+)[》」"]?\s*(?:[:：，,]\s*([\s\S]+))?/)
  if (addArticle) {
    const body = (addArticle[2] || '').trim()
    const title = addArticle[1].trim()
    ops.push({
      type: 'cms.add', collection: 'articles', label: `新增文章「${title}」`,
      item: { title, summary: body.split(/[。！？.!?]/)[0]?.slice(0, 200) || '', body },
    })
    if (!body) needsMaterial.push(`文章「${title}」缺正文，请补充内容，助手不会编造`)
  }

  const addColumn = t.match(/(?:新增|添加|加一个)栏目\s*[:：]?\s*[「《"]?([^」》"，,。\n]+)/)
  if (addColumn) ops.push({
    type: 'cms.add', collection: 'columns', label: `新增栏目「${addColumn[1].trim()}」`,
    item: { name: addColumn[1].trim() },
  })
  const addTag = t.match(/(?:新增|添加|加一个)标签\s*[:：]?\s*[「《"]?([^」》"，,。\n]+)/)
  if (addTag) ops.push({
    type: 'cms.add', collection: 'tags', label: `新增标签「${addTag[1].trim()}」`,
    item: { name: addTag[1].trim() },
  })
  const addLink = t.match(/(?:新增|添加|加一个)友情链接\s*[:：]?\s*[「《"]?([^」》"，,：:\n]+)[」》"]?\s*(https?:\/\/[^\s，。]+)?/)
  if (addLink) {
    if (addLink[2]) ops.push({
      type: 'cms.add', collection: 'links', label: `新增友情链接「${addLink[1].trim()}」`,
      item: { name: addLink[1].trim(), url: addLink[2] },
    })
    else needsMaterial.push('友情链接缺网址，请补充链接地址')
  }

  if (/价格|报价|认证|证书|资质/.test(t) && !ops.length) {
    needsMaterial.push('价格/认证资料未在指令中给出：请提供真实价格或认证材料，助手不会编造')
  }
  return { operations: sanitizeOperations(ops), needsMaterial }
}

// ------------------------------------------------ bulk import parsing
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  const src = String(text || '').replace(/\r\n/g, '\n')
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1 }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim()))
}

const CSV_HEADERS: Record<string, string[]> = {
  name: ['名称', '产品名称', '产品名', '标题', 'name', 'title', 'product'],
  description: ['介绍', '描述', '说明', '产品介绍', 'description', 'desc', 'summary', '摘要'],
  specs: ['规格', '参数', 'specs', 'spec', '规格参数'],
  image: ['图片', '图片文件', 'image', 'photo', '文件名'],
  type: ['类型', 'type', '类别'],
  body: ['正文', '内容', 'body', 'content'],
}

export type ImportItem = {
  type: 'product' | 'article'
  name: string
  description: string
  body: string
  specs: { label: string; value: string }[]
  imageFileName: string
  imageMediaId?: string
  imageKind?: 'real' | 'virtual' | ''
  sourceFile: string
  warnings?: string[]
}

function csvItems(text: string, sourceFile: string): ImportItem[] {
  const rows = parseCsv(text)
  if (rows.length < 2) return []
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const col: Record<string, number> = {}
  for (const [key, names] of Object.entries(CSV_HEADERS)) {
    col[key] = header.findIndex((h) => names.some((n) => n.toLowerCase() === h))
  }
  if (col.name < 0) return []
  return rows.slice(1).map((r) => ({
    type: (/文章|article|新闻/.test(r[col.type] || '') ? 'article' : 'product') as 'product' | 'article',
    name: str(r[col.name], 200),
    description: col.description >= 0 ? str(r[col.description], 2000) : '',
    body: col.body >= 0 ? String(r[col.body] || '').slice(0, 50000) : '',
    specs: col.specs >= 0 ? sanitizeSpecs(r[col.specs]) : [],
    imageFileName: col.image >= 0 ? str(r[col.image], 200) : '',
    sourceFile,
  })).filter((item) => item.name)
}

function textBlockItems(text: string, sourceFile: string): ImportItem[] {
  const blocks = String(text || '').split(/\n\s*(?:-{3,}|={3,})\s*\n/)
    .map((b) => b.trim()).filter(Boolean)
  const items: ImportItem[] = []
  for (const block of blocks) {
    const lines = block.split(/\n/).map((l) => l.trim()).filter(Boolean)
    if (!lines.length) continue
    const field = (names: string[]) => {
      for (const line of lines) {
        const m = line.match(/^([^:：]{1,12})[:：]\s*(.*)$/)
        if (m && names.includes(m[1].trim())) return m[2].trim()
      }
      return ''
    }
    const heading = lines[0].replace(/^#+\s*/, '')
    const typeField = field(['类型', '类别'])
    const isArticle = /文章|新闻|article/i.test(typeField) || /^(?:文章|新闻)[:：]/.test(lines[0])
    const name = field(['产品名称', '产品名', '名称', '标题', '文章标题'])
      || heading.replace(/^(?:产品|文章|新闻)[:：]\s*/, '')
    if (!name || name.length > 200) continue
    const specLines = lines.filter((l) => /^[^:：]{1,12}[:：]/.test(l)
      && !/^(产品名称|产品名|名称|标题|文章标题|类型|类别|介绍|描述|说明|摘要|图片|正文|内容)[:：]/.test(l))
    const description = field(['介绍', '描述', '说明', '产品介绍', '摘要'])
      || lines.slice(1).filter((l) => !specLines.includes(l)
        && !/^[^:：]{1,12}[:：]/.test(l)).join(' ').trim()
    items.push({
      type: isArticle ? 'article' : 'product',
      name: str(name, 200),
      description: str(description, 2000),
      body: isArticle ? (field(['正文', '内容']) || lines.slice(1).join('\n')) : '',
      specs: sanitizeSpecs(specLines.join('\n')),
      imageFileName: field(['图片', '图片文件', '文件名']),
      sourceFile,
    })
  }
  return items
}

export function clusterImportText(text: string, sourceFile = ''): ImportItem[] {
  const fromCsv = csvItems(text, sourceFile)
  if (fromCsv.length) return fromCsv
  return textBlockItems(text, sourceFile)
}

export type ImportImage = { id: string; fileName: string; kind: 'real' | 'virtual' }

/** Match images: explicit filename, then filename containing item name, then in order. */
export function matchImportImages(items: ImportItem[], images: ImportImage[]): ImportItem[] {
  const used = new Set<string>()
  const base = (name: string) => String(name || '').split(/[\\/]/).at(-1)!.toLowerCase()
  for (const item of items) {
    let image: ImportImage | undefined
    if (item.imageFileName) {
      image = images.find((img) => !used.has(img.id) && base(img.fileName) === base(item.imageFileName))
    }
    if (!image && item.name) {
      image = images.find((img) => !used.has(img.id) && base(img.fileName).includes(item.name.toLowerCase()))
    }
    if (image) {
      used.add(image.id)
      item.imageMediaId = image.id
      item.imageKind = image.kind
      item.imageFileName = image.fileName
    }
  }
  const rest = images.filter((img) => !used.has(img.id))
  for (const item of items) {
    if (item.imageMediaId || !rest.length) continue
    const image = rest.shift()!
    item.imageMediaId = image.id
    item.imageKind = image.kind
    item.imageFileName = image.fileName
  }
  return items
}

export function importItemsToOperations(items: unknown): Operation[] {
  const ops: Operation[] = []
  for (const raw of arr(items).slice(0, 60)) {
    const name = str(raw?.name, 200)
    if (!name) continue
    if (raw.type === 'article') {
      ops.push({
        type: 'cms.add', collection: 'articles', label: `新增文章「${name}」`,
        item: {
          title: name, summary: str(raw.description, 1000),
          body: typeof raw.body === 'string' && raw.body ? raw.body.slice(0, 50000) : str(raw.description, 2000),
          coverMediaId: str(raw.imageMediaId, 80),
        },
      })
    } else {
      ops.push({
        type: 'product.add', label: `新增产品「${name}」`,
        product: {
          name, description: str(raw.description, 2000), specs: sanitizeSpecs(raw.specs),
          imageMediaId: str(raw.imageMediaId, 80),
          imageKind: ['real', 'virtual'].includes(raw.imageKind) ? raw.imageKind : '',
          imageAlt: name,
        },
      })
    }
  }
  return sanitizeOperations(ops)
}

/** ASCII slug for Payload unique slug fields; Chinese names fall back to a stable id. */
export function slugify(name: string, fallbackSeed: string): string {
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (ascii.length >= 2) return ascii.slice(0, 80)
  let hash = 0
  const seed = `${name}-${fallbackSeed}`
  for (let i = 0; i < seed.length; i += 1) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0
  return `item-${Math.abs(hash).toString(36)}`
}
