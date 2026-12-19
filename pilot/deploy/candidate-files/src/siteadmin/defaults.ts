export type SiteProduct = {
  name: string
  slug: string
  description: string
  specs: { label: string; value: string }[]
  imageKind: 'virtual' | 'real'
  imageUrl: string
  imageAlt: string
  image?: unknown
}

export type SiteContent = {
  companyName: string
  brandName: string
  heroTitle: string
  heroIntro: string
  aboutTitle: string
  aboutIntro: string
  contactTitle: string
  contactIntro: string
  contactEmail: string
  contactPhone: string
  contactAddress: string
  stylePreset: string
  products: SiteProduct[]
}

export const defaultSiteContent: SiteContent = {
  companyName: '宁波岚峰户外用品有限公司',
  brandName: 'LANFENG OUTDOORS',
  heroTitle: '面向出口采购商的户外露营装备',
  heroIntro: '宁波岚峰户外用品有限公司面向北美和欧洲市场的进口商及连锁零售采购商，展示三大户外露营装备产品系列。',
  aboutTitle: '位于宁波的户外露营装备出口商',
  aboutIntro: '宁波岚峰户外用品有限公司展示供出口采购评估的折叠露营椅、铝制卷顶露营桌与露营灯。',
  contactTitle: '联系我们',
  contactIntro: '请使用询盘表单，咨询适用于您市场的 LANFENG OUTDOORS 露营装备。',
  contactEmail: '',
  contactPhone: '',
  contactAddress: '',
  stylePreset: 'modern',
  products: [
    {
      name: '折叠露营椅', slug: 'folding-camping-chairs',
      description: '为营地休憩而设的折叠座椅。',
      specs: [
        { label: '框架', value: '航空铝' },
        { label: '承重', value: '150 kg' },
        { label: '收纳', value: '收纳后体积小巧' },
      ],
      imageKind: 'virtual', imageUrl: '/virtual-chair.webp', imageAlt: '折叠露营椅（虚拟产品，仅供浏览）',
    },
    {
      name: '铝制卷顶露营桌', slug: 'aluminum-roll-top-tables',
      description: '营地用餐与备餐的桌面空间。',
      specs: [
        { label: '结构', value: '卷顶桌面' },
        { label: '表面', value: '阳极氧化铝' },
        { label: '组装', value: '免工具组装' },
      ],
      imageKind: 'virtual', imageUrl: '/virtual-table.webp', imageAlt: '铝制卷顶露营桌（虚拟产品，仅供浏览）',
    },
    {
      name: '露营灯', slug: 'camping-lanterns',
      description: '营地照明，三档亮度可调。',
      specs: [
        { label: '充电', value: 'Type-C 快充' },
        { label: '防护等级', value: 'IPX5' },
        { label: '亮度', value: '三档亮度' },
      ],
      imageKind: 'virtual', imageUrl: '/virtual-lantern.webp', imageAlt: '露营灯（虚拟产品，仅供浏览）',
    },
  ],
}


const unifyTerms = (value: string) => value
  .replaceAll('铝合金卷帘式露营桌', '铝制卷顶露营桌')
  .replaceAll('铝合金卷桌', '铝制卷顶露营桌')

const legacyTitle = (value: string, legacy: string, current: string) =>
  value === legacy ? current : value

const text = (value: unknown, fallback: string) =>
  typeof value === 'string' && value.trim() ? value.trim() : fallback

function mediaUrl(image: unknown): string {
  if (!image || typeof image !== 'object') return ''
  const record = image as Record<string, unknown>
  if (typeof record.url === 'string' && record.url) return record.url
  if (typeof record.filename === 'string' && record.filename) return `/media/${record.filename}`
  return ''
}

export function normalizeSiteContent(input: unknown): SiteContent {
  const src = input && typeof input === 'object' ? input as Record<string, any> : {}
  const products = Array.isArray(src.products) && src.products.length
    ? src.products.slice(0, 12).map((raw: any, index: number) => {
        const fallback = defaultSiteContent.products[index] || defaultSiteContent.products[0]
        const uploaded = mediaUrl(raw?.image)
        const imageId = typeof raw?.image === 'string' ? raw.image : raw?.image?.id
        const imageKind = raw?.imageKind === 'real' && (uploaded || raw?.imageUrl || imageId) ? 'real' : 'virtual'
        return {
          name: unifyTerms(text(raw?.name, fallback.name)),
          slug: text(raw?.slug, fallback.slug),
          description: unifyTerms(text(raw?.description, fallback.description)),
          specs: (Array.isArray(raw?.specs) && raw.specs.length
            && text(raw?.slug, fallback.slug) === 'aluminum-roll-top-tables'
            && !raw.specs.some((spec: any) => text(spec?.label, '') === '结构')
            ? [{ label: '结构', value: '卷顶桌面' }, ...raw.specs] : raw?.specs) && Array.isArray(raw?.specs) && raw.specs.length
            ? raw.specs.slice(0, 20).map((spec: any) => ({
                // A descriptive value under a dimension label reads as a
              // fake spec (Gemini review: 包装尺寸：收纳后体积小巧).
              label: text(spec?.label, '规格') === '包装尺寸' && !/[0-9]/.test(String(spec?.value ?? ''))
                ? '收纳' : text(spec?.label, '规格'),
                value: text(spec?.value, '待补充'),
              }))
            : fallback.specs,
          imageKind,
          imageUrl: uploaded || (typeof raw?.imageUrl === 'string' && raw.imageUrl ? raw.imageUrl : imageId ? '' : fallback.imageUrl),
          imageAlt: unifyTerms(text(raw?.imageAlt, fallback.imageAlt)),
          image: imageId || undefined,
        } satisfies SiteProduct
      })
    : defaultSiteContent.products
  return {
    companyName: text(src.companyName, defaultSiteContent.companyName),
    brandName: text(src.brandName, defaultSiteContent.brandName),
    heroTitle: text(src.heroTitle, defaultSiteContent.heroTitle),
    heroIntro: unifyTerms(text(src.heroIntro, defaultSiteContent.heroIntro)),
    aboutTitle: legacyTitle(text(src.aboutTitle, defaultSiteContent.aboutTitle), '一家位于宁波的户外露营用品制造商', defaultSiteContent.aboutTitle),
    aboutIntro: unifyTerms(text(src.aboutIntro, defaultSiteContent.aboutIntro)),
    contactTitle: legacyTitle(text(src.contactTitle, defaultSiteContent.contactTitle), '联系', defaultSiteContent.contactTitle),
    contactIntro: text(src.contactIntro, defaultSiteContent.contactIntro).replaceAll('询价表单', '询盘表单'),
    contactEmail: typeof src.contactEmail === 'string' ? src.contactEmail.trim() : '',
    contactPhone: typeof src.contactPhone === 'string' ? src.contactPhone.trim() : '',
    contactAddress: typeof src.contactAddress === 'string' ? src.contactAddress.trim() : '',
    stylePreset: ['modern', 'minimal', 'industrial', 'classic', 'retail', 'tech'].includes(src.stylePreset)
      ? src.stylePreset : 'modern',
    products,
  }
}
