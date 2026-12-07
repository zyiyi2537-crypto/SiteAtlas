import type { PlatformConfig, PlatformResult } from "./sro-types";

/** Compatibility directory for stored SRO results; this module performs no scraping. */
export const PLATFORMS: PlatformConfig[] = [
  { id: "deepseek", label: "DeepSeek" },
  { id: "doubao", label: "豆包" },
  { id: "yuanbao", label: "元宝" },
  { id: "wenxin", label: "文心一言" },
  { id: "qwen", label: "千问" },
];

export const MONITOR_JOBS_REQUIRED =
  "旧版 SRO 跨平台采集入口已停用。请在主监测任务中选择 DeepSeek、豆包、元宝、文心一言或千问，通过 /api/geo-monitor/jobs 创建真实监测任务。";

/** Kept for compatibility with callers; never substitutes fabricated platform data. */
export async function scrapePlatform(
  platform: PlatformConfig,
  _keyword: string,
  _targetUrl: string,
): Promise<PlatformResult> {
  void _keyword;
  void _targetUrl;
  return {
    platform: platform.id,
    label: platform.label,
    status: "error",
    answer: "",
    citations: [],
    targetUrlCited: false,
    targetCitations: [],
    error: MONITOR_JOBS_REQUIRED,
  };
}

export async function scrapeAllPlatforms(
  keyword: string,
  targetUrl: string,
): Promise<PlatformResult[]> {
  return Promise.all(PLATFORMS.map((platform) => scrapePlatform(platform, keyword, targetUrl)));
}
