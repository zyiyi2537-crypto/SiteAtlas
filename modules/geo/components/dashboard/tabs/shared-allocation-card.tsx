"use client";

import type { SharedAllocation } from '@/lib/shared/question-rotation';

type AllocationActionFeedback = {
  brandId: string;
  action: 'remove' | 'restore';
  status: 'pending' | 'error';
  message?: string;
};

export function SharedAllocationCard({allocation, brandId, disabled, busy, actionFeedback, onRefresh, onRemove, onRestore}: {
  allocation?: SharedAllocation;
  brandId: string;
  disabled: boolean;
  busy: boolean;
  actionFeedback?: AllocationActionFeedback;
  onRefresh: () => void;
  onRemove: (brandId: string) => void;
  onRestore: (brandId: string) => void;
}) {
  return <section className="min-w-0 rounded-xl border border-th-border bg-th-card p-4 sm:p-5" aria-label="共享预算自动分配">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">所有客户 · 共享预算分配</h3><p className="mt-1 text-xs text-th-text-muted">新增客户并启用参与后自动重算。AI只建议优先级，积分、名额和最终题数由程序控制。</p></div>
      <button type="button" className="bd-chip rounded-lg px-3 py-2 text-sm disabled:opacity-50" disabled={disabled} onClick={onRefresh}>{busy ? '正在计算…' : '计算共享计划'}</button></div>
    {allocation ? <>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm"><span>今日共享上限 <strong>{allocation.daily_target.toFixed(1)}</strong> 积分</span><span>剩余可安排 <strong>{allocation.available_points.toFixed(1)}</strong> 积分</span><span>可用名额 {allocation.available_slots} 个 · 冷却中 {allocation.cooling_slots} 个</span><span>上游可用余额 {allocation.balance_points} 分</span><span>{allocation.source === 'ai' ? 'AI建议已应用' : allocation.source === 'pending' ? 'AI分析中' : allocation.source === 'fallback' ? '公平规则兜底' : '公平分配'}</span></div>
      <p className="mt-2 text-xs text-th-text-muted">{allocation.message} 本月剩余{allocation.days_remaining}天，按剩余积分控制每日用量。{allocation.enabled ? `每天北京时间${allocation.start_hour}点后自动安排。` : '自动轮换已关闭，计算不会提交监测。'}</p>
      {allocation.stale && <p className="mt-2 text-xs text-th-warning">配置或日期已变化，以下为上次结果，请重新计算。</p>}
      {allocation.blockers.map(message => <p key={message} className="mt-2 text-xs text-th-warning">{message}</p>)}
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="text-th-text-muted"><tr>{['客户', '本月应测', '已覆盖 / 未覆盖', '在途', '两期可比', '常规日参考', '今日已安排', '今日还可安排', '预计覆盖日期', '分配依据'].map(label => <th key={label} className="p-2">{label}</th>)}<th className="p-2">操作</th></tr></thead><tbody>{allocation.clients.map(client => {
        const feedback = actionFeedback?.brandId === client.brand_id ? actionFeedback : undefined;
        const blockedMessage = client.monitoring_errors?.length
          ? `监测停用未完成：${client.monitoring_errors.join('；')}`
          : client.monitoring_status === 'stopping'
            ? `正在确认停止监测${client.monitoring_remaining_topics ? `，剩余${client.monitoring_remaining_topics}个问题` : ''}`
            : '请先关闭品牌监测总开关';
        return <tr key={client.brand_id} className={`border-t border-th-border ${client.brand_id === brandId ? 'bg-th-card-alt' : ''}`}>
          <td className="p-2 font-medium">{client.name}{client.brand_id === brandId ? '（当前）' : ''}{client.workspace_archived ? ' · 工作区已删除' : !client.enabled ? ' · 未参与' : ''}</td>
          <td className="p-2">{client.library_count}题</td>
          <td className="p-2">{client.covered_count ?? '—'} / {client.uncovered_count ?? '—'} 题</td>
          <td className="p-2">{client.in_flight_count ?? '—'} 题</td>
          <td className="p-2">{client.comparable_count ?? '—'} 题</td>
          <td className="p-2">约{client.reference_count}题 · {client.cost === null ? '费用未提供' : `${(client.reference_count * client.cost).toFixed(1)}积分`}</td>
          <td className="p-2">{client.admitted_today}题 · {client.spent_today.toFixed(1)}积分</td>
          <td className="p-2">{client.count}题 · {client.estimated_points.toFixed(1)}积分</td>
          <td className="p-2">{client.estimated_completion_date || client.forecast_note || '待重新计算'}</td>
          <td className="max-w-xs p-2 text-th-text-muted">{client.reason}{allocation.source === 'ai' && client.enabled && client.library_count > 0 ? `（权重${client.weight.toFixed(2)}）` : ''}</td>
          <td className="whitespace-nowrap p-2">{client.workspace_archived && <div className="flex flex-col items-start gap-1">
            <button type="button" className="text-th-text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-50" disabled={disabled || client.can_remove_archived === false} onClick={() => onRemove(client.brand_id)}>
              {feedback?.action === 'remove' && feedback.status === 'pending' ? '正在移除…' : '从列表移除'}
            </button>
            {client.can_remove_archived === false && <span className="max-w-64 whitespace-normal text-[11px] text-th-warning">{blockedMessage}</span>}
            {feedback?.action === 'remove' && feedback.status === 'error' && <span role="alert" className="max-w-64 whitespace-normal text-[11px] text-th-danger">{feedback.message}</span>}
          </div>}</td>
        </tr>;
      })}</tbody></table></div>
      {(allocation.removed_clients?.length || 0) > 0 && <div className="mt-4 border-t border-th-border pt-3"><h4 className="text-xs font-medium text-th-text-secondary">已从列表移除的品牌</h4><ul className="mt-2 flex flex-wrap gap-2">{allocation.removed_clients!.map(client => {
        const feedback = actionFeedback?.brandId === client.brand_id ? actionFeedback : undefined;
        return <li key={client.brand_id} className="flex flex-col items-start gap-1 rounded-lg bg-th-card-alt px-2.5 py-1.5 text-xs"><div className="flex items-center gap-2"><span>{client.name}</span><button type="button" className="text-th-text-accent hover:underline disabled:opacity-50" disabled={disabled} onClick={() => onRestore(client.brand_id)}>{feedback?.action === 'restore' && feedback.status === 'pending' ? '正在恢复…' : '恢复显示'}</button></div>{feedback?.action === 'restore' && feedback.status === 'error' && <span role="alert" className="max-w-64 whitespace-normal text-[11px] text-th-danger">{feedback.message}</span>}</li>;
      })}</ul></div>}
      <p className="mt-2 text-xs text-th-text-muted">按北京时间自然月统计。两期可比指本月和上月在同一平台都有明确提及判定的问题。预计覆盖日期按当前单价、余额、在途任务和名额冷却估算，假设在途任务按期完成。</p>
    </> : <p className="mt-4 text-sm text-th-text-muted">保存分配模式后计算，即可查看每位客户的份额与依据。</p>}
  </section>;
}
