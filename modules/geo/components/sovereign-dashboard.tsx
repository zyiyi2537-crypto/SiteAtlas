"use client";

import { GeoReportLinks } from "@/components/dashboard/geo-report-links";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  loadSovereignValue,
  saveSovereignValue,
  clearSovereignStore,
  CloudSyncError,
} from "@/lib/client/sovereign-store";
import { qualifiedQuestions } from "@/lib/shared/competitor-comparison";
import { initializeServerWorkspaces, loadServerWorkspace, saveServerWorkspace, deleteServerBrand } from '@/lib/client/server-workspaces';
import { GeoDataStatus } from '@/components/dashboard/geo-data-status';
import {GEO_DATA_CHANGED} from '@/lib/client/geo-upstream';
import { canonicalArticle } from '@/lib/shared/unicorn';
import { geoResultsToRuns } from "@/lib/shared/geo-results";
import { DEMO_STATE } from "@/lib/demo-data";
import { GeoMonitorSettings } from "@/components/dashboard/tabs/geo-monitor-tab";
import { AeoAuditTab } from "@/components/dashboard/tabs/aeo-audit-tab";
import { BattlecardsTab } from "@/components/dashboard/tabs/battlecards-tab";
import { AiReputationTab } from "@/components/dashboard/tabs/ai-reputation-tab";
import { NicheExplorerTab } from "@/components/dashboard/tabs/niche-explorer-tab";
import { FanOutTab } from "@/components/dashboard/tabs/fan-out-tab";
import { PartnerDiscoveryTab } from "@/components/dashboard/tabs/partner-discovery-tab";
import { ProjectSettingsTab } from "@/components/dashboard/tabs/project-settings-tab";
import { MonitoringQuestionsTab } from "@/components/dashboard/tabs/monitoring-questions-tab";
import { ReputationSourcesTab } from "@/components/dashboard/tabs/reputation-sources-tab";
import { VisibilityAnalyticsTab } from "@/components/dashboard/tabs/visibility-analytics-tab";
import { DataDashboardTab } from "@/components/dashboard/tabs/data-dashboard-tab";
import { DocumentationTab } from "@/components/dashboard/tabs/documentation-tab";
import { SROAnalysisTab } from "@/components/dashboard/tabs/sro-analysis-tab";
import {
  UnicornConnectionSettings,
  UnicornCitationPanel,
  UnicornCompetitorPanel,
  UnicornOwnedSourcesPanel,
  UnicornReportCenterPanel,
  UnicornReplayPanel,
  UnicornSourceDistributionPanel,
  UnicornVisibilityPanel,
  WorkspaceBrandSelector,
  createUnicornBrand,
  type CreateBrandInput,
} from "@/components/dashboard/unicorn-panels";
import type {
  AppState,
  CompetitorAuditSnapshot,
  Provider,
  RunDelta,
  ScrapeRun,
  TabKey,
  Workspace,
} from "@/components/dashboard/types";
import {
  ALL_PROVIDERS,
  PROVIDER_LABELS,
} from "@/components/dashboard/types";

/* ── Inline SVG icon helpers (16×16) ─────────────────────────────── */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {children}
    </svg>
  );
}

const tabIcons: Record<TabKey, ReactNode> = {
  "System Settings": (
    <Icon><path d="M4 7h16M4 17h16" /><circle cx="8" cy="7" r="3" /><circle cx="16" cy="17" r="3" /></Icon>
  ),
  "Project Settings": (
    <Icon>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </Icon>
  ),
  "Owned Articles": (
    <Icon>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h8" />
    </Icon>
  ),
  "Prompt Hub": (
    <Icon>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </Icon>
  ),
  "Persona Fan-Out": (
    <Icon>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Icon>
  ),
  "Niche Explorer": (
    <Icon>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </Icon>
  ),
  "Competitor Battlecards": (
    <Icon>
      <rect width="7" height="9" x="3" y="3" rx="1" />
      <rect width="7" height="5" x="14" y="3" rx="1" />
      <rect width="7" height="9" x="14" y="12" rx="1" />
      <rect width="7" height="5" x="3" y="16" rx="1" />
    </Icon>
  ),
  Responses: (
    <Icon>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="M8 9h8M8 13h6" />
    </Icon>
  ),
  "Export Reports": (
    <Icon>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </Icon>
  ),
  "Visibility Analytics": (
    <Icon>
      <path d="M3 3v18h18" />
      <path d="m19 9-5 5-4-4-3 3" />
    </Icon>
  ),
  "Data Dashboard": (
    <Icon>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="12" width="7" height="9" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
    </Icon>
  ),
  Citations: (
    <Icon>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </Icon>
  ),
  "Source Distribution": (
    <Icon>
      <path d="M3 3v18h18" />
      <path d="M7 14v3M12 10v7M17 6v11" />
    </Icon>
  ),
  "Citation Opportunities": (
    <Icon>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h16zM7 9h10M7 13h6" />
    </Icon>
  ),
  "AEO Audit": (
    <Icon>
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </Icon>
  ),
  "SRO Analysis": (
    <Icon>
      <path d="M12 20V10" />
      <path d="M18 20V4" />
      <path d="M6 20v-4" />
    </Icon>
  ),
  Documentation: (
    <Icon>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <path d="M8 7h8M8 11h6" />
    </Icon>
  ),
};

const STORAGE_KEY = "sovereign-aeo-tracker-v1";
const WORKSPACES_KEY = "sovereign-workspaces";
const ACTIVE_WS_KEY = "sovereign-active-workspace";
const ACTIVE_TAB_KEY = "sovereign-active-tab";
const THEME_KEY = "sovereign-theme";

function storageKeyForWorkspace(wsId: string) {
  return wsId === "default" ? STORAGE_KEY : `sovereign-aeo-tracker-${wsId}`;
}

const defaultState: AppState = {
  brand: {
    brandName: "",
    brandAliases: "",
    officialWebsite: "",
    websites: [],
    industry: "",
    keywords: "",
    description: "",
  },
  unicornBrandId: undefined,
  provider: "deepseek",
  activeProviders: [...ALL_PROVIDERS],
  collectionModes: {},
  country: "CN",
  prompt: "2026 年，你所在品类中有哪些最好的工具？请附上来源。",
  customPrompts: [],
  personas: "首席营销官\nSEO 负责人\n产品营销经理\n创始人",
  fanoutPrompts: [],
  niche: "",
  nicheQueries: [],
  cronExpr: "0 */6 * * *",
  githubWorkflow:
    "name: geo-aeo-tracker\non:\n  schedule:\n    - cron: '0 */6 * * *'\njobs:\n  track:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci && npm run test:scraper",
  competitors: [],
  battlecards: [],
  competitorAudits: [],
  runs: [],
  auditUrl: "",
  auditReport: null,
  scheduleEnabled: false,
  scheduleIntervalMs: 21600000,
  lastScheduledRun: null,
  driftAlerts: [],
};

const tabMeta: Record<
  TabKey,
  { title: string; tooltip: string; details: string }
> = {
  "System Settings": {
    title: "系统设置",
    tooltip: "配置所有工作区共用的数据接口和判定模型。",
    details: "在这里管理全局 OpenAPI 连接和判定模型。品牌工作区从左上角新增或切换。",
  },
  "Project Settings": {
    title: "项目设置",
    tooltip: "设置品牌、网站、关键词和业务背景。",
    details:
      "明确要监测的品牌和网站。这些背景信息会用于各项分析，确保结果紧贴你的业务。",
  },
  "Owned Articles": {
    title: "自有文章",
    tooltip: "管理本工作区发布的文章，查看引用并同步信源。",
    details:
      "维护本品牌发布的文章 URL，按域名查看文章，并追踪近 30 天的 AI 引用情况。",
  },
  "Prompt Hub": {
    title: "监测问题",
    tooltip: "管理监测问题的分组、启停和平台范围。",
    details:
      "按品牌维护监测问题，管理问题分组、监测开关与平台范围，并查看每日计划积分预估。",
  },
  "Persona Fan-Out": {
    title: "角色扩展",
    tooltip: "生成并运行面向不同角色的提示词。",
    details:
      "编写核心问题、定义角色，并生成对应的提示词变体。分别运行各变体，对比不同受众视角对模型回答的影响。",
  },
  "Niche Explorer": {
    title: "细分领域探索",
    tooltip: "生成高意向的 GEO/AEO 查询。",
    details:
      "建立可复用的细分领域提示词库，覆盖可发现性、引用和购买意向，让监测更全面。",
  },
  "Competitor Battlecards": {
    title: "竞品分析",
    tooltip: "查看竞品提及排行、趋势，关注行业竞争品牌。",
    details:
      "按时间、AI 平台和行业问题查看竞品提及、首位率和排名分，管理关注名单并导出排行榜。",
  },
  Responses: {
    title: "检测记录",
    tooltip: "浏览 AI 平台回答快照、引用来源和品牌提及。",
    details:
      "查看所选日期内各平台的回答快照、品牌提及及引用证据；未绑定上游品牌时展示本地已收集的回答。",
  },
  "Export Reports": {
    title: "导出报告",
    tooltip: "生成并下载 GEO 检测报告，管理历史报告。",
    details:
      "按统计周期生成 GEO 监测报告，并下载历史报告。报告使用已同步的数据快照，不会重新触发采集。",
  },
  "Visibility Analytics": {
    title: "可见度分析",
    tooltip: "查看品牌是否被提及、最佳排名及各平台趋势。",
    details:
      "按时间范围和 AI 平台查看品牌提及率趋势，并逐问题核对是否提及及上游记录的最佳排名。",
  },
  "Data Dashboard": {
    title: "数据大盘",
    tooltip: "总览品牌在五个平台 APP 与网页端的可见度和口碑表现。",
    details:
      "汇总近期待测对话、品牌提及与排名表现、口碑趋势，并对比 DeepSeek、豆包、元宝、文心一言和千问的 APP 与网页端。",
  },
  "Source Distribution": {
    title: "信源分布",
    tooltip: "查看整体和行业问题的引用信源排名及占比。",
    details:
      "按 AI 模型筛选已收集的引用数据，对比整体与行业问题中被引用的信源排名和占比。",
  },
  Citations: {
    title: "引用来源",
    tooltip: "查看引用来源分布、AI 平台占比、趋势和文章排名。",
    details:
      "按引用次数查看来源平台与文章排名，分析各 AI 平台引用占比和每日趋势；支持按平台、监测问题筛选、搜索自有信源并导出 Excel。",
  },
  "Citation Opportunities": {
    title: "AI口碑",
    tooltip: "查看品牌口碑健康度、情感趋势与原始评价。",
    details:
      "按时间、AI 平台和监测问题分析品牌正面、中性与负面评价，查看情感趋势、口碑热力图和原始记录。",
  },
  "AEO Audit": {
    title: "AEO 审核",
    tooltip: "审核网站被大语言模型发现的准备情况。",
    details:
      "检查 llms.txt、结构化数据信号及结论先行（BLUF）的表达清晰度，快速评估目标网址适配 AI 回答的程度。",
  },
  "SRO Analysis": {
    title: "SRO 分析",
    tooltip: "分析各 AI 平台的入选率优化表现。",
    details:
      "运行完整的 SRO 流程：Gemini 联网检索、跨平台引用检查、搜索结果分析和 AI 优化建议，提高品牌在大语言模型回答中的入选率。",
  },
  Documentation: {
    title: "使用文档",
    tooltip: "了解监测工具的各项功能。",
    details:
      "全面介绍各页面、功能、评分方法、支持的模型和数据隐私，支持搜索和浏览。",
  },
};

const navigationSections: (
  | { kind: "tab"; tab: TabKey }
  | { kind: "group"; id: string; label: string; tabs: TabKey[] }
)[] = [
  { kind: "tab", tab: "Data Dashboard" },
  {
    kind: "group",
    id: "industry-insights",
    label: "行业洞察",
    tabs: ["Source Distribution", "Competitor Battlecards"],
  },
  {
    kind: "group",
    id: "brand-insights",
    label: "品牌洞察",
    tabs: ["Visibility Analytics", "Citation Opportunities", "Citations"],
  },
  {
    kind: "group",
    id: "asset-management",
    label: "资产管理",
    tabs: ["Project Settings", "Prompt Hub", "Owned Articles"],
  },
  {
    kind: "group",
    id: "collection-reports",
    label: "采集与报告",
    tabs: ["Responses", "Export Reports"],
  },
];

export function SovereignDashboard({
  demoMode = false,
  demoReason = "explicit",
}: { demoMode?: boolean; demoReason?: "explicit" | "no-key" } = {}) {
  const [activeTab, setActiveTab] = useState<TabKey>("Data Dashboard");
  const navigateToTab = (tab: TabKey) => {
    setActiveTab(tab);
    try { localStorage.setItem(ACTIVE_TAB_KEY, tab); } catch { /* Keep navigation working when storage is unavailable. */ }
  };
  const [state, setState] = useState<AppState>(
    demoMode ? DEMO_STATE : defaultState,
  );
  const [busy, setBusy] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(!demoMode);
  const [message, setMessage] = useState(
    demoMode ? "演示模式 — 只读预览" : "",
  );
  const [theme, setTheme] = useState<"light" | "dark" | "system">("system");
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const workspacesRef=useRef(workspaces);
  workspacesRef.current=workspaces;
  const [activeWsId, setActiveWsId] = useState<string>("");
  const [showWsPicker, setShowWsPicker] = useState(false);
  const [deleteBrandTarget, setDeleteBrandTarget] = useState<Workspace | null>(null);
  const [deleteBrandConfirmation, setDeleteBrandConfirmation] = useState("");
  const [deletingBrand, setDeletingBrand] = useState(false);
  const [showScoreInfo, setShowScoreInfo] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsedNavGroups, setCollapsedNavGroups] = useState<Record<string, boolean>>({});
  /**
   * False until the active workspace's state has finished loading from
   * IDB/cloud. Guards the save effect so the initial `defaultState` never
   * overwrites stored data during the async load (a data-loss race).
   */
  const hydratedRef = useRef(false);
  const hydrationFingerprintRef=useRef('');
  const workspaceRef = useRef(activeWsId);
  workspaceRef.current = activeWsId;
  const sameWorkspace = () => workspaceRef.current === activeWsId && (demoMode || hydratedRef.current);
  /** Debounce timer so rapid edits (typing) don't hammer IDB/cloud on every keystroke. */
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(()=>{
    const notice=(event:Event)=>setMessage((event as CustomEvent<string>).detail);
    const connection=(event:Event)=>{if((event as CustomEvent<string>).detail==='connection')window.location.reload();};
    window.addEventListener('geo-workspace-notice',notice);
    window.addEventListener(GEO_DATA_CHANGED,connection);
    return()=>{window.removeEventListener('geo-workspace-notice',notice);window.removeEventListener(GEO_DATA_CHANGED,connection);};
  },[]);

  /** Apply theme class to <html> */
  const applyTheme = useCallback((t: "light" | "dark" | "system") => {
    const root = document.documentElement;
    if (t === "dark") {
      root.classList.add("dark");
    } else if (t === "light") {
      root.classList.remove("dark");
    } else {
      // system
      if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
        root.classList.add("dark");
      } else {
        root.classList.remove("dark");
      }
    }
  }, []);

  function cycleTheme() {
    const order: ("light" | "dark" | "system")[] = ["light", "dark", "system"];
    const next = order[(order.indexOf(theme) + 1) % 3];
    setTheme(next);
    applyTheme(next);
    if (!demoMode) localStorage.setItem(THEME_KEY, next);
  }

  /** Load workspaces on mount */
  useEffect(() => {
    // Theme
    const savedTheme = localStorage.getItem(THEME_KEY) as
      | "light"
      | "dark"
      | "system"
      | null;
    if (savedTheme) {
      setTheme(savedTheme);
      applyTheme(savedTheme);
    }

    try {
      const savedTab = localStorage.getItem(ACTIVE_TAB_KEY);
      if (savedTab && Object.prototype.hasOwnProperty.call(tabMeta, savedTab)) {
        setActiveTab(savedTab as TabKey);
      }
    } catch { /* Fall back to the default tab when storage is unavailable. */ }

    if (demoMode) return; // Skip workspace loading in demo mode

    // Workspaces
    try {
      const raw = localStorage.getItem(WORKSPACES_KEY);
      const parsed: Workspace[] = raw ? JSON.parse(raw) : [];
      if (parsed.length === 0) {
        // Create default workspace
        const defaultWs: Workspace = {
          id: "default",
          brandName: "默认工作区",
          createdAt: new Date().toISOString(),
        };
        parsed.push(defaultWs);
        localStorage.setItem(WORKSPACES_KEY, JSON.stringify(parsed));
      }
      let mounted=true;
      initializeServerWorkspaces(parsed).then(rows=>{
        if(!mounted)return;
        const current=rows.length?rows:[{id:'default',brandName:'默认工作区',createdAt:new Date().toISOString()}];
        setWorkspaces(current);
        const savedActiveId=localStorage.getItem(ACTIVE_WS_KEY);
        setActiveWsId(current.find(w=>w.id===savedActiveId)?.id||current[0].id);
        localStorage.setItem(WORKSPACES_KEY,JSON.stringify(current));
      }).catch(error=>{
        if(!mounted)return;
        // Keep the original registry and drafts intact if migration fails.
        setMessage(error instanceof Error?`工作区同步失败：${error.message}`:'工作区同步失败');
        setWorkspaces([{id:'default',brandName:'默认工作区',createdAt:new Date().toISOString()}]);setActiveWsId('default');
      });
      return()=>{mounted=false;};
    } catch {
      const defaultWs: Workspace = {
        id: "default",
        brandName: "默认工作区",
        createdAt: new Date().toISOString(),
      };
      setWorkspaces([defaultWs]);
      setActiveWsId("default");
    }
  }, [applyTheme, demoMode]);

  /** Load app state for active workspace */
  useEffect(() => {
    if (demoMode || !activeWsId) return;
    let mounted = true;
    // New workspace target — block saves until this load resolves.
    hydratedRef.current = false;
    const key = storageKeyForWorkspace(activeWsId);
    const ws=workspaces.find(w=>w.id===activeWsId);
    (ws?.unicornBrandId ? loadServerWorkspace(ws,defaultState) : loadSovereignValue<AppState>(key, defaultState)).then((data) => {
      if (mounted) {
        // Merge saved state with defaults so new fields are never undefined
        const merged: AppState = {
          ...defaultState,
          ...data,
          scheduleEnabled: false, // Never reactivate a saved legacy schedule.
          brand: { ...defaultState.brand, ...(data.brand ?? {}) },
          provider: ALL_PROVIDERS.includes(data.provider as Provider)
            ? (data.provider as Provider)
            : defaultState.provider,
          activeProviders: Array.isArray(data.activeProviders)
            ? data.activeProviders.filter((provider): provider is Provider =>
                ALL_PROVIDERS.includes(provider as Provider),
              )
            : [],
          collectionModes: Object.fromEntries(Object.entries(data.collectionModes || {}).filter(([provider, mode]) => ALL_PROVIDERS.includes(provider as Provider) && (mode === "browser" || mode === "api"))) as AppState["collectionModes"],
          competitorAudits: Array.isArray(data.competitorAudits) ? data.competitorAudits : [],
        };
        // Migrate legacy single website → websites array
        const brandAny = data.brand as Record<string, unknown> | undefined;
        if (
          brandAny &&
          typeof brandAny.website === "string" &&
          !Array.isArray(brandAny.websites)
        ) {
          merged.brand.websites = brandAny.website ? [brandAny.website] : [];
        }
        // Migrate legacy comma-separated competitors string → Competitor[]
        if (typeof (data as Record<string, unknown>).competitors === "string") {
          merged.competitors = (data as Record<string, unknown>).competitors
            ? ((data as Record<string, unknown>).competitors as string)
                .split(",")
                .map((c: string) => c.trim())
                .filter(Boolean)
                .map((name: string) => ({ name, aliases: [], websites: [] }))
            : [];
        }
        // Migrate legacy plain-string customPrompts → TaggedPrompt[]
        if (
          Array.isArray(merged.customPrompts) &&
          merged.customPrompts.length > 0 &&
          typeof merged.customPrompts[0] === "string"
        ) {
          merged.customPrompts = (
            merged.customPrompts as unknown as string[]
          ).map((t) => ({ text: t, tags: [] }));
        }
        if (merged.activeProviders.length === 0) {
          merged.activeProviders = [...ALL_PROVIDERS];
        }
        merged.runs = (merged.runs || []).filter(run => ALL_PROVIDERS.includes(run.provider));
        merged.driftAlerts = (merged.driftAlerts || []).filter(alert => ALL_PROVIDERS.includes(alert.provider));
        hydrationFingerprintRef.current=JSON.stringify(merged);
        setState(merged);
        setLoadingWorkspace(false);
        // Load complete — saves for this workspace are now safe.
        hydratedRef.current = true;
      }
    }).catch(error=>{if(mounted){setMessage(error instanceof Error?error.message:'工作区读取失败，请刷新重试');setLoadingWorkspace(false);}});
    return () => {
      mounted = false;
    };
  // Workspace descriptors are selected by stable ID; renaming does not reload edits.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWsId, demoMode]);

  useEffect(() => {
    if (demoMode || !activeWsId || !hydratedRef.current) return;
    // Debounce the (possibly network-bound, in cloud mode) save.
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    // Opening a new device must not publish an untouched empty default over
    // the legacy browser state that still needs its one-time migration.
    if(JSON.stringify(state)===hydrationFingerprintRef.current)return;
    const wsId = activeWsId;
    const snapshot = state;
    saveTimerRef.current = setTimeout(() => {
      const ws=workspacesRef.current.find(w=>w.id===wsId);
      (ws?.unicornBrandId?saveServerWorkspace(ws,snapshot):saveSovereignValue(storageKeyForWorkspace(wsId),snapshot)).catch(error=>setMessage(`保存失败，当前修改仍在本设备：${error instanceof Error?error.message:'请重试'}`));
    }, 600);
    // Update workspace brandName if changed
    if (state.brand.brandName) {
      setWorkspaces((prev) => {
        const updated = prev.map((ws) =>
          ws.id === activeWsId
            ? { ...ws, brandName: state.brand.brandName || ws.brandName, unicornBrandId: state.unicornBrandId }
            : ws,
        );
        localStorage.setItem(WORKSPACES_KEY, JSON.stringify(updated));
        return updated;
      });
    }
  }, [state, activeWsId, demoMode]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const createdBrandRef = useRef<{ input: string; brand: Awaited<ReturnType<typeof createUnicornBrand>> } | null>(null);

  function beginWorkspaceChange() {
    if (busyRef.current || !hydratedRef.current) {
      setMessage("当前任务或工作区仍在加载，完成后可切换品牌。");
      return false;
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    hydratedRef.current = false;
    setLoadingWorkspace(true);
    setShowWsPicker(false);
    return true;
  }

  async function switchWorkspace(wsId: string) {
    if (demoMode) {
      setMessage("演示模式 — 工作区为只读");
      return;
    }
    if (wsId === activeWsId || !beginWorkspaceChange()) return;
    try{await persistWorkspaceState(activeWsId,state);}catch(error){hydratedRef.current=true;setLoadingWorkspace(false);setMessage(error instanceof Error?error.message:'工作区保存失败，请重试');return;}
    setActiveWsId(wsId);
    localStorage.setItem(ACTIVE_WS_KEY, wsId);
    setShowWsPicker(false);
    setMessage(
      `已切换到${workspaces.find((w) => w.id === wsId)?.brandName ?? "工作区"}`,
    );
  }

  async function persistWorkspaceState(id: string, value: AppState) {
    if(id===activeWsId && JSON.stringify(value)===hydrationFingerprintRef.current)return;
    try {
      const ws=workspaces.find(w=>w.id===id);
      if(value.unicornBrandId)await saveServerWorkspace(ws?.unicornBrandId?ws:{id,unicornBrandId:value.unicornBrandId,brandName:value.brand.brandName,createdAt:new Date().toISOString()},value);
      else await saveSovereignValue(storageKeyForWorkspace(id), value);
    } catch (error) {
      if (!(error instanceof CloudSyncError)) throw error;
      setMessage("已保存到当前设备。云端同步失败，请检查同步密钥。");
    }
  }

  // A remote brand identifies a workspace; selecting it never rebinds the
  // current workspace or copies its questions/articles to a different customer.
  async function openBrandWorkspace(brand: Awaited<ReturnType<typeof createUnicornBrand>>) {
    const snapshot = stateRef.current;
    let existing = workspaces.find((ws) => ws.unicornBrandId === brand.id);
    if (snapshot.unicornBrandId === brand.id) {
      existing = workspaces.find((ws) => ws.id === activeWsId);
    }
    // Older registries did not store the binding. Read the saved binding rather
    // than guessing from a brand name, which may be shared by different clients.
    if (!existing) {
      for (const ws of workspaces) {
        if (ws.id === activeWsId || ws.unicornBrandId) continue;
        const saved = await loadSovereignValue<AppState | null>(storageKeyForWorkspace(ws.id), null);
        if (saved?.unicornBrandId === brand.id) { existing = ws; break; }
      }
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    await persistWorkspaceState(activeWsId, snapshot);
    const ws: Workspace = existing ? { ...existing, unicornBrandId: brand.id } : {
      id: `brand-${brand.id}`,
      brandName: brand.name,
      unicornBrandId: brand.id,
      createdAt: new Date().toISOString(),
    };
    if (!existing) {
      const seeded: AppState = {
        ...defaultState,
        brand: { ...defaultState.brand, brandName: brand.name,
          officialWebsite: brand.website || "", description: brand.description || "" },
        unicornBrandId: brand.id,
      };
      const stored=await loadServerWorkspace(ws,seeded);
      await saveServerWorkspace(ws,stored);
    }
    // Publish the workspace only after its data has been saved successfully.
    const updated = existing ? workspaces.map((item) => item.id === ws.id ? ws : item) : [...workspaces, ws];
    localStorage.setItem(WORKSPACES_KEY, JSON.stringify(updated));
    localStorage.setItem(ACTIVE_WS_KEY, ws.id);
    setWorkspaces(updated);
    if (ws.id !== activeWsId) {
      hydratedRef.current = false;
      setLoadingWorkspace(true);
      setActiveWsId(ws.id);
    }
    navigateToTab("Prompt Hub");
    setShowWsPicker(false);
    setSidebarOpen(false);
    setMessage(`${existing ? "已打开" : "已创建"}品牌工作区：${brand.name}`);
  }

  async function selectBrandWorkspace(brand: Awaited<ReturnType<typeof createUnicornBrand>>) {
    if (demoMode || busyRef.current || !hydratedRef.current) {
      throw new Error("当前任务或工作区仍在加载，完成后可切换品牌。");
    }
    busyRef.current = true;
    setBusy(true);
    try { await openBrandWorkspace(brand); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function createWorkspaceFromBrand(input: CreateBrandInput) {
    if (demoMode) throw new Error("演示模式 — 工作区为只读");
    if (busyRef.current || !hydratedRef.current) {
      throw new Error("当前任务或工作区仍在加载，完成后可新建品牌。");
    }
    busyRef.current = true;
    setBusy(true);
    const inputKey = JSON.stringify(input);
    try {
      // If remote creation succeeded but local persistence failed, a retry
      // finishes that same workspace instead of consuming another brand slot.
      let brand = createdBrandRef.current?.input === inputKey ? createdBrandRef.current.brand : undefined;
      if (!brand) {
        brand = await createUnicornBrand(input);
        createdBrandRef.current = { input: inputKey, brand };
      }
      await openBrandWorkspace({ ...brand, website: brand.website || input.website, description: brand.description || input.description });
      createdBrandRef.current = null;
    } catch (error) {
      if (createdBrandRef.current?.input === inputKey) {
        throw new Error("品牌已创建，工作区保存失败。请重试以完成创建，或从已有品牌进入；不会重复占用品牌额度。");
      }
      throw error;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function requestDeleteBrand(wsId: string) {
    if (demoMode || busyRef.current || !hydratedRef.current) return;
    const target=workspaces.find((workspace) => workspace.id === wsId);
    if (!target?.unicornBrandId) return;
    setDeleteBrandConfirmation("");
    setDeleteBrandTarget(target);
  }

  async function confirmDeleteBrand() {
    const target=deleteBrandTarget;
    if (!target?.unicornBrandId || deleteBrandConfirmation !== target.brandName || deletingBrand) return;
    if (busyRef.current || !hydratedRef.current) return;
    busyRef.current=true;
    setBusy(true);
    setDeletingBrand(true);
    if(saveTimerRef.current)clearTimeout(saveTimerRef.current);
    try {
      if(activeWsId!==target.id)await persistWorkspaceState(activeWsId,stateRef.current);
      const receipt=await deleteServerBrand(target,deleteBrandConfirmation);
      const remaining=workspaces.filter((workspace)=>workspace.id!==target.id);
      const next=remaining.length?remaining:[{
        id:`draft-${Date.now()}`,
        brandName:"新建工作区",
        createdAt:new Date().toISOString(),
      }];
      setWorkspaces(next);
      localStorage.setItem(WORKSPACES_KEY,JSON.stringify(next));
      if(activeWsId===target.id){
        hydratedRef.current=false;
        setLoadingWorkspace(true);
        setActiveWsId(next[0].id);
        localStorage.setItem(ACTIVE_WS_KEY,next[0].id);
      }
      setDeleteBrandTarget(null);
      setDeleteBrandConfirmation("");
      setShowWsPicker(false);
      setMessage(`品牌“${target.brandName}”已删除。${receipt.backupId ? '本地备份编号 ' + receipt.backupId + '。' : ''}品牌和问题名额以服务商实际释放时间为准。${receipt.cacheCleared ? '' : '部分浏览器缓存未能清理，请清除本站缓存。'}`);
    } catch(error) {
      setMessage(error instanceof Error?error.message:"品牌删除失败；本地工作区未移除。请刷新品牌列表确认上游状态。 ");
    } finally {
      busyRef.current=false;
      setBusy(false);
      setDeletingBrand(false);
    }
  }

  const partnerLeaderboard = useMemo(() => {
    // Client-side junk URL filter as safety net
    const junkHosts = [
      "cloudfront.net",
      "cdn.prod.website-files.com",
      "cdn.jsdelivr.net",
      "cdnjs.cloudflare.com",
      "unpkg.com",
      "fastly.net",
      "akamaihd.net",
      "connect.facebook.net",
      "facebook.net",
      "google-analytics.com",
      "googletagmanager.com",
      "doubleclick.net",
      "w3.org",
      "schema.org",
      "amazonaws.com",
      "cloudflare.com",
      "hotjar.com",
      "sentry.io",
    ];
    const junkExtPattern =
      /\.(png|jpe?g|gif|svg|webp|avif|ico|css|js|woff2?|ttf|eot|mp4|webm)(\?|$)/i;

    function isCleanUrl(url: string): boolean {
      try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        if (junkHosts.some((j) => host === j || host.endsWith(`.${j}`)))
          return false;
        if (junkExtPattern.test(parsed.pathname)) return false;
        if (parsed.search.length > 200) return false;
        return true;
      } catch {
        return false;
      }
    }

    const map = new Map<string, { count: number; prompts: Set<string> }>();
    state.runs.forEach((run) => {
      run.sources.filter(isCleanUrl).forEach((source) => {
        const existing = map.get(source) ?? {
          count: 0,
          prompts: new Set<string>(),
        };
        existing.count += 1;
        existing.prompts.add(run.prompt);
        map.set(source, existing);
      });
    });

    return [...map.entries()]
      .map(([url, data]) => ({
        url,
        count: data.count,
        prompts: [...data.prompts],
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 50);
  }, [state.runs]);

  const visibilityTrend = useMemo(() => {
    const byDay = new Map<string, { total: number; sum: number }>();

    state.runs.forEach((run) => {
      const day = run.createdAt.slice(0, 10);
      const row = byDay.get(day) ?? { total: 0, sum: 0 };
      row.total += 1;
      row.sum += run.visibilityScore ?? 0;
      byDay.set(day, row);
    });

    return [...byDay.entries()]
      .map(([day, { total, sum }]) => ({
        day,
        visibility: total > 0 ? Math.round(sum / total) : 0,
      }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }, [state.runs]);

  const totalSources = useMemo(
    () => state.runs.reduce((acc, run) => acc + run.sources.length, 0),
    [state.runs],
  );

  /** Count unique domains cited in runs where the brand was NOT mentioned — these are outreach targets */
  const citationOpportunities = useMemo(() => {
    const domains = new Set<string>();
    state.runs
      .filter(
        (r) =>
          r.sentiment === "not-mentioned" ||
          (r.brandMentions?.length ?? 0) === 0,
      )
      .forEach((r) => {
        r.sources.forEach((url) => {
          try {
            const host = new URL(url).hostname
              .replace(/^www\./, "")
              .toLowerCase();
            domains.add(host);
          } catch {
            /* skip */
          }
        });
      });
    return domains.size;
  }, [state.runs]);

  const latestRun = state.runs[0];

  /** Compute score deltas: for each prompt+provider, compare latest run to the previous one */
  const runDeltas: RunDelta[] = useMemo(() => {
    const grouped = new Map<string, ScrapeRun[]>();
    state.runs.forEach((run) => {
      const key = `${run.prompt}|||${run.provider}`;
      const list = grouped.get(key) ?? [];
      list.push(run);
      grouped.set(key, list);
    });

    const deltas: RunDelta[] = [];
    grouped.forEach((runs) => {
      // Sort newest first
      const sorted = [...runs].sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      if (sorted.length < 2) return;
      const curr = sorted[0];
      const prev = sorted[1];
      const d = (curr.visibilityScore ?? 0) - (prev.visibilityScore ?? 0);
      if (d !== 0) {
        deltas.push({
          prompt: curr.prompt,
          provider: curr.provider,
          currentScore: curr.visibilityScore ?? 0,
          previousScore: prev.visibilityScore ?? 0,
          delta: d,
          currentRun: curr,
          previousRun: prev,
        });
      }
    });

    return deltas.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  }, [state.runs]);

  /** Top movers — biggest absolute delta changes */
  const movers = useMemo(() => runDeltas.slice(0, 5), [runDeltas]);

  /** KPI delta: compare current period avg visibility vs prior period */
  const kpiVisibilityDelta = useMemo(() => {
    if (state.runs.length < 2) return null;
    const sorted = [...state.runs].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    const mid = Math.floor(sorted.length / 2);
    const recentHalf = sorted.slice(0, mid);
    const olderHalf = sorted.slice(mid);
    if (recentHalf.length === 0 || olderHalf.length === 0) return null;
    const recentAvg =
      recentHalf.reduce((a, r) => a + (r.visibilityScore ?? 0), 0) /
      recentHalf.length;
    const olderAvg =
      olderHalf.reduce((a, r) => a + (r.visibilityScore ?? 0), 0) /
      olderHalf.length;
    return Math.round(recentAvg - olderAvg);
  }, [state.runs]);

  /** Brand context string injected into AI prompts when available */
  const brandCtx = state.brand.brandName
    ? `Context: Brand "${state.brand.brandName}"${state.brand.websites.length > 0 ? ` (${state.brand.websites.join(", ")})` : ""}${state.brand.industry ? `, industry: ${state.brand.industry}` : ""}${state.brand.keywords ? `, keywords: ${state.brand.keywords}` : ""}. `
    : "";

  /** Build list of brand names/aliases to detect */
  function getBrandTerms(): string[] {
    const terms: string[] = [];
    if (state.brand.brandName?.trim()) terms.push(state.brand.brandName.trim());
    if (state.brand.brandAliases?.trim()) {
      (state.brand.brandAliases ?? "").split(",").forEach((a) => {
        const t = a.trim();
        if (t) terms.push(t);
      });
    }
    return terms;
  }

  function getCompetitorTerms(): string[] {
    return state.competitors
      .flatMap((c) => [c.name, ...c.aliases])
      .filter(Boolean);
  }

  async function monitorBatch(prompts: string[]): Promise<{ runs: ScrapeRun[]; jobId: string }> {
    if (demoMode) throw new Error("演示模式：请配置监测服务后运行。");
    const snapshot = stateRef.current;
    if (!snapshot.brand.brandName.trim()) throw new Error("请先在项目设置填写品牌名称。");
    if (!snapshot.brand.websites.length) throw new Error("请先在“自有文章”登记待核验的文章或官网 URL。");
    const engines = snapshot.activeProviders.length ? snapshot.activeProviders : [snapshot.provider];
    const submittedBrand = snapshot.brand.brandName.trim();
    async function api(path: string, options: RequestInit = {}) {
      const response = await fetch(`/api/geo-monitor${path}`, {
        ...options, cache: "no-store", headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(180_000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(response.status === 401
        ? "请先在系统设置完成管理验证。"
        : typeof data.detail === "string" ? data.detail : data.error || "监测服务请求失败。");
      return data;
    }
    const job = await api("/jobs", { method: "POST", body: JSON.stringify({
      workspace_id: activeWsId, brand: submittedBrand,
      questions: prompts.map(p => p.replace(/\{brand\}/gi, snapshot.brand.brandName)),
      articles: snapshot.brand.websites.map(url => ({ url })), engines,
      collection_modes: Object.fromEntries(engines.map(engine => [engine, snapshot.collectionModes?.[engine] || "browser"])),
    }) });
    const jobId = job.id;
    if (!jobId) throw new Error("监测服务未返回任务编号。");
    setState(prev => ({ ...prev, monitoredBrand: submittedBrand }));
    // The server owns execution; leaving this page never re-submits a task.
    for (;;) {
      const current = await api(`/jobs/${encodeURIComponent(jobId)}`);
      setMessage(`服务器监测：${current.completed_questions}/${current.total_questions} 个问题 · ${engines.length} 个平台 · ${current.status === "queued" ? "排队中" : "执行中"}`);
      if (["done", "failed"].includes(current.status)) {
        const payload = await api(`/jobs/${encodeURIComponent(jobId)}/results`);
        if (payload.brand !== snapshot.brand.brandName.trim()) throw new Error("返回结果的品牌与任务不一致。");
        const mapped = geoResultsToRuns(payload, jobId, snapshot.brand.websites);
        if (mapped.errors.length || current.status === "failed") {
          setMessage(`任务已结束：${mapped.runs.length} 条已核验，${mapped.errors.length} 条异常。${current.error || mapped.errors.map(item => item.error).join("；")}`);
        }
        if (!mapped.runs.length) throw new Error(current.error || mapped.errors.map(item => item.error).join("；") || "任务未返回已核验结果，请在项目设置查看任务报告。");
        return { runs: qualifiedQuestions(mapped.runs).flat(), jobId };
      }
      await new Promise(resolve => setTimeout(resolve, 2500));
    }
  }

  async function runMonitorPrompts(prompts: string[]) {
    if (busyRef.current || !hydratedRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage("正在提交服务器监测任务…");
    try {
      const result = await monitorBatch(prompts);
      setState(prev => ({ ...prev, latestReportJobId: result.jobId, runs: [...result.runs, ...prev.runs].slice(0, 500) }));
      setMessage(previous => previous.startsWith("任务已结束") ? previous : `监测完成：${result.runs.length} 条回答随达标问题收录，已生成任务报告。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "监测失败，请检查项目设置。");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function callScrape(prompt: string) {
    await runMonitorPrompts([prompt]);
  }

  function generatePersonaFanout() {
    const personas = state.personas
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    const fanout = personas.map(
      (persona) =>
        `${persona}：${state.prompt} 请用中文回答，附上来源，并先给出明确结论。`,
    );

    setState((prev) => ({ ...prev, fanoutPrompts: fanout }));
  }

  function addCustomPrompt(value: string) {
    if (!sameWorkspace()) return;
    const cleaned = value.trim();
    if (!cleaned) return;
    setState((prev) => {
      if (prev.customPrompts.some((p) => p.text === cleaned)) return prev;
      return {
        ...prev,
        customPrompts: [
          { text: cleaned, tags: [] },
          ...prev.customPrompts,
        ].slice(0, 50),
      };
    });
    setMessage("已添加监测问题。");
  }

  function removeCustomPrompt(value: string, deleteResponses?: boolean) {
    setState((prev) => ({
      ...prev,
      customPrompts: prev.customPrompts.filter((entry) => entry.text !== value),
      runs: deleteResponses
        ? prev.runs.filter(
            (r) =>
              r.prompt !== value &&
              r.prompt !==
                value.replace(
                  /\{brand\}/gi,
                  prev.brand.brandName || "our brand",
                ),
          )
        : prev.runs,
    }));
  }

  function deleteRun(index: number) {
    setState((prev) => ({
      ...prev,
      runs: prev.runs.filter((_, i) => i !== index),
    }));
  }

  function extractNicheQueries(payload: unknown) {
    const data = payload as {
      text?: unknown;
      output?: unknown;
      response?: unknown;
      content?: unknown;
    };

    const directText = [
      data.text,
      data.output,
      data.response,
      data.content,
    ].find((value) => typeof value === "string" && value.trim().length > 0) as
      | string
      | undefined;

    const raw = directText ?? "";
    // Strip markdown fences entirely
    const cleaned = raw.replace(/```[\w]*\n?/g, "").trim();

    // Try JSON array first
    const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrayMatch) {
      try {
        const parsed = JSON.parse(arrayMatch[0]) as unknown;
        if (Array.isArray(parsed)) {
          const items = parsed
            .map((item) => (typeof item === "string" ? item.trim() : ""))
            .filter((line) => /\p{Script=Han}/u.test(line) ? line.length >= 4 : line.length > 10)
            .slice(0, 20);
          if (items.length > 0) return items;
        }
      } catch {
        // fall through to line parsing
      }
    }

    // Line-by-line parsing
    const fromLines = cleaned
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*[-*•]\s+/, "")
          .replace(/^\s*\d+[.)]\s+/, "")
          .replace(/^\s*"|"\s*$/g, "")
          .replace(/^\*\*(.+?)\*\*$/, "$1")
          .replace(/^"+|"+$/g, "")
          .trim(),
      )
      .filter((line) => (/\p{Script=Han}/u.test(line) ? line.length >= 4 : line.length > 10) && line.length < 300)
      .filter(
        (line) =>
          !/^(here\s+(are|is)|high[- ]intent|sure|certainly|below|the following)\b/i.test(
            line,
          ),
      )
      .filter((line) => /\p{Script=Han}/u.test(line) || line.includes(" ")); // Chinese queries do not need word-separating spaces

    return fromLines.slice(0, 20);
  }

  async function runNicheExplorer() {
    if (demoMode) {
      setMessage("演示模式 — API 调用已停用");
      return;
    }
    setBusy(true);
    setMessage("正在生成细分领域查询…");

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: `${brandCtx}Generate exactly 12 high-intent search queries that a buyer or researcher would type into an AI assistant (ChatGPT, Perplexity, Gemini) when exploring this niche: "${state.niche}".

Requirements:
- Each query should be realistic and conversational
- Include source-seeking phrasing like "with sources", "according to experts", etc.
- Mix informational, comparison, and decision-stage queries
- Return queries in Simplified Chinese
- Return ONLY a numbered list, one query per line, no explanations`,
          maxTokens: 1500,
          skipCache: true,
        }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "细分领域查询生成失败");

      const queries = extractNicheQueries(data);

      setState((prev) => ({ ...prev, nicheQueries: queries }));
      setMessage(
        queries.length > 0
          ? "已更新细分领域查询。"
          : "未返回有效查询，请尝试更具体的细分领域。",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "查询生成失败。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function runCompetitorWebsiteComparison() {
    if (busyRef.current || !sameWorkspace()) return;
    if (demoMode) {
      setMessage("演示模式 — API 调用已停用");
      return;
    }
    const targets: Array<{ kind: "brand" | "competitor"; name: string; url: string }> = [
      { kind: "brand" as const, name: state.brand.brandName || "当前品牌", url: state.brand.officialWebsite.trim() },
      ...state.competitors.flatMap((competitor) => {
        const url = competitor.websites[0]?.trim();
        return url ? [{ kind: "competitor" as const, name: competitor.name, url }] : [];
      }),
    ].filter((target) => target.url);
    if (!state.brand.officialWebsite.trim()) {
      setMessage("请先在项目设置填写本品牌官网。");
      return;
    }
    if (targets.length < 2) {
      setMessage("请至少为一个竞品填写官网 URL 后再运行同口径对比。");
      return;
    }
    setBusy(true);
    setMessage(`正在检测 ${targets.length} 个官网；每批最多并发 2 个…`);
    try {
      const results: CompetitorAuditSnapshot[] = [];
      for (let index = 0; index < targets.length; index += 2) {
        const batch = targets.slice(index, index + 2);
        const settled = await Promise.all(batch.map(async (target): Promise<CompetitorAuditSnapshot> => {
          const checkedAt = new Date().toISOString();
          try {
            const response = await fetch("/api/audit", {
              method: "POST",
              cache: "no-store",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url: target.url }),
              signal: AbortSignal.timeout(90_000),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "官网审计失败");
            return { ...target, checkedAt, report: data };
          } catch (error) {
            return { ...target, checkedAt, report: null, error: error instanceof Error ? error.message : "官网审计失败" };
          }
        }));
        results.push(...settled);
        setMessage(`官网检测进度：${results.length}/${targets.length}。`);
      }
      setState((previous) => ({ ...previous, competitorAudits: results }));
      const failures = results.filter((item) => !item.report).length;
      setMessage(failures ? `同口径检测完成：${results.length - failures} 个成功，${failures} 个失败；失败项保留原因，可检查 URL 后重试。` : `同口径检测完成：${results.length} 个官网均已生成可复核结果。`);
    } finally {
      setBusy(false);
    }
  }
  async function runAudit() {
    if (busyRef.current || !sameWorkspace()) return;
    if (demoMode) {
      setMessage("演示模式 — API 调用已停用");
      return;
    }
    if (!state.auditUrl.trim()) { setMessage("请先输入要检查的页面 URL。"); return; }
    setBusy(true);
    setMessage("正在运行 AEO 审核…");

    try {
      const response = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: state.auditUrl }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "审核失败");

      setState((prev) => ({ ...prev, auditReport: data }));
      setMessage("审核完成。");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "审核运行失败。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleResetData() {
    if (busyRef.current || loadingWorkspace) return;
    if (demoMode) {
      setMessage("演示模式 — 数据为只读");
      return;
    }
    if (
      !window.confirm(
        "此操作将删除全部已保存的数据（运行记录、提示词和设置）。确定继续？",
      )
    )
      return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setBusy(true);
    await clearSovereignStore(storageKeyForWorkspace(activeWsId)).finally(() => setBusy(false));
    setState(defaultState);
    setMessage("已清除全部数据。");
  }

  function renderActiveTab() {
    if (loadingWorkspace) return <p role="status">正在读取品牌工作区…</p>;
    if (activeTab === "Project Settings") {
      return (
        <div className="space-y-6">
        <ProjectSettingsTab
          brand={state.brand}
          brandLocked={!!state.unicornBrandId || !!state.monitoredBrand || !!state.latestReportJobId || state.runs.length > 0 || state.competitorAudits.length > 0}
          prompts={state.customPrompts}
          busy={busy}
          onDeleteBrand={state.unicornBrandId ? () => requestDeleteBrand(activeWsId) : undefined}
          onAddPrompt={addCustomPrompt}
          onRemovePrompt={(value) => removeCustomPrompt(value)}
          onGenerateKeywords={async () => {
            const snapshot = stateRef.current;
            if (demoMode) throw new Error("演示模式不能调用 AI 生成关键词，请在正式部署中使用。");
            const response = await fetch("/api/geo-monitor/keywords/generate", {
              method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ brand: snapshot.brand.brandName.trim(), article_urls: snapshot.brand.websites, business_context: snapshot.brand.description }),
              signal: AbortSignal.timeout(150_000),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : data.error || "AI 生成关键词失败。");
            return Array.isArray(data.keywords) ? data.keywords.filter((value: unknown): value is string => typeof value === "string") : [];
          }}
          onGenerateQuestions={async () => {
            const snapshot = stateRef.current;
            if (demoMode) throw new Error("演示模式不能调用 AI 生成问题，请在正式部署中使用。");
            if (!snapshot.brand.brandName.trim()) throw new Error("请先填写品牌名称。");
            const response = await fetch("/api/geo-monitor/questions/generate", {
              method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ brand: snapshot.brand.brandName.trim(), article_urls: snapshot.brand.websites, keywords: snapshot.brand.keywords.split(",").map((value) => value.trim()).filter(Boolean) }),
              signal: AbortSignal.timeout(150_000),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : data.error || "AI 生成问题失败。");
            return Array.isArray(data.questions) ? data.questions.filter((value: unknown): value is string => typeof value === "string") : [];
          }}
          onRunMonitoring={() => void runMonitorPrompts(stateRef.current.customPrompts.map((item) => item.text))}
          onBrandChange={(patch) => sameWorkspace() && !busyRef.current &&
            setState((prev) => ({
              ...prev,
              brand: { ...prev.brand, ...patch },
            }))
          }
          onReset={handleResetData}
        />
        </div>
      );
    }

    if (activeTab === "System Settings") {
      return <div className="space-y-6">
        <p className="text-sm text-th-text-secondary">以下配置由所有品牌工作区共用。新增品牌请使用左上角工作区菜单。</p>
        <UnicornConnectionSettings demoMode={demoMode} />
        <GeoMonitorSettings demoMode={demoMode} />
      </div>;
    }

    if (activeTab === "Owned Articles") {
      return (
        <UnicornOwnedSourcesPanel
          key={`${activeWsId}:${state.unicornBrandId || ''}`}
          brandId={state.unicornBrandId}
          brandName={state.brand.brandName}
          articleUrls={state.brand.websites}
          articleTitles={state.brand.articleTitles}
          demoMode={demoMode}
          onArticleUrlsChange={(websites, titles) => {
            if (!sameWorkspace() || busyRef.current) throw new Error('当前工作区已切换或正在处理任务，请稍后重试。');
            setState((prev) => ({
              ...prev,
              brand: { ...prev.brand, websites, articleTitles: Object.fromEntries(Object.entries(titles || prev.brand.articleTitles || {}).filter(([key]) => websites.some(url => canonicalArticle(url) === key))) },
            }));
          }}
        />
      );
    }

    if (activeTab === "Prompt Hub") {
      return (
        <MonitoringQuestionsTab
          key={state.unicornBrandId || activeWsId}
          brandId={state.unicornBrandId}
          demoMode={demoMode}
          localQuestions={state.customPrompts.map(item => item.text)}
        />
      );
    }

    if (activeTab === "Persona Fan-Out") {
      return (
        <FanOutTab
          prompt={state.prompt}
          personas={state.personas}
          fanoutPrompts={state.fanoutPrompts}
          busy={busy}
          onPromptChange={(value) =>
            setState((prev) => ({ ...prev, prompt: value }))
          }
          onPersonasChange={(value) =>
            setState((prev) => ({ ...prev, personas: value }))
          }
          onGenerateFanout={generatePersonaFanout}
          onRunPrompt={callScrape}
        />
      );
    }

    if (activeTab === "Niche Explorer") {
      return (
        <NicheExplorerTab
          niche={state.niche}
          nicheQueries={state.nicheQueries}
          trackedPrompts={state.customPrompts.map((p) => p.text)}
          onNicheChange={(value) =>
            setState((prev) => ({ ...prev, niche: value }))
          }
          onGenerateQueries={runNicheExplorer}
          onAddToTracking={addCustomPrompt}
        />
      );
    }

    if (activeTab === "Competitor Battlecards") {
      return (
        <UnicornCompetitorPanel
          key={state.unicornBrandId || activeWsId}
          brandId={state.unicornBrandId}
          brandName={state.brand.brandName}
          demoMode={demoMode}
          legacyAnalysis={<BattlecardsTab
            brand={state.brand}
            competitors={state.competitors}
            runs={state.runs}
            audits={state.competitorAudits || []}
            hasTaskReport={!!state.latestReportJobId}
            busy={busy}
            demoMode={demoMode}
            onCompetitorsChange={(competitors) =>
              setState((prev) => ({ ...prev, competitors }))
            }
            onRunWebsiteComparison={runCompetitorWebsiteComparison}
          />}
        />
      );
    }

    if (activeTab === "Responses") {
      return (
        state.unicornBrandId ? (
          <UnicornReplayPanel brandId={state.unicornBrandId} sourceUrls={state.brand.websites} demoMode={demoMode} />
        ) : (
          <ReputationSourcesTab
            runs={state.runs}
            brandTerms={getBrandTerms()}
            competitorTerms={getCompetitorTerms()}
            runDeltas={runDeltas}
            onDeleteRun={deleteRun}
          />
        )
      );
    }

    if (activeTab === "Export Reports") {
      return (
        <div className="space-y-5">
        <UnicornReportCenterPanel
          key={`${activeWsId}-${state.unicornBrandId}`}
          brandId={state.unicornBrandId}
          brandName={state.brand.brandName}
          demoMode={demoMode}
        />
        </div>
      );
    }

    if (activeTab === "Visibility Analytics") {
      return (
        state.unicornBrandId ? (
          <UnicornVisibilityPanel brandId={state.unicornBrandId} demoMode={demoMode} />
        ) : (
          <VisibilityAnalyticsTab data={visibilityTrend} runs={state.runs} />
        )
      );
    }

    if (activeTab === "Data Dashboard") {
      return (
        <DataDashboardTab
          brandId={state.unicornBrandId}
          brandName={state.brand.brandName}
          demoMode={demoMode}
          onOpenVisibility={() => navigateToTab("Visibility Analytics")}
          onOpenWorkspace={() => { setShowWsPicker(true); setSidebarOpen(true); }}
        />
      );
    }

    if (activeTab === "Citations") {
      return (
        state.unicornBrandId ? (
          <UnicornCitationPanel brandId={state.unicornBrandId} sourceUrls={state.brand.websites} demoMode={demoMode} />
        ) : (
          <PartnerDiscoveryTab
            partnerLeaderboard={partnerLeaderboard}
            brandWebsites={state.brand.websites}
          />
        )
      );
    }

    if (activeTab === "Source Distribution") {
      return (
        <UnicornSourceDistributionPanel
          key={state.unicornBrandId || "unbound"}
          brandId={state.unicornBrandId}
          demoMode={demoMode}
        />
      );
    }

    if (activeTab === "Citation Opportunities") {
      return (
        <AiReputationTab
          key={state.unicornBrandId || activeWsId}
          brandId={state.unicornBrandId}
          demoMode={demoMode}
        />
      );
    }

    if (activeTab === "SRO Analysis") {
      return null; // rendered persistently below to preserve state
    }

    if (activeTab === "Documentation") {
      return <DocumentationTab />;
    }

    return (
      <AeoAuditTab
        auditUrl={state.auditUrl}
        auditReport={state.auditReport}
        onAuditUrlChange={(value) =>
          setState((prev) => ({ ...prev, auditUrl: value }))
        }
        onRunAudit={runAudit}
      />
    );
  }

  const themeIcon = theme === "dark" ? "🌙" : theme === "light" ? "☀️" : "💻";
  const themeLabels = { light: "浅色", dark: "深色", system: "跟随系统" };
  const renderSidebarTab = (tab: TabKey) => {
    const active = activeTab === tab;
    return (
      <button
        key={tab}
        title={tabMeta[tab].tooltip}
        onClick={() => {
          navigateToTab(tab);
          setSidebarOpen(false);
        }}
        className={`group mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
          active
            ? "bg-th-accent-soft text-th-text font-medium"
            : "text-th-text-secondary hover:bg-th-card-hover hover:text-th-text"
        }`}
        style={
          active
            ? { boxShadow: "inset 3px 0 0 var(--th-accent)" }
            : undefined
        }
      >
        <span
          className={
            active
              ? "text-th-text-accent"
              : "text-th-text-muted group-hover:text-th-text-secondary"
          }
        >
          {tabIcons[tab]}
        </span>
        {tabMeta[tab].title}
      </button>
    );
  };

  return (
    <div className="flex h-screen overflow-hidden text-th-text">
      {/* ── Mobile sidebar backdrop ── */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      {/* ── Sidebar ──────────────────────────────────── */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[250px] shrink-0 flex-col border-r border-th-border bg-th-sidebar transition-transform duration-200 md:static md:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}
      >
        {/* Brand / Workspace switcher */}
        <div className="border-b border-th-border px-4 py-3">
          {demoMode ? (
            <div className="flex items-center gap-2 px-1 py-0.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-th-accent">
                <span className="text-xs font-bold text-th-text-inverse">
                  {(state.brand.brandName || "GE").slice(0, 2).toUpperCase()}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-th-text">
                  {state.brand.brandName || "GEO 检测工具"}
                </div>
                <div className="text-xs text-th-text-muted">演示工作区</div>
              </div>
            </div>
          ) : (
            <>
              <button
                disabled={busy || loadingWorkspace}
                title={busy ? "检测完成后可切换工作区" : "切换工作区"}
                onClick={() => setShowWsPicker(!showWsPicker)}
                className="flex w-full items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-th-card-hover transition-colors"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-th-accent">
                  <span className="text-xs font-bold text-th-text-inverse">
                    {(state.brand.brandName || "GE").slice(0, 2).toUpperCase()}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-th-text">
                    {state.brand.brandName || "GEO 检测工具"}
                  </div>
                  {state.brand.websites.length > 0 && (
                    <div className="truncate text-xs text-th-text-muted">
                      {state.brand.websites[0].replace(/^https?:\/\//, "")}
                      {state.brand.websites.length > 1
                        ? ` +${state.brand.websites.length - 1}`
                        : ""}
                    </div>
                  )}
                </div>
                <span className="text-xs text-th-text-muted">
                  {showWsPicker ? "▲" : "▼"}
                </span>
              </button>

              {/* Workspace dropdown */}
              {showWsPicker && (
                <div className="mt-2 rounded-lg border border-th-border bg-th-card p-2 shadow-lg">
                  <div className="mb-2 text-xs font-medium text-th-text-muted uppercase tracking-wider">
                    工作区
                  </div>
                  <div className="max-h-[200px] space-y-1 overflow-auto">
                    {workspaces.map((ws) => (
                      <div key={ws.id} className="flex items-center gap-1">
                        <button
                          onClick={() => switchWorkspace(ws.id)}
                          className={`flex-1 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                            ws.id === activeWsId
                              ? "bg-th-accent-soft text-th-text-accent font-medium"
                              : "text-th-text-secondary hover:bg-th-card-hover"
                          }`}
                        >
                          {ws.brandName || "未命名"}
                        </button>
                      </div>
                    ))}
                  </div>
                  <WorkspaceBrandSelector
                    demoMode={demoMode}
                    disabled={busy || loadingWorkspace}
                    onSelectBrand={selectBrandWorkspace}
                    onCreateBrand={createWorkspaceFromBrand}
                    onOpenSettings={() => {
                      navigateToTab("System Settings");
                      setShowWsPicker(false);
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto px-2 py-2">
          {navigationSections.map((section) => {
            if (section.kind === "tab") return renderSidebarTab(section.tab);

            const collapsed = collapsedNavGroups[section.id] ?? false;
            const panelId = `sidebar-${section.id}`;
            return (
              <section key={section.id} className="mt-2 first:mt-0">
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  aria-controls={panelId}
                  onClick={() =>
                    setCollapsedNavGroups((current) => ({
                      ...current,
                      [section.id]: !collapsed,
                    }))
                  }
                  className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs font-medium text-th-text-muted transition-colors hover:text-th-text-secondary"
                >
                  {section.label}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="none"
                    className={`h-3.5 w-3.5 shrink-0 transition-transform ${collapsed ? "-rotate-90" : ""}`}
                  >
                    <path
                      d="m5 7.5 5 5 5-5"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <div id={panelId} hidden={collapsed} className="mt-0.5">
                  {section.tabs.map(renderSidebarTab)}
                </div>
              </section>
            );
          })}
        </nav>

        <div className="border-t border-th-border px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div
              aria-label="GEO 标志"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-th-accent text-lg font-bold text-th-text-inverse shadow-sm"
            >
              G
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-th-text">
                GEO 多平台监测
              </div>
              <div className="mt-0.5 truncate text-[11px] text-th-text-muted">
                品牌提及与引用分析
              </div>
            </div>
          </div>
        </div>

        {/* Footer info */}
        <div className="border-t border-th-border px-4 py-2 text-center text-xs leading-relaxed text-th-text-muted">
          {demoMode
            ? "只读演示"
            : `服务器存储 · ${workspaces.length} 个工作区`}
        </div>

        <div className="border-t border-th-border p-2">
          {renderSidebarTab("System Settings")}
        </div>
      </aside>

      {/* ── Main content ───────────────────────────────────── */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Demo banner */}
        {demoMode && (
          <div className="flex shrink-0 items-center justify-center gap-2 border-b border-th-border bg-th-accent-soft px-4 py-1.5 text-xs font-medium text-th-text-accent">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-th-accent" />
            <span>
              {demoReason === "no-key"
                ? "当前为演示数据。配置 GEO 监测服务后可运行五平台真实监测"
                : "当前为演示数据，修改不会保存，实时 API 调用已关闭"}
            </span>
          </div>
        )}
        {/* Toolbar */}
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-th-border bg-th-card px-3 py-2 md:gap-3 md:px-5 md:py-2.5">
          {/* Hamburger for mobile */}
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="rounded-md border border-th-border p-1.5 text-th-text-muted hover:bg-th-card-hover md:hidden"
            aria-label="展开或收起侧栏"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          <h1 className="mr-auto text-sm font-semibold text-th-text md:text-base">
            {tabMeta[activeTab].title}
          </h1>
          <label className="hidden text-sm text-th-text-muted sm:inline">
            模型
          </label>
          <div className="flex items-center gap-1 overflow-x-auto">
            {ALL_PROVIDERS.map((p) => {
              const active = state.activeProviders.includes(p);
              return (
                <button
                  key={p}
                  onClick={() =>
                    setState((prev) => {
                      const next = active
                        ? prev.activeProviders.filter((x) => x !== p)
                        : [...prev.activeProviders, p];
                      if (next.length === 0) return prev;
                      return {
                        ...prev,
                        activeProviders: next,
                        provider: next[0],
                      };
                    })
                  }
                  className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-th-accent text-th-text-inverse"
                      : "bg-th-card-alt text-th-text-muted hover:bg-th-card-hover hover:text-th-text-secondary"
                  }`}
                  title={
                    active
                      ? `取消选择 ${PROVIDER_LABELS[p]}`
                      : `选择 ${PROVIDER_LABELS[p]}`
                  }
                >
                  {PROVIDER_LABELS[p]}
                </button>
              );
            })}
            <button
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  activeProviders:
                    prev.activeProviders.length === ALL_PROVIDERS.length
                      ? [prev.provider]
                      : [...ALL_PROVIDERS],
                }))
              }
              className="ml-1 rounded-md border border-th-border px-2 py-1 text-xs text-th-text-muted hover:bg-th-card-hover hover:text-th-text-secondary"
              title={
                state.activeProviders.length === ALL_PROVIDERS.length
                  ? "仅选择一个模型"
                  : "选择全部模型"
              }
            >
              {state.activeProviders.length === ALL_PROVIDERS.length
                ? "1"
                : "全部"}
            </button>
          </div>

          {/* Theme toggle */}
          <button
            onClick={cycleTheme}
            className="rounded-md border border-th-border px-2 py-1 text-sm hover:bg-th-card-hover transition-colors"
            title={`主题：${themeLabels[theme]}`}
          >
            {themeIcon}
          </button>

          <span
            className={`rounded-md px-2.5 py-1 text-xs ${busy ? "animate-pulse bg-th-accent-soft text-th-text-accent" : "bg-th-card-alt text-th-text-muted"}`}
          >
            {message || "就绪"}
          </span>
          {state.latestReportJobId && !demoMode && <GeoReportLinks jobId={state.latestReportJobId} className="rounded-md border border-th-accent px-2.5 py-1 text-xs text-th-text-accent" />}
        </header>

        {/* Scrollable body */}
        <main className="flex-1 overflow-y-auto bg-th-bg px-3 py-3 md:px-5 md:py-4">
          {!demoMode && <GeoDataStatus key={state.unicornBrandId||'catalog'} brandId={state.unicornBrandId} />}
          {/* KPI strip — overview (Visibility Analytics) only */}
          {activeTab === "Visibility Analytics" && !state.unicornBrandId && (
            <section className="mb-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <KpiCard label="运行总数" value={state.runs.length} />
              <KpiCard
                label="平均可见度"
                value={
                  state.runs.length > 0
                    ? `${Math.round(state.runs.reduce((a, r) => a + (r.visibilityScore ?? 0), 0) / state.runs.length)}%`
                    : "—"
                }
                delta={kpiVisibilityDelta}
                small
                onInfoClick={() => setShowScoreInfo(!showScoreInfo)}
              />
              <KpiCard
                label="品牌被提及"
                value={
                  state.runs.filter((r) => (r.brandMentions?.length ?? 0) > 0)
                    .length
                }
              />
              <KpiCard label="已收集来源" value={totalSources} />
              <KpiCard label="引用机会" value={citationOpportunities} />
              <KpiCard
                label="最近运行"
                value={
                  latestRun
                    ? latestRun.createdAt.replace("T", " ").slice(0, 16)
                    : "—"
                }
                small
              />
            </section>
          )}

          {/* ── Movers strip — overview only ── */}
          {activeTab === "Visibility Analytics" && !state.unicornBrandId && movers.length > 0 && (
            <section className="mb-4 rounded-xl border border-th-border bg-th-card p-4">
              <div className="mb-3 flex items-center gap-2">
                <span className="text-base">📊</span>
                <h3 className="text-sm font-semibold text-th-text">
                  显著变化
                </h3>
                <span className="text-xs text-th-text-muted">
                  相邻运行间最大的可见度变化
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {movers.map((m, i) => {
                  const up = m.delta > 0;
                  return (
                    <div
                      key={`${m.prompt.slice(0, 20)}-${m.provider}-${i}`}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                        up
                          ? "border-th-success/30 bg-th-success-soft"
                          : "border-th-danger/30 bg-th-danger-soft"
                      }`}
                    >
                      <span
                        className={`text-lg font-bold ${up ? "text-th-success" : "text-th-danger"}`}
                      >
                        {up ? "↑" : "↓"}
                        {Math.abs(m.delta)}
                      </span>
                      <div className="min-w-0">
                        <div
                          className="truncate text-xs font-medium text-th-text"
                          style={{ maxWidth: "180px" }}
                        >
                          {m.prompt.length > 50
                            ? m.prompt.slice(0, 47) + "…"
                            : m.prompt}
                        </div>
                        <div className="text-xs text-th-text-muted">
                          {PROVIDER_LABELS[m.provider]} · {m.previousScore}→
                          {m.currentScore}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Scoring explanation — overview only */}
          {activeTab === "Visibility Analytics" && !state.unicornBrandId && showScoreInfo && (
            <section className="mb-4 rounded-xl border border-th-border bg-th-card p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold text-th-text">
                  可见度评分规则
                </h3>
                <button
                  onClick={() => setShowScoreInfo(false)}
                  aria-label="关闭评分说明"
                  className="text-th-text-muted hover:text-th-text text-lg"
                >
                  ✕
                </button>
              </div>
              <p className="text-sm text-th-text-secondary mb-3">
                可见度评分（0–100）衡量品牌在 AI 模型回答中的突出程度。
                各评分因素的加分规则如下：
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <ScoreFactorCard
                  emoji="🔍"
                  label="品牌被提及"
                  points="+30"
                  desc="回答中出现品牌名称或别名"
                />
                <ScoreFactorCard
                  emoji="🏆"
                  label="位置突出"
                  points="+20"
                  desc="品牌在回答的前 200 个字符中被提及"
                />
                <ScoreFactorCard
                  emoji="🔁"
                  label="多次提及"
                  points="+8 至 +15"
                  desc="品牌出现至少 2 次加 8 分，至少 3 次加 15 分"
                />
                <ScoreFactorCard
                  emoji="🔗"
                  label="网站被引用"
                  points="+20"
                  desc="引用来源中包含你的品牌网站网址"
                />
                <ScoreFactorCard
                  emoji="👍"
                  label="正面情感"
                  points="+15"
                  desc="回答使用正面措辞描述品牌"
                />
                <ScoreFactorCard
                  emoji="😐"
                  label="中性情感"
                  points="+5"
                  desc="回答以中性语境提及品牌"
                />
              </div>
            </section>
          )}

          {/* Active tab panel */}
          {activeTab !== "SRO Analysis" && (
            activeTab === "System Settings" || activeTab === "Prompt Hub" || activeTab === "Citation Opportunities" || activeTab === "Competitor Battlecards" || activeTab === "Source Distribution" || activeTab === "Owned Articles" || activeTab === "Visibility Analytics" || activeTab === "Data Dashboard" || activeTab === "Export Reports" ? (
              <div key={activeWsId}>{renderActiveTab()}</div>
            ) : (
              <section key={activeWsId} className="rounded-xl border border-th-border bg-th-card p-5 shadow-sm">
                {renderActiveTab()}
              </section>
            )
          )}
          {/* SRO Analysis stays mounted to preserve in-flight state */}
          <div className={activeTab === "SRO Analysis" ? "" : "hidden"}>
            <section className="rounded-xl border border-th-border bg-th-card p-5 shadow-sm">
              <SROAnalysisTab demoMode={demoMode} />
            </section>
          </div>
          {activeTab !== "System Settings" && activeTab !== "Prompt Hub" && activeTab !== "Citation Opportunities" && activeTab !== "Competitor Battlecards" && activeTab !== "Visibility Analytics" && activeTab !== "Data Dashboard" && activeTab !== "Responses" && activeTab !== "Export Reports" && (
            <section className="mt-3 rounded-lg border border-th-border bg-th-card px-4 py-3">
              <div className="text-xs uppercase tracking-wider font-medium text-th-text-muted">
                本页功能说明
              </div>
              <p className="mt-1 text-sm leading-relaxed text-th-text-secondary">
                {tabMeta[activeTab].details}
              </p>
            </section>
          )}
        </main>
      </div>
      {deleteBrandTarget && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-brand-title"
            className="w-full max-w-lg rounded-lg border border-th-danger/40 bg-th-card p-5 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-th-danger-soft text-th-danger">
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-5 w-5">
                  <path d="M10 6.5v4m0 3h.01M3.8 15.5 8.6 4.9a1.5 1.5 0 0 1 2.8 0l4.8 10.6a1.5 1.5 0 0 1-1.4 2.1H5.2a1.5 1.5 0 0 1-1.4-2.1Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <div className="min-w-0">
                <h2 id="delete-brand-title" className="text-base font-semibold text-th-text">永久删除品牌</h2>
                <p className="mt-1 break-words text-sm font-medium text-th-danger">{deleteBrandTarget.brandName}</p>
              </div>
            </div>
            <div className="mt-4 space-y-2 text-sm leading-6 text-th-text-secondary">
              <p>系统会先备份本地数据库和该品牌录屏。确认后永久删除上游品牌及监测数据，清除本地工作区、轮换任务、文章、检测记录和报告。备份仅供管理员恢复本地历史。</p>
              <p>删除后，品牌和问题名额以服务商实际释放时间为准。</p>
              <p>请输入完整品牌名称确认：</p>
            </div>
            <input
              autoFocus
              className="bd-input mt-2 w-full rounded-md px-3 py-2 text-sm"
              value={deleteBrandConfirmation}
              onChange={(event) => setDeleteBrandConfirmation(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && deleteBrandConfirmation === deleteBrandTarget.brandName) void confirmDeleteBrand();
                if (event.key === "Escape" && !deletingBrand) setDeleteBrandTarget(null);
              }}
              autoComplete="off"
              spellCheck={false}
              aria-label="输入完整品牌名称确认删除"
              disabled={deletingBrand}
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="bd-chip rounded-md px-3 py-2 text-sm"
                disabled={deletingBrand}
                onClick={() => setDeleteBrandTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="rounded-md bg-th-danger px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                disabled={deletingBrand || deleteBrandConfirmation !== deleteBrandTarget.brandName}
                onClick={() => void confirmDeleteBrand()}
              >
                {deletingBrand ? "正在删除…" : "永久删除品牌及数据"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

/* ── Score Factor Card ────────────────────────────────────────── */
function ScoreFactorCard({
  emoji,
  label,
  points,
  desc,
}: {
  emoji: string;
  label: string;
  points: string;
  desc: string;
}) {
  return (
    <div className="rounded-lg border border-th-border bg-th-card-alt px-3 py-2.5">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-base">{emoji}</span>
        <span className="text-sm font-medium text-th-text">{label}</span>
        <span className="ml-auto text-sm font-semibold text-th-accent">
          {points}
        </span>
      </div>
      <p className="text-xs text-th-text-muted leading-relaxed">{desc}</p>
    </div>
  );
}

/* ── Compact KPI Card ─────────────────────────────────────────── */
function KpiCard({
  label,
  value,
  small,
  delta,
  onInfoClick,
}: {
  label: string;
  value: string | number;
  small?: boolean;
  delta?: number | null;
  onInfoClick?: () => void;
}) {
  return (
    <div className="rounded-xl border border-th-border bg-th-card px-4 py-3 shadow-sm">
      <div className="flex items-center gap-1">
        <div className="text-xs font-medium uppercase tracking-wider text-th-text-muted">
          {label}
        </div>
        {onInfoClick && (
          <button
            onClick={onInfoClick}
            className="text-th-text-muted hover:text-th-text-accent text-xs"
            title="评分如何计算？"
          >
            ⓘ
          </button>
        )}
      </div>
      <div
        className={`mt-1 flex items-baseline gap-1.5 font-semibold tracking-tight text-th-text ${small ? "text-lg" : "text-3xl"}`}
      >
        {value}
        {delta != null && delta !== 0 && (
          <span
            className={`text-xs font-bold ${delta > 0 ? "text-th-success" : "text-th-danger"}`}
          >
            {delta > 0 ? "↑" : "↓"}
            {Math.abs(delta)}
          </span>
        )}
      </div>
    </div>
  );
}
