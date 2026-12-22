import { COMPONENT_GALLERY } from './component-gallery';
import { STYLE_PRESETS } from './style-presets';
import type { StylePreset } from './style-presets';

type ComponentGalleryItem = (typeof COMPONENT_GALLERY.components)[number];

export const SAMPLE_DATA_LABEL: string = '真实渲染 · 示例数据';

export const SAMPLE_DATA_NOTICE: string =
  '这些预览图是组件源码配合虚构的示例企业数据真实渲染的，不是任何真实客户网站；你的网站只使用你提供的材料。';

export type GalleryIndustry = {
  id: string;
  label: string;
  galleryStyleIds: string[];
};

// 下面是按行业给出的推荐映射，不代表组件自身带有行业属性。
export const GALLERY_INDUSTRIES: GalleryIndustry[] = [
  {
    id: 'all',
    label: '全部行业',
    galleryStyleIds: [],
  },
  {
    id: 'manufacturing',
    label: '制造',
    galleryStyleIds: ['traditional', 'business-steady'],
  },
  {
    id: 'equipment',
    label: '设备',
    galleryStyleIds: ['traditional', 'business-steady'],
  },
  {
    id: 'trade',
    label: '贸易',
    galleryStyleIds: ['business-steady', 'traditional'],
  },
  {
    id: 'home-building',
    label: '家居建材',
    galleryStyleIds: ['gallery', 'minimal'],
  },
  {
    id: 'tech-service',
    label: '科技服务',
    galleryStyleIds: ['tech', 'minimal'],
  },
  {
    id: 'brand-exhibition',
    label: '品牌展览',
    galleryStyleIds: ['gallery', 'minimal', 'retail-lively'],
  },
];

export const PRESET_GALLERY_STYLE: Readonly<Record<string, string>> = {
  modern: 'business-steady',
  minimal: 'minimal',
  industrial: 'traditional',
  classic: 'traditional',
  retail: 'retail-lively',
  tech: 'tech',
  corporate: 'business-steady',
  clay: 'gallery',
  catalog: 'business-steady',
  nameplate: 'traditional',
  frost: 'tech',
  vista: 'minimal',
  gallery: 'gallery',
};

export const KIND_LABELS: Readonly<Record<string, string>> = {
  'ai-input': 'AI 输入',
  archive: '归档列表',
  banner: '横幅通知',
  code: '代码展示',
  'contact-form': '联系表单',
  content: '内容区块',
  cta: '行动号召',
  faq: '常见问题',
  feature: '功能介绍',
  'feature-grid': '功能网格',
  'feature-list': '功能列表',
  footer: '页脚',
  hero: '首屏',
  'logo-cloud': 'Logo 墙',
  marquee: '滚动展示',
  media: '媒体内容',
  pricing: '方案价格',
  'product-carousel': '产品轮播',
  'product-collection': '产品集合',
  'product-grid': '产品网格',
  'related-posts': '相关文章',
  'site-chrome': '网站框架',
  'social-proof': '社会证明',
  stats: '数据统计',
  'store-info': '门店信息',
  testimonials: '客户评价',
};

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

export function styleLabel(styleId: string): string {
  return (
    COMPONENT_GALLERY.styles.find((style) => style.id === styleId)?.label ??
    styleId
  );
}

export function presetsForIndustry(industryId: string): StylePreset[] {
  if (!industryId || industryId === 'all') {
    return STYLE_PRESETS;
  }

  const industry = GALLERY_INDUSTRIES.find(
    (item) => item.id === industryId,
  );

  if (!industry) {
    return [];
  }

  return STYLE_PRESETS.filter((preset) =>
    preset.industries.includes(industry.label),
  );
}

export type GalleryFilter = {
  industryId?: string;
  styleId?: string;
  kind?: string;
};

export function filterGalleryComponents(
  filter: GalleryFilter,
): ComponentGalleryItem[] {
  const shouldFilterIndustry = Boolean(
    filter.industryId && filter.industryId !== 'all',
  );
  const matchedIndustry = shouldFilterIndustry
    ? GALLERY_INDUSTRIES.find(
        (industry) => industry.id === filter.industryId,
      )
    : undefined;
  const industryStyleIds = matchedIndustry?.galleryStyleIds ?? [];

  return COMPONENT_GALLERY.components.filter((component) => {
    if (
      shouldFilterIndustry &&
      !component.styles.some((componentStyleId) =>
        industryStyleIds.includes(componentStyleId),
      )
    ) {
      return false;
    }

    if (
      filter.styleId &&
      filter.styleId !== 'all' &&
      !component.styles.includes(filter.styleId)
    ) {
      return false;
    }

    if (
      filter.kind &&
      filter.kind !== 'all' &&
      component.kind !== filter.kind
    ) {
      return false;
    }

    return true;
  });
}

export function galleryKindsFor(
  filter: GalleryFilter,
): { kind: string; label: string; count: number }[] {
  const components = filterGalleryComponents({
    industryId: filter.industryId,
    styleId: filter.styleId,
  });
  const counts = new Map<string, number>();

  for (const component of components) {
    counts.set(component.kind, (counts.get(component.kind) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([kind, count]) => ({
      kind,
      label: kindLabel(kind),
      count,
    }))
    .filter((item) => item.count > 0)
    .sort((a, b) => {
      if (a.count !== b.count) {
        return b.count - a.count;
      }

      const labelOrder = a.label.localeCompare(b.label, 'zh-CN');
      return labelOrder || a.kind.localeCompare(b.kind);
    });
}
