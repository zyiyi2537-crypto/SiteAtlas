"use client";

import type { SharedAllocation } from '@/lib/shared/question-rotation';

export function SharedAllocationCard({allocation, brandId, disabled, busy, onRefresh}: {
  allocation?: SharedAllocation; brandId: string; disabled: boolean; busy: boolean; onRefresh: () => void;
}) {
  return <section className="min-w-0 rounded-xl border border-th-border bg-th-card p-4 sm:p-5" aria-label="共享预算自动分配">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">所有客户 · 共享预算分配</h3><p className="mt-1 text-xs text-th-text-muted">新增客户并启用参与后自动重算。AI只建议优先级，积分、名额和最终题数由程序控制。</p></div>
      <button type="button" className="bd-chip rounded-lg px-3 py-2 text-sm disabled:opacity-50" disabled={disabled} onClick={onRefresh}>{busy ? '正在计算…' : '计算共享计划'}</button></div>
    {allocation ? <>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm"><span>今日共享上限 <strong>{allocation.daily_target.toFixed(1)}</strong> 积分</span><span>剩余可安排 <strong>{allocation.available_points.toFixed(1)}</strong> 积分</span><span>可用名额 {allocation.available_slots} 个</span><span>{allocation.source === 'ai' ? 'AI建议已应用' : allocation.source === 'pending' ? 'AI分析中' : allocation.source === 'fallback' ? '公平规则兜底' : '公平分配'}</span></div>
      <p className="mt-2 text-xs text-th-text-muted">{allocation.message} 本月剩余{allocation.days_remaining}天，按剩余积分控制每日用量。{allocation.enabled ? `每天北京时间${allocation.start_hour}点后自动安排。` : '自动轮换已关闭，计算不会提交监测。'}</p>
      {allocation.stale && <p className="mt-2 text-xs text-th-warning">配置或日期已变化，以下为上次结果，请重新计算。</p>}
      {allocation.blockers.map(message => <p key={message} className="mt-2 text-xs text-th-warning">{message}</p>)}
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[800px] text-left text-xs"><thead className="text-th-text-muted"><tr>{['客户', '启用题库', '常规日参考', '今日已安排', '今日还可安排', '预计全库一轮', '分配依据'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{allocation.clients.map(client => <tr key={client.brand_id} className={`border-t border-th-border ${client.brand_id === brandId ? 'bg-th-card-alt' : ''}`}><td className="p-2 font-medium">{client.name}{client.brand_id === brandId ? '（当前）' : ''}{!client.enabled ? ' · 未参与' : ''}</td><td className="p-2">{client.library_count}题</td><td className="p-2">约{client.reference_count}题 · {client.cost === null ? '费用未提供' : `${(client.reference_count * client.cost).toFixed(1)}积分`}</td><td className="p-2">{client.admitted_today}题 · {client.spent_today.toFixed(1)}积分</td><td className="p-2">{client.count}题 · {client.estimated_points.toFixed(1)}积分</td><td className="p-2">{client.cycle_days ? `约${client.cycle_days}天` : '—'}</td><td className="max-w-xs p-2 text-th-text-muted">{client.reason}{allocation.source === 'ai' && client.enabled && client.library_count > 0 ? `（权重${client.weight.toFixed(2)}）` : ''}</td></tr>)}</tbody></table></div>
      <p className="mt-2 text-xs text-th-text-muted">常规日参考按当前预算和客户计算，未扣名额冷却及在途任务；实际安排以当日余额、价格和名额为准。已提交的检测保留，份额不足时延后安排。计算复用当天AI建议，不启动检测；AI调用按判定模型服务商计费。</p>
    </> : <p className="mt-4 text-sm text-th-text-muted">保存分配模式后计算，即可查看每位客户的份额与依据。</p>}
  </section>;
}
