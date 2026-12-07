import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from './src/payload.config'

// Site-ops CI fixture (PRD-SITEATLAS §7.4 / O-12). Copied into the
// verified CI template like the other sitepilot-*.ts scripts; never
// exposed as an agent tool. Seeds the site the e2e drives: one
// backend owner account, one published home page, one published
// product (from the operations layer's own products collection).

assert.equal(process.env.CI, '1')
assert.equal(process.env.DATABASE_URL, 'mongodb://127.0.0.1:27017/payload-website')
assert.ok(process.env.SITEPILOT_CI_PASSWORD)

function textNode(text: string, type = 'paragraph', headingLevel = 1) {
  const node: Record<string, unknown> = {
    type,
    children: [{ type: 'text', text, detail: 0, format: 0, mode: 'normal', style: '', version: 1 }],
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
  }
  if (type === 'heading') node.tag = `h${headingLevel}`
  return node
}

function richText(children: unknown[]) {
  return { root: { type: 'root', children, direction: 'ltr', format: '', indent: 0, version: 1 } }
}

const payload = await getPayload({ config })
try {
  const users = await payload.find({ collection: 'users', limit: 1, overrideAccess: true })
  assert.equal(users.totalDocs, 0, 'CI database must be empty')
  const owner = await payload.create({
    collection: 'users',
    overrideAccess: true,
    data: { email: 'siteops-ci@example.invalid', password: process.env.SITEPILOT_CI_PASSWORD, name: 'CI site owner' },
  })

  const home = await payload.create({
    collection: 'pages',
    overrideAccess: true,
    context: { disableRevalidate: true },
    data: {
      title: '首页',
      slug: 'home',
      hero: {
        type: 'lowImpact',
        richText: richText([textNode('欢迎来到长屿水泵', 'heading', 1), textNode('工业水泵与阀门制造')]),
        links: [],
      },
      layout: [
        {
          blockType: 'content',
          columns: [{ size: 'full', richText: richText([textNode('长屿水泵成立于 1998 年，专注工业泵与阀门。')]) }],
        },
      ],
      _status: 'published',
    } as never,
  })
  const visibleHome = await payload.find({
    collection: 'pages',
    overrideAccess: false,
    draft: false,
    where: { slug: { equals: 'home' } },
  })
  assert.equal(visibleHome.totalDocs, 1, 'seeded home page must be publicly visible')

  const product = await payload.create({
    collection: 'products',
    overrideAccess: true,
    data: {
      slug: 'cy-p01',
      name: 'CY-P01 工业泵',
      summary: '用于工厂循环水系统',
      features: [{ feature: '不锈钢泵体' }],
      price: 1000,
      _status: 'published',
    } as never,
  })
  const visibleProduct = await payload.find({
    collection: 'products',
    overrideAccess: false,
    draft: false,
    where: { slug: { equals: 'cy-p01' } },
  })
  assert.equal(visibleProduct.totalDocs, 1, 'seeded product must be publicly visible')

  await fs.writeFile(
    './siteops-seed-receipt.json',
    `${JSON.stringify({ synthetic: true, ownerId: String(owner.id), homeId: String(home.id), productId: String(product.id) }, null, 2)}\n`,
    'utf8',
  )
  console.log('Seeded site-ops fixture: owner, published home page, published product cy-p01.')
} finally {
  await payload.destroy()
}
