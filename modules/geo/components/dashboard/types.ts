export type Provider =
  | "deepseek"
  | "doubao"
  | "yuanbao"
  | "wenxin"
  | "qwen";

export type ScrapeRun = {
  jobId?: string;
  verifiedArticleUrls?: string[];
  provider: Provider;
  prompt: string;
  answer: string;
  sources: string[];
  collectionMode?: "browser" | "api";
  providerProduct?: string;
  model?: string;
  createdAt: string;
  /** 0-100 visibility score based on brand mention, position, sentiment */
  visibilityScore: number;
  /** Detected sentiment of the response toward the brand */
  sentiment: "positive" | "neutral" | "negative" | "mixed" | "not-mentioned";
  /** Structured AI verdict returned by the GEO service. */
  aiVerdict?: Record<string, unknown>;
  /** Brand names/aliases that were found in the answer */
  brandMentions: string[];
  /** Competitor names found in the answer */
  competitorMentions: string[];
  /** ISO country code the run was executed in (collection location metadata) */
  country?: string;
};

/** Structured section inside a battlecard */
type BattlecardSection = {
  heading: string;
  points: string[];
};

export type Battlecard = {
  competitor: string;
  sentiment: "positive" | "neutral" | "negative";
  summary: string;
  /** Structured sections: strengths, weaknesses, pricing, AI visibility, etc. */
  sections?: BattlecardSection[];
};

export type AuditCheck = {
  id: string;
  label: string;
  category: "discovery" | "structure" | "content" | "technical" | "rendering";
  pass: boolean;
  value: string;
  detail: string;
  /** Evidence URL used for this check (the audited page or a discovery endpoint). */
  sourceUrl?: string;
};

export type AuditReport = {
  url: string;
  score: number;
  checks: AuditCheck[];
  /** Legacy fields kept for backward compat */
  llmsTxtPresent: boolean;
  schemaMentions: number;
  blufDensity: number;
  pass: {
    llmsTxt: boolean;
    schema: boolean;
    bluf: boolean;
  };
};

export type CompetitorAuditSnapshot = {
  kind: "brand" | "competitor";
  name: string;
  url: string;
  checkedAt: string;
  report: AuditReport | null;
  error?: string;
};

export type BrandConfig = {
  brandName: string;
  brandAliases: string;
  /** Official brand website root; distinct from published article URLs below. */
  officialWebsite: string;
  /** Multiple brand/company website URLs */
  websites: string[];
  /** Titles keyed by canonical article URL; legacy URL-only lists remain valid. */
  articleTitles?: Record<string, string>;
  industry: string;
  keywords: string;
  description: string;
};

/** Workspace for multi-brand tracking */
export type Workspace = {
  id: string;
  brandName: string;
  createdAt: string;
  unicornBrandId?: string;
};

export const ALL_PROVIDERS: Provider[] = [
  "deepseek",
  "doubao",
  "yuanbao",
  "wenxin",
  "qwen",
];

export const PROVIDER_LABELS: Record<Provider, string> = {
  deepseek: "DeepSeek",
  doubao: "豆包",
  yuanbao: "元宝",
  wenxin: "文心一言",
  qwen: "千问",
};

/** Countries available for geo-scoped AI-visibility tracking (2-letter codes) */
export const COUNTRIES: { code: string; label: string }[] = [
  { code: "CN", label: "中国" },
  { code: "US", label: "美国" },
  { code: "GB", label: "英国" },
  { code: "CA", label: "加拿大" },
  { code: "AU", label: "澳大利亚" },
  { code: "DE", label: "德国" },
  { code: "FR", label: "法国" },
  { code: "ES", label: "西班牙" },
  { code: "IT", label: "意大利" },
  { code: "NL", label: "荷兰" },
  { code: "BR", label: "巴西" },
  { code: "IN", label: "印度" },
  { code: "JP", label: "日本" },
  { code: "MX", label: "墨西哥" },
];

export const COUNTRY_LABELS: Record<string, string> = Object.fromEntries(
  COUNTRIES.map((c) => [c.code, c.label]),
);

/** A drift alert generated when visibility changes significantly between auto-runs */
export type DriftAlert = {
  id: string;
  prompt: string;
  provider: Provider;
  oldScore: number;
  newScore: number;
  delta: number;
  createdAt: string;
  dismissed: boolean;
};

/** Schedule interval value in milliseconds */
export type ScheduleInterval = 3600000 | 21600000 | 43200000 | 86400000;

export const SCHEDULE_OPTIONS: {
  value: ScheduleInterval;
  label: string;
  desc: string;
}[] = [
  { value: 3600000, label: "每小时", desc: "每小时运行一次" },
  { value: 21600000, label: "每 6 小时", desc: "每天运行 4 次" },
  { value: 43200000, label: "每 12 小时", desc: "每天运行 2 次" },
  { value: 86400000, label: "每天", desc: "每天运行一次" },
];

/** Computed delta for a prompt+provider pair between runs */
export type RunDelta = {
  prompt: string;
  provider: Provider;
  currentScore: number;
  previousScore: number;
  delta: number;
  currentRun: ScrapeRun;
  previousRun: ScrapeRun;
};

/** Structured competitor with optional aliases and websites */
export type Competitor = {
  name: string;
  aliases: string[];
  websites: string[];
};

/** A tracking prompt with optional tags for grouping/filtering */
export type TaggedPrompt = {
  text: string;
  tags: string[];
};

export type AppState = {
  brand: BrandConfig;
  /** ID of the corresponding brand in the configured Unicorn GEO upstream. */
  unicornBrandId?: string;
  provider: Provider;
  /** Multiple providers selected for parallel runs */
  activeProviders: Provider[];
  collectionModes: Partial<Record<Provider, "browser" | "api">>;
  /** Active country (2-letter code) for geo-scoped AI-visibility tracking */
  country: string;
  prompt: string;
  customPrompts: TaggedPrompt[];
  personas: string;
  fanoutPrompts: string[];
  niche: string;
  nicheQueries: string[];
  cronExpr: string;
  githubWorkflow: string;
  competitors: Competitor[];
  battlecards: Battlecard[];
  /** Same-workspace evidence snapshots from the multi-site competitor audit. */
  competitorAudits: CompetitorAuditSnapshot[];
  runs: ScrapeRun[];
  latestReportJobId?: string;
  monitoredBrand?: string;
  auditUrl: string;
  auditReport: AuditReport | null;
  /** In-app scheduling */
  scheduleEnabled: boolean;
  scheduleIntervalMs: ScheduleInterval;
  lastScheduledRun: string | null;
  /** Drift alerts from auto-runs */
  driftAlerts: DriftAlert[];
};

export const tabs = [
  "Project Settings",
  "System Settings",
  "Prompt Hub",
  "Persona Fan-Out",
  "Niche Explorer",
  "Responses",
  "Export Reports",
  "Data Dashboard",
  "Visibility Analytics",
  "Source Distribution",
  "Citations",
  "Citation Opportunities",
  "Competitor Battlecards",
  "AEO Audit",
  "SRO Analysis",
  "Documentation",
  "Owned Articles",
] as const;

export type TabKey = (typeof tabs)[number];

/** Hidden tools remain typed for stored-data compatibility but are not shown in navigation. */
export const visibleTabs: TabKey[] = tabs.filter(
  (tab) =>
    tab !== "Persona Fan-Out" &&
    tab !== "Niche Explorer" &&
    tab !== "AEO Audit" &&
    tab !== "SRO Analysis" &&
    tab !== "Documentation",
);
