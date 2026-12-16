"use client";

import {useState} from 'react';
import {requestGeoUpstream, useGeoRemote} from '@/lib/client/geo-upstream';
import {canonicalArticle, type UCitation} from '@/lib/shared/unicorn';
import {normalizeOwnedDomain, matchesOwnedDomain, ownedDomainStats, type OwnedDomain} from '@/lib/shared/owned-sources';

const primary = 'bd-btn-primary rounded-lg px-4 py-2 text-sm disabled:opacity-50';
const input = 'bd-input min-w-0 rounded-lg px-3 py-2 text-sm';

export function OwnedDomainsPanel({brandId, demoMode, citations, loading, dataError, onChanged}: {
  brandId?: string; demoMode: boolean; citations: UCitation[]; loading: boolean; dataError?: string; onChanged: () => void;
}) {
  const [revision, setRevision] = useState(0), [search, setSearch] = useState('');
  const [domain, setDomain] = useState(''), [note, setNote] = useState('');
  const [include, setInclude] = useState(true), [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const base = brandId && !demoMode ? `/brands/${brandId}/owned-domains` : null;
  const remote = useGeoRemote<{data: OwnedDomain[]}>(base, revision);
  const rules = remote.value?.data || [];
  const rows = ownedDomainStats(rules, citations).filter(r => `${r.domain} ${r.note}`.toLowerCase().includes(search.toLowerCase().trim()));
  const matched = citations.filter(c => rules.some(r => matchesOwnedDomain(c.source_url, r)));
  const count = new Set(matched.map(r => canonicalArticle(r.source_url)).filter(Boolean)).size;
  const times = matched.reduce((sum, row) => sum + (typeof row.cite_count === 'number' && Number.isFinite(row.cite_count) ? Math.max(0, row.cite_count) : 1), 0);
  async function act(callback: () => Promise<void>) {
    if (busy || !base) return;
    setBusy(true); setError(''); setNotice('');
    try {await callback(); setRevision(v => v + 1); onChanged();}
    catch (e) {setError(e instanceof Error ? e.message : '域名操作失败，请重试。');}
    finally {setBusy(false);}
  }
  return <div className="mt-4 space-y-4" data-testid="owned-domains">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h4 className="font-semibold">自有域名</h4><p className="mt-1 text-xs text-th-text-muted">匹配域名的引用进入候选信源，确认加入自有文章清单后才计入效果。</p></div><div className="flex flex-wrap gap-2"><input aria-label="搜索自有域名或备注" className={input} placeholder="搜索域名或备注" value={search} onChange={e => setSearch(e.target.value)}/><button type="button" className={primary} disabled={!base || busy || rules.length >= 100} onClick={() => setOpen(v => !v)}>{open ? '收起' : '+ 添加域名'}</button></div></div>
    {!base && <p className="text-sm text-th-text-muted">请先选择品牌工作区。</p>}
    {open && <form className="space-y-3 rounded-lg border border-th-border bg-th-card-alt p-4" onSubmit={e => {e.preventDefault(); const normalized = normalizeOwnedDomain(domain); if (!normalized) {setError('请填写完整域名，例如 example.com；不要填写文章路径或端口。'); return;} void act(async () => {const result = await requestGeoUpstream<{sync_error?: string}>(base!, {method:'POST',body:JSON.stringify({domain: normalized,note,include_subdomains:include})}, 120000); setDomain(''); setNote(''); setOpen(false); setNotice(result.sync_error || '域名已添加，匹配的引用将进入候选信源。');});}}>
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs text-th-text-muted">域名<input aria-label="自有域名" className={`${input} mt-1 w-full`} value={domain} disabled={busy} onChange={e => setDomain(e.target.value)} placeholder="example.com 或 https://example.com" maxLength={2048}/></label><label className="text-xs text-th-text-muted">备注<input aria-label="域名备注" className={`${input} mt-1 w-full`} value={note} disabled={busy} onChange={e => setNote(e.target.value)} maxLength={200} placeholder="例如：品牌官网、技术博客"/></label></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={include} disabled={busy} onChange={e => setInclude(e.target.checked)}/>包含子域名（如 blog.example.com）</label>
      <p className="text-xs text-th-text-muted">请填写品牌拥有的官网、博客或帮助中心域名。头条、CSDN等公共平台发布的文章，请在文章清单中按完整URL导入。</p>
      <button type="submit" className={primary} disabled={busy || !domain.trim()}>{busy ? '正在保存…' : '保存域名'}</button>
    </form>}
    {(error || remote.error) && <p role="alert" className="text-sm text-th-danger">{error || remote.error}</p>}
    {notice && <p role="status" className="text-sm text-th-success">{notice}</p>}
    {dataError && <p className="text-xs text-th-warning">引用数据暂不可用，文章数和引用次数尚无法确认。</p>}
    <div className="grid gap-3 sm:grid-cols-3">{[['自有域名数量', `${rules.length}个`], ['近30天被引用文章', loading || dataError ? '—' : `${count}篇`], ['近30天被引用次数', loading || dataError ? '—' : `${times}次`]].map(([label, value]) => <div key={label} className="rounded-lg border border-th-border p-4"><p className="text-xs text-th-text-muted">{label}</p><p className="mt-2 text-2xl font-semibold">{value}</p></div>)}</div>
    <div className="overflow-x-auto rounded-lg border border-th-border"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-th-card-alt text-xs text-th-text-muted"><tr>{['域名', '备注', '匹配范围', '被引用文章', '引用次数', '操作'].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{rows.map(r => <tr key={r.id} className="border-t border-th-border"><td className="p-3 font-medium">{r.domain}</td><td className="p-3">{r.note || '—'}</td><td className="p-3 text-xs text-th-text-muted">{r.include_subdomains ? '本域名及其子域名' : '仅该域名'}</td><td className="p-3">{loading || dataError ? '—' : r.article_count}</td><td className="p-3">{loading || dataError ? '—' : r.cite_count}</td><td className="p-3"><button type="button" className="text-xs text-th-danger disabled:opacity-50" disabled={busy} onClick={() => void act(async () => {await requestGeoUpstream(`${base}/${r.id}`, {method:'DELETE'}); setNotice('域名已移除，已确认文章和现有候选信源保留。');})}>移除域名</button></td></tr>)}{!rows.length && <tr><td colSpan={6} className="p-10 text-center text-th-text-muted">{remote.loading ? '正在读取自有域名…' : search ? '没有匹配的域名' : '还没有自有域名，添加后可自动识别已同步引用中的文章。'}</td></tr>}</tbody></table></div>
    <p className="text-xs text-th-text-muted">域名规则独立保存在当前品牌下，不会自动抓取整站。移除规则会停止后续自动识别，已确认文章和现有候选信源继续保留。统计按已同步的近30天引用计算。</p>
  </div>;
}
