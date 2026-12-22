export const SAMPLE_NOTICE =
  '此预览使用虚构样例数据（示例企业/示例产品），并非真实客户内容；虚拟图片均标注“虚拟产品仅供浏览”。';

function svgDataUri(startColor, endColor) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${startColor}"/><stop offset="100%" stop-color="${endColor}"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/><circle cx="990" cy="170" r="150" fill="#ffffff" fill-opacity=".14"/><circle cx="180" cy="680" r="210" fill="#ffffff" fill-opacity=".1"/><text x="600" y="365" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="62" font-weight="700">示例图片</text><text x="600" y="430" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="28">虚拟产品仅供浏览</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const PLACEHOLDER_IMAGE = svgDataUri('#4776a8', '#8e54a8');

export const sampleMedia = {
  id: 'sample-media-1',
  url: PLACEHOLDER_IMAGE,
  alt: '示例图片（虚构）',
  width: 1200,
  height: 800,
  filename: 'sample.jpg',
  mimeType: 'image/jpeg',
  virtual: true,
};

export const sampleMedia2 = {
  id: 'sample-media-2',
  url: svgDataUri('#d97758', '#e8b65b'),
  alt: '示例图片（虚构）',
  width: 1200,
  height: 800,
  filename: 'sample-2.jpg',
  mimeType: 'image/jpeg',
  virtual: true,
};

export const sampleMedia3 = {
  id: 'sample-media-3',
  url: svgDataUri('#397f77', '#66a6a1'),
  alt: '示例图片（虚构）',
  width: 1200,
  height: 800,
  filename: 'sample-3.jpg',
  mimeType: 'image/jpeg',
  virtual: true,
};

export const sampleMedias = [sampleMedia, sampleMedia2, sampleMedia3];

function textNode(text) {
  return {
    type: 'text',
    text: String(text),
    format: 0,
    detail: 0,
    mode: 'normal',
    style: '',
    version: 1,
  };
}

function paragraphNode(text) {
  return {
    type: 'paragraph',
    format: '',
    indent: 0,
    version: 1,
    direction: 'ltr',
    children: [textNode(text)],
  };
}

export function lexical(heading, paragraphs = []) {
  const children = [];

  if (heading !== undefined && heading !== null && String(heading).length > 0) {
    children.push({
      type: 'heading',
      tag: 'h2',
      format: '',
      indent: 0,
      version: 1,
      direction: 'ltr',
      children: [textNode(heading)],
    });
  }

  const paragraphList = Array.isArray(paragraphs) ? paragraphs : [paragraphs];
  for (const paragraph of paragraphList) {
    if (paragraph !== undefined && paragraph !== null && String(paragraph).length > 0) {
      children.push(paragraphNode(paragraph));
    }
  }

  return {
    root: {
      type: 'root',
      format: '',
      indent: 0,
      version: 1,
      direction: 'ltr',
      children,
    },
  };
}

export const lexicalRichText = lexical;

const previewCopy = '虚构预览内容，仅用于组件展示。';
const virtualLabel = '虚拟产品仅供浏览';

function makeLink(label, href) {
  return {
    label,
    href,
    url: href,
    type: 'custom',
    appearance: 'default',
    newTab: false,
    reference: null,
  };
}

function navItem(label, href) {
  return {
    link: makeLink(label, href),
    label,
    href,
    url: href,
  };
}

const sharedNavItems = [
  navItem('产品中心', '/products'),
  navItem('示例故事', '/stories'),
  navItem('联系示例企业', '/contact'),
];

const primaryLink = makeLink('浏览示例产品', '/products');
const secondaryLink = makeLink('了解虚构示例', '/about');

function contentItem(title, description, extra = {}) {
  return {
    title,
    heading: title,
    question: title,
    answer: description,
    description,
    text: description,
    content: description,
    name: title,
    label: title,
    value: title,
    href: '#',
    ...extra,
  };
}

const faqItems = [
  contentItem(
    '示例产品如何开始使用？',
    '这是虚构预览说明；可先浏览示例产品，再按示例流程了解功能。',
  ),
  contentItem(
    '示例内容会代表真实客户吗？',
    '不会。这里的内容、企业和产品均为虚构样例，不代表真实客户。',
  ),
  contentItem(
    '图片可以用于正式发布吗？',
    '不可以。这些图片是虚拟占位图，仅供预览浏览。',
  ),
];

const featureItems = [
  contentItem('示例功能一', '展示虚构产品的基础信息与示例说明。'),
  contentItem('示例功能二', '使用虚构样例内容演示清晰、易读的版式。'),
  contentItem('示例功能三', '提供虚拟图片与示例数据，方便预览组件。'),
];

const logoItems = [
  {
    name: '示例品牌 A',
    title: '示例品牌 A',
    image: sampleMedia,
    src: PLACEHOLDER_IMAGE,
    alt: '示例品牌 A（虚构）',
    href: '#',
  },
  {
    name: '示例品牌 B',
    title: '示例品牌 B',
    image: sampleMedia2,
    src: sampleMedia2.url,
    alt: '示例品牌 B（虚构）',
    href: '#',
  },
  {
    name: '示例品牌 C',
    title: '示例品牌 C',
    image: sampleMedia3,
    src: sampleMedia3.url,
    alt: '示例品牌 C（虚构）',
    href: '#',
  },
  {
    name: '示例品牌 D',
    title: '示例品牌 D',
    image: sampleMedia,
    src: PLACEHOLDER_IMAGE,
    alt: '示例品牌 D（虚构）',
    href: '#',
  },
];

const metrics = [
  contentItem('示例客户数', '虚构演示指标，不代表实际业务数据。', {
    value: '120+',
    label: '示例客户数',
    suffix: '+',
  }),
  contentItem('示例体验评分', '虚构演示指标，不代表真实客户评价。', {
    value: '4.9',
    label: '示例体验评分',
  }),
  contentItem('示例项目数', '虚构演示指标，仅用于展示组件样式。', {
    value: '36',
    label: '示例项目数',
  }),
];

const testimonials = [
  contentItem(
    '示例客户分享的虚构体验：内容清楚，预览也很方便。',
    '示例客户分享的虚构体验：内容清楚，预览也很方便。',
    {
      quote: '示例客户分享的虚构体验：内容清楚，预览也很方便。',
      attribution: '示例客户甲',
      author: '示例客户甲',
      name: '示例客户甲',
      role: '示例体验者（虚构）',
      company: '示例企业',
      rating: 5,
    },
  ),
  contentItem(
    '示例客户认为虚构的示例版式易于浏览。',
    '示例客户认为虚构的示例版式易于浏览。',
    {
      quote: '示例客户认为虚构的示例版式易于浏览。',
      attribution: '示例客户乙',
      author: '示例客户乙',
      name: '示例客户乙',
      role: '示例体验者（虚构）',
      company: '示例企业',
      rating: 5,
    },
  ),
  contentItem(
    '示例客户的虚构反馈：图片标识一目了然。',
    '示例客户的虚构反馈：图片标识一目了然。',
    {
      quote: '示例客户的虚构反馈：图片标识一目了然。',
      attribution: '示例客户丙',
      author: '示例客户丙',
      name: '示例客户丙',
      role: '示例体验者（虚构）',
      company: '示例企业',
      rating: 5,
    },
  ),
];

const virtualImage = (media = sampleMedia) => ({
  src: media.url,
  alt: '示例图片（虚构）',
  kind: 'virtual',
});

const sampleDocs = [
  {
    id: 'sample-doc-1',
    slug: 'sample-article-one',
    title: '示例文章一',
    name: '示例产品一',
    priceInUSD: 199,
    price: 199,
    currency: 'USD',
    _status: 'published',
    categories: [{ id: 'sample-category-1', title: '示例分类' }],
    meta: {
      title: '示例文章一｜示例企业',
      description: '示例说明（虚构）',
      image: sampleMedia,
    },
    heroImage: sampleMedia,
    image: sampleMedia,
    gallery: [{ image: sampleMedia }],
    description: lexical('示例产品一', ['示例价 ¥199 起。虚构产品资料，仅用于预览展示。']),
    content: lexical('示例文章一', ['这是一篇虚构示例文章，不代表真实客户内容。']),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    authors: [{ name: '示例作者' }],
    populatedAuthors: [{ name: '示例作者' }],
    excerpt: '示例摘要（虚构）',
  },
  {
    id: 'sample-doc-2',
    slug: 'sample-article-two',
    title: '示例文章二',
    name: '示例产品二',
    priceInUSD: 299,
    price: 299,
    currency: 'USD',
    _status: 'published',
    categories: [{ id: 'sample-category-1', title: '示例分类' }],
    meta: {
      title: '示例文章二｜示例企业',
      description: '示例说明（虚构）',
      image: sampleMedia2,
    },
    heroImage: sampleMedia2,
    image: sampleMedia2,
    gallery: [{ image: sampleMedia2 }],
    description: lexical('示例产品二', ['示例价 ¥299 起。虚构产品资料，仅用于预览展示。']),
    content: lexical('示例文章二', ['这是一篇虚构示例文章，不代表真实客户内容。']),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    authors: [{ name: '示例作者' }],
    populatedAuthors: [{ name: '示例作者' }],
    excerpt: '示例摘要（虚构）',
  },
  {
    id: 'sample-doc-3',
    slug: 'sample-article-three',
    title: '示例文章三',
    name: '示例产品三',
    priceInUSD: 399,
    price: 399,
    currency: 'USD',
    _status: 'published',
    categories: [{ id: 'sample-category-1', title: '示例分类' }],
    meta: {
      title: '示例文章三｜示例企业',
      description: '示例说明（虚构）',
      image: sampleMedia3,
    },
    heroImage: sampleMedia3,
    image: sampleMedia3,
    gallery: [{ image: sampleMedia3 }],
    description: lexical('示例产品三', ['示例价 ¥399 起。虚构产品资料，仅用于预览展示。']),
    content: lexical('示例文章三', ['这是一篇虚构示例文章，不代表真实客户内容。']),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    authors: [{ name: '示例作者' }],
    populatedAuthors: [{ name: '示例作者' }],
    excerpt: '示例摘要（虚构）',
  },
  {
    id: 'sample-doc-4',
    slug: 'sample-article-four',
    title: '示例文章四',
    name: '示例产品四',
    priceInUSD: 499,
    price: 499,
    currency: 'USD',
    _status: 'published',
    categories: [{ id: 'sample-category-1', title: '示例分类' }],
    meta: {
      title: '示例文章四｜示例企业',
      description: '示例说明（虚构）',
      image: sampleMedia,
    },
    heroImage: sampleMedia,
    image: sampleMedia,
    gallery: [{ image: sampleMedia }],
    description: lexical('示例产品四', ['示例价 ¥499 起。虚构产品资料，仅用于预览展示。']),
    content: lexical('示例文章四', ['这是一篇虚构示例文章，不代表真实客户内容。']),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    authors: [{ name: '示例作者' }],
    populatedAuthors: [{ name: '示例作者' }],
    excerpt: '示例摘要（虚构）',
  },
];

export { sampleDocs };

export const sampleGlobal = {
  siteName: '示例企业',
  navItems: sharedNavItems,
  footerNote: '示例企业网站内容均为虚构预览资料。',
  copyrightText: '© 示例企业（虚构）',
};

const faqFixture = {
  eyebrow: '虚构预览 · 常见问题',
  title: '示例常见问题',
  heading: '示例常见问题',
  description: '以下内容为示例说明（虚构）。',
  items: faqItems,
};

const logoCloudFixture = {
  eyebrow: '虚构预览',
  heading: '示例品牌展示',
  title: '示例品牌展示',
  description: '以下品牌名称及图片均为虚构示例。',
  logos: logoItems,
};

const statsFixture = {
  eyebrow: '示例数据',
  heading: '虚构示例数据',
  title: '虚构示例数据',
  description: '所有指标均为虚构演示数据，不代表真实业务情况。',
  metrics,
  items: metrics,
};

const testimonialsFixture = {
  eyebrow: '示例客户（虚构）',
  heading: '示例客户的虚构反馈',
  title: '示例客户的虚构反馈',
  description: '以下评价均为虚构示例，并非真实客户内容。',
  testimonials,
  items: testimonials,
};

const heroFixture = {
  eyebrow: '示例企业 · 虚构预览',
  heading: '为示例企业展示虚构产品',
  title: '为示例企业展示虚构产品',
  description: '这里是示例说明（虚构），搭配虚拟图片，仅供预览浏览。',
  primaryLink,
  secondaryLink,
  link: primaryLink,
  image: sampleMedia,
  media: sampleMedia,
  virtualLabel,
};

const ctaFixture = {
  eyebrow: '虚构预览',
  heading: '一起浏览示例产品',
  title: '一起浏览示例产品',
  description: '示例企业与示例产品均为虚构内容，仅供组件预览。',
  primaryLink,
  secondaryLink,
  link: primaryLink,
  footnote: '示例信息（虚构），不代表真实客户内容。',
  image: sampleMedia,
  richText: lexical('一起浏览示例产品', ['示例企业与示例产品均为虚构内容。']),
  links: [{ link: primaryLink }],
};

const footerFixture = {
  heading: '示例企业',
  brandName: '示例企业',
  navItems: sharedNavItems,
  socials: [
    { name: '示例社交账号一', label: '示例社交账号一', href: '#' },
    { name: '示例社交账号二', label: '示例社交账号二', href: '#' },
  ],
  copyrightText: '© 示例企业（虚构）',
  items: sharedNavItems,
};

const productCollectionFixture = {
  heading: '示例产品精选',
  title: '示例产品精选',
  description: '示例产品一、二、三均为虚构产品；示例价 ¥199 起。',
  products: sampleDocs.slice(0, 3),
  tiles: sampleDocs.slice(0, 3),
  virtualLabel,
};

const featureGridFixture = {
  heading: '示例功能展示',
  title: '示例功能展示',
  description: '以下功能说明为虚构示例。',
  items: featureItems,
  features: featureItems,
};

const featureListFixture = {
  heading: '示例功能清单',
  title: '示例功能清单',
  description: '以下功能说明为虚构示例。',
  items: featureItems,
  footnote: '示例信息（虚构），仅用于预览。',
  image: sampleMedia,
  imagePosition: 'right',
};

const heroPayload = (type, includeMedia = true) => {
  const richText = lexical('示例企业的虚构预览', [
    '示例产品内容仅用于组件展示，不代表真实客户资料。',
  ]);
  const links = [{ link: primaryLink }, { link: secondaryLink }];
  const payloadHero = {
    type,
    richText,
    links,
    ...(includeMedia ? { media: sampleMedia } : {}),
  };

  return {
    ...payloadHero,
    hero: payloadHero,
    heading: '示例企业的虚构预览',
    description: '示例产品内容仅用于组件展示，不代表真实客户资料。',
    primaryLink,
    secondaryLink,
    image: includeMedia ? sampleMedia : undefined,
    virtualLabel,
  };
}

const payloadHeroHigh = heroPayload('highImpact', true);
const payloadHeroLow = heroPayload('lowImpact', false);
const payloadHeroMedium = heroPayload('mediumImpact', true);

const galleryImages = [
  virtualImage(sampleMedia),
  virtualImage(sampleMedia2),
  virtualImage(sampleMedia3),
  virtualImage(sampleMedia2),
  virtualImage(sampleMedia),
];

const retailTiles = [
  {
    name: '示例产品一',
    note: '示例分类（虚构）',
    href: '/products/sample-one',
    image: virtualImage(sampleMedia),
  },
  {
    name: '示例产品二',
    note: '示例分类（虚构）',
    href: '/products/sample-two',
    image: virtualImage(sampleMedia2),
  },
  {
    name: '示例产品三',
    note: '示例分类（虚构）',
    href: '/products/sample-three',
    image: virtualImage(sampleMedia3),
  },
];

const pricingItems = [
  contentItem('示例基础方案', '虚构方案说明，仅用于界面预览。', {
    name: '示例基础方案',
    price: '示例价 ¥199/月',
    features: ['示例功能一', '虚构预览内容', '示例支持说明'],
  }),
  contentItem('示例进阶方案', '虚构方案说明，仅用于界面预览。', {
    name: '示例进阶方案',
    price: '示例价 ¥299/月',
    features: ['示例功能一', '示例功能二', '虚构预览内容'],
  }),
  contentItem('示例团队方案', '虚构方案说明，仅用于界面预览。', {
    name: '示例团队方案',
    price: '示例价 ¥399/月',
    features: ['示例功能一', '示例功能二', '示例团队支持（虚构）'],
  }),
];

const quoteItems = [
  {
    quote: '这是一条虚构示例引语，仅用于展示排版。',
    attribution: '示例客户甲',
    role: '示例体验者（虚构）',
  },
  {
    quote: '示例产品的虚构说明清晰易读。',
    attribution: '示例客户乙',
    role: '示例体验者（虚构）',
  },
  {
    quote: '虚拟图片标识明确，方便浏览示例。',
    attribution: '示例客户丙',
    role: '示例体验者（虚构）',
  },
];

const exhibitionItems = [
  {
    title: '示例展览一',
    venue: '示例展厅（虚构）',
    dateLabel: '示例日期（虚构）',
    status: 'ongoing',
    href: '#',
    image: virtualImage(sampleMedia),
  },
  {
    title: '示例展览二',
    venue: '示例展厅（虚构）',
    dateLabel: '示例日期（虚构）',
    status: 'upcoming',
    href: '#',
    image: virtualImage(sampleMedia2),
  },
  {
    title: '示例展览三',
    venue: '示例展厅（虚构）',
    dateLabel: '示例日期（虚构）',
    status: 'closed',
    href: '#',
    image: virtualImage(sampleMedia3),
  },
];

const storeItems = [
  {
    name: '示例门店一',
    address: '示例地址一（虚构）',
    hours: '示例营业时间（虚构）',
    phone: '010-0000-0001',
  },
  {
    name: '示例门店二',
    address: '示例地址二（虚构）',
    hours: '示例营业时间（虚构）',
    phone: '010-0000-0002',
  },
];

const codeSample = `// 示例代码（虚构）\nconst product = "示例产品一";\nconsole.log("虚拟预览：", product);`;

const fixtures = {
  'ducksss--faq-grid': faqFixture,
  'ducksss--logo-cloud-grid': logoCloudFixture,
  'ducksss--stats-grid': statsFixture,
  'ducksss--testimonials-grid': testimonialsFixture,

  'hyperui--code-hero': {
    ...heroFixture,
    installCommand: 'npm install example-package',
    codeLabel: '示例代码（虚构）',
    codeSample,
  },
  'hyperui--cta': ctaFixture,
  'hyperui--faq': faqFixture,
  'hyperui--footer': footerFixture,
  'hyperui--hero': heroFixture,
  'hyperui--product-collection': productCollectionFixture,

  'kokonut--ai-prompt': {
    heading: '示例 AI 提示（虚构）',
    title: '示例 AI 提示（虚构）',
    description: '虚构提示内容，仅用于预览。',
    items: [
      contentItem('示例提示一', '请用虚构示例介绍示例产品一。'),
      contentItem('示例提示二', '请展示虚构的示例企业介绍。'),
      contentItem('示例提示三', '请说明虚拟图片仅供浏览。'),
    ],
  },
  // Kokonut bento cells carry render() functions in its internal defaults;
  // passing plain items would break it, so only override the heading.
  'kokonut--bento-grid': { heading: '示例能力矩阵（虚构）', title: '示例能力矩阵（虚构）' },

  'landwind--feature-list': featureListFixture,
  'landwind--hero': heroFixture,

  'launchui--faq': faqFixture,
  'launchui--hero': {
    ...heroFixture,
    items: featureItems,
  },
  'launchui--pricing': {
    heading: '示例定价方案',
    title: '示例定价方案',
    description: '以下价格和方案均为虚构示例。',
    items: pricingItems,
  },

  'magicui--avatar-circles': {
    heading: '示例体验者（虚构）',
    title: '示例体验者（虚构）',
    avatars: Array.from({ length: 5 }, (_, index) => ({
      imageUrl: PLACEHOLDER_IMAGE,
      profileUrl: '#',
      alt: `示例头像${index + 1}（虚构）`,
    })),
    numPeople: 99,
  },
  'magicui--bento-grid': {
    ...featureGridFixture,
    features: featureItems,
  },
  'magicui--marquee': {
    heading: '示例品牌滚动展示',
    title: '示例品牌滚动展示',
    items: ['示例品牌 A', '示例品牌 B', '示例品牌 C', '示例品牌 D'],
    pauseOnHover: true,
    reverse: false,
  },
  'magicui--meteors-hero': {
    ...heroFixture,
    link: primaryLink,
    meteorCount: 12,
  },

  'payload-ecommerce--carousel': {
    heading: '示例产品轮播',
    description: '示例产品均为虚构内容；示例价 ¥199 起。',
    populateBy: 'collection',
    relationTo: 'products',
    categories: [{ id: 'sample-category-1', title: '示例分类' }],
    limit: 3,
    selectedDocs: sampleDocs.slice(0, 3),
    products: sampleDocs.slice(0, 3),
    virtualLabel,
  },
  'payload-ecommerce--three-item-grid': {
    heading: '示例产品精选',
    description: '示例产品一、二、三及其价格均为虚构样例。',
    products: sampleDocs.slice(0, 3),
    virtualLabel,
  },

  'payload-website--archive-block': {
    heading: '示例文章归档',
    introContent: lexical('示例文章归档', ['以下文章内容均为虚构示例。']),
    populateBy: 'collection',
    relationTo: 'posts',
    categories: [{ id: 'sample-category-1', title: '示例分类' }],
    limit: 3,
    selectedDocs: sampleDocs.slice(0, 3),
    docs: sampleDocs.slice(0, 3),
  },
  'payload-website--banner': {
    style: 'info',
    content: lexical('示例通知（虚构）', ['此预览使用虚构样例数据，仅供浏览。']),
  },
  'payload-website--call-to-action': {
    richText: lexical('浏览示例产品', ['示例企业与示例产品均为虚构内容。']),
    links: [{ link: primaryLink }, { link: secondaryLink }],
    heading: '浏览示例产品',
    description: '示例企业与示例产品均为虚构内容。',
  },
  'payload-website--code': {
    language: 'javascript',
    code: codeSample,
    label: '示例代码（虚构）',
  },
  'payload-website--content': {
    heading: '示例内容区块',
    columns: [
      {
        size: 'half',
        richText: lexical('示例内容一', ['此处为虚构的示例说明。']),
        enableLink: true,
        link: primaryLink,
      },
      {
        size: 'half',
        richText: lexical('示例内容二', ['示例产品资料仅供预览浏览。']),
        enableLink: true,
        link: secondaryLink,
      },
    ],
  },
  'payload-website--footer': {
    ...footerFixture,
    navItems: sharedNavItems,
  },
  'payload-website--form': {
    enableIntro: true,
    introContent: lexical('示例询盘（虚构）', ['此表单仅供预览，不会提交真实客户信息。']),
    form: {
      id: 'sample-form-1',
      title: '示例询盘表单',
      fields: [
        {
          blockType: 'text',
          name: 'name',
          label: '姓名',
          required: true,
          width: 100,
        },
        {
          blockType: 'email',
          name: 'email',
          label: '邮箱',
          required: true,
          width: 100,
        },
        {
          blockType: 'textarea',
          name: 'message',
          label: '留言',
          width: 100,
        },
      ],
      submitButtonLabel: '提交询盘',
      confirmationType: 'message',
      confirmationMessage: lexical('示例提交成功', ['这是虚构的预览确认信息。']),
    },
  },
  'payload-website--header': {
    siteName: '示例企业',
    navItems: sharedNavItems,
  },
  'payload-website--hero-high-impact': payloadHeroHigh,
  'payload-website--hero-low-impact': payloadHeroLow,
  'payload-website--hero-medium-impact': payloadHeroMedium,
  'payload-website--media-block': {
    media: sampleMedia,
    image: sampleMedia,
    virtualLabel,
  },
  'payload-website--related-posts': {
    docs: sampleDocs,
    introContent: lexical('相关示例文章', ['以下文章均为虚构样例。']),
    className: 'sample-related-posts',
  },

  'siteatlas--gallery-collage-hero': {
    eyebrow: '虚构画廊预览',
    title: '示例画廊与虚拟作品',
    description: '这里展示的作品图片均为虚拟图片，仅供浏览。',
    primaryLabel: '浏览示例展览',
    primaryHref: '/exhibitions',
    secondaryLabel: '了解示例画廊',
    secondaryHref: '/about',
    virtualLabel,
    images: galleryImages,
  },
  'siteatlas--retail-promo-hero': {
    eyebrow: '示例企业 · 虚构促销',
    title: '发现示例产品一、二、三',
    description: '示例价 ¥199 起。所有产品和价格均为虚构样例。',
    primaryLabel: '浏览示例产品',
    primaryHref: '/products',
    secondaryLabel: '了解示例说明',
    secondaryHref: '/about',
    badge: '示例促销（虚构）',
    image: virtualImage(sampleMedia),
    virtualLabel,
  },
  'siteatlas--retail-category-tiles': {
    heading: '示例产品分类',
    description: '分类和产品均为虚构示例。',
    tiles: retailTiles,
    virtualLabel,
  },
  'siteatlas--retail-store-info': {
    heading: '示例门店信息（虚构）',
    stores: storeItems,
    note: '以下门店地址、时间和电话均为虚构示例，不代表真实门店。',
  },
  'siteatlas--gallery-exhibition-list': {
    heading: '示例展览列表',
    description: '以下展览信息及图片均为虚构示例。',
    exhibitions: exhibitionItems,
    virtualLabel,
  },
  'siteatlas--gallery-quote-wall': {
    heading: '示例客户的虚构留言',
    description: '以下引语与署名均为虚构，不代表真实客户内容。',
    quotes: quoteItems,
  },

  'tailark--cta': {
    ...ctaFixture,
    items: [
      contentItem('浏览示例产品', '示例产品内容为虚构样例。'),
      contentItem('了解示例企业', '示例企业内容为虚构样例。'),
    ],
  },
  'tailark--faq': faqFixture,
  'tailark--features': featureGridFixture,
  'tailark--footer': {
    ...footerFixture,
    items: sharedNavItems,
  },

  'tailblocks--cta': {
    ...ctaFixture,
    link: primaryLink,
  },
  'tailblocks--feature-cards': {
    heading: '示例功能卡片',
    title: '示例功能卡片',
    description: '以下内容为虚构功能示例。',
    features: featureItems,
    items: featureItems,
  },
  'tailblocks--hero': heroFixture,
};

const kindFixtures = {
  faq: faqFixture,
  'logo-cloud': logoCloudFixture,
  stats: statsFixture,
  testimonials: testimonialsFixture,
  hero: heroFixture,
  cta: ctaFixture,
  footer: footerFixture,
  'product-collection': productCollectionFixture,
  'product-carousel': fixtures['payload-ecommerce--carousel'],
  'product-grid': fixtures['payload-ecommerce--three-item-grid'],
  'ai-input': fixtures['kokonut--ai-prompt'],
  'feature-grid': featureGridFixture,
  feature: fixtures['tailblocks--feature-cards'],
  'feature-list': featureListFixture,
  pricing: fixtures['launchui--pricing'],
  'social-proof': fixtures['magicui--avatar-circles'],
  marquee: fixtures['magicui--marquee'],
  archive: fixtures['payload-website--archive-block'],
  banner: fixtures['payload-website--banner'],
  code: fixtures['payload-website--code'],
  content: fixtures['payload-website--content'],
  'site-chrome': fixtures['payload-website--header'],
  'contact-form': fixtures['payload-website--form'],
  media: fixtures['payload-website--media-block'],
  'related-posts': fixtures['payload-website--related-posts'],
  'store-info': fixtures['siteatlas--retail-store-info'],
};

const genericFixture = {
  eyebrow: '示例企业 · 虚构预览',
  heading: '示例内容（虚构）',
  title: '示例内容（虚构）',
  description: '所有内容均为虚构样例，仅供组件预览。',
  items: featureItems,
  features: featureItems,
  image: sampleMedia,
  media: sampleMedia,
  primaryLink,
  secondaryLink,
  virtualLabel,
};

export const FIXTURE_IDS = Object.keys(fixtures);

export function fixtureFor(entry) {
  const id = entry && typeof entry === 'object' ? entry.id : undefined;
  const kind = entry && typeof entry === 'object' ? entry.kind : undefined;

  if (typeof id === 'string' && fixtures[id]) {
    return { ...fixtures[id] };
  }

  if (typeof kind === 'string' && kindFixtures[kind]) {
    return { ...kindFixtures[kind] };
  }

  return { ...genericFixture };
}
