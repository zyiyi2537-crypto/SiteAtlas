import { handleGeoMonitorRequest } from "@/lib/server/geo-monitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 480;

type Context = { params: Promise<{ path: string[] }> };
async function handle(request: Request, context: Context) {
  const { path } = await context.params;
  return handleGeoMonitorRequest(request, path);
}
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
