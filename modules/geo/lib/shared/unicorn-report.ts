import { fmt, safeWebUrl } from './unicorn';
import { buildReportModel, canonicalEntityName, compareObservations, MIN_SENTIMENT_SCORE_SAMPLES, observationStats, mention, rank, type FrozenReport, type ReportObservation } from './report-model';
import { dashboardProduct, normalizeDashboardPlatform } from './data-dashboard';
export type { FrozenReport } from './report-model';
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);
const pct = (v: number|null|undefined) => fmt(v,v!=null && Math.abs(v - Math.round(v*10)/10)>0.00001 ? 2 : 1,'%');
const link = (url: string, text: string) => safeWebUrl(url) ? `<a href="${esc(safeWebUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text);
const empty = (text='暂无数据') => `<div class="empty">${esc(text)}</div>`;
const heading = (n:string,title:string,tag:string) => `<h2><span class="section-icon">${n}</span>${title}<small>${esc(tag)}</small></h2>`;
const card = (title:string,value:string,desc:string) => `<div class="metric"><label>${esc(title)}</label><strong>${value}</strong><small>${esc(desc)}</small></div>`;
const table = (heads:string[],rows:string[][],cls='') => rows.length ? `<table class="${cls}"><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>` : empty();
const pill = (value:string,kind='') => `<span class="pill ${kind}">${value}</span>`;
const bar = (value:number|null,color='#2784ef') => `<div class="bar"><i style="width:${value===null?0:Math.max(0,Math.min(100,value))}%;background:${color}"></i></div>`;
const periodLabel = (p?:{from:string;to:string}) => p ? `${p.from} 至 ${p.to}` : '历史报告';
const platformName = (p:string) => ({deepseek:'DeepSeek',doubao:'豆包',yuanbao:'元宝',wenxin:'文心一言',qianwen:'千问'}[p.split('-')[0]]||p);

const REPORT_PRINT_CSS = `
@page {
  size: A4 portrait;
  margin: 12mm 12mm 16mm;

  @bottom-left {
    content: "GEO 检测工具";
    color: #576a83;
    font: 9pt 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif;
  }

  @bottom-right {
    content: counter(page) " / " counter(pages);
    color: #576a83;
    font: 9pt Arial, sans-serif;
  }
}

@media print {
  html, body {
    background: #fff;
    font-size: 10pt;
    line-height: 1.55;
    print-color-adjust: exact;
  }

  main { width: auto; margin: 0; overflow-wrap: anywhere; }
  header { padding: 18px; border-radius: 12px; break-inside: avoid; }
  .hero-top { grid-template-columns: minmax(0, 1fr) 218px; align-items: start; gap: 14px; }
  .brand-badge { padding: 5px 10px; font-size: 9pt; }
  .hero-brand > p { margin-top: 14px; }
  h1 { margin: 12px 0 8px; font-size: 24pt; }
  h4 { font-size: 11pt; }
  .hero-note { margin: 10px 0 !important; }
  .platform-pills { gap: 5px; margin-top: 10px; }
  .platform-pills span { padding: 3px 7px; font-size: 8.5pt; }
  .hero-score { padding: 12px; border-radius: 14px; box-shadow: none; }
  .hero-score h3 { margin: 3px 0 8px; font-size: 13pt; }
  .gauge { width: 96px; height: 96px; padding: 10px; margin-bottom: 8px; }
  .gauge > b { width: 76px; height: 76px; font-size: 20pt; }
  .gauge small { margin-top: 2px; font-size: 9pt; }
  .hero-mini { gap: 5px; margin-bottom: 6px; }
  .hero-mini > div { padding: 4px 7px; font-size: 8pt; }
  .hero-mini b { font-size: 11pt; }
  .hero-meta { gap: 8px; padding: 8px 10px; margin-top: 12px; border-radius: 10px; font-size: 8pt; }
  .hero-meta b { font-size: 9pt; }

  .content { padding: 0; }
  h2 { gap: 8px; margin: 16px 0 9px; padding: 7px 9px; border-radius: 8px; font-size: 14pt; }
  h2 > small { padding: 3px 6px; font-size: 8pt; }
  .section-icon { width: 25px; height: 25px; border-radius: 6px; font-size: 11pt; }
  h3 { margin: 0 0 8px; font-size: 11pt; }
  h2, h3 { break-after: avoid; }
  p { orphans: 2; widows: 2; }
  .three, .four, .two { gap: 8px; margin-bottom: 9px; }
  .metric, .mini-cards .metric { min-height: 0; padding: 9px 10px; border-radius: 8px; }
  .metric strong, .mini-cards strong { margin: 5px 0; font-size: 19pt; }
  .metric small { font-size: 8.5pt; }
  article { padding: 10px; margin-bottom: 9px; border-radius: 8px; overflow: visible; }
  .highlight h3 { margin: 3px 0; }
  .highlight b { font-size: 15pt; }
  .compare-values { margin: 10px 0; }
  .compare-values b { font-size: 17pt; }
  .compare > strong { font-size: 13pt; }
  .content > article > .two { display: block; }
  .two > .quote { margin-bottom: 8px; }
  .actions article { padding: 10px; }
  .action-no { font-size: 16pt; }
  .metric, .highlight, .compare, .quote, .actions article, .gap, .evidence, footer { break-inside: avoid; }

  table { font-size: 9pt; }
  thead { display: table-header-group; }
  thead, tr { break-inside: avoid; }
  th, td { padding: 6px 6px; }
  td small { margin-top: 2px; font-size: 8pt; }
  .matrix th, .matrix td { padding: 6px 4px; }
  .matrix th:first-child, .matrix td:first-child { width: 32%; padding: 6px 8px; }
  .matrix th, .matrix td small { font-size: 8pt; }
  .matrix .mention-mark { font-size: 13pt; }
  .matrix .pill, .pill { padding: 2px 5px; font-size: 8pt; white-space: normal; }
  .dash { font-size: 11pt; }
  .bar { min-width: 0; height: 6px; }
  .note, .legend { color: #53677f; font-size: 8.5pt; }
  .note { margin-top: 7px; line-height: 1.55; }
  .legend { margin-bottom: 7px; }
  .gap, .evidence { padding: 7px 0; }
  a { color: #1759a7; text-decoration: underline; }
  footer { padding: 14px 8px 0; }
}
`;

export function renderUnicornReport(report: FrozenReport): string {
  const m = buildReportModel(report), trend = report.report_type==='trend' || !report.report_type&&report.days>1;
  const type = trend?'趋势型':'快照型', range = periodLabel(report.period);
  let sectionNumber = 0;
  const section = (title:string,tag:string) => heading(String(++sectionNumber).padStart(2,'0'),title,tag);
  const active = m.platforms.filter(p=>p.count>0);
  const actualPlatforms = active.length || new Set((report.bundle.trend||[]).filter(r=>r.snapshot_count>0).map(r=>dashboardProduct(r.platform)).filter(Boolean)).size;
  const observed = m.questions.length;
  const best = [...active].filter(p=>p.mention!==null).sort((a,b)=>b.mention!-a.mention!);
  const sentiment = m.sentiment, st = sentiment?.total, stCount = st?.total||0;
  const rate = (count:number|undefined,total:number) => typeof count==='number'&&total>0?count/total*100:null;
  const sentimentScore = stCount>=MIN_SENTIMENT_SCORE_SAMPLES?sentiment?.health_score:null;
  const allQuestions = m.questions;
  const matrixHeads = ['具体监测问题',...m.platforms.map(p=>esc(p.product))];
  const rankCell = (rows:ReportObservation[]) => {
    const s=observationStats(rows); if (!rows.length) return '<span class="dash">—</span>';
    if (s.mention===null) return '<span class="muted">待判定</span>';
    const positions=rows.map(rank).filter((v):v is number=>v!==null);
    const mentioned = s.mention>0;
    return `<span class="mention-mark" aria-label="${mentioned?'已提及':'未提及'}">${mentioned?'√':'×'}</span>${mentioned&&positions.length?`<small>最佳第 ${Math.min(...positions)} 位</small>`:''}`;
  };
  const pendingCount = m.score.classified == null ? '未知' : Math.max(0,m.score.count - m.score.classified);
  const qualifiedRows = m.qualifiedRounds.map(round => {
    const articles = new Map<string,string>();
    for (const hit of round.hits) for (const article of hit.articles) {
      articles.set(article.source_url, link(article.source_url, article.source_title || article.source_url));
    }
    return [`<small>${esc(round.date)}</small><b>${esc(round.question)}</b>${[...articles.values()].map(a => `<small>${a}</small>`).join('')}`,
      ...m.platforms.map(product => {
        const rows = round.rows.filter(row => dashboardProduct(row.platform) === product.id);
        const hit = round.hits.some(h => dashboardProduct(h.row.platform) === product.id);
        return rankCell(rows) + (hit ? '<small>引用达标</small>' : '');
      })];
  });
  const metrics = card('提及率',pct(m.score.mention),`${m.score.mentioned??'—'} / ${m.score.classified??'未知'} 条已判定回答提及`)+card('前三透出率',pct(m.score.top3),'有明确排名或明确未提及的回答为分母')+card('首位率',pct(m.score.first),'品牌位于第一推荐位置的比例')+card('SOV 声量份额',pct(m.sov),'本品牌提及条目 / 全部品牌提及条目')+card('竞品实体',String(m.competition.filter(c=>!c.is_our_brand).length),'别名归并后的其他品牌数')+card('待判定回答',String(pendingCount),'已返回回答但没有结构化提及结论');
  const platformRows = m.platforms.map(p => [esc(p.label),String(p.count),pct(p.mention),pct(p.top3),pct(p.first),bar(p.mention)]);
  const compareCard = (label:string,data:typeof m.previous,p?:{from:string;to:string}) => `<article class="compare"><h3>${label}</h3><small>${esc(periodLabel(p))}</small><div class="compare-values"><div><small>上期共同样本</small><b>${pct(data.previous)}</b></div><span>→</span><div><small>本期共同样本</small><b>${pct(data.current)}</b></div></div><strong class="${data.delta!==null&&data.delta>=0?'green-text':'muted'}">${data.delta===null?'暂无可比样本':`${data.delta>0?'+':''}${fmt(data.delta)} 个百分点`}</strong><p>${data.pairs} 组共同问题 × 平台 · ${data.previousSamples} / ${data.currentSamples} 次回答</p></article>`;
  const intervalRows = m.intervals.map(i=>[`${i.from}<br>${i.to}`,String(i.count),pct(i.mention),bar(i.mention),pct(i.top3),pct(i.first)]);
  const intervalCompare = m.intervals.length>=2 ? compareObservations(m.observations.filter(r=>r.date>=m.intervals.at(-1)!.from),m.observations.filter(r=>r.date<=m.intervals[0].to)) : null;
  const sentimentRows = m.sentimentPlatforms.map(p=>[esc(platformName(normalizeDashboardPlatform(p.platform)||p.platform||'')),String(p.total),pct(rate(p.positive,p.total)),pct(rate(p.neutral,p.total)),pct(rate(p.negative,p.total)),bar(rate(p.positive,p.total),'#10b981')]);
  const sentimentTrendRows = [...(sentiment?.trend||[])]
    .filter(row=>row.total>0)
    .sort((a,b)=>a.date.localeCompare(b.date))
    .map(row=>[esc(row.date),String(row.total),`${row.positive} 条（${pct(rate(row.positive,row.total))}）`,`${Number(row.neutral)||0} 条（${pct(rate(row.neutral,row.total))}）`,`${row.negative} 条（${pct(rate(row.negative,row.total))}）`,fmt(row.health_score,1,'分')]);
  const sentimentMatrix = (sentiment?.heatmap?.topics||[]).filter(t=>(sentiment?.heatmap?.cells||[]).some(c=>c.topic_id===t.topic_id&&normalizeDashboardPlatform(c.platform))).slice(0,200).map(t=>[esc(t.keyword),...m.platforms.map(p=>{
    const rows=(sentiment?.heatmap?.cells||[]).filter(c=>c.topic_id===t.topic_id&&dashboardProduct(c.platform)===p.id);
    const total=rows.reduce((n,c)=>n+c.total,0),pos=rows.reduce((n,c)=>n+c.positive,0),neg=rows.reduce((n,c)=>n+c.negative,0);
    return total?`${pill(pct(pos/total*100),'green')}<small>负面 ${pct(neg/total*100)} · ${total}条</small>`:'<span class="dash">—</span>';
  })]);
  const topCompetitors = m.competition.slice(0,20);
  const maxTopCompetitorSov = Math.max(0,...topCompetitors.map(c=>m.allMentions?c.mention_count/m.allMentions*100:0));
  const competitionRows = topCompetitors.map((c,i)=>{
    const sov = m.allMentions?c.mention_count/m.allMentions*100:null;
    const relativeSov = sov!==null&&maxTopCompetitorSov>0?sov/maxTopCompetitorSov*100:null;
    return [String(i+1),`<b>${esc(c.entity_name)}</b>${c.is_our_brand?pill('本品牌','blue'):''}`,String(c.mention_count),pct(sov),bar(relativeSov),pct(m.useArchive?m.structured?c.mention_count/m.structured*100:null:c.mention_rate_pct)];
  });
  const perQuestion = allQuestions.slice(0,30).map(q=>{
    const classifiedRows = q.rows.filter(r=>mention(r)!==null);
    const counts = new Map<string,number>(); for(const r of classifiedRows) for(const name of new Set((r.mentioned_brands||[]).filter(b=>b.entity_name).map(b=>canonicalEntityName(b.entity_name,b.is_our_brand?report.brand.name:undefined))))counts.set(name,(counts.get(name)||0)+1);
    return [esc(q.question),String(classifiedRows.length),[...counts].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([name,n])=>`${esc(name)} <b>${n}</b>`).join('　')||'暂无结构化品牌'];
  });
  const gaps = allQuestions.map(q=>({...q,stats:observationStats(q.rows)})).filter(q=>q.stats.classified>0&&q.stats.mention===0);
  const citationRows = m.citations.slice(0,30).map((c,i)=>[String(i+1),`${link(c.url,c.title.length>160?c.title.slice(0,160)+'…':c.title)}<small>${esc(c.site)}</small>`,String(c.count),c.owned?pill('自有文章','green'):c.ownershipKnown?pill('公共信源'):pill('归属待核验'),esc([...new Set([...c.platforms].map(platformName))].join('、'))]);
  const excerpts = (sentiment?.recent_mentions||[]).filter(r=>normalizeDashboardPlatform(r.platform)).slice(0,8).map(r=>`<article class="quote"><div>${pill(esc(r.sentiment==='positive'?'正面':r.sentiment==='negative'?'负面':'中性'),r.sentiment==='negative'?'red':'green')} <b>${esc(platformName(normalizeDashboardPlatform(r.platform)!))}</b><small>${esc(r.snapshot_date)}</small></div><p>${esc(r.context_snippet)}</p><small>${esc(r.topic_keyword)}</small></article>`).join('');
  const actions = [
    {title:'先补足问题覆盖',value:m.libraryCount?`${observed} 题已观测 / 本地题库 ${m.libraryCount} 题`:`${observed} 题已有逐条观测`,text:trend?'保持共享预算与轮换计划，让未覆盖问题依次获得样本；下一期继续用共同问题比较。':'本日只反映已抽题结果；未抽到的问题继续按轮换计划采集。'},
    {title:'优先处理已确认的提及缺口',value:`${gaps.length} 题在已判定样本中未提及品牌`,text:'围绕这些问题补充产品参数、应用场景、对比证据和可核验来源，再观察后续同题结果。'},
    {title:'增强可被引用的内容',value:`${m.qualified} 次回答同时提及品牌并引用自有文章`,text:'维护自有文章的准确URL与标题，完善可追溯的技术资料、测试数据和案例；引用匹配按文章URL核验。'},
    {title:'跟踪口碑与主要竞品',value:`${st?.negative??'—'} 条负面记录 · ${m.competition.filter(c=>!c.is_our_brand).length} 个竞品实体`,text:'复核负面评价原文及高频竞品覆盖的问题；优先修正事实缺失和信息过期，再比较后续区间。'},
  ];
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'"><title>${esc(report.title)}</title><style>${REPORT_CSS}${REPORT_PRINT_CSS}</style></head><body><main id="geo-report"><header><div class="hero-top"><div class="hero-brand"><div class="brand-badge">◈　GEO 检测工具 · AI 搜索全景体检</div><p>品牌 AI 搜索全景体检报告</p><h1>${esc(report.brand.name)}</h1><h4>${esc(report.title)}</h4><p class="hero-note">${trend?'基于轮询归档 · 区间汇总 · 同题比较':'所选日期的检测快照 · 已完成样本'}</p><div class="platform-pills">${m.platforms.map(p=>`<span>${esc(p.product)}</span>`).join('')}</div></div><aside class="hero-score"><label>核心可见度</label><h3>品牌提及率 <small>${type}</small></h3><div class="gauge" style="--value:${m.score.mention??0}"><b>${pct(m.score.mention)}</b></div><div class="hero-mini"><div>前三透出率<b>${pct(m.score.top3)}</b></div><div>首位率<b>${pct(m.score.first)}</b></div><div>SOV<b>${pct(m.sov)}</b></div><div>有效回答<b>${m.score.count}</b></div></div><small>综合 AI 健康度：暂无统一评分</small></aside></div><div class="hero-meta"><div>报告类型<b>${type}</b></div><div>数据区间<b>${esc(range)}</b></div><div>覆盖监测问题<b>${observed||'—'} 个</b></div><div>实际采集平台<b>${actualPlatforms} 个</b></div><div>生成时间<b>${esc(new Date(report.created_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}))}</b></div></div></header><div class="content">
    ${section('核心数据',range)}<div class="three metrics">${metrics}</div><div class="four mini-cards">${card('有效回答',String(m.score.count),`${m.score.classified??'未知'} 条已判定 · ${pendingCount} 条待判定`)}${card('覆盖率',pct(m.coverage),'归档本地问题 / 当前本地题库')}${card('引用文章',String(m.citations.length),'按文章URL去重')}${card('引用次数',String(m.citations.reduce((n,c)=>n+c.count,0)),'同回答同文章计1次')}</div><div class="two"><article class="highlight"><small>提及率较高的平台</small><h3>${best.length?esc(best[0].label):'暂无数据'}</h3><b>${pct(best[0]?.mention)}</b></article><article class="highlight"><small>优先关注的平台</small><h3>${best.length?esc(best.at(-1)!.label):'暂无数据'}</h3><b>${pct(best.at(-1)?.mention)}</b></article></div><article><h3>平台表现总览</h3>${table(['AI 平台','回答数','提及率','前三率','首位率','提及率分布'],platformRows)}<p class="note">数据按平台汇总。— 表示没有数据或缺少判定依据；0% 表示已有样本且明确未提及。提及率以有结构化判定的回答为分母；首位率和前三率的分母仅含排名已知或明确未提及的回答。</p></article>
    ${trend?`${section('区间趋势与同题对比','最短15天 · 适配轮询')}<div class="two">${compareCard('环比 · 同题同平台',m.previous,report.comparisons?.previous?.period)}${compareCard('同比 · 同题同平台',m.yearOverYear,report.comparisons?.year_over_year?.period)}</div><article><h3>监测区间表现</h3>${table(['区间','回答数','提及率','提及分布','前三率','首位率'],intervalRows)}<p class="note">每个区间至少15天，各区间样本可能不同，柱形仅展示区间描述。${intervalCompare?`首末区间共有 ${intervalCompare.pairs} 组问题 × 平台，配对提及率变化 ${intervalCompare.delta===null?'暂无可比样本':fmt(intervalCompare.delta)+' 个百分点'}。`:'本期不足两个15天区间，待积累后再作首末区间比较。'}不展示每日涨跌。</p></article>`:''}
    ${report.qualification_version ? `${section('达标问题清单', `${qualifiedRows.length} 轮 · ${m.qualified} 条回答`)}<article><p class="note">同一回答明确提及品牌并引用已确认文章。每行展示同一轮的五个平台，√ 表示提及，× 表示未提及，— 表示没有回答。</p>${qualifiedRows.length ? table(matrixHeads, qualifiedRows,'matrix') : empty('已归档回答中暂无联合达标记录')}<p class="note">待补全回答 ${report.summary?.qualification_pending_count ?? '未知'} 条 · 生成时确认文章 ${m.ownedSourceCount} 篇 · 规则 ${esc(report.qualification_version)}</p></article>` : ''}
    ${section('品牌排名数据','同一问题 · 各平台独立呈现')}<article>${!report.observations?`<p class="note">历史报告的核心指标保留原区间统计；以下逐题证据仅覆盖 ${esc(report.replay.date)}，不代表整个区间。</p>`:''}<div class="legend">√：区间内至少一次已提及　×：已判定样本均未提及　—：无样本　待判定：已有回答但缺少明确判定；有实际排名时显示最佳第几位</div>${table(matrixHeads,allQuestions.map(q=>[`<small>${esc(q.group||'未分组')}</small><b>${esc(q.question)}</b>`,...m.platforms.map(p=>rankCell(q.rows.filter(r=>dashboardProduct(r.platform)===p.id)))]),'matrix')}<p class="note">展示已观测的 ${allQuestions.length} / ${observed} 个问题，未抽到的题目不填0。同一平台的多个采集入口合并统计；有一次明确提及即显示 √，仅当判定样本全部明确未提及时显示 ×。排名仅采用回答中已返回的实际位置，未返回排名时仅展示是否提及。</p></article>
    ${section('AI回答情绪',m.sentimentPeriod?`口碑统计期 ${m.sentimentPeriod.from} 至 ${m.sentimentPeriod.to}`:'来自采集回答的结构化判定')}<div class="four">${card('情绪健康分',stCount>0&&stCount<MIN_SENTIMENT_SCORE_SAMPLES?'样本不足':fmt(sentimentScore),stCount>=MIN_SENTIMENT_SCORE_SAMPLES?`基于 ${stCount} 条情绪样本`:stCount?`${stCount} 条情绪样本，少于 ${MIN_SENTIMENT_SCORE_SAMPLES} 条不计算健康分`:'暂无有效情绪样本')}${card('正面占比',pct(rate(st?.positive,stCount)),`${st?.positive??'—'} 条正面记录`)}${card('中性占比',pct(rate(st?.neutral,stCount)),`${st?.neutral??'—'} 条中性记录`)}${card('负面占比',pct(rate(st?.negative,stCount)),`${st?.negative??'—'} 条负面记录`)}</div><article><h3>每日口碑变化</h3>${table(['日期','判定样本','正面','中性','负面','健康度'],sentimentTrendRows)}<p class="note">逐日数据只统计当日已返回的结构化情绪记录。快照型报告的可见度按所选日期统计、口碑按报告截止日近七天统计。未采集日不列为零条。</p></article><article><h3>各平台回答情绪分布</h3>${table(['平台','判定样本','正面','中性','负面','正面比例'],sentimentRows)}<p class="note">情绪样本共 ${stCount} 条，与核心回答数的统计范围可能不同；这是采集回答的结构化情绪判定，不代表独立消费者评价。${stCount<MIN_SENTIMENT_SCORE_SAMPLES&&stCount>0?`样本少于 ${MIN_SENTIMENT_SCORE_SAMPLES} 条，百分比仅作样本描述，不生成健康分。`:''}</p></article><article><h3>采集回答情绪判定依据</h3><div class="two">${excerpts||empty('暂无可用的结构化回答节选')}</div></article><article><h3>问题 × 平台回答情绪</h3>${table(matrixHeads,sentimentMatrix,'matrix')}<p class="note">单元格展示正面占比、负面占比及记录数，不把未采集或未评价记为负面。</p></article>
    ${section('竞品格局与引用信源','基于本期样本')}<article><h3>品牌声量份额 TOP 20</h3>${table(['排名','品牌实体','提及条目','SOV','榜内对比','样本提及率'],competitionRows,'competition')}<p class="note">同一回答内同一品牌计1条；SOV分母为本期全部品牌提及条目 ${m.allMentions??'—'}。条形按本榜最高 SOV 归一化，SOV列仍显示实际份额；样本提及率以 ${m.structured} 条已判定回答为分母。${m.useArchive?'仅基于已归档回答。':'来源榜单可能仅含Top-N，不代表全部竞品。'}</p></article><article><h3>监测问题中的主要竞品</h3>${table(['监测问题','已判定回答','高频品牌及提及条目'],perQuestion)}<p class="note">竞品计数只使用该问题中有结构化判定的回答，别名归并后同一回答同一品牌计1次；本报告展示前 ${perQuestion.length} 个问题。</p></article><article><h3>引用来源 TOP 30</h3>${table(['排名','文章 / 信源','引用次数','归属','采集平台'],citationRows,'citations')}<p class="note">本报告展示 ${Math.min(30,m.citations.length)} / ${m.citations.length} 篇引用文章；自有文章按生成报告时清单中的文章URL识别。${m.ownedSourceCount===0?'当前工作区没有自有文章清单，未标记来源的归属待核验，不能据此认定为公共信源。':'报告依据生成时保存的自有文章URL标记引用归属；站点相同不等于文章相同。'}</p></article>
    ${section('下一步行动','按本期证据确定优先级')}<div class="two actions">${actions.map((a,i)=>`<article><span class="action-no">0${i+1}</span><h3>${a.title}</h3><b>${esc(a.value)}</b><p>${a.text}</p></article>`).join('')}</div><article><h3>已观测但未提及的问题</h3>${gaps.length?gaps.slice(0,20).map(q=>`<p class="gap">${esc(q.question)}<small>${q.stats.classified} 次明确判定</small></p>`).join(''):empty('暂无确认的提及缺口，或当前证据不足')}<p class="note">仅列已有明确判定的前20题；缺少样本的问题归入覆盖计划。</p></article><article><h3>回答证据节选</h3>${m.observations.slice(0,6).map(r=>`<div class="evidence"><b>${esc(r.question)}</b><small>${esc(platformName(r.platform))} · ${esc(r.date)} · ${mention(r)===true?'已提及':mention(r)===false?'未提及':'待判定'}</small><p>${esc((r.raw_response||'').slice(0,400))}${(r.raw_response||'').length>400?'…':''}</p></div>`).join('')||empty('暂无逐条回答证据')}<p class="note">此处展示部分原文，完整归档请在检测记录中查看。</p></article>
    <footer><b>GEO 检测工具 · 品牌 AI 搜索全景体检</b><p>${type} · ${esc(range)} · 报告编号 ${esc(report.id)}</p><p>本报告由已有检测数据生成，反映实际采集范围；不代表所有AI平台的实时结果。</p></footer></div></main></body></html>`;
}

const REPORT_CSS = `*{box-sizing:border-box}html,body{margin:0;padding:0;background:#f7f9fc;color:#142443;font:15px/1.7 'Noto Sans CJK SC','Microsoft YaHei',Arial,sans-serif}main{width:1200px;margin:auto}header{background:linear-gradient(125deg,#3978f4,#0ba5de 60%,#117966);color:#fff;padding:42px 40px 36px;border-radius:18px 18px 0 0}.hero-top{display:grid;grid-template-columns:1fr 350px;gap:35px}.brand-badge{display:inline-block;background:#ffffff22;border:1px solid #ffffff55;border-radius:30px;padding:9px 18px;font-weight:700;font-size:15px}.hero-brand>p{margin-top:32px;color:#d2e8ff;font-weight:600}h1{font-size:58px;line-height:1.2;margin:24px 0 16px;overflow-wrap:anywhere}h4{font-size:18px;font-weight:500;margin:0}.hero-note{font-size:13px!important;margin:16px 0!important}.platform-pills{display:flex;flex-wrap:wrap;gap:9px;margin-top:24px}.platform-pills span{border-radius:30px;background:#eef8ff;color:#23405f;padding:8px 13px;font-size:13px;font-weight:700}.hero-score{background:#eaf6fff2;color:#122338;border:1px solid white;border-radius:28px;padding:24px;text-align:center;box-shadow:0 14px 28px #09355b22}.hero-score>label{color:#2571fc;font-weight:700;display:block;text-align:left}.hero-score h3{margin:4px 0 16px;font-size:23px}.hero-score h3 small{font-size:12px;color:#2272f5;margin-left:10px}.gauge{width:138px;height:138px;background:conic-gradient(#0695b4 calc(var(--value)*1%),#dbe9fa 0);border-radius:50%;margin:0 auto 20px;padding:15px}.gauge>b{display:flex;align-items:center;justify-content:center;flex-direction:column;border-radius:50%;width:108px;height:108px;background:#fff;font-size:32px;line-height:1.2}.gauge small{font-size:15px;color:#6d819b;margin-top:6px}.hero-mini{display:grid;grid-template-columns:1fr 1fr;gap:9px;text-align:left;margin-bottom:14px}.hero-mini>div{padding:9px 12px;border-radius:12px;background:#ffffffb8;font-size:12px;color:#3979dd}.hero-mini b{display:block;color:#152846;font-size:19px}.hero-score>small{font-size:11px;color:#7186a1}.hero-meta{display:grid;grid-template-columns:0.7fr 1.8fr 1fr 1fr 1.4fr;gap:16px;background:#ffffff1b;border:1px solid #ffffff44;border-radius:20px;padding:18px 22px;margin-top:32px;font-size:12px;color:#d7eeff}.hero-meta b{display:block;color:white;margin-top:4px;font-size:14px}.content{padding:6px 40px 32px}h2{display:flex;align-items:center;gap:14px;font-size:25px;color:#153266;background:#f0f7ff;border:1px solid #cfe4ff;border-left:7px solid #2d82ff;border-radius:15px;margin:34px 0 20px;padding:15px 20px}h2>small{font-size:12px;font-weight:500;margin-left:auto;color:#3977d7;background:#fff;border:1px solid #dbe9fa;padding:4px 12px;border-radius:20px;max-width:48%}.section-icon{display:grid;place-items:center;width:43px;height:43px;background:white;color:#2f7bfa;border:1px solid #d3e7ff;border-radius:13px;font-size:19px;flex-shrink:0}.three,.four,.two{display:grid;gap:15px;margin-bottom:18px}.three{grid-template-columns:repeat(3,1fr)}.four{grid-template-columns:repeat(4,1fr)}.two{grid-template-columns:repeat(2,1fr)}.metric{padding:22px 20px;border:1px solid #cfdeef;border-radius:17px;background:#fff;min-height:142px}.metrics .metric:nth-child(6n+1){background:#eff6ff;border-color:#afcfff}.metrics .metric:nth-child(6n+2){background:#edfcff;border-color:#9de8f6}.metrics .metric:nth-child(6n+3){background:#edfdf5;border-color:#a4edc9}.metrics .metric:nth-child(6n+4){background:#fffbee;border-color:#f4da8b}.metrics .metric:nth-child(6n+5){background:#effdff;border-color:#9ee7f6}.metrics .metric:nth-child(6n+6){background:#fff3f5;border-color:#f4b8c3}.metric label{font-weight:700;color:#344961;display:block}.metric strong{display:block;font-size:37px;line-height:1.3;margin:14px 0;color:#0d2037}.metric small{color:#778ca7;display:block;font-size:12px}.mini-cards .metric{min-height:116px;padding:16px}.mini-cards strong{font-size:27px;margin:8px 0}article{border:1px solid #dce5f0;border-radius:17px;padding:22px;background:#fff;margin-bottom:18px;overflow:hidden}.two>article{margin-bottom:0}h3{font-size:18px;margin:0 0 18px;color:#203954}table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:13px}th,td{text-align:left;padding:13px 10px;border-bottom:1px solid #eaf0f7;vertical-align:middle;overflow-wrap:anywhere}th{background:#f5f8fc;color:#5a708c;font-weight:700}th:first-child{border-radius:9px 0 0 9px}tr:last-child td{border-bottom:0}td small{display:block;font-size:11px;color:#8597ad;margin-top:5px}td b{font-weight:600}table:not(.matrix) th:first-child{width:23%}table:not(.matrix) th:nth-child(2){width:18%}table:not(.matrix) th:last-child{width:22%}table.citations th:first-child,table.competition th:first-child{width:6%}table.citations th:nth-child(2){width:48%}table.citations th:nth-child(3){width:9%}table.citations th:nth-child(4){width:12%}table.citations th:last-child{width:25%}table.competition th:nth-child(2){width:26%}.matrix{font-size:12px}.matrix th,.matrix td{padding:15px 3px;text-align:center}.matrix th:first-child,.matrix td:first-child{width:270px;text-align:left;padding-left:8px;padding-right:14px}.matrix td:first-child b{display:block;line-height:1.7}.matrix td small{font-size:9px}.matrix th{font-size:11px}.matrix .mention-mark{font-size:23px;font-weight:600;line-height:1.2;color:#203954}.matrix .pill{padding:4px 7px;font-size:11px}.pill{display:inline-block;padding:4px 11px;background:#eef3f9;color:#7d91aa;border-radius:20px;font-size:12px;font-weight:600;white-space:nowrap}.green{background:#eafaF2;color:#008d63}.red{background:#fff0f3;color:#ef2856}.blue{background:#edf4ff;color:#2b72f0;margin-left:8px}.dash{color:#c7d5e5;font-size:20px}.bar{height:8px;border-radius:8px;background:#eaf0f8;min-width:55px;overflow:hidden}.bar i{display:block;height:100%;border-radius:8px}.note{font-size:12px;color:#7e90a7;margin:15px 0 0;line-height:1.9}.empty{background:#f7f9fc;border:1px dashed #dce5ee;color:#94a3b8;border-radius:10px;padding:25px;text-align:center}.highlight{background:linear-gradient(120deg,#f5f9ff,#fff)}.highlight small{color:#6b83a0}.highlight h3{margin:6px 0}.highlight b{color:#2e7ef1;font-size:27px}.compare{background:linear-gradient(130deg,#f5f9ff,#fff)}.compare>small{color:#869ab1;font-size:12px}.compare h3{margin:0 0 4px}.compare-values{display:flex;align-items:center;justify-content:space-between;margin:24px 0}.compare-values small{display:block;color:#8193ac;font-size:12px}.compare-values b{font-size:30px}.compare-values>span{font-size:28px;color:#a6b8cd}.compare>strong{font-size:21px}.compare>p{font-size:12px;color:#7a8da6}.green-text{color:#008e69}.muted{color:#91a0b3}.legend{font-size:12px;color:#7b8fa9;margin-bottom:17px}.quote{background:#f9fbfe;padding:18px}.quote div>small{float:right;color:#8c9db0;font-size:11px}.quote p{font-size:13px}.quote>small{color:#7a8fa6;font-size:11px}.actions article{padding:24px}.action-no{display:block;font-size:30px;font-weight:700;color:#2c80ed;opacity:.55}.actions h3{margin:8px 0 10px}.actions b{color:#2c78d6;font-size:14px}.actions p{color:#7388a1;font-size:13px}.gap{padding:12px 10px;margin:0;border-bottom:1px solid #eef3f8;font-size:13px}.gap small{display:block;color:#9aacc0}.evidence{padding:15px 0;border-bottom:1px solid #e7eef6;font-size:13px}.evidence small{display:block;color:#8ca0b8}.evidence p{white-space:pre-wrap;overflow-wrap:anywhere;color:#667b94}a{color:#2b77da;text-decoration:none;overflow-wrap:anywhere}footer{text-align:center;color:#8c9eb4;padding:34px 10px 0;font-size:12px}footer b{color:#3e648e;font-size:16px}footer p{margin:8px 0}`;
