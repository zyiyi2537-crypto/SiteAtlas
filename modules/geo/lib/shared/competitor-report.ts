import { PROVIDER_LABELS, ALL_PROVIDERS, type ScrapeRun } from "../../components/dashboard/types";
import { articleEvidence, baselineChecks, httpUrl, isHit, type Comparison } from "./competitor-comparison";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const link = (url: string, title = url) => httpUrl(url) ? `<a href="${esc(url)}" rel="noreferrer">${esc(title)}</a>` : esc(title);
const cell = (s: string) => `<td>${s}</td>`;
const table = (heads: string[], rows: string[][]) => `<div class="scroll"><table><thead><tr>${heads.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(cell).join("")}</tr>`).join("")}</tbody></table></div>`;
export function outcome(r?: ScrapeRun) {
  if (!r) return "无有效样本";
  if (isHit(r)) return "达标";
  const citation = articleEvidence(r).length ? "已引用" : r.aiVerdict?.citation_status === "not_cited" ? "未引用" : "引用待核验";
  return `${r.aiVerdict?.brand_mentioned ? "已提及" : "未提及"} · ${citation}`;
}
export function renderComparisonHtml(m: Comparison, generatedAt: string, demo = false) {
  const title = `${m.brand} · GEO 竞品分析报告`;
  const checked = m.sites.flatMap(s => s.audit ? [s.audit] : []);
  const own = m.sites.find(s => s.kind === "brand");
  const issues = own?.audit?.report?.checks.filter(c => !c.pass && baselineChecks.some(([id]) => id === c.id)) || [];
  const strengths = (id: string) => m.sites.filter(s => s.kind === "competitor").flatMap(s => {
    const check = s.audit?.report?.checks.find(c => c.id === id && c.pass);
    return check ? [link(check.sourceUrl || s.url, `${s.name} · ${check.value}`)] : [];
  });
  const kpis = [
    ["达标问题组", m.groups.length], ["同组回答", m.samples.length],
    ["提及且引用", m.hits], ["官网成功抽样", `${checked.filter(a => a.report).length} / ${m.sites.length}`],
  ].map(([label, value]) => `<div><small>${label}</small><strong>${value}</strong></div>`).join("");
  const matrix = baselineChecks.map(([id, label]) => [esc(label), ...m.sites.map(s => {
    const check = s.audit?.report?.checks.find(c => c.id === id);
    return check ? link(check.sourceUrl || s.url, check.value) : s.audit?.error ? esc(`获取失败 · ${s.audit.error}`) : "未检测";
  })]);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
  *{box-sizing:border-box}body{margin:0 auto;padding:40px 5vw 64px;max-width:1280px;color:#172a42;font:15px/1.7 system-ui,'Microsoft YaHei',sans-serif}header{border-bottom:4px solid #007c79}h1{font-size:clamp(24px,4vw,42px)}h2{margin:36px 0 8px}p,small{color:#495c70}a{color:#00645e;overflow-wrap:anywhere}th,td{padding:9px 12px;border-bottom:1px solid #d4dfe3;text-align:left;vertical-align:top}th{background:#eaf4f2}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}.metrics div{padding:12px 16px;border:1px solid #d4dfe3;border-radius:7px}.metrics strong{display:block;font-size:26px;color:#00645e}.scroll tr:nth-child(even){background:#f7faf9}table{border-collapse:collapse;width:100%}.scroll{overflow:auto}article{border-left:3px solid #23837a;padding-left:14px;margin:18px 0}summary{cursor:pointer}@media print{body{padding:0;font-size:10pt}.scroll{overflow:visible}tr,article{break-inside:avoid}}</style></head><body>
  <header><small>${demo ? "演示数据 · " : ""}生成时间 ${esc(generatedAt)}</small><h1>${esc(title)}</h1></header>
  <h2>监测摘要</h2><div class="metrics">${kpis}</div><p>在收录问题的全部回答中，${m.cited} 条确认引用登记文章，${m.uncertain} 条引用待核验。</p>
  <h2>竞品可见度</h2><p>取当前工作区保留的回答样本；同题同轮中至少一个平台达标才收录。不代表全部监测问题的达标率或市场份额。提及率分母为该品牌可判定的回答数。提及份额仅按同一组具有实体清单的 ${m.comparable} 条回答计算，一条回答可提及多个品牌。</p>
  ${table(["品牌", "提及 / 可判定回答", "提及份额", ...ALL_PROVIDERS.map(p => PROVIDER_LABELS[p])], m.visibility.map(v => [esc(v.name), `${v.mentions} / ${v.total}`, v.share === undefined ? "—" : `${(100*v.share).toFixed(1)}%`, ...v.platforms.map(p => p.total ? `${p.mentions} / ${p.total}` : "—")]))}
  <h2>官网同口径基线</h2><p>每站抽样一个登记页面及其发现文件。检测时间和结果按站列出。</p>
  ${m.sites.length ? table(["检查项", ...m.sites.map(s => s.name)], [["抽样页面", ...m.sites.map(s => link(s.url))],["检测时间", ...m.sites.map(s => esc(s.audit?.checkedAt || "未检测"))], ...matrix]) : "<p>尚未配置官网。</p>"}
  <h2>差距与改进项</h2>${issues.length ? issues.map(c => {
    const peers = strengths(c.id);
    return `<article><b>${esc(c.label)}</b> · ${esc(c.value)}<br>${esc(c.detail)} ${link(c.sourceUrl || own!.url, "查看证据")}${peers.length ? `<br>同项已通过的竞品：${peers.join("、")}` : ""}</article>`; }).join("") : `<p>${own?.audit?.report ? "本轮所列检查项均已通过。" : "取得本品牌官网审计结果后可生成改进项。"}</p>`}
  <h2>问题与回答证据</h2>${m.groups.map(g => `<article><b>${esc(g[0].prompt)}</b> <small>任务 ${esc(g[0].jobId)}</small>${table(["平台", "判定", "匹配的已发布文章", "回答与采样时间"], ALL_PROVIDERS.map(p => {
    const r = g.find(x => x.provider === p);
    return [PROVIDER_LABELS[p], esc(outcome(r)), r ? articleEvidence(r).map(u => link(u)).join("<br>") : "—", r ? `<details><summary>${esc(r.createdAt || "查看回答")}</summary><p>${esc(r.answer)}</p>${r.sources.filter(httpUrl).map(u => link(u)).join("<br>")}</details>` : "—"];
  }))}</article>`).join("") || "<p>暂无达标问题。</p>"}</body></html>`;
}

export function comparisonCsv(m: Comparison) {
  const rows: unknown[][] = [["类别", "品牌或问题", "平台或检查项", "结果", "证据 URL", "时间或任务"]];
  for (const v of m.visibility) for (const p of v.platforms) rows.push(["品牌提及", v.name, PROVIDER_LABELS[p.provider], `${p.mentions}/${p.total}`, "", ""]);
  for (const site of m.sites) {
    const a = site.audit;
    if (!a?.report) rows.push(["官网", site.name, "状态", a?.error || "未检测", site.url, a?.checkedAt]);
    else for (const c of a.report.checks) rows.push(["官网", site.name, c.label, `${c.value} · ${c.detail}`, c.sourceUrl || site.url, a.checkedAt]);
  }
  for (const g of m.groups) for (const p of ALL_PROVIDERS) {
    const r = g.find(x => x.provider === p);
    rows.push(["问题明细", g[0].prompt, PROVIDER_LABELS[p], outcome(r), r ? articleEvidence(r).join("\n") : "", g[0].jobId]);
  }
  return "\uFEFF" + rows.map(row => row.map(value => {
    const text = String(value ?? "");
    return '"' + (/^\s*[=+@-]|^[\r\t]/.test(text) ? "'" : "") + text.replace(/"/g, '""') + '"';
  }).join(",")).join("\r\n");
}
