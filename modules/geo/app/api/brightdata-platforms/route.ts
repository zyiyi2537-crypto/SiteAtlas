import { NextResponse } from "next/server";
import { MONITOR_JOBS_REQUIRED, PLATFORMS } from "@/lib/server/brightdata-platforms";

/** Retired: five-platform execution belongs to the authenticated monitor jobs bridge. */
export async function POST() {
  return NextResponse.json(
    {
      error: MONITOR_JOBS_REQUIRED,
      code: "MONITOR_JOBS_REQUIRED",
      replacement: "/api/geo-monitor/jobs",
      platforms: PLATFORMS,
    },
    { status: 410 },
  );
}
