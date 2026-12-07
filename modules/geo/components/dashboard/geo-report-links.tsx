/** Same-origin, tenant-checked report endpoints for one job. */
export function GeoReportLinks({ jobId, canExport = true, partial = false, className }: {
  jobId: string; canExport?: boolean; partial?: boolean; className?: string;
}) {
  const url = `/api/geo-monitor/jobs/${encodeURIComponent(jobId)}/dashboard`;
  return <>
    <a href={url} target="_blank" rel="noopener noreferrer" className={className}>查看 GEO 检测报告</a>
    {canExport && <a href={`${url}/download`} className={className}>{partial ? "导出阶段报告（HTML）" : "导出检测报告（HTML）"}</a>}
  </>;
}
