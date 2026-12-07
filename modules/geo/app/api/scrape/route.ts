import { NextResponse } from "next/server";

/** Legacy per-provider Bright Data execution has been replaced by queued browser jobs. */
export async function POST() {
  return NextResponse.json({
    error: "采集入口已迁移，请通过 /api/geo-monitor/jobs 提交品牌、文章、问题和国内五平台 engines，再轮询任务与结果。",
  }, { status: 410 });
}
