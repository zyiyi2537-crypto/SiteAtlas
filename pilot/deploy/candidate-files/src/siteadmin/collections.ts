import type { CollectionConfig, Field } from 'payload'

/**
 * Reference CMS collections for SiteAtlas customer sites (Payload
 * second-development path). First used by Lanfeng; the same shapes are
 * meant to be reused by the shared multi-tenant Payload service later.
 *
 * Multi-tenancy note: every collection carries a `site` slug field
 * (default 'lanfeng' for this single-site deployment). In the shared
 * service the same field becomes the tenant key: scope access control
 * and queries by it, and turn the slug `unique` indexes below into
 * compound (site, slug) indexes.
 *
 * Slugs are `site-*` prefixed so they never collide with the Payload
 * website template's own collections (pages/posts/categories/media/...).
 */

export const ADMIN_GROUPS = {
  content: '内容管理',
  inquiries: '客户咨询',
  ai: 'AI助手',
  audit: '日志审计',
  system: '系统设置',
  users: '用户管理',
} as const

export const DEFAULT_SITE_SLUG = 'lanfeng'

const authenticated = ({ req }: { req: any }) => Boolean(req.user)

/** Published articles are public; drafts are only visible when logged in. */
const publishedOrAuthenticated = ({ req }: { req: any }) =>
  req.user ? true : { _status: { equals: 'published' } }

const siteField: Field = {
  name: 'site',
  label: '所属站点',
  type: 'text',
  required: true,
  defaultValue: DEFAULT_SITE_SLUG,
  index: true,
  admin: {
    position: 'sidebar',
    description: '站点标识（多租户共用后台时按此字段隔离数据），单站部署保持默认即可。',
  },
}

const sortField: Field = {
  name: 'sort',
  label: '排序（数字越小越靠前）',
  type: 'number',
  defaultValue: 0,
  admin: { position: 'sidebar' },
}

const visibleField: Field = {
  name: 'visible',
  label: '前台显示',
  type: 'checkbox',
  defaultValue: true,
  admin: { position: 'sidebar' },
}

const writeAccess = {
  create: authenticated,
  update: authenticated,
  delete: authenticated,
}

export const SiteColumns: CollectionConfig = {
  slug: 'site-columns',
  labels: { singular: '栏目', plural: '栏目管理' },
  access: { read: () => true, ...writeAccess },
  admin: {
    group: ADMIN_GROUPS.content,
    useAsTitle: 'name',
    defaultColumns: ['name', 'slug', 'parent', 'sort', 'visible', 'updatedAt'],
    description: '文章所属的栏目分类，可设置上级栏目形成层级。',
  },
  defaultSort: 'sort',
  fields: [
    { name: 'name', label: '栏目名称', type: 'text', required: true },
    { name: 'slug', label: '栏目标识（英文，用于网址）', type: 'text', required: true, unique: true, index: true },
    { name: 'description', label: '栏目描述', type: 'textarea' },
    { name: 'parent', label: '上级栏目', type: 'relationship', relationTo: 'site-columns' },
    sortField,
    visibleField,
    siteField,
  ],
  timestamps: true,
}

export const SiteTags: CollectionConfig = {
  slug: 'site-tags',
  labels: { singular: '标签', plural: '标签管理' },
  access: { read: () => true, ...writeAccess },
  admin: {
    group: ADMIN_GROUPS.content,
    useAsTitle: 'name',
    defaultColumns: ['name', 'slug', 'updatedAt'],
    description: '给文章打的标签，便于前台按标签聚合。',
  },
  fields: [
    { name: 'name', label: '标签名称', type: 'text', required: true },
    { name: 'slug', label: '标签标识（英文，用于网址）', type: 'text', required: true, unique: true, index: true },
    { name: 'description', label: '标签描述', type: 'textarea' },
    siteField,
  ],
  timestamps: true,
}

export const SiteArticles: CollectionConfig = {
  slug: 'site-articles',
  labels: { singular: '文章', plural: '文章管理' },
  access: { read: publishedOrAuthenticated, ...writeAccess },
  admin: {
    group: ADMIN_GROUPS.content,
    useAsTitle: 'title',
    defaultColumns: ['title', 'column', '_status', 'publishedAt', 'updatedAt'],
    description: '先保存为草稿，确认无误再发布；前台只读取已发布文章。',
  },
  defaultSort: '-publishedAt',
  fields: [
    { name: 'title', label: '文章标题', type: 'text', required: true },
    { name: 'slug', label: '文章标识（英文，用于网址）', type: 'text', unique: true, index: true },
    { name: 'column', label: '所属栏目', type: 'relationship', relationTo: 'site-columns' },
    { name: 'tags', label: '标签', type: 'relationship', relationTo: 'site-tags', hasMany: true },
    { name: 'cover', label: '封面图片（从媒体库选择或上传）', type: 'upload', relationTo: 'media' },
    { name: 'summary', label: '摘要', type: 'textarea' },
    {
      name: 'body',
      label: '正文',
      type: 'textarea',
      admin: { rows: 16, description: '纯文本正文，段落之间空一行。' },
    },
    {
      name: 'publishedAt',
      label: '发布时间',
      type: 'date',
      admin: { position: 'sidebar', date: { pickerAppearance: 'dayAndTime' } },
    },
    {
      name: 'featured',
      label: '置顶推荐',
      type: 'checkbox',
      defaultValue: false,
      admin: { position: 'sidebar' },
    },
    sortField,
    siteField,
  ],
  // Draft/published status comes from Payload versions (_status field),
  // same mechanism as the site-content global.
  versions: { drafts: true },
  timestamps: true,
}

export const SiteLinks: CollectionConfig = {
  slug: 'site-links',
  labels: { singular: '友情链接', plural: '友情链接' },
  access: { read: () => true, ...writeAccess },
  admin: {
    group: ADMIN_GROUPS.content,
    useAsTitle: 'name',
    defaultColumns: ['name', 'url', 'sort', 'visible', 'updatedAt'],
    description: '页脚等位置展示的友情链接。',
  },
  defaultSort: 'sort',
  fields: [
    { name: 'name', label: '网站名称', type: 'text', required: true },
    { name: 'url', label: '链接地址', type: 'text', required: true },
    { name: 'logo', label: 'Logo（从媒体库选择或上传）', type: 'upload', relationTo: 'media' },
    { name: 'description', label: '描述', type: 'textarea' },
    sortField,
    visibleField,
    siteField,
  ],
  timestamps: true,
}

export const SiteBanners: CollectionConfig = {
  slug: 'site-banners',
  labels: { singular: '广告 / Banner', plural: '广告 / Banner' },
  access: { read: () => true, ...writeAccess },
  admin: {
    group: ADMIN_GROUPS.content,
    useAsTitle: 'title',
    defaultColumns: ['title', 'position', 'sort', 'visible', 'updatedAt'],
    description: '首页轮播等位置的广告横幅；关闭“前台显示”即下线。',
  },
  defaultSort: 'sort',
  fields: [
    { name: 'title', label: '标题', type: 'text', required: true },
    { name: 'subtitle', label: '副标题', type: 'text' },
    { name: 'image', label: '图片（从媒体库选择或上传）', type: 'upload', relationTo: 'media' },
    { name: 'linkUrl', label: '跳转链接（点击后打开，没有可留空）', type: 'text' },
    {
      name: 'position',
      label: '投放位置',
      type: 'select',
      required: true,
      defaultValue: 'home-hero',
      options: [
        { label: '首页轮播', value: 'home-hero' },
        { label: '首页中部', value: 'home-middle' },
        { label: '内页顶部', value: 'inner-top' },
      ],
      admin: { position: 'sidebar' },
    },
    sortField,
    visibleField,
    siteField,
  ],
  timestamps: true,
}

export const cmsCollections: CollectionConfig[] = [
  SiteArticles,
  SiteColumns,
  SiteTags,
  SiteLinks,
  SiteBanners,
]
