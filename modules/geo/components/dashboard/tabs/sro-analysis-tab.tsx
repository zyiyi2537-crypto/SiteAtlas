"use client";

import { useState } from "react";
import { RankSignalPanel } from "./rank-signal-panel";

export function SROAnalysisTab({
  demoMode = false,
}: { demoMode?: boolean } = {}) {
  const [targetUrl, setTargetUrl] = useState("");
  const [keyword, setKeyword] = useState("");

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-th-border bg-th-card p-5">
        <h3 className="text-base font-semibold text-th-text">历史 SRO 独立流程已停用</h3>
        <p className="mt-2 text-sm leading-relaxed text-th-text-secondary">
          原跨平台采集、搜索结果与页面分析全链路已停止执行，此处不再提供运行入口。
          当前五平台品牌监测请在“监测问题”提交任务，完成后在“模型回答”“可见度分析”和“引用”中查看真实回答、AI 判定及证据。
        </p>
        <p className="mt-2 text-xs text-th-text-muted">
          此页尚未接入主监测结果，不展示五平台 SRO 分析结果。
        </p>
      </div>

      <div className="rounded-xl border border-th-border bg-th-card p-4">
        <h3 className="text-sm font-semibold text-th-text">独立排名信号工具</h3>
        <p className="mt-1 text-xs leading-relaxed text-th-text-muted">
          该工具用于页面文本特征的成对偏好试验，与 GEO 五平台品牌监测及其 AI 判定指数相互独立。
          运行依赖单独配置的历史分析服务，可能产生模型和页面抓取费用。
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="排名信号目标 URL"
            aria-label="排名信号目标 URL"
            className="bd-input flex-1 rounded-lg p-2.5 text-sm"
          />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="排名信号目标关键词"
            aria-label="排名信号目标关键词"
            className="bd-input flex-1 rounded-lg p-2.5 text-sm"
          />
        </div>
      </div>
      <RankSignalPanel
        targetUrl={targetUrl}
        keyword={keyword}
        targetPage={null}
        competitorPages={[]}
        demoMode={demoMode}
      />
    </div>
  );
}
