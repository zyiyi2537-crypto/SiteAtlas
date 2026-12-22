/**
 * 从旧版 site-admin.js 移植站点管理数据模型、导航与公共工具。
 * 后端 API 契约不变，保留草稿 → 生成 → 确认 → 发布的门禁纪律。
 * 3C2 视图已全量迁移至 Next.js App Router，管理壳渲染迁移后的视图组件。
 */

type Fields = Record<string, unknown>;

export type SiteAdminView =
  | 'dashboard'
  | 'content'
  | 'columns'
  | 'model'
  | 'dict'
  | 'tags'
  | 'links'
  | 'banners'
  | 'style'
  | 'media'
  | 'leads'
  | 'agent'
  | 'stats'
  | 'agent-config'
  | 'settings'
  | 'audit'
  | 'approvals'
  | 'members'
  | 'permissions';

export type ContentTab = 'pages' | 'products' | 'articles';

export type CollectionName =
  | 'articles'
  | 'columns'
  | 'tags'
  | 'links'
  | 'banners';

export type CmsItem = Record<string, unknown> & { id: string };

export interface Asset extends Fields {
  id: string;
  fileName: string;
  originalName: string;
  contentType: string;
  size: number;
  alt: string;
  kind: 'real' | 'virtual';
  visibility: 'public' | 'internal';
  provenance: Fields & {
    source: string;
    license: string;
    sourceUrl: string;
    rightsConfirmed: boolean;
  };
  createdAt: string;
}

export interface Product extends Fields {
  id: string;
  name: string;
  description: string;
  specs: Array<Fields & { label: string; value: string }>;
  imageAssetId: string;
  imageKind: Asset['kind'] | '';
  imageAlt: string;
}

export interface DraftContent extends Fields {
  companyName: string;
  brandLogoText: string;
  pages: Fields & {
    home: Fields & {
      heroTitle: string;
      heroIntro: string;
    };
    about: Fields & {
      intro: string;
    };
  };
  contact: Fields & {
    email: string;
    phone: string;
    address: string;
  };
  audience: string;
  sellingPoints: string[];
  forbiddenContent: string;
  products: Product[];
}

export interface SiteAdminSite extends Fields {
  projectId: string;
  name: string;
  slug: string;
  status: string;
  language: string;
  style: string;
  stylePreset: string;
  colors: Fields & {
    primary?: string;
    surface?: string;
    text?: string;
  };
  siteUrl: string;
  adminUrl: string;
  review: (Fields & {
    status?: string;
    confirmedAt?: string | null;
    confirmedBy?: string;
  }) | null;
  publish: (Fields & {
    publishedAt: string;
    url: string;
    versionHash: string;
  }) | null;
  generatedAt: string | null;
  materialsChangedSinceGeneration: boolean;
  rollbackAvailable: boolean;
}

export interface SiteAdminLead extends Fields {
  id: string;
  status?: string;
  name?: string;
  company?: string;
  contactPerson?: string;
  countryRegion?: string;
  email?: string;
  phone?: string;
  message?: string;
  productLine?: string;
  note?: string;
  statusHistory?: Array<Fields & {
    at?: string;
    status?: string;
    by?: string;
  }>;
  source?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SiteAdminProposal extends Fields {
  id: string;
  state: string;
  title?: string;
  summary?: string;
  kind?: string;
  instruction?: string;
  source?: string;
  createdBy?: string;
  decidedAt?: string;
  decidedBy?: string;
  undoneAt?: string;
  needsMaterial?: string[];
  diff?: Array<Fields & {
    label?: string;
    before?: string;
    after?: string;
  }>;
  importItems?: Array<Fields & {
    type?: string;
    name?: string;
    description?: string;
    specs?: Array<Fields & { label?: string; value?: string }>;
    imageAssetId?: string;
    imageKind?: string;
  }>;
  content?: unknown;
  createdAt?: string;
  updatedAt?: string;
  confirmedAt?: string | null;
  rejectedAt?: string | null;
}

export interface SiteAdminAuditEntry extends Fields {
  id?: string;
  action: string;
  actor?: string;
  actorEmail?: string;
  at?: string;
  createdAt?: string;
  detail?: unknown;
  source?: string;
  fields?: string[];
}

export interface SiteAdminMember extends Fields {
  id?: string;
  userId?: string;
  name?: string;
  displayName?: string;
  email?: string;
  role: string;
  status?: string;
  createdAt?: string;
}

export interface SiteAdminPermissions extends Fields {
  canEdit?: boolean;
  canGenerate?: boolean;
  canConfirm?: boolean;
  canPublish?: boolean;
  canRollback?: boolean;
  canUnpublish?: boolean;
  canManageMembers?: boolean;
  canManageSettings?: boolean;
}

export interface SiteAdminStats extends Fields {
  leads?: Fields & {
    total?: number;
    lastInquiryAt?: string;
    new?: number;
    read?: number;
    replied?: number;
    archived?: number;
  };
  proposals?: Fields & {
    total?: number;
    pending?: number;
    confirmed?: number;
    rejected?: number;
  };
  generation?: Fields & {
    total?: number;
    thisMonth?: number;
    lastGeneratedAt?: string | null;
    orgLimitPerMonth?: number | null;
    orgUsedThisMonth?: number;
    orgRemainingThisMonth?: number | null;
  };
  assets?: Fields & {
    total?: number;
    real?: number;
    virtual?: number;
  };
  articles?: Fields & {
    total?: number;
    published?: number;
  };
  columns?: Fields & {
    total?: number;
    visible?: number;
  };
  tags?: Fields & {
    total?: number;
  };
  links?: Fields & {
    total?: number;
    visible?: number;
  };
  banners?: Fields & {
    total?: number;
    visible?: number;
  };
  completenessPercent?: number;
}

export interface CompletenessGap extends Fields {
  label: string;
  severity: string;
}

export interface SiteAdminCompleteness extends Fields {
  percent: number;
  gaps: CompletenessGap[];
}

export interface CmsSettings extends Fields {
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string;
  footerText?: string;
  icp?: string;
  faviconAssetId?: string;
  contactVisibility: Fields & {
    email: boolean;
    phone: boolean;
    address: boolean;
  };
}

export interface CmsAgentConfig extends Fields {
  forbiddenTopics: string[];
  requireApproval: boolean;
  enabled?: boolean;
  autoDraft?: boolean;
  tone?: string;
  instructions?: string;
}

export type SiteAdminCms = Fields &
  Record<CollectionName, CmsItem[]> & {
    settings: CmsSettings;
    agentConfig: CmsAgentConfig;
  };

export interface SiteAdminApproval extends Fields {
  id: string;
  kind?: string;
  state: string;
  summary?: string;
  stale?: boolean;
  staleReason?: string | null;
  canConfirm?: boolean;
}

export interface AgentTask extends Fields {
  id: string;
  kind?: string;
  state: string;
  summary?: string;
  instruction?: string;
  createdAt?: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
  undoneAt?: string | null;
}

export interface CmsOperation extends Fields {
  id: string;
  collection: string;
  action: string;
  label: string;
  actor?: string | null;
  at: string;
  itemCount?: number;
  undoable: boolean;
  undoneAt?: string | null;
}

export interface SiteAdminData extends Fields {
  site: SiteAdminSite;
  draft: DraftContent;
  published: DraftContent | null;
  draftRevision: number;
  publishedRevision: number | null;
  draftUpdatedAt: string | null;
  draftUpdatedBy: string | Fields | null;
  publishedAt: string | null;
  hasUnpublishedChanges: boolean;
  proposals: SiteAdminProposal[];
  approvals: SiteAdminApproval[];
  approvalsMeta: Fields & { stale?: number; pending?: number };
  agentTasks: AgentTask[];
  agentStatus: Fields & { enabled?: boolean; autoDraft?: boolean; note?: string };
  cmsOperations: CmsOperation[];
  scheduling: Fields & { scheduled?: number; due?: number; note?: string };
  media: Fields & { total?: number; unused?: number; limit?: number; remaining?: number; note?: string };
  capabilities: Fields;
  audit: SiteAdminAuditEntry[];
  leads: SiteAdminLead[];
  assets: Asset[];
  completeness: SiteAdminCompleteness;
  cms: SiteAdminCms;
  cmsPublished: SiteAdminCms | null;
  cmsHasUnpublishedChanges: boolean;
  stylePresets: unknown[];
  members: SiteAdminMember[];
  currentUser: SiteAdminMember | null;
  permissions: SiteAdminPermissions;
  notifications: unknown[];
  stats: SiteAdminStats;
}

export type MutateOptions = {
  method?: string;
  body?: unknown;
};

export interface SiteAdminViewProps {
  data: SiteAdminData;
  slug: string;
  apiBase: string;
  draft: DraftContent;
  setDraft: (d: DraftContent) => void;
  draftDirty: boolean;
  saveDraft: () => Promise<void>;
  mutate: (
    path: string,
    opts?: MutateOptions,
    message?: string,
  ) => Promise<unknown>;
  toast: (m: string, isError?: boolean) => void;
  goto: (view: SiteAdminView, tab?: ContentTab) => void;
  contentTab: ContentTab;
  setContentTab: (t: ContentTab) => void;
}

/* ---------------- 安全取值 ---------------- */

function isObject(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function obj(value: unknown): Fields {
  return isObject(value) ? value : {};
}

// 与旧版 arr 保持一致：仅对集合容器兜底，保留后端返回的完整条目。
function arr<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? value : [];
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function str(v: unknown): string {
  if (v == null) return '';
  try {
    return String(v);
  } catch {
    return '';
  }
}

export function num(v: unknown): number {
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : 0;
  return Number.isFinite(n) ? n : 0;
}

/* ---------------- 服务端数据归一化 ---------------- */

function normalizeSite(value: unknown): SiteAdminSite {
  const site = obj(value);
  const publish = site.publish;

  return {
    ...site,
    projectId: str(site.projectId),
    name: str(site.name),
    slug: str(site.slug),
    status: str(site.status),
    language: str(site.language),
    style: str(site.style),
    stylePreset: str(site.stylePreset),
    colors: obj(site.colors),
    siteUrl: str(site.siteUrl),
    adminUrl: str(site.adminUrl),
    review: isObject(site.review) ? site.review : null,
    publish: isObject(publish)
      ? {
          ...publish,
          publishedAt: str(publish.publishedAt),
          url: str(publish.url),
          versionHash: str(publish.versionHash),
        }
      : null,
    generatedAt: nullableText(site.generatedAt),
    materialsChangedSinceGeneration:
      site.materialsChangedSinceGeneration === true,
    rollbackAvailable: site.rollbackAvailable === true,
  };
}

function normalizeDraft(value: unknown): DraftContent {
  const draft = obj(value);
  const pages = obj(draft.pages);
  const home = obj(pages.home);
  const about = obj(pages.about);
  const contact = obj(draft.contact);

  // 保存草稿使用全量 content，各层均保留当前视图未编辑的后端字段。
  return {
    ...draft,
    companyName: str(draft.companyName),
    brandLogoText: str(draft.brandLogoText),
    pages: {
      ...pages,
      home: {
        ...home,
        heroTitle: str(home.heroTitle),
        heroIntro: str(home.heroIntro),
      },
      about: {
        ...about,
        intro: str(about.intro),
      },
    },
    contact: {
      ...contact,
      email: str(contact.email),
      phone: str(contact.phone),
      address: str(contact.address),
    },
    audience: str(draft.audience),
    sellingPoints: arr<string>(draft.sellingPoints),
    forbiddenContent: str(draft.forbiddenContent),
    products: arr<Product>(draft.products)
      .filter(isObject)
      .map((product) => ({
        ...product,
        specs: arr(product.specs)
          .filter(isObject)
          .map((spec) => ({
            ...spec,
            label: str(spec.label).trim() || str(spec.name).trim(),
            value: str(spec.value),
          })),
      })),
  };
}

function normalizeCms(value: unknown): SiteAdminCms {
  const cms = obj(value);
  const settings = obj(cms.settings);
  const visibility = obj(settings.contactVisibility);
  const agentConfig = obj(cms.agentConfig);

  return {
    ...cms,
    articles: arr<CmsItem>(cms.articles),
    columns: arr<CmsItem>(cms.columns),
    tags: arr<CmsItem>(cms.tags),
    links: arr<CmsItem>(cms.links),
    banners: arr<CmsItem>(cms.banners),
    settings: {
      ...settings,
      seoTitle: str(settings.seoTitle),
      seoDescription: str(settings.seoDescription),
      seoKeywords: str(settings.seoKeywords),
      footerText: str(settings.footerText),
      icp: str(settings.icp),
      faviconAssetId: str(settings.faviconAssetId),
      contactVisibility: {
        ...visibility,
        email: visibility.email !== false,
        phone: visibility.phone !== false,
        address: visibility.address !== false,
      },
    },
    agentConfig: {
      ...agentConfig,
      forbiddenTopics: arr<string>(agentConfig.forbiddenTopics),
      requireApproval: agentConfig.requireApproval !== false,
      enabled: agentConfig.enabled !== false,
      autoDraft: agentConfig.autoDraft === true,
      tone: str(agentConfig.tone),
      instructions: str(agentConfig.instructions),
    },
  };
}

export function normalizeSiteAdmin(payload: unknown): SiteAdminData {
  const p = obj(payload);
  const completeness = obj(p.completeness);
  const currentUser = p.currentUser;

  return {
    ...p,
    site: normalizeSite(p.site),
    draft: normalizeDraft(p.draft),
    published: isObject(p.published) ? normalizeDraft(p.published) : null,
    draftRevision: num(p.draftRevision),
    publishedRevision:
      p.publishedRevision == null ? null : num(p.publishedRevision),
    draftUpdatedAt: nullableText(p.draftUpdatedAt),
    draftUpdatedBy: isObject(p.draftUpdatedBy)
      ? p.draftUpdatedBy
      : nullableText(p.draftUpdatedBy),
    publishedAt: nullableText(p.publishedAt),
    hasUnpublishedChanges: p.hasUnpublishedChanges === true,
    proposals: arr<SiteAdminProposal>(p.proposals),
    approvals: arr<SiteAdminApproval>(p.approvals),
    approvalsMeta: obj(p.approvalsMeta),
    agentTasks: arr<AgentTask>(p.agentTasks),
    agentStatus: obj(p.agentStatus),
    cmsOperations: arr<CmsOperation>(p.cmsOperations),
    scheduling: obj(p.scheduling),
    media: obj(p.media),
    capabilities: obj(p.capabilities),
    audit: arr<SiteAdminAuditEntry>(p.audit),
    leads: arr<SiteAdminLead>(p.leads),
    assets: arr<Asset>(p.assets),
    completeness: {
      ...completeness,
      percent: num(completeness.percent),
      gaps: arr<CompletenessGap>(completeness.gaps),
    },
    cms: normalizeCms(p.cms),
    cmsPublished: isObject(p.cmsPublished)
      ? normalizeCms(p.cmsPublished)
      : null,
    cmsHasUnpublishedChanges: p.cmsHasUnpublishedChanges === true,
    stylePresets: arr(p.stylePresets),
    members: arr<SiteAdminMember>(p.members),
    currentUser: isObject(currentUser)
      ? { ...currentUser, role: str(currentUser.role) }
      : null,
    permissions: obj(p.permissions),
    notifications: arr(p.notifications),
    stats: obj(p.stats),
  };
}

/* ---------------- 导航模型 ---------------- */

export interface SiteAdminNavItem {
  view: SiteAdminView;
  label: string;
  icon: string;
  badge?: 'leads' | 'proposals';
}

export interface SiteAdminNavGroup {
  title: string;
  items: readonly SiteAdminNavItem[];
}

export const NAV_GROUPS: readonly SiteAdminNavGroup[] = [
  {
    title: '仪表盘与概览',
    items: [
      { view: 'dashboard', label: '工作台', icon: 'House' },
    ],
  },
  {
    title: '内容管理',
    items: [
      { view: 'content', label: '内容管理', icon: 'FileText' },
      { view: 'columns', label: '栏目管理', icon: 'Folder' },
      { view: 'model', label: '数据模型', icon: 'Table2' },
      { view: 'dict', label: '数据字典', icon: 'BookOpen' },
      { view: 'tags', label: '标签管理', icon: 'Tags' },
      { view: 'links', label: '友情链接', icon: 'Link2' },
      { view: 'banners', label: '广告管理', icon: 'GalleryHorizontal' },
      { view: 'style', label: '风格管理', icon: 'Palette' },
      { view: 'media', label: '媒体库', icon: 'Image' },
      { view: 'leads', label: '询盘管理', icon: 'Inbox', badge: 'leads' },
    ],
  },
  {
    title: 'AI 助手',
    items: [
      {
        view: 'agent',
        label: 'AI 助手',
        icon: 'Sparkles',
        badge: 'proposals',
      },
      { view: 'stats', label: 'AI 统计', icon: 'ChartColumn' },
      { view: 'agent-config', label: 'Agent 配置', icon: 'Bot' },
    ],
  },
  {
    title: '系统设置',
    items: [
      { view: 'settings', label: '系统配置', icon: 'Settings' },
      { view: 'audit', label: '日志审计', icon: 'ScrollText' },
      {
        view: 'approvals',
        label: '审批管理',
        icon: 'CircleCheck',
        badge: 'proposals',
      },
    ],
  },
  {
    title: '用户与权限',
    items: [
      { view: 'members', label: '用户管理', icon: 'Users' },
      { view: 'permissions', label: '权限配置', icon: 'ShieldCheck' },
    ],
  },
];

export const VIEW_LABELS = Object.fromEntries(
  NAV_GROUPS.flatMap((group) =>
    group.items.map((item) => [item.view, item.label] as const),
  ),
) as Readonly<Record<SiteAdminView, string>>;

export const LEAD_STATUS: Readonly<Record<string, string>> = {
  new: '未读',
  read: '已读',
  replied: '已回复',
  archived: '已归档',
};

export const ROLE_LABEL: Readonly<Record<string, string>> = {
  owner: '所有者',
  member: '成员',
  admin: '管理员',
  editor: '编辑',
  viewer: '查看者',
};

export const PROPOSAL_STATE: Record<string, string> = {
  pending: '待您确认',
  confirmed: '已确认写入草稿',
  rejected: '已拒绝',
};

/* ---------------- 日期、文件与媒体 ---------------- */

export function dateText(v: unknown): string {
  if (!v) return '暂无';

  const d = v instanceof Date
    ? v
    : new Date(typeof v === 'number' ? v : str(v));

  return Number.isNaN(d.getTime())
    ? str(v)
    : d.toLocaleString('zh-CN', { hour12: false });
}

export function sizeText(value: unknown): string {
  const n = num(value);
  if (!n) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

export function assetUrl(
  data: SiteAdminData,
  asset: Asset | null | undefined,
): string {
  if (!asset) return '';

  const projectId = encodeURIComponent(data.site.projectId);
  const fileName = encodeURIComponent(asset.fileName);
  return `/console/preview/${projectId}/assets/${fileName}`;
}

export function assetById(data: SiteAdminData, id: unknown): Asset | null {
  return data.assets.find((asset) => asset.id === id) ?? null;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();

    reader.onerror = () => {
      reject(reader.error ?? new Error('文件读取失败'));
    };

    reader.onabort = () => {
      reject(new Error('文件读取已取消'));
    };

    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('文件读取失败'));
        return;
      }

      const comma = result.indexOf(',');
      if (comma < 0) {
        reject(new Error('文件读取失败'));
        return;
      }

      resolve(result.slice(comma + 1));
    };

    reader.readAsDataURL(file);
  });
}

/* ---------------- 产品规格 ---------------- */

export function specsText(specs: unknown): string {
  return arr(specs)
    .filter(isObject)
    .map((spec) => {
      const label = str(spec.label).trim() || str(spec.name).trim();
      return `${label}：${str(spec.value)}`;
    })
    .join('\n');
}

export function parseSpecs(
  text: unknown,
  previous?: Product['specs'],
): Product['specs'] {
  const specs: Product['specs'] = [];

  for (const [i, line] of str(text).split(/\r?\n/).entries()) {
    const match = line.match(/^([^:：]+)[:：]\s*(.*)$/);
    if (!match) continue;

    const label = (match[1] ?? '').trim();
    const value = (match[2] ?? '').trim();

    if (label || value) {
      const spec = { ...obj(previous?.[i]), label, name: label, value };
      specs.push(spec);
    }
  }

  return specs;
}
