import { SovereignDashboard } from "@/components/sovereign-dashboard";
import { isDemoDeploy } from "@/lib/agent-discovery";

// Compose injects service configuration at runtime, after the image is built.
export const dynamic = "force-dynamic";

/** Check configuration only; transient service health must not replace live data with demo data. */
function hasMonitorConfiguration(): boolean {
  const monitorUrl = (process.env.GEO_MONITOR_URL ?? "").trim();
  const jwtSecret = (process.env.GEO_MONITOR_JWT_SECRET ?? "").trim();
  if (!monitorUrl || !jwtSecret) return false;
  if (process.env.NODE_ENV === "production" && process.env.GEO_MONITOR_ACCESS_MODE !== "open" && !(process.env.GEO_MONITOR_ACCESS_TOKEN ?? "").trim()) return false;
  try {
    const url = new URL(monitorUrl);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export default function Home() {
  const explicitDemo = isDemoDeploy();
  const monitorConfigured = hasMonitorConfiguration();
  return (
    <SovereignDashboard
      demoMode={explicitDemo || !monitorConfigured}
      demoReason={!monitorConfigured && !explicitDemo ? "no-key" : "explicit"}
    />
  );
}
