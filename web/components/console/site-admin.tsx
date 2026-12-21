'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  Database,
  FileText,
  Folder,
  House,
  Image as ImageIcon,
  Images,
  Inbox,
  Link2,
  LoaderCircle,
  Menu,
  Palette,
  ScrollText,
  Settings,
  ShieldCheck,
  Sparkles,
  Tag,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { api } from '@/lib/api';
import { errMsg } from '@/lib/console';
import {
  dateText,
  LEAD_STATUS,
  NAV_GROUPS,
  normalizeSiteAdmin,
  ROLE_LABEL,
  str,
  VIEW_LABELS,
  type CollectionName,
  type ContentTab,
  type DraftContent,
  type MutateOptions,
  type SiteAdminData,
  type SiteAdminView,
  type SiteAdminViewProps,
} from '@/lib/site-admin';
import {
  CollectionView,
  ContentView,
  MediaView,
  StyleView,
} from './site-admin-views';
import {
  AgentConfigView,
  AgentView,
  ApprovalsView,
  LeadsView,
  StatsView,
} from './site-admin-views2';
import {
  AuditView,
  DictView,
  MembersView,
  ModelView,
  PermissionsView,
  SettingsView,
} from './site-admin-views3';

type ToastState = {
  msg: string;
  isError: boolean;
};

type TodoItem = {
  text: string;
  sub: string;
  view: SiteAdminView;
  label: string;
  target?: 'publish-flow';
};

type PublishGateInspection = {
  hasResult: boolean;
  canPublish: boolean | null;
  blockers: string[];
};

type PublishAvailability = {
  allowed: boolean;
  gate: PublishGateInspection;
  unpassedItems: string[];
};

const CARD_CLASS = 'rounded-3xl border border-border bg-white p-5 sm:p-6';
const BUTTON_CLASS =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-border bg-white px-4 py-2 text-sm font-medium text-foreground transition hover:bg-background disabled:pointer-events-none disabled:opacity-50';
const PRIMARY_BUTTON_CLASS =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-primary bg-primary px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:pointer-events-none disabled:opacity-50';
const LINK_BUTTON_CLASS =
  'inline-flex min-h-9 items-center rounded-full px-3 text-sm font-medium text-primary transition hover:bg-primary/10';

const ICONS: Readonly<Record<string, LucideIcon>> = {
  House,
  FileText,
  Folder,
  Table2: Database,
  Database,
  BookOpen,
  Tags: Tag,
  Tag,
  Link2,
  GalleryHorizontal: Images,
  Palette,
  Image: ImageIcon,
  Images,
  Inbox,
  Sparkles,
  ChartColumn: BarChart3,
  Bot,
  Settings,
  ScrollText,
  CircleCheck: CheckCircle2,
  CheckCircle2,
  Users,
  ShieldCheck,
};

const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  'draft.save': '保存草稿',
  'draft.sync-from-materials': '从资料同步草稿',
  'draft.update': '更新草稿',
  'preview.generate': '生成预览',
  'generation.ready': '预览生成完成',
  'preview.confirm': '确认预览',
  'site-content.migrate': '站点内容迁移',
  'site.publish': '发布站点',
  'site.rollback': '回滚站点',
};

const PUBLISH_GATE_WRAPPER_KEYS = [
  'publishGate',
  'publish_gate',
  'publishGateResult',
  'publish_gate_result',
  'releaseGate',
  'release_gate',
  'releaseGateResult',
  'release_gate_result',
  'publicationGate',
  'publication_gate',
  'gateResult',
  'gate_result',
  'publishGates',
  'publish_gates',
  'releaseGates',
  'release_gates',
] as const;

const PUBLISH_GATE_FLAG_KEYS = [
  'canPublish',
  'can_publish',
  'publishable',
  'isPublishable',
  'is_publishable',
  'publishAllowed',
  'publish_allowed',
  'publishGatePassed',
  'publish_gate_passed',
  'releaseGatePassed',
  'release_gate_passed',
  'allPublishGatesPassed',
  'all_publish_gates_passed',
  'allPassed',
  'all_passed',
  'passed',
  'isPassed',
  'is_passed',
  'ready',
  'isReady',
  'is_ready',
  'allowed',
] as const;

const PUBLISH_GATE_BLOCKER_KEYS = [
  'publishBlockers',
  'publish_blockers',
  'publishBlockedBy',
  'publish_blocked_by',
  'releaseBlockers',
  'release_blockers',
  'blockers',
  'blockedBy',
  'blocked_by',
  'failedItems',
  'failed_items',
  'failedChecks',
  'failed_checks',
  'unpassedItems',
  'unpassed_items',
  'unpassed',
  'missing',
  'failed',
] as const;

const PUBLISH_GATE_CHECK_KEYS = [
  'checks',
  'items',
  'results',
  'requirements',
  'gates',
] as const;

const NAMED_PUBLISH_GATE_CHECKS = [
  {
    group: 'visual',
    label: '视觉评审',
    keys: [
      'visualReview',
      'visual_review',
      'visualReviewStatus',
      'visual_review_status',
      'visualReviewPassed',
      'visual_review_passed',
      'visualGate',
      'visual_gate',
      'visual',
    ],
  },
  {
    group: 'delivery',
    label: '交付评审',
    keys: [
      'deliveryReview',
      'delivery_review',
      'deliveryReviewStatus',
      'delivery_review_status',
      'deliveryReviewPassed',
      'delivery_review_passed',
      'deliveryGate',
      'delivery_gate',
      'delivery',
    ],
  },
  {
    group: 'model-text',
    label: '模型文案门禁',
    keys: [
      'modelTextGate',
      'model_text_gate',
      'modelTextGateStatus',
      'model_text_gate_status',
      'modelTextGatePassed',
      'model_text_gate_passed',
      'modelText',
      'model_text',
      'modelCopyGate',
      'model_copy_gate',
      'modelCopy',
      'model_copy',
      'copyGate',
      'copy_gate',
    ],
  },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;

  const message = errMsg(error);
  return typeof message === 'string' && message ? message : '请求失败';
}

function countPendingProposals(data: SiteAdminData): number {
  return data.proposals.filter((proposal) => proposal.state === 'pending').length;
}

function countUnreadLeads(data: SiteAdminData): number {
  return data.leads.filter((lead) => lead.status === 'new').length;
}

function fieldsText(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((field) => str(field)).filter(Boolean);
}

function auditActionText(value: unknown): string {
  const action = str(value);
  return AUDIT_ACTION_LABELS[action] || action || '—';
}

function gateStatus(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return undefined;

  const status = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (
    [
      'passed',
      'pass',
      'approved',
      'ready',
      'success',
      'succeeded',
      'complete',
      'completed',
      'confirmed',
      'ok',
      'true',
      'yes',
      '通过',
      '已通过',
      '通过审核',
      '可发布',
    ].includes(status)
  ) {
    return true;
  }

  if (
    [
      'blocked',
      'failed',
      'failure',
      'rejected',
      'pending',
      'waiting',
      'not_passed',
      'not-passed',
      'not passed',
      'incomplete',
      'invalid',
      'invalidated',
      'unconfirmed',
      'false',
      'no',
      '未通过',
      '未完成',
      '待审核',
      '待确认',
      '受阻',
      '不允许',
      '未就绪',
      '失败',
    ].includes(status)
  ) {
    return false;
  }

  return undefined;
}

function readGateFlag(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean | undefined {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const value = gateStatus(record[key]);
    if (value !== undefined) return value;
  }

  return undefined;
}

function normalizeGateLabel(value: string): string {
  const key = value.toLowerCase().replace(/[\s_.:/-]/g, '');
  const labels: Readonly<Record<string, string>> = {
    visual: '视觉评审',
    visualreview: '视觉评审',
    visualgate: '视觉评审',
    delivery: '交付评审',
    deliveryreview: '交付评审',
    deliverygate: '交付评审',
    modeltext: '模型文案门禁',
    modeltextgate: '模型文案门禁',
    modelcopy: '模型文案门禁',
    modelcopygate: '模型文案门禁',
    copygate: '模型文案门禁',
    preview: '预览确认',
    previewconfirmation: '预览确认',
  };

  return labels[key] || value;
}

function gateItemLabel(value: unknown): string {
  if (isRecord(value)) {
    const label =
      str(value.label) ||
      str(value.title) ||
      str(value.name) ||
      str(value.message) ||
      str(value.key) ||
      str(value.code) ||
      str(value.id);

    return label ? normalizeGateLabel(label) : '发布门禁项';
  }

  const label = str(value);
  return label ? normalizeGateLabel(label) : '发布门禁项';
}

function gateItemStatus(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;

  if (isRecord(value)) {
    const positive = readGateFlag(value, [
      'passed',
      'isPassed',
      'is_passed',
      'pass',
      'ok',
      'success',
      'ready',
      'approved',
      'confirmed',
      'allowed',
      'canPublish',
      'can_publish',
      'publishable',
    ]);
    if (positive !== undefined) return positive;

    for (const key of [
      'blocked',
      'isBlocked',
      'is_blocked',
      'failed',
      'isFailed',
      'is_failed',
      'rejected',
    ]) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const status = gateStatus(value[key]);
      if (status !== undefined) return !status;
    }

    for (const key of ['status', 'state', 'result']) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const status = gateStatus(value[key]);
      if (status !== undefined) return status;
    }

    return undefined;
  }

  return gateStatus(value);
}

function uniqueTexts(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function inspectGateChecks(value: unknown[]): PublishGateInspection {
  const statuses = value.map((item) => gateItemStatus(item));
  const blockers = value.flatMap((item, index) =>
    statuses[index] === false ? [gateItemLabel(item)] : [],
  );
  const hasResult = statuses.some((status) => status !== undefined);
  const allPassed = value.length > 0 && statuses.every((status) => status === true);

  return {
    hasResult,
    canPublish: blockers.length
      ? false
      : allPassed
        ? true
        : null,
    blockers: uniqueTexts(blockers),
  };
}

function inspectPublishGateValue(value: unknown): PublishGateInspection {
  if (typeof value === 'boolean') {
    return { hasResult: true, canPublish: value, blockers: [] };
  }

  const directStatus = gateStatus(value);
  if (directStatus !== undefined) {
    return { hasResult: true, canPublish: directStatus, blockers: [] };
  }

  if (Array.isArray(value)) return inspectGateChecks(value);
  if (!isRecord(value)) {
    return { hasResult: false, canPublish: null, blockers: [] };
  }

  const blockers: string[] = [];
  let hasBlockerList = false;

  for (const key of PUBLISH_GATE_BLOCKER_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;

    const blockerValue = value[key];
    if (Array.isArray(blockerValue)) {
      hasBlockerList = true;
      blockers.push(...blockerValue.map(gateItemLabel));
    } else if (typeof blockerValue === 'string' && blockerValue.trim()) {
      hasBlockerList = true;
      blockers.push(normalizeGateLabel(blockerValue.trim()));
    } else if (blockerValue === true) {
      hasBlockerList = true;
      blockers.push(normalizeGateLabel(key));
    }
  }

  let explicitStatus = readGateFlag(value, PUBLISH_GATE_FLAG_KEYS);

  if (explicitStatus === undefined) {
    for (const key of ['blocked', 'isBlocked', 'is_blocked']) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const status = gateStatus(value[key]);
      if (status !== undefined) {
        explicitStatus = !status;
        break;
      }
    }
  }

  if (explicitStatus === undefined) {
    for (const key of ['status', 'state', 'result']) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const status = gateItemStatus(value[key]);
      if (status !== undefined) {
        explicitStatus = status;
        break;
      }
    }
  }

  let checkHasResult = false;
  let checkStatus: boolean | null = null;

  for (const key of PUBLISH_GATE_CHECK_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;

    const checks = value[key];
    const inspection = Array.isArray(checks)
      ? inspectGateChecks(checks)
      : isRecord(checks)
        ? inspectGateChecks(
            Object.entries(checks).map(([name, result]) => ({
              name,
              result,
            })),
          )
        : { hasResult: false, canPublish: null, blockers: [] };

    checkHasResult ||= inspection.hasResult;
    blockers.push(...inspection.blockers);

    if (inspection.canPublish === false) checkStatus = false;
    else if (inspection.canPublish === true && checkStatus === null) {
      checkStatus = true;
    }
  }

  const namedGroups = new Map<string, boolean>();
  for (const check of NAMED_PUBLISH_GATE_CHECKS) {
    for (const key of check.keys) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;

      const status = gateItemStatus(value[key]);
      if (status === undefined) continue;

      if (!namedGroups.has(check.group)) {
        namedGroups.set(check.group, status);
      }
      if (!status) blockers.push(check.label);
      break;
    }
  }

  const uniqueBlockers = uniqueTexts(blockers);
  let canPublish: boolean | null = null;

  if (uniqueBlockers.length) {
    canPublish = false;
  } else if (explicitStatus !== undefined) {
    canPublish = explicitStatus;
  } else if (checkStatus !== null) {
    canPublish = checkStatus;
  } else if (namedGroups.size === 3) {
    canPublish = [...namedGroups.values()].every(Boolean);
  } else if (hasBlockerList) {
    canPublish = true;
  }

  return {
    hasResult:
      explicitStatus !== undefined ||
      hasBlockerList ||
      checkHasResult ||
      namedGroups.size > 0,
    canPublish,
    blockers: uniqueBlockers,
  };
}

function inspectPublishGate(data: SiteAdminData | null): PublishGateInspection {
  if (!data) return { hasResult: false, canPublish: null, blockers: [] };

  const root: Record<string, unknown> = isRecord(data) ? data : {};
  const site: Record<string, unknown> = isRecord(root.site) ? root.site : {};
  const review: Record<string, unknown> = isRecord(site.review) ? site.review : {};
  const containers = [root, site, review];
  const candidates: unknown[] = [];

  for (const container of containers) {
    for (const key of PUBLISH_GATE_WRAPPER_KEYS) {
      if (Object.prototype.hasOwnProperty.call(container, key)) {
        candidates.push(container[key]);
      }
    }

    const directGate: Record<string, unknown> = {};
    for (const key of [
      ...PUBLISH_GATE_FLAG_KEYS,
      ...PUBLISH_GATE_BLOCKER_KEYS,
    ]) {
      if (Object.prototype.hasOwnProperty.call(container, key)) {
        directGate[key] = container[key];
      }
    }
    if (Object.keys(directGate).length) candidates.push(directGate);

    const namedGateChecks: Record<string, unknown> = {};
    for (const check of NAMED_PUBLISH_GATE_CHECKS) {
      for (const key of check.keys) {
        if (Object.prototype.hasOwnProperty.call(container, key)) {
          namedGateChecks[key] = container[key];
        }
      }
    }
    if (Object.keys(namedGateChecks).length) candidates.push(namedGateChecks);
  }

  const inspections = candidates
    .map(inspectPublishGateValue)
    .filter((inspection) => inspection.hasResult);

  if (!inspections.length) {
    return { hasResult: false, canPublish: null, blockers: [] };
  }

  const blockers = uniqueTexts(
    inspections.flatMap((inspection) => inspection.blockers),
  );
  const isBlocked =
    blockers.length > 0 ||
    inspections.some((inspection) => inspection.canPublish === false);
  const isPassed = inspections.some(
    (inspection) => inspection.canPublish === true,
  );

  return {
    hasResult: true,
    canPublish: isBlocked ? false : isPassed ? true : null,
    blockers,
  };
}

function isPreviewConfirmed(data: SiteAdminData): boolean {
  const site: Record<string, unknown> = isRecord(data.site) ? data.site : {};
  const review: Record<string, unknown> = isRecord(site.review) ? site.review : {};
  const reviewState = str(review.state || review.status);

  return (
    (reviewState === 'confirmed' || reviewState === 'approved') &&
    !site.materialsChangedSinceGeneration
  );
}

function getPublishAvailability(data: SiteAdminData | null): PublishAvailability {
  const gate = inspectPublishGate(data);
  const unpassedItems = [...gate.blockers];
  const previewConfirmed = data ? isPreviewConfirmed(data) : false;

  if (
    gate.hasResult &&
    gate.canPublish === false &&
    !unpassedItems.length
  ) {
    unpassedItems.push('发布门禁未通过');
  }

  if (!previewConfirmed) unpassedItems.unshift('预览尚未确认');

  return {
    allowed: previewConfirmed && gate.canPublish === true,
    gate,
    unpassedItems: uniqueTexts(unpassedItems),
  };
}

function publishGateText(gate: PublishGateInspection): string {
  if (!gate.hasResult) return '发布门禁结果未返回';
  if (gate.canPublish === true) return '发布门禁已通过';
  if (gate.canPublish === false) return '发布门禁未通过';
  return '发布门禁结果不完整';
}

function ErrorPanel({ slug, message }: { slug: string; message: string }) {
  if (!slug) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
        <section className={`${CARD_CLASS} w-full max-w-lg`}>
          <h1 className="text-2xl font-semibold tracking-tight">站点后台</h1>
          <p className="mt-3 break-words text-sm leading-6 text-muted-foreground">
            缺少站点标识（slug），请从控制台项目页进入站点后台。
          </p>
          <a className={`${PRIMARY_BUTTON_CLASS} mt-6`} href="/console">
            返回控制台
          </a>
        </section>
      </main>
    );
  }

  const next = `/sites/${slug}/admin`;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <section className={`${CARD_CLASS} w-full max-w-lg`}>
        <h1 className="text-2xl font-semibold tracking-tight">站点后台</h1>
        <p className="mt-3 break-words text-sm leading-6 text-muted-foreground">
          {message}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a
            className={PRIMARY_BUTTON_CLASS}
            href={`/console?next=${encodeURIComponent(next)}`}
          >
            前往登录
          </a>
          <a className={BUTTON_CLASS} href="/console">
            返回控制台
          </a>
        </div>
      </section>
    </main>
  );
}

function LoadingPanel() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />
        <span>正在打开站点后台…</span>
      </div>
    </main>
  );
}

function DashboardView({
  data,
  draftDirty,
  flowMessage,
  busyAction,
  goto,
  onAction,
}: {
  data: SiteAdminData;
  draftDirty: boolean;
  flowMessage: string;
  busyAction: string;
  goto: (view: SiteAdminView, tab?: ContentTab) => void;
  onAction: (action: 'save-draft' | 'generate' | 'confirm' | 'publish' | 'rollback') => void;
}) {
  const [completedOpen, setCompletedOpen] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);
  const site = data.site;
  const published = Boolean(site.publish);
  const unpublished =
    data.hasUnpublishedChanges || data.cmsHasUnpublishedChanges;
  const gaps = data.completeness.gaps;
  const percent = data.completeness.percent;
  const pendingCount = countPendingProposals(data);
  const unreadCount = countUnreadLeads(data);
  const articles = data.cms.articles;
  const publishedArticles = articles.filter(
    (article) => article.status === 'published',
  ).length;

  const todos: TodoItem[] = [];

  if (pendingCount > 0) {
    todos.push({
      text: `${pendingCount} 条 AI 助手提案待您确认`,
      sub: '确认后只写入草稿，不会直接发布',
      view: 'approvals',
      label: '去审批',
    });
  }

  if (unreadCount > 0) {
    todos.push({
      text: `${unreadCount} 条新询盘未读`,
      sub: '访客在站点联系页提交的留言',
      view: 'leads',
      label: '查看询盘',
    });
  }

  if (data.hasUnpublishedChanges || data.cmsHasUnpublishedChanges) {
    todos.push({
      text: '草稿有未发布修改',
      sub: '生成预览、确认并通过门禁后才会更新线上站点',
      view: 'content',
      label: '继续编辑',
    });
  }

  for (const gap of gaps.slice(0, 5)) {
    todos.push({
      text: gap.label,
      sub:
        gap.severity === 'required'
          ? '必填资料，缺了会影响生成质量'
          : '建议补充，资料越完整网站越可信',
      view: 'content',
      label: '去补充',
    });
  }

  if (!published) {
    todos.push({
      text: '站点尚未发布',
      sub: '确认预览并通过发布门禁后，访客即可访问您的网站',
      view: 'content',
      label: '前往发布流程',
      target: 'publish-flow',
    });
  }

  const recentLeads = data.leads.slice(0, 4);
  const recentAudit = data.audit.slice(0, 5);
  const review = isRecord(site.review) ? site.review : {};
  const reviewState = str(review.state || review.status);
  const reviewLabels: Readonly<Record<string, string>> = {
    none: '未审核',
    pending: '待确认',
    confirmed: '已确认',
    approved: '已确认',
    rejected: '已退回',
    invalidated: '确认已失效',
  };
  const reviewText = reviewLabels[reviewState] || reviewState || '未审核';
  const previewConfirmed = isPreviewConfirmed(data);
  const draftButtonClass = previewConfirmed
    ? `${LINK_BUTTON_CLASS} min-w-0 justify-center disabled:pointer-events-none disabled:opacity-50 max-sm:min-h-11`
    : BUTTON_CLASS;
  const publishAvailability = getPublishAvailability(data);
  const currentGateText = publishGateText(publishAvailability.gate);
  const publishedFlowComplete = published && !unpublished;
  const step = publishedFlowComplete
    ? 5
    : previewConfirmed
      ? 4
      : site.generatedAt && !site.materialsChangedSinceGeneration
        ? 2
        : 1;
  const publishDescription = publishedFlowComplete
    ? `已发布 · ${currentGateText}`
    : !publishAvailability.gate.hasResult
      ? '尚未获取门禁结果'
      : publishAvailability.gate.canPublish === false
        ? publishAvailability.gate.blockers.length
          ? `阻断原因：${publishAvailability.gate.blockers.join('、')}`
          : '发布门禁未通过，暂不可发布'
        : publishAvailability.gate.canPublish === null
          ? '发布门禁结果不完整，暂不可发布'
          : publishAvailability.allowed
            ? '发布门禁已通过，可发布'
            : '发布门禁已通过，预览尚未确认';

  const steps = [
    ['保存草稿', '编辑内容、产品与文章，保存只改草稿，不影响线上站点。'],
    ['生成预览', '按草稿重新生成整站，先看效果再决定。'],
    [
      '确认预览',
      previewConfirmed
        ? '打开预览逐页检查，确认无误后锁定这一版。'
        : '打开预览逐页检查，确认无误后锁定这一版。',
    ],
    ['发布上线', publishDescription],
  ] as const;

  const stats = [
    {
      value: published ? '已发布' : '未发布',
      details: published
        ? ['最近发布', `${dateText(site.publish?.publishedAt)} 发布`]
        : ['状态说明', '完成发布后访客可见'],
    },
    {
      value: `${percent}%`,
      details: [
        '资料完整度',
        gaps.length ? `缺少 ${gaps.length} 项` : '资料齐全',
      ],
    },
    {
      value: String(data.leads.length),
      details: [
        '询盘总数',
        unreadCount ? `${unreadCount} 条未读` : '暂无未读',
      ],
      link: '询盘管理',
      view: 'leads' as const,
    },
    {
      value: String(pendingCount),
      details: ['待审批提案'],
      link: '审批管理',
      view: 'approvals' as const,
    },
    {
      value: String(articles.length),
      details: ['文章总数', `${publishedArticles} 篇随站发布`],
      link: '文章管理',
      view: 'content' as const,
      tab: 'articles' as const,
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-4 sm:gap-6">
      <header className="sr-only sm:not-sr-only">
        <h1 className="text-3xl font-semibold tracking-tight">工作台</h1>
      </header>

      <section
        aria-label="站点统计"
        className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5"
      >
        {stats.map((stat, index) => (
          <article
            className={`${CARD_CLASS} min-w-0 flex-col max-sm:p-4 ${
              index === 0 ? 'hidden sm:flex' : 'flex'
            }`}
            key={`${stat.value}-${index}`}
          >
            <p className="break-words text-2xl font-semibold tracking-tight">
              {stat.value}
            </p>
            <div className="mt-2 space-y-1 break-words text-sm leading-6 text-muted-foreground">
              {stat.details.map((detail, detailIndex) => (
                <p key={`${detailIndex}-${detail}`}>{detail}</p>
              ))}
            </div>
            {stat.link && stat.view ? (
              <button
                className={`${LINK_BUTTON_CLASS} mt-auto self-start`}
                onClick={() => goto(stat.view, stat.tab)}
                type="button"
              >
                {stat.link}
              </button>
            ) : null}
          </article>
        ))}
      </section>

      <section
        className={`${CARD_CLASS} min-w-0 scroll-mt-24 max-sm:p-4`}
        id="publish-flow"
      >
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-xl font-semibold tracking-tight">发布流程</h2>
          <p
            className={`min-w-0 break-words text-sm leading-6 text-muted-foreground ${
              published ? '' : 'hidden sm:block'
            }`}
          >
            草稿版本 {data.draftRevision ?? '—'}
            {published
              ? ` · 已发布版本 ${data.publishedRevision || '—'} · 上次发布 ${dateText(site.publish?.publishedAt)}`
              : ''}
          </p>
        </div>
        {site.materialsChangedSinceGeneration ? (
          <p className="mt-2 break-words text-sm leading-6 text-amber-700">
            草稿已在生成后变更，请重新生成预览
          </p>
        ) : null}

        {previewConfirmed ? (
          <button
            aria-controls="publish-step-1 publish-step-2 publish-step-3"
            aria-expanded={completedOpen}
            className="mt-2 flex min-h-11 w-full min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl text-left text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 sm:hidden"
            onClick={() => setCompletedOpen((open) => !open)}
            type="button"
          >
            {completedOpen ? (
              <span className="font-medium text-primary">收起已完成步骤</span>
            ) : (
              <>
                {steps.slice(0, 2).map(([title]) => (
                  <span
                    className="inline-flex items-center gap-1 text-xs font-medium"
                    key={title}
                  >
                    <CheckCircle2
                      aria-hidden="true"
                      className="shrink-0 text-primary"
                      size={15}
                    />
                    {title}
                  </span>
                ))}
                <span className="inline-flex shrink-0 items-center rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                  预览已确认
                </span>
              </>
            )}
            <ChevronDown
              aria-hidden="true"
              className={`shrink-0 transition-transform ${
                completedOpen ? 'rotate-180' : ''
              }`}
              size={16}
            />
          </button>
        ) : null}

        <div
          className={`grid min-w-0 grid-cols-1 gap-3 sm:mt-5 sm:grid-cols-2 xl:grid-cols-4 ${
            previewConfirmed ? 'mt-2' : 'mt-5'
          }`}
        >
          {steps.map(([title, description], index) => {
            const number = index + 1;
            const complete = publishedFlowComplete || number < step;
            const current = !publishedFlowComplete && number === step;


            return (
              <div
                aria-current={current ? 'step' : undefined}
                className={`min-w-0 scroll-mt-24 rounded-2xl border bg-white p-4 ${
                  current ? 'border-primary' : 'border-border'
                } ${
                  previewConfirmed && number < 4 && !completedOpen
                    ? 'hidden sm:block'
                    : ''
                }`}
                id={number === 4 ? 'publish-gate' : `publish-step-${number}`}
                key={title}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    className={`flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                      complete || current
                        ? 'bg-primary text-white'
                        : 'bg-background text-muted-foreground'
                    }`}
                  >
                    {complete ? '✓' : number}
                  </span>
                  <h3 className="min-w-0 break-words font-semibold">{title}</h3>
                  {number === 3 ? (
                    <span
                      className={`ml-auto inline-flex min-w-0 items-center rounded-full px-2 py-1 text-xs font-medium [overflow-wrap:anywhere] ${
                        previewConfirmed
                          ? 'bg-primary/10 text-primary'
                          : 'bg-background text-muted-foreground'
                      }`}
                      role="status"
                    >
                      {previewConfirmed
                        ? '已确认'
                        : site.materialsChangedSinceGeneration
                          ? '待重新生成'
                          : reviewText}
                    </span>
                  ) : null}
                  {number === 4 ? (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center rounded-full px-2 py-1 text-xs font-medium ${
                        publishedFlowComplete || publishAvailability.allowed
                          ? 'bg-primary/10 text-primary'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                      role="status"
                    >
                      {publishedFlowComplete
                        ? '已发布'
                        : publishAvailability.allowed
                          ? '可发布'
                          : '暂不可发布'}
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
                  {description}
                </p>
                {number === 4 && !publishAvailability.gate.hasResult ? (
                  <>
                    <button
                      aria-controls="publish-gate-details"
                      aria-expanded={gateOpen}
                      className={`${
                        current ? PRIMARY_BUTTON_CLASS : BUTTON_CLASS
                      } mt-3 w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2 max-sm:min-h-11`}
                      onClick={() => setGateOpen((open) => !open)}
                      type="button"
                    >
                      {gateOpen ? '收起门禁' : '查看门禁'}
                      <ChevronDown
                        aria-hidden="true"
                        className={`shrink-0 transition-transform ${
                          gateOpen ? 'rotate-180' : ''
                        }`}
                        size={16}
                      />
                    </button>
                    <div
                      className="mt-3 min-w-0 space-y-2 border-t border-border pt-3 text-sm leading-6"
                      hidden={!gateOpen}
                      id="publish-gate-details"
                    >
                      <dl className="space-y-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                          <dt className="text-muted-foreground">预览确认</dt>
                          <dd className="font-medium">
                            {previewConfirmed ? '已确认' : '尚未确认'}
                          </dd>
                        </div>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                          <dt className="text-muted-foreground">门禁检查</dt>
                          <dd className="font-medium text-amber-700">结果未返回</dd>
                        </div>
                      </dl>
                      <p className="break-words text-xs leading-5 text-muted-foreground">
                        预览确认且门禁通过后才能发布。当前尚无门禁检查明细。
                      </p>
                    </div>
                  </>
                ) : null}
              </div>
            );
          })}
        </div>

        <div
          className={`mt-4 min-w-0 items-center gap-2 sm:mt-5 sm:flex sm:flex-wrap ${
            previewConfirmed ? 'grid grid-cols-2' : 'flex flex-wrap'
          }`}
        >
          <button
            className={step === 1 ? PRIMARY_BUTTON_CLASS : draftButtonClass}
            disabled={Boolean(busyAction)}
            onClick={() => onAction('save-draft')}
            type="button"
          >
            保存草稿{draftDirty ? '（有未保存修改）' : ''}
          </button>
          <button
            className={step === 2 ? PRIMARY_BUTTON_CLASS : draftButtonClass}
            disabled={Boolean(busyAction)}
            onClick={() => onAction('generate')}
            type="button"
          >
            {previewConfirmed ? '重新生成预览' : '生成预览'}
          </button>
          <a
            className={`${BUTTON_CLASS} max-sm:min-h-11`}
            href={`/console/preview/${encodeURIComponent(site.projectId)}/home`}
            rel="noopener noreferrer"
            target="_blank"
          >
            打开预览
          </a>
          {!previewConfirmed ? (
            <button
              className={step === 2 ? PRIMARY_BUTTON_CLASS : BUTTON_CLASS}
              disabled={step < 2 || Boolean(busyAction)}
              onClick={() => onAction('confirm')}
              title={step < 2 ? '先生成预览' : undefined}
              type="button"
            >
              确认预览
            </button>
          ) : null}
          <button
            className={`${
              step === 4 && publishAvailability.allowed
                ? PRIMARY_BUTTON_CLASS
                : BUTTON_CLASS
            } max-sm:min-h-11`}
            disabled={
              step < 4 ||
              !publishAvailability.allowed ||
              Boolean(busyAction)
            }
            onClick={() => onAction('publish')}
            type="button"
          >
            发布到线上
          </button>
          {site.rollbackAvailable ? (
            <button
              className={BUTTON_CLASS}
              disabled={Boolean(busyAction)}
              onClick={() => onAction('rollback')}
              type="button"
            >
              回滚上一版本
            </button>
          ) : null}
        </div>

        <p
          aria-live="polite"
          className="mt-4 min-h-6 break-words text-sm text-muted-foreground empty:mt-0 empty:min-h-0"
          role="status"
        >
          {flowMessage}
        </p>
      </section>

      <div className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-2">
        <section className={CARD_CLASS}>
          <h2 className="text-xl font-semibold tracking-tight">待办事项</h2>
          {todos.length ? (
            <div className="mt-4 divide-y divide-border">
              {todos.map((todo, index) => (
                <div
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0"
                  key={`${todo.text}-${index}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium">{todo.text}</p>
                    <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">
                      {todo.sub}
                    </p>
                  </div>
                  {todo.target === 'publish-flow' ? (
                    <a className={BUTTON_CLASS} href="#publish-flow">
                      {todo.label}
                    </a>
                  ) : (
                    <button
                      className={BUTTON_CLASS}
                      onClick={() => goto(todo.view)}
                      type="button"
                    >
                      {todo.label}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-4 rounded-2xl bg-background p-4">
              <p className="font-medium">暂无待办</p>
              <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">
                资料齐全、没有未读询盘和待审批提案。
              </p>
            </div>
          )}
        </section>

        <section className={CARD_CLASS}>
          <h2 className="text-xl font-semibold tracking-tight">访问统计</h2>
          <div className="mt-4 rounded-2xl bg-background p-4">
            <p className="font-medium">未接入统计</p>
            <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">
              本站尚未接入访问量统计，这里不会显示估算或示例数字。接入后将显示真实访问数据。
            </p>
          </div>

          <h3 className="mt-6 font-semibold">最近询盘</h3>
          {recentLeads.length ? (
            <div className="mt-2 divide-y divide-border">
              {recentLeads.map((lead) => (
                <div
                  className="flex min-w-0 flex-wrap items-start justify-between gap-3 py-3"
                  key={lead.id}
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium">
                      {lead.company || lead.email || '未填公司'}
                    </p>
                    <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">
                      {dateText(lead.createdAt)} ·{' '}
                      {str(lead.message).slice(0, 60)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                      lead.status === 'new'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-background text-muted-foreground'
                    }`}
                  >
                    {LEAD_STATUS[lead.status || ''] || '未读'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
              暂无询盘。访客在站点联系页提交后会出现在这里。
            </p>
          )}
        </section>
      </div>

      <section className={CARD_CLASS}>
        <h2 className="text-xl font-semibold tracking-tight">最近操作</h2>
        {recentAudit.length ? (
          <>
            <div className="mt-4 hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[660px] table-auto text-left text-sm">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-3 py-3 font-medium">时间</th>
                    <th className="px-3 py-3 font-medium">操作人</th>
                    <th className="px-3 py-3 font-medium">操作</th>
                    <th className="px-3 py-3 font-medium">来源</th>
                  </tr>
                </thead>
                <tbody>
                  {recentAudit.map((entry, index) => {
                    const fields = fieldsText(entry.fields);
                    const actor =
                      str(entry.actor) || str(entry.actorEmail) || '—';
                    const rawAction = str(entry.action) || '—';

                    return (
                      <tr
                        className="border-b border-border last:border-0"
                        key={entry.id || `${entry.action}-${index}`}
                      >
                        <td className="px-3 py-3 align-top">
                          {dateText(entry.at || entry.createdAt)}
                        </td>
                        <td className="break-words px-3 py-3 align-top">
                          {actor}
                        </td>
                        <td className="break-words px-3 py-3 align-top">
                          {auditActionText(entry.action)}
                          <details className="mt-2 text-xs text-muted-foreground">
                            <summary className="cursor-pointer">查看详情</summary>
                            <div className="mt-2 space-y-2">
                              <p className="break-all">
                                原始事件码：{rawAction}
                              </p>
                              {fields.length ? (
                                <div>
                                  <p>原始字段（{fields.length}）</p>
                                  <ul className="mt-1 space-y-1">
                                    {fields.map((field, fieldIndex) => (
                                      <li
                                        className="break-all"
                                        key={`${fieldIndex}-${field}`}
                                      >
                                        {field}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              ) : null}
                            </div>
                          </details>
                        </td>
                        <td className="break-words px-3 py-3 align-top">
                          {str(entry.source) || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 grid min-w-0 gap-3 sm:hidden">
              {recentAudit.map((entry, index) => {
                const fields = fieldsText(entry.fields);
                const actor =
                  str(entry.actor) || str(entry.actorEmail) || '—';
                const rawAction = str(entry.action) || '—';

                return (
                  <article
                    className="min-w-0 rounded-2xl border border-border bg-white p-4"
                    key={entry.id || `${entry.action}-${index}`}
                  >
                    <p className="break-all text-sm font-medium leading-6">
                      {auditActionText(entry.action)}
                    </p>
                    <div className="mt-2 grid min-w-0 gap-1 text-xs leading-5 text-muted-foreground">
                      <p className="break-all">
                        时间：{dateText(entry.at || entry.createdAt)}
                      </p>
                      <p className="break-all">操作人：{actor}</p>
                      <p className="break-all">
                        来源：{str(entry.source) || '—'}
                      </p>
                    </div>
                    <details className="mt-3 min-w-0 text-sm">
                      <summary className="cursor-pointer break-words text-primary">
                        查看详情
                      </summary>
                      <div className="mt-2 min-w-0 space-y-2 text-xs leading-5 text-muted-foreground">
                        <p className="break-all">原始事件码：{rawAction}</p>
                        {fields.length ? (
                          <div>
                            <p>原始字段（{fields.length}）</p>
                            <ul className="mt-2 min-w-0 space-y-2">
                              {fields.map((field, fieldIndex) => (
                                <li
                                  className="break-all"
                                  key={`${fieldIndex}-${field}`}
                                >
                                  {field}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    </details>
                  </article>
                );
              })}
            </div>
          </>
        ) : (
          <div className="mt-4 rounded-2xl bg-background p-4">
            <p className="font-medium">暂无操作记录</p>
            <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">
              保存草稿、发布、审批等操作会记录在这里。
            </p>
          </div>
        )}
        <button
          className={`${LINK_BUTTON_CLASS} mt-2`}
          onClick={() => goto('audit')}
          type="button"
        >
          查看全部日志审计
        </button>
      </section>
    </div>
  );
}

function LoadingDataView() {
  return (
    <div className="flex min-h-72 items-center justify-center text-sm text-muted-foreground">
      <LoaderCircle aria-hidden="true" className="mr-3 animate-spin" size={20} />
      正在打开站点后台…
    </div>
  );
}

export function SiteAdminApp({ slug }: { slug: string }) {
  const [data, setData] = useState<SiteAdminData | null>(null);
  const [draft, setDraft] = useState<DraftContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<SiteAdminView>('dashboard');
  const [tabs, setTabs] = useState<SiteAdminView[]>(['dashboard']);
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const [navOpen, setNavOpen] = useState(false);
  const [contentTab, setContentTab] = useState<ContentTab>('pages');
  const [toast, setToast] = useState<ToastState | null>(null);
  const [flowMessage, setFlowMessage] = useState('');
  const [busyAction, setBusyAction] = useState('');

  const apiBase = useMemo(
    () => `/api/sites/${encodeURIComponent(slug)}/admin`,
    [slug],
  );

  const showToast = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;

    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!data) return;
    document.title = `${data.site.name || slug} · 站点后台`;
  }, [data, slug]);

  useEffect(() => {
    let active = true;

    async function boot() {
      setLoading(true);
      setError('');
      setData(null);
      setDraft(null);

      if (!slug) {
        setError('缺少站点标识（slug），请从控制台项目页进入站点后台。');
        setLoading(false);
        return;
      }

      try {
        await api<unknown>('/api/auth/me');
        const payload = await api<unknown>(apiBase);
        if (!active) return;

        const normalized = normalizeSiteAdmin(payload);
        setData(normalized);
        setDraft(normalized.draft);
      } catch (bootError) {
        if (active) setError(errorText(bootError));
      } finally {
        if (active) setLoading(false);
      }
    }

    void boot();

    return () => {
      active = false;
    };
  }, [apiBase, slug]);

  const refreshData = useCallback(async () => {
    const payload = await api<unknown>(apiBase);
    const normalized = normalizeSiteAdmin(payload);
    setData(normalized);
    setDraft(normalized.draft);
    return normalized;
  }, [apiBase]);

  const mutate = useCallback(
    async (
      path: string,
      options?: MutateOptions,
      message?: string,
    ): Promise<unknown> => {
      try {
        const response = await api<unknown>(path, {
          method: options?.method || 'POST',
          body: JSON.stringify(options?.body ?? {}),
        });

        if (
          isRecord(response) &&
          isRecord(response.site) &&
          isRecord(response.draft)
        ) {
          const normalized = normalizeSiteAdmin(response);
          setData(normalized);
          setDraft(normalized.draft);
        } else {
          await refreshData();
        }

        if (message) showToast(message);
        return response;
      } catch (mutationError) {
        showToast(errorText(mutationError), true);
        throw mutationError;
      }
    },
    [refreshData, showToast],
  );

  const saveDraft = useCallback(async () => {
    if (!draft) return;

    await mutate(
      `${apiBase}/draft`,
      {
        method: 'PUT',
        body: { content: draft },
      },
      '草稿已保存',
    );
  }, [apiBase, draft, mutate]);

  const draftDirty = Boolean(
    data &&
      draft &&
      JSON.stringify(draft) !== JSON.stringify(data.draft),
  );

  const goto = useCallback(
    (nextView: SiteAdminView, tab?: ContentTab) => {
      if (tab) setContentTab(tab);
      setView(nextView);
      setTabs((current) =>
        current.includes(nextView) ? current : [...current, nextView],
      );
      setNavOpen(false);
      window.scrollTo({ top: 0 });
    },
    [],
  );

  const toggleGroup = useCallback((title: string) => {
    setClosedGroups((current) => {
      const next = new Set(current);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  }, []);

  const closeTab = useCallback(
    (closedView: SiteAdminView) => {
      if (closedView === 'dashboard') return;

      const nextTabs = tabs.filter((tab) => tab !== closedView);
      if (!nextTabs.includes('dashboard')) nextTabs.unshift('dashboard');
      setTabs(nextTabs);

      if (view === closedView) {
        setView(nextTabs[nextTabs.length - 1] || 'dashboard');
      }
    },
    [tabs, view],
  );

  const setFlowStatus = useCallback(
    (message: string, isError = false) => {
      setFlowMessage(message);
      showToast(message, isError);
    },
    [showToast],
  );

  const pollJob = useCallback(
    async (jobId: string) => {
      const deadline = Date.now() + 180000;

      while (Date.now() < deadline) {
        const result = await api<unknown>(
          `/api/jobs/${encodeURIComponent(jobId)}`,
        );
        const job = isRecord(result) && isRecord(result.job) ? result.job : {};
        const state = str(job.state);
        const logs = Array.isArray(job.log) ? job.log : [];
        const lastLog = logs.length
          ? isRecord(logs[logs.length - 1])
            ? str((logs[logs.length - 1] as Record<string, unknown>).message)
            : ''
          : '';

        setFlowStatus(
          `生成状态：${state}${lastLog ? ` · ${lastLog}` : ''}`,
        );

        if (state === 'ready') return;
        if (state === 'failed') {
          throw new Error(str(job.error) || '生成失败');
        }

        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 1500);
        });
      }

      throw new Error('生成超时，请稍后刷新查看');
    },
    [setFlowStatus],
  );

  const handleAction = useCallback(
    async (
      action: 'save-draft' | 'generate' | 'confirm' | 'publish' | 'rollback',
    ) => {
      if (busyAction) return;

      if (action === 'publish') {
        const availability = getPublishAvailability(data);
        if (!availability.allowed) {
          const message = !availability.gate.hasResult
            ? '尚未获取门禁结果，暂不可发布'
            : availability.unpassedItems.length
              ? `暂不可发布：${availability.unpassedItems.join('、')}`
              : '暂不可发布';
          setFlowStatus(message, true);
          return;
        }
      }

      if (
        action === 'publish' &&
        draftDirty &&
        !window.confirm(
          '当前有未保存修改，发布操作仍将按已确认的版本执行。是否继续？',
        )
      ) {
        return;
      }

      if (
        action === 'rollback' &&
        !window.confirm('确定回滚到上一版本吗？')
      ) {
        return;
      }

      setBusyAction(action);

      try {
        if (action === 'save-draft') {
          await saveDraft();
          return;
        }

        if (action === 'generate') {
          if (draftDirty) await saveDraft();

          const result = await mutate(`${apiBase}/generate`, {
            method: 'POST',
            body: {},
          });
          const job =
            isRecord(result) && isRecord(result.job) ? result.job : {};
          const jobId = str(job.id);

          if (!jobId) throw new Error('生成任务未创建');

          await pollJob(jobId);
          await refreshData();
          setFlowStatus('预览已生成，请打开预览检查后确认');
          return;
        }

        if (action === 'confirm') {
          await mutate(
            `${apiBase}/confirm`,
            { method: 'POST', body: {} },
            '预览已确认，可以发布',
          );
          return;
        }

        if (action === 'publish') {
          await mutate(
            `${apiBase}/publish`,
            { method: 'POST', body: {} },
            '已发布到线上',
          );
          return;
        }

        await mutate(`${apiBase}/rollback`, {
          method: 'POST',
          body: {},
        });
      } catch (actionError) {
        const message = errorText(actionError);
        setFlowMessage(message);
        showToast(message, true);
      } finally {
        setBusyAction('');
      }
    },
    [
      apiBase,
      busyAction,
      data,
      draftDirty,
      mutate,
      pollJob,
      refreshData,
      saveDraft,
      setFlowStatus,
      showToast,
    ],
  );

  if (loading) return <LoadingPanel />;
  if (error) return <ErrorPanel message={error} slug={slug} />;
  if (!data || !draft) return <LoadingPanel />;

  const pendingCount = countPendingProposals(data);
  const unreadCount = countUnreadLeads(data);
  const published = Boolean(data.site.publish);
  const unpublished =
    data.hasUnpublishedChanges || data.cmsHasUnpublishedChanges;

  const viewProps: SiteAdminViewProps = {
    data,
    slug,
    apiBase,
    draft,
    setDraft: (nextDraft) => setDraft(nextDraft),
    draftDirty,
    saveDraft,
    mutate,
    toast: showToast,
    goto,
    contentTab,
    setContentTab: (nextTab) => setContentTab(nextTab),
  };

  let currentView;
  switch (view) {
    case 'dashboard':
      currentView = (
        <DashboardView
          busyAction={busyAction}
          data={data}
          draftDirty={draftDirty}
          flowMessage={flowMessage}
          goto={goto}
          onAction={(action) => void handleAction(action)}
        />
      );
      break;
    case 'content':
      currentView = <ContentView {...viewProps} />;
      break;
    case 'columns':
      currentView = (
        <CollectionView
          {...viewProps}
          name={'columns' satisfies CollectionName}
          withHead
        />
      );
      break;
    case 'tags':
      currentView = (
        <CollectionView
          {...viewProps}
          name={'tags' satisfies CollectionName}
          withHead
        />
      );
      break;
    case 'links':
      currentView = (
        <CollectionView
          {...viewProps}
          name={'links' satisfies CollectionName}
          withHead
        />
      );
      break;
    case 'banners':
      currentView = (
        <CollectionView
          {...viewProps}
          name={'banners' satisfies CollectionName}
          withHead
        />
      );
      break;
    case 'style':
      currentView = <StyleView {...viewProps} />;
      break;
    case 'media':
      currentView = <MediaView {...viewProps} />;
      break;
    case 'leads':
      currentView = <LeadsView {...viewProps} />;
      break;
    case 'agent':
      currentView = <AgentView {...viewProps} />;
      break;
    case 'approvals':
      currentView = <ApprovalsView {...viewProps} />;
      break;
    case 'stats':
      currentView = <StatsView {...viewProps} />;
      break;
    case 'agent-config':
      currentView = <AgentConfigView {...viewProps} />;
      break;
    case 'settings':
      currentView = <SettingsView {...viewProps} />;
      break;
    case 'audit':
      currentView = <AuditView {...viewProps} />;
      break;
    case 'model':
      currentView = <ModelView />;
      break;
    case 'dict':
      currentView = <DictView />;
      break;
    case 'members':
      currentView = <MembersView {...viewProps} />;
      break;
    case 'permissions':
      currentView = <PermissionsView {...viewProps} />;
      break;
    default:
      currentView = (
        <DashboardView
          busyAction={busyAction}
          data={data}
          draftDirty={draftDirty}
          flowMessage={flowMessage}
          goto={goto}
          onAction={(action) => void handleAction(action)}
        />
      );
  }

  return (
    <div className="flex min-h-dvh min-w-0 overflow-x-hidden bg-background text-foreground">
      {navOpen ? (
        <button
          aria-label="关闭菜单"
          className="fixed inset-0 z-40 bg-black/20 md:hidden"
          onClick={() => setNavOpen(false)}
          type="button"
        />
      ) : null}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-dvh w-[min(18rem,calc(100vw-2rem))] min-w-0 -translate-x-full flex-col border-r border-border bg-white transition-transform md:sticky md:top-0 md:z-30 md:w-64 md:translate-x-0 ${
          navOpen ? 'translate-x-0' : ''
        }`}
      >
        <div className="border-b border-border px-5 py-5">
          <div className="text-xl font-semibold tracking-tight">
            Site<span className="text-primary">Atlas</span>
          </div>
          <p className="mt-4 break-words font-medium">
            {draft.companyName || data.site.name || slug}
          </p>
          <p className="mt-1 break-all text-xs text-muted-foreground">
            /sites/{data.site.slug || slug}/admin
          </p>
        </div>

        <nav
          aria-label="站点后台导航"
          className="min-h-0 flex-1 overflow-y-auto px-3 py-4"
        >
          {NAV_GROUPS.map((group) => {
            const isClosed = closedGroups.has(group.title);

            return (
              <section className="mb-4" key={group.title}>
                <button
                  aria-expanded={!isClosed}
                  className="flex min-h-9 w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-semibold tracking-wide text-muted-foreground transition hover:bg-background"
                  onClick={() => toggleGroup(group.title)}
                  type="button"
                >
                  <span className="break-words">{group.title}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`shrink-0 transition-transform ${
                      isClosed ? '-rotate-90' : ''
                    }`}
                    size={15}
                  />
                </button>

                {!isClosed ? (
                  <div className="mt-1 space-y-1">
                    {group.items.map((item) => {
                      const Icon = ICONS[item.icon] || FileText;
                      const active = view === item.view;
                      const badgeCount =
                        item.badge === 'leads'
                          ? unreadCount
                          : item.badge === 'proposals'
                            ? pendingCount
                            : 0;

                      return (
                        <button
                          aria-current={active ? 'page' : undefined}
                          className={`flex min-h-10 w-full min-w-0 items-center gap-3 rounded-xl px-3 text-left text-sm transition ${
                            active
                              ? 'bg-primary/10 font-medium text-primary'
                              : 'text-foreground hover:bg-background'
                          }`}
                          key={item.view}
                          onClick={() => goto(item.view)}
                          type="button"
                        >
                          <Icon
                            aria-hidden="true"
                            className="shrink-0"
                            size={18}
                          />
                          <span className="min-w-0 flex-1 break-words">
                            {item.label}
                          </span>
                          {badgeCount > 0 ? (
                            <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-white">
                              {badgeCount}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
        </nav>

        <div className="border-t border-border px-5 py-4">
          {data.currentUser?.email ? (
            <p className="break-words text-xs leading-5 text-muted-foreground">
              {data.currentUser.email}
              {data.currentUser.role
                ? ` · ${ROLE_LABEL[data.currentUser.role] || ''}`
                : ''}
            </p>
          ) : null}
          <a
            className="mt-2 inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline"
            href="/console"
          >
            返回控制台
          </a>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex min-w-0 flex-wrap items-center gap-2 border-b border-border bg-white/70 px-3 py-3 backdrop-blur sm:px-6">
          <button
            aria-label="打开菜单"
            className={`${BUTTON_CLASS} min-h-9 px-3 md:hidden`}
            onClick={() => setNavOpen(true)}
            type="button"
          >
            <Menu aria-hidden="true" size={17} />
            <span>菜单</span>
          </button>

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span
              aria-hidden="true"
              className={`size-2.5 shrink-0 rounded-full ${
                published
                  ? unpublished
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
                  : 'bg-muted-foreground'
              }`}
            />
            <span className="min-w-0 break-words font-medium">
              {published
                ? unpublished
                  ? '已上线 · 有待发布修改'
                  : '已上线 · 与线上一致'
                : `未发布 · 草稿 v${data.draftRevision ?? '—'}`}
            </span>
            {published ? (
              <span className="hidden break-words text-xs text-muted-foreground sm:inline">
                草稿 v{data.draftRevision ?? '—'} ·{' '}
                {data.publishedRevision
                  ? `已发布 v${data.publishedRevision}`
                  : '尚未发布'}
              </span>
            ) : null}
          </div>

          <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
            <a
              className={`${BUTTON_CLASS} min-h-9 px-3`}
              href={`/console/preview/${encodeURIComponent(data.site.projectId)}/home`}
              rel="noopener noreferrer"
              target="_blank"
            >
              预览
            </a>
            {published ? (
              <a
                className={`${BUTTON_CLASS} min-h-9 px-3`}
                href={data.site.siteUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                查看站点
              </a>
            ) : null}
          </div>
        </header>

        <div className="border-b border-border px-3 sm:px-6">
          <div
            aria-label="已打开的页面"
            className="flex min-w-0 gap-2 overflow-x-auto py-2"
            role="tablist"
          >
            {tabs.map((tab) => (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-sm ${
                  view === tab
                    ? 'border-primary/30 bg-primary/10 text-primary'
                    : 'border-border bg-white text-muted-foreground'
                }`}
                key={tab}
                ref={(el) => {
                  if (view === tab) {
                    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                  }
                }}
              >
                <button
                  aria-selected={view === tab}
                  className="max-w-48 truncate"
                  onClick={() => goto(tab)}
                  role="tab"
                  type="button"
                >
                  {VIEW_LABELS[tab] || tab}
                </button>
                {tab !== 'dashboard' ? (
                  <button
                    aria-label={`关闭${VIEW_LABELS[tab] || tab}`}
                    className="flex size-6 shrink-0 items-center justify-center rounded-full transition hover:bg-black/5"
                    onClick={() => closeTab(tab)}
                    type="button"
                  >
                    <X aria-hidden="true" size={14} />
                  </button>
                ) : null}
              </span>
            ))}
          </div>
        </div>

        <main className="min-w-0 flex-1 px-3 py-6 sm:px-6 sm:py-8">
          {currentView}
        </main>
      </div>

      {toast ? (
        <div
          aria-live="polite"
          className={`fixed bottom-5 left-1/2 z-[60] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 break-words rounded-2xl border border-border bg-white/80 px-5 py-3 text-sm shadow-lg backdrop-blur ${
            toast.isError ? 'text-red-700' : 'text-foreground'
          }`}
          role={toast.isError ? 'alert' : 'status'}
        >
          {toast.msg}
        </div>
      ) : null}
    </div>
  );
}
