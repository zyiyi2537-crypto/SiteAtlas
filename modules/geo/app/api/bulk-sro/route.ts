import { NextResponse } from "next/server";
import { MONITOR_JOBS_REQUIRED } from "@/lib/server/brightdata-platforms";

export const runtime = "nodejs";

/** Retired bulk pipeline: do not trigger the former AI-platform collectors or grounding. */
export async function POST() {
  return NextResponse.json(
    {
      error: `${MONITOR_JOBS_REQUIRED} 独立 SEO 分析仍可使用页面审核、搜索结果、网页内容及 SRO 分析接口。`,
      code: "MONITOR_JOBS_REQUIRED",
      replacement: "/api/geo-monitor/jobs",
      seoRoutes: ["/api/audit", "/api/serp", "/api/unlocker", "/api/site-context", "/api/sro-analyze"],
    },
    { status: 410 },
  );
}
