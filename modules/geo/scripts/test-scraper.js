/* eslint-disable no-console */

// Migration notice only. This command never submits a paid request or fabricates results.
console.log(JSON.stringify({
  mode: "retired",
  code: "MONITOR_JOBS_REQUIRED",
  message: "旧版 AI Scraper 已停用。请在主监测页面配置账户，通过监测任务队列执行真实五平台监测；本脚本仅显示迁移说明，不发起请求。",
  platforms: [
    { id: "deepseek", label: "DeepSeek" },
    { id: "doubao", label: "豆包" },
    { id: "yuanbao", label: "元宝" },
    { id: "wenxin", label: "文心一言" },
    { id: "qwen", label: "千问" },
  ],
  replacement: "/api/geo-monitor/jobs",
  configuration: ["GEO_MONITOR_URL", "GEO_MONITOR_JWT_SECRET", "GEO_MONITOR_ACCESS_TOKEN（生产环境必填）"],
}, null, 2));
