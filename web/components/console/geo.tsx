"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, Copy, ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { errMsg, post, type Project } from '@/lib/console';

const GEO_PLATFORMS = [
  ['doubao', '豆包'],
  ['kimi', 'Kimi'],
  ['deepseek', 'DeepSeek'],
  ['wenxin', '文心一言'],
  ['qianwen', '千问'],
  ['yuanbao', '元宝'],
] as const;

const ARTICLE_NAMES = new Map<string, string>([
  ['zhihu', '知乎'],
  ['xiaohongshu', '小红书'],
  ['wechat', '微信公众号'],
  ['baijiahao', '百家号'],
  ['toutiao', '头条号'],
]);

const TYPE_LABELS = new Map<string, string>([
  ['sync', '数据同步'],
  ['article', '文章草稿'],
  ['report', '月度报告'],
  ['grant', '额度发放'],
  ['recharge', '充值'],
  ['deduct', '扣减'],
  ['refund', '退回'],
]);

const HAN_TEXT = /[\u3400-\u9fff]/;

const STATUS_LABELS = new Map<string, string>([
  ['draft', '草稿'],
  ['ready', '待发布'],
  ['published', '已发布'],
  ['pending', '生成中'],
]);

const CARD = 'min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8';
const TITLE = 'text-2xl font-semibold tracking-tight text-foreground';
const HEADING = 'text-lg font-semibold tracking-tight text-foreground';
const MUTED = 'text-sm leading-6 text-muted-foreground';
const COLUMNS = 'grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2';
const TABLE_WRAP = 'mt-4 min-w-0 max-w-full overflow-x-auto';
const TABLE = 'w-full text-left text-sm leading-6 tabular-nums [&_th]:whitespace-nowrap [&_th]:border-b [&_th]:border-border [&_th]:py-3 [&_th]:pr-4 [&_th]:font-medium [&_th]:text-muted-foreground [&_td]:border-b [&_td]:border-border [&_td]:py-3 [&_td]:pr-4 [&_td]:align-top [&_td:last-child]:pr-0 [&_th:last-child]:pr-0 [&_tbody_tr:last-child_td]:border-b-0';
const FIELD = 'flex min-w-0 flex-col gap-2 text-sm font-medium text-foreground';
const TEXTAREA = 'block w-full min-w-0 resize-y rounded-xl border border-border bg-white px-3 py-2.5 text-sm font-normal leading-6 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15';
const DETAILS = 'group min-w-0 overflow-hidden rounded-2xl border border-border bg-white';
const SUMMARY = 'flex min-w-0 cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-4 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30 sm:px-5 [&::-webkit-details-marker]:hidden';
const DETAIL_BODY = 'min-w-0 space-y-4 border-t border-border bg-muted/40 px-4 py-4 sm:px-5';
const BLUE = '#0071e3';
const GREEN = '#34c759';

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Row {
  return isRecord(value) ? value : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function rows(value: unknown): Row[] {
  return asArray(value).filter(isRecord);
}

function valueText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function cellText(value: unknown): string {
  const text = valueText(value);
  return text.trim() ? text : '—';
}

function dateText(value?: unknown): string {
  if (value == null || (typeof value === 'string' && !value.trim())) return '暂无';
  if (typeof value !== 'number' && typeof value !== 'string') return '时间未知';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('zh-CN', { hour12: false })
    : '时间未知';
}

function numOrNull(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') {
    return null;
  }
  if (typeof value === 'string' && !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function fmt(value: unknown): string {
  const n = numOrNull(value);
  return n === null ? '—' : n.toLocaleString('zh-CN');
}

function pct(value: unknown): string {
  const n = numOrNull(value);
  if (n === null) return '—';
  return `${(Math.abs(n) <= 1 ? n * 100 : n).toFixed(1).replace(/\.0$/, '')}%`;
}

function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

function pctVal(value: unknown): number {
  const n = numOrNull(value);
  return n === null ? 0 : clampPercent(Math.abs(n) <= 1 ? n * 100 : n);
}

function scoreText(value: unknown): string {
  const n = numOrNull(value);
  return n === null ? '—' : String(Math.round(n));
}

function lines(value: unknown): string[] {
  return asArray(value).map((item) => valueText(item).trim()).filter(Boolean);
}

function splitLines(value: string, commas: boolean): string[] {
  return value.split(commas ? /[\n,，、;；]+/ : /\n+/).map((s) => s.trim()).filter(Boolean);
}

function platformName(platform: Row): string {
  const raw = valueText(platform.name || platform.platform || platform.id) || '未知平台';
  const id = raw.toLowerCase();
  return valueText(platform.platformName)
    || ARTICLE_NAMES.get(id)
    || GEO_PLATFORMS.find(([key, name]) => key === id || name === raw)?.[1]
    || raw;
}

function typeLabel(value: unknown): string {
  const key = valueText(value).trim();
  return TYPE_LABELS.get(key.toLowerCase()) || (HAN_TEXT.test(key) ? key : '积分变动');
}

function statusLabel(value: unknown): string {
  const key = valueText(value);
  return STATUS_LABELS.get(key) || key || '草稿';
}

function safeSiteUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    if (!url.hostname || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function sum(list: Row[], key: string): number {
  return list.reduce((total, item) => total + (numOrNull(item[key]) ?? 0), 0);
}

function avg(list: Row[], key: string): number | null {
  const values = list.map((item) => numOrNull(item[key])).filter((v): v is number => v !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function normalize(raw: unknown) {
  const geo = asRecord(asRecord(raw).geo || raw);
  const data = asRecord(geo.data || geo.mirror || geo);
  const configSource = geo.config || data.config;
  const config = asRecord(configSource);
  const ledger = asRecord(geo.ledger || data.ledger || geo.points || data.points);
  const sentiment = asRecord(data.sentiment || geo.sentiment);
  const trend = rows(data.trend || data.trendData || geo.trend);
  const topPlatforms = asArray(geo.platforms);
  const platforms = rows(
    data.platforms || geo.platformRows
      || (asRecord(topPlatforms[0]).mentions !== undefined ? topPlatforms : []),
  );

  return {
    demo: geo.demo === true || geo.status === 'demo' || data.demo === true,
    status: valueText(geo.status) || (geo.demo ? 'demo' : ''),
    partial: geo.partial === true || data.partial === true,
    bannerText: valueText(asRecord(geo.banner).text),
    awaiting: valueText(geo.awaiting),
    provider: valueText(geo.provider || data.provider) || '独角兽GEO',
    source: valueText(geo.source || data.source),
    syncedAt: geo.syncedAt || data.syncedAt || geo.lastSyncAt || null,
    brandMentions: numOrNull(geo.brandMentions ?? data.brandMentions ?? geo.mentions ?? data.mentions)
      ?? (platforms.length ? sum(platforms, 'mentions') : null),
    citations: numOrNull(geo.citations ?? data.citations ?? data.citationCount)
      ?? (platforms.length ? sum(platforms, 'citations') : null),
    queries: numOrNull(geo.queries ?? data.queries ?? data.queryCount),
    visibility: numOrNull(geo.visibility ?? data.visibility ?? data.visibilityScore)
      ?? avg(trend, 'visibility') ?? avg(platforms, 'visibility'),
    hasConfig: isRecord(configSource),
    config: {
      brandName: valueText(config.brandName || config.brand),
      keywords: lines(config.keywords),
      questions: lines(config.questions),
      competitors: lines(config.competitors),
      platforms: lines(config.platforms),
    },
    trend,
    platforms,
    competitors: rows(data.competitors || geo.competitorRows),
    citationSources: rows(data.citationSources || data.sources || geo.citationSources),
    sentiment,
    questions: rows(data.questions || geo.questionRows),
    ledger: {
      quota: numOrNull(ledger.quota ?? ledger.total),
      used: numOrNull(ledger.used),
      balance: numOrNull(ledger.balance ?? ledger.remaining),
      entries: rows(ledger.entries || ledger.records),
    },
    articles: rows(geo.articles || data.articles),
    reports: rows(geo.reports || data.reports),
  };
}

type GeoData = ReturnType<typeof normalize>;
type GeoConfig = GeoData['config'];

type ConfigFields = {
  brandName: string;
  keywords: string;
  questions: string;
  competitors: string;
  platforms: string[];
};

function fieldsFromConfig(config: GeoConfig): ConfigFields {
  const selected = new Set(config.platforms.map((item) => item.toLowerCase()));
  const isChecked = ([id, name]: (typeof GEO_PLATFORMS)[number]) =>
    !config.platforms.length || selected.has(id) || selected.has(name.toLowerCase());

  return {
    brandName: config.brandName,
    keywords: config.keywords.join('\n'),
    questions: config.questions.join('\n'),
    competitors: config.competitors.join('\n'),
    platforms: GEO_PLATFORMS.filter(isChecked).map(([id]) => id),
  };
}

function configPayload(fields: ConfigFields): GeoConfig {
  return {
    brandName: fields.brandName.trim(),
    keywords: splitLines(fields.keywords, true),
    questions: splitLines(fields.questions, false),
    competitors: splitLines(fields.competitors, true),
    platforms: GEO_PLATFORMS.filter(([id]) => fields.platforms.includes(id)).map(([id]) => id),
  };
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function Spinner({ text }: { text: string }) {
  return (
    <span className='inline-flex min-w-0 items-center gap-2'>
      <LoaderCircle className='h-4 w-4 shrink-0 animate-spin' aria-hidden='true' />
      {text}
    </span>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <p className='rounded-2xl border border-border bg-muted/40 px-4 py-6 text-center text-sm leading-6 text-muted-foreground'>
      {text}
    </p>
  );
}

function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className='text-muted-foreground'>
        <div className='py-3 leading-6'>{text}</div>
      </td>
    </tr>
  );
}

function TableHead({ columns }: { columns: string[] }) {
  return (
    <thead>
      <tr>
        {columns.map((column) => <th key={column} scope='col'>{column}</th>)}
      </tr>
    </thead>
  );
}

function TextChip({ text }: { text: string }) {
  return (
    <span className='inline-flex min-w-0 max-w-full [&>*]:max-w-full'>
      <Badge variant='secondary'>
        <span className='min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]'>{text}</span>
      </Badge>
    </span>
  );
}

function Bar({ percent, color = BLUE }: { percent: number; color?: string }) {
  return (
    <div aria-hidden='true' className='h-2 w-full min-w-0 overflow-hidden rounded-full bg-muted'>
      <div
        className='h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none'
        style={{ width: `${clampPercent(percent).toFixed(1)}%`, backgroundColor: color }}
      />
    </div>
  );
}

const TREND_SERIES = [
  { key: 'mentions', label: '品牌提及', short: '提及', color: BLUE },
  { key: 'citations', label: '引用次数', short: '引用', color: GREEN },
] as const;

function TrendChart({ trend }: { trend: Row[] }) {
  const points = trend.filter((point) =>
    numOrNull(point.mentions) !== null || numOrNull(point.citations) !== null,
  );
  const hasTrend = points.length >= 2;
  const chartRef = useRef<SVGSVGElement>(null);
  const [W, setWidth] = useState(720);

  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!hasTrend || !chart) return;

    // 按容器的实际 CSS 像素绘制，避免固定 viewBox 在窄屏上缩小坐标文字。
    const measure = () => {
      const width = chart.clientWidth;
      if (width > 0) setWidth(width);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(chart);
    return () => observer.disconnect();
  }, [hasTrend]);

  if (!hasTrend) {
    return <Empty text='趋势数据不足，同步后将在这里显示提及与引用走势。' />;
  }

  const max = points.reduce((largest, point) => Math.max(
    largest, numOrNull(point.mentions) ?? 0, numOrNull(point.citations) ?? 0,
  ), 1) * 1.15;
  const H = Math.max(180, Math.min(240, Math.round(W / 3)));
  const L = Math.max(44, String(Math.round(max)).length * 8 + 12);
  const R = 16;
  const T = 16;
  const B = 34;
  const x = (index: number) => L + (W - L - R) * (index / (points.length - 1));
  const y = (value: unknown) => T + (H - T - B) * (1 - (numOrNull(value) ?? 0) / max);
  const line = (key: 'mentions' | 'citations') => points.map((point, index) =>
    `${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`,
  ).join(' ');
  const mentions = line('mentions');
  const citations = line('citations');
  const area = `${L},${H - B} ${mentions} ${x(points.length - 1).toFixed(1)},${H - B}`;
  const labelIndices = [0, points.length - 1];
  const tickFractions = Math.round(max) < 2 ? [0, 1] : [0, 0.5, 1];

  return (
    <div className='min-w-0 space-y-3'>
      <svg
        ref={chartRef}
        className='block w-full max-w-full'
        width='100%'
        height={H}
        role='img'
        aria-label='品牌提及与引用趋势折线图'
      >
        {tickFractions.map((fraction) => {
          const gy = T + (H - T - B) * (1 - fraction);
          return (
            <g key={fraction}>
              <line
                x1={L} y1={gy} x2={W - R} y2={gy}
                stroke='currentColor' strokeWidth={1} className='text-border'
              />
              <text
                x={L - 8} y={gy + 4} textAnchor='end' fontSize={12}
                fill='currentColor' className='text-muted-foreground'
              >
                {Math.round(max * fraction)}
              </text>
            </g>
          );
        })}
        <polygon points={area} fill={BLUE} fillOpacity={0.09} />
        {TREND_SERIES.map((series) => (
          <polyline
            key={series.key}
            points={series.key === 'mentions' ? mentions : citations}
            fill='none'
            stroke={series.color}
            strokeWidth={2.5}
            strokeLinejoin='round'
            strokeLinecap='round'
          />
        ))}
        {TREND_SERIES.map((series) => (
          <g key={series.key} fill={series.color}>
            {points.map((point, index) => (
              <circle
                key={index}
                cx={x(index).toFixed(1)}
                cy={y(point[series.key]).toFixed(1)}
                r={3}
                stroke='white'
                strokeWidth={0.8}
              >
                <title>{`${valueText(point.date)} ${series.short} ${fmt(point[series.key])}`}</title>
              </circle>
            ))}
          </g>
        ))}
        {labelIndices.map((index) => {
          const date = valueText(points[index]?.date);
          return (
            <text
              key={index}
              x={x(index).toFixed(1)}
              y={H - 10}
              textAnchor={index === 0 ? 'start' : 'end'}
              fontSize={12}
              fill='currentColor'
              className='text-muted-foreground'
            >
              {date.match(/^\d{4}-(\d{2}-\d{2})/)?.[1] || date}
            </text>
          );
        })}
      </svg>
      <div className='flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground'>
        {TREND_SERIES.map((series) => (
          <span key={series.key} className='inline-flex items-center gap-2'>
            <span aria-hidden='true' className='h-2.5 w-2.5 rounded-full' style={{ backgroundColor: series.color }} />
            {series.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function SentimentChart({ sentiment }: { sentiment: Row }) {
  const positive = numOrNull(sentiment.positive) ?? 0;
  const neutral = numOrNull(sentiment.neutral) ?? 0;
  const negative = numOrNull(sentiment.negative) ?? 0;
  const total = positive + neutral + negative;
  const score = numOrNull(sentiment.score);

  if (!total && score === null) {
    return <Empty text='暂无情感数据，同步后显示正 / 中 / 负分布。' />;
  }

  const fraction = (value: number) => total ? value / total : 0;
  const circumference = 2 * Math.PI * 52;
  const segments = [
    { label: '正面', value: positive, start: 0, color: GREEN },
    { label: '中性', value: neutral, start: positive, color: '#94a3b8' },
    { label: '负面', value: negative, start: positive + neutral, color: '#ef4444' },
  ];
  const keywords = lines(sentiment.keywords);

  return (
    <div className='flex min-w-0 flex-wrap items-center justify-center gap-5'>
      <svg
        className='h-auto w-36 max-w-full shrink-0'
        viewBox='0 0 140 140'
        role='img'
        aria-label='情感分布环形图'
      >
        <g fill='none' strokeWidth={12} transform='rotate(-90 70 70)'>
          <circle cx={70} cy={70} r={52} stroke='currentColor' className='text-muted' />
          {segments.map((segment) => {
            const length = fraction(segment.value) * circumference;
            const offset = fraction(segment.start) * circumference;
            return (
              <circle
                key={segment.label}
                cx={70} cy={70} r={52}
                stroke={segment.color}
                strokeDasharray={`${Math.max(0, length - 2).toFixed(1)} ${Math.max(0, circumference - length + 2).toFixed(1)}`}
                strokeDashoffset={(-offset).toFixed(1)}
              />
            );
          })}
        </g>
        <text
          x={70} y={68} textAnchor='middle' fontSize={26} fontWeight={600}
          fill='currentColor' className='text-foreground'
        >
          {scoreText(score)}
        </text>
        <text x={70} y={88} textAnchor='middle' fontSize={12} fill='currentColor' className='text-muted-foreground'>
          情感分
        </text>
      </svg>
      <div className='min-w-0 flex-1 basis-44 space-y-4'>
        {segments.map((segment) => (
          <div key={segment.label} className='grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 text-sm'>
            <span>{segment.label}</span>
            <Bar percent={fraction(segment.value) * 100} color={segment.color} />
            <strong className='font-medium tabular-nums'>
              {total ? pct(fraction(segment.value)) : '—'}
            </strong>
          </div>
        ))}
        {keywords.length > 0 && (
          <div className='flex min-w-0 flex-wrap gap-2 pt-1'>
            {keywords.map((keyword, index) => <TextChip key={`${keyword}-${index}`} text={keyword} />)}
          </div>
        )}
      </div>
    </div>
  );
}

function Monitoring({ geo }: { geo: GeoData }) {
  const hasCompetitors = geo.competitors.length > 0;
  const maxShare = geo.competitors.reduce((max, item) => Math.max(max, pctVal(item.share)), 1);
  const maxCite = geo.citationSources.reduce((max, item) => Math.max(max, numOrNull(item.count) ?? 0), 1);
  const metrics = [
    {
      label: '品牌提及',
      value: fmt(geo.brandMentions),
      hint: geo.queries !== null ? `监测问题 ${fmt(geo.queries)} 个` : 'AI 回答中出现次数',
    },
    { label: '引用次数', value: fmt(geo.citations), hint: '官网 / 内容被引为来源' },
    { label: '可见度', value: pct(geo.visibility), hint: '提及覆盖与排名综合' },
    { label: '情感分', value: scoreText(geo.sentiment.score), hint: '越高代表口碑越正面' },
  ];

  return (
    <>
      <section aria-label='GEO 核心指标' className='grid min-w-0 grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4'>
        {metrics.map((metric) => (
          <article key={metric.label} className={`${CARD} flex flex-col gap-1 max-sm:p-4 sm:gap-2`}>
            <span className={MUTED}>{metric.label}</span>
            <strong className='break-words text-2xl font-semibold tracking-tight tabular-nums text-foreground sm:text-3xl'>
              {metric.value}
            </strong>
            <span className='text-xs leading-5 text-muted-foreground'>{metric.hint}</span>
          </article>
        ))}
      </section>

      <section className={`${CARD} space-y-5`}>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h3 className={HEADING}>提及与引用趋势</h3>
          <span className={MUTED}>按日</span>
        </div>
        <TrendChart trend={geo.trend} />
      </section>

      <div className={COLUMNS}>
        <section className={hasCompetitors ? CARD : `${CARD} col-span-full`}>
          <h3 className={HEADING}>各平台表现</h3>
          <div className={TABLE_WRAP}>
            <table className={TABLE} aria-label='各平台表现'>
              <TableHead columns={['平台', '提及', '引用', '平均排名', '可见度']} />
              <tbody>
                {geo.platforms.length ? geo.platforms.map((platform, index) => {
                  const rank = numOrNull(platform.avgRank);
                  return (
                    <tr key={index}>
                      <td><strong className='font-medium'>{platformName(platform)}</strong></td>
                      <td className='whitespace-nowrap'>{fmt(platform.mentions)}</td>
                      <td className='whitespace-nowrap'>{fmt(platform.citations)}</td>
                      <td className='whitespace-nowrap'>{rank === null ? '—' : rank.toFixed(1)}</td>
                      <td className='whitespace-nowrap'>{pct(platform.visibility)}</td>
                    </tr>
                  );
                }) : <EmptyRow cols={5} text='暂无平台数据，同步后显示。' />}
              </tbody>
            </table>
          </div>
          {!hasCompetitors && (
            <p className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 ${MUTED}`}>
              <span>暂无竞品数据，配置后同步可见。</span>
              <a
                href='#geo-competitors'
                className='inline-flex min-h-8 shrink-0 items-center whitespace-nowrap rounded-md font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2'
              >
                去配置竞品
              </a>
            </p>
          )}
        </section>

        {hasCompetitors && (
          <section className={`${CARD} space-y-5`}>
            <h3 className={HEADING}>竞品提及份额</h3>
            <div className='min-w-0 space-y-5'>
              {geo.competitors.map((competitor, index) => (
                <div key={index} className='min-w-0 space-y-2.5'>
                  <div className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1'>
                    <span className='min-w-0 flex-1 break-words font-medium' title={valueText(competitor.name)}>
                      {valueText(competitor.name) || '未命名'}
                    </span>
                    <strong className='font-semibold tabular-nums'>{pct(competitor.share)}</strong>
                    <span className='text-xs tabular-nums text-muted-foreground'>{fmt(competitor.mentions)} 次</span>
                  </div>
                  <Bar percent={pctVal(competitor.share) / maxShare * 100} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <div className={COLUMNS}>
        <section className={`${CARD} space-y-5`}>
          <h3 className={HEADING}>引用来源</h3>
          {geo.citationSources.length ? (
            <ul className='min-w-0 space-y-5'>
              {geo.citationSources.map((source, index) => {
                const url = safeSiteUrl(source.url);
                const own = Boolean(source.isOwn);
                return (
                  <li key={index} className='min-w-0 space-y-2.5'>
                    <div className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5'>
                      {url ? (
                        <a
                          href={url}
                          target='_blank'
                          rel='noopener noreferrer'
                          className='min-w-0 break-words font-medium text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]'
                        >
                          {valueText(source.name) || url}
                          <ExternalLink className='ml-1 inline-block h-3.5 w-3.5 align-middle' aria-hidden='true' />
                        </a>
                      ) : (
                        <span className='min-w-0 break-words font-medium'>{valueText(source.name) || '未知来源'}</span>
                      )}
                      {own && <Badge variant='success'>本站</Badge>}
                      <span className='ml-auto text-xs leading-5 tabular-nums text-muted-foreground'>
                        引用 {fmt(source.count)} 次
                      </span>
                    </div>
                    <Bar percent={(numOrNull(source.count) ?? 0) / maxCite * 100} color={own ? GREEN : BLUE} />
                  </li>
                );
              })}
            </ul>
          ) : <Empty text='暂无引用来源，同步后显示 AI 回答引用的站点。' />}
        </section>

        <section className={`${CARD} space-y-5`}>
          <h3 className={HEADING}>情感分析</h3>
          <SentimentChart sentiment={geo.sentiment} />
        </section>
      </div>

      <section className={CARD}>
        <h3 className={HEADING}>监测问题表现</h3>
        <div className={TABLE_WRAP}>
          <table
            className={`${TABLE} max-sm:block max-sm:[&_thead]:sr-only max-sm:[&_tbody_td]:border-b-0 max-sm:[&_tbody_td]:p-0`}
            aria-label='监测问题表现'
          >
            <TableHead columns={['监测问题', '提及次数', '是否被引用']} />
            <tbody className='max-sm:block max-sm:divide-y max-sm:divide-border'>
              {geo.questions.length ? geo.questions.map((question, index) => {
                const count = numOrNull(question.cited) ?? 0;
                const cited = question.cited === true || count > 0;
                return (
                  <tr
                    key={index}
                    className='max-sm:grid max-sm:min-w-0 max-sm:grid-cols-2 max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1.5 max-sm:py-3 max-sm:first:pt-0 max-sm:last:pb-0'
                  >
                    <td className='whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-sm:col-span-full max-sm:min-w-0 max-sm:font-medium'>
                      {cellText(question.question || question.text)}
                    </td>
                    <td className='max-sm:min-w-0 max-sm:text-xs max-sm:leading-5 sm:whitespace-nowrap'>
                      <span aria-hidden='true' className='mr-1.5 text-muted-foreground sm:hidden'>提及次数</span>
                      {fmt(question.mentions)}
                    </td>
                    <td className='max-sm:min-w-0 max-sm:text-right max-sm:text-xs max-sm:leading-5 max-sm:[&>*]:max-w-full max-sm:[&>*]:whitespace-normal sm:whitespace-nowrap'>
                      {cited ? (
                        <Badge variant='success'>已引用{count > 0 ? ` ${fmt(question.cited)} 次` : ''}</Badge>
                      ) : <span className='text-muted-foreground'>未引用</span>}
                    </td>
                  </tr>
                );
              }) : <EmptyRow cols={3} text='暂无监测问题，在下方配置后同步可见。' />}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function LedgerNote({ entry }: { entry: Row }) {
  const note = valueText(entry.note).trim();
  const type = valueText(entry.type).trim();
  const hasChineseNote = HAN_TEXT.test(note);
  const eventPattern = /\b[a-z][a-z0-9]*(?:[._:-][a-z0-9]+)+\b/gi;
  const codes: string[] = hasChineseNote
    ? note.match(eventPattern) ?? []
    : /[a-z]/i.test(note) ? [note] : [];

  if (type && !TYPE_LABELS.has(type.toLowerCase()) && !HAN_TEXT.test(type) && !codes.includes(type)) {
    codes.push(type);
  }

  if (!codes.length) {
    return <span className='whitespace-pre-wrap'>{cellText(entry.note)}</span>;
  }

  // 保留已有中文说明，原始事件码仅在展开详情时显示。
  const localizedNote = hasChineseNote
    ? note.replace(eventPattern, '').replace(/\(\s*\)|（\s*）/g, '').replace(/^[\s·：:]+|[\s·：:]+$/g, '')
    : '';
  const monthlyLimit = codes.some((code) =>
    /month.*(?:quota|limit|cap|allowance)|(?:quota|limit|cap|allowance).*month/i.test(code),
  );
  const description = localizedNote || (monthlyLimit
    ? '月度积分限额'
    : TYPE_LABELS.get(note.toLowerCase()) || typeLabel(type));

  return (
    <details className='group min-w-0 max-w-full'>
      <summary className='flex min-w-0 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 [&::-webkit-details-marker]:hidden'>
        <span className='min-w-0 whitespace-pre-wrap break-words'>{description}</span>
        <span className='inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs font-medium text-primary'>
          详情
          <ChevronDown
            className='h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180'
            aria-hidden='true'
          />
        </span>
      </summary>
      {codes.map((code, index) => (
        <code
          key={`${code}-${index}`}
          tabIndex={0}
          title={code}
          className='mt-1 block w-0 min-w-full overflow-x-auto whitespace-nowrap break-normal rounded-md bg-muted/40 px-2 py-1 font-mono text-xs leading-5 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30'
        >
          {code}
        </code>
      ))}
    </details>
  );
}

function Ledger({ geo }: { geo: GeoData }) {
  const { ledger } = geo;
  const balance = ledger.balance ?? (ledger.quota !== null ? ledger.quota - (ledger.used ?? 0) : null);
  const quotaPct = ledger.quota ? clampPercent((ledger.used ?? 0) / ledger.quota * 100) : 0;

  return (
    <section className={CARD}>
      <h3 className={HEADING}>积分账本</h3>
      <div className='mt-5 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2'>
        <div className='min-w-0 space-y-1 rounded-2xl border border-border bg-muted/40 p-4'>
          <span className={MUTED}>剩余额度</span>
          <strong className='block break-words text-2xl font-semibold tracking-tight tabular-nums'>
            {fmt(balance)}
          </strong>
        </div>
        <div className='min-w-0 space-y-1 rounded-2xl border border-border bg-muted/40 p-4'>
          <span className={MUTED}>已用 / 总额度</span>
          <strong className='block break-words text-xl font-semibold tracking-tight tabular-nums'>
            {fmt(ledger.used)} / {fmt(ledger.quota)}
          </strong>
        </div>
      </div>
      <div
        className='mt-5'
        role='progressbar'
        aria-label='积分使用进度'
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(quotaPct)}
      >
        <Bar percent={quotaPct} />
      </div>
      <p className={`mt-3 ${MUTED}`}>
        同步、生成草稿与报告会消耗积分{geo.demo ? '（演示模式下为演示账目）' : ''}。
      </p>
      <div className={TABLE_WRAP}>
        <table
          className={`${TABLE} max-sm:block max-sm:[&_thead]:sr-only max-sm:[&_tbody_td]:border-b-0 max-sm:[&_tbody_td]:p-0`}
          aria-label='积分流水'
        >
          <TableHead columns={['时间', '类型', '积分', '说明']} />
          <tbody className='max-sm:block max-sm:divide-y max-sm:divide-border'>
            {ledger.entries.length ? ledger.entries.map((entry, index) => {
              const points = numOrNull(entry.points);
              return (
                <tr
                  key={index}
                  className='max-sm:grid max-sm:min-w-0 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1.5 max-sm:py-4 max-sm:last:pb-0'
                >
                  <td className='whitespace-nowrap text-xs leading-6 text-muted-foreground max-sm:col-start-1 max-sm:row-start-1'>
                    {dateText(entry.at || entry.createdAt)}
                  </td>
                  <td className='min-w-0 max-sm:col-span-full max-sm:row-start-2'>
                    <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
                      <span className='min-w-0 max-w-full max-sm:text-xs max-sm:font-medium max-sm:leading-5 max-sm:[overflow-wrap:anywhere] sm:whitespace-nowrap'>
                        {typeLabel(entry.type)}
                      </span>
                      {Boolean(entry.demo) && <Badge variant='warning'>演示</Badge>}
                    </div>
                  </td>
                  <td className={`whitespace-nowrap font-medium max-sm:col-start-2 max-sm:row-start-1 max-sm:text-right ${points === null ? 'text-muted-foreground' : points < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    {points === null ? '—' : `${points > 0 ? '+' : ''}${fmt(points)}`}
                  </td>
                  <td className='w-full min-w-0 break-words text-muted-foreground max-sm:col-span-full max-sm:row-start-3 max-sm:text-xs max-sm:leading-5 sm:min-w-[6em] sm:max-w-0'>
                    <LedgerNote entry={entry} />
                  </td>
                </tr>
              );
            }) : <EmptyRow cols={4} text='暂无积分流水。' />}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LoadingCard() {
  return (
    <section className={`${CARD} space-y-5`} aria-busy='true'>
      <div className='flex min-w-0 flex-wrap items-start justify-between gap-3'>
        <div className='min-w-0 space-y-2'>
          <h2 className={TITLE}>GEO 监测与报告</h2>
          <p className={MUTED}>监测品牌在 AI 搜索回答中的提及与引用（数据源：独角兽GEO）。</p>
        </div>
        <Badge variant='secondary'>读取中</Badge>
      </div>
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-3' aria-hidden='true'>
        {[0, 1, 2].map((index) => (
          <div key={index} className='h-24 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none' />
        ))}
      </div>
      <div role='status' className={MUTED}><Spinner text='正在读取 GEO 数据…' /></div>
    </section>
  );
}

async function readGeo(base: string): Promise<GeoData> {
  return normalize(await api<unknown>(base));
}

type Action = 'sync' | 'config' | 'articles' | 'report';
type Task = Action | { copyIndex: number };

type Completion = {
  message: string;
  saved: { fields: ConfigFields; payload: GeoConfig } | null;
};

type Notice = {
  id: string;
  text: string;
  error?: boolean;
  refresh?: Completion | null;
};

function taskId(task: Task): string {
  return typeof task === 'string' ? task : `copy-${task.copyIndex}`;
}

async function requestChange(
  base: string,
  current: GeoData,
  action: Action,
  input: { fields: ConfigFields; topic: string; month: string },
): Promise<{ next: GeoData | null; completion: Completion }> {
  let raw: unknown;
  let saved: Completion['saved'] = null;

  switch (action) {
    case 'sync':
      raw = await post<unknown>(`${base}/sync`, {});
      break;
    case 'config': {
      const payload = configPayload(input.fields);
      raw = await api<unknown>(`${base}/config`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      saved = { fields: input.fields, payload };
      break;
    }
    case 'articles':
      raw = await post<unknown>(`${base}/articles`, { topic: input.topic });
      break;
    case 'report':
      raw = await post<unknown>(`${base}/report`, { month: input.month });
      break;
  }

  const result = asRecord(raw);
  const fresh = action === 'articles'
    ? rows(result.articles || result.drafts || (result.article ? [result.article] : []))
    : action === 'report'
      ? rows(result.reports || (result.report ? [result.report] : []))
      : [];

  const messages: Record<Action, string> = {
    sync: result.demo || current.demo ? '已同步演示数据' : '同步完成',
    config: 'GEO 配置已保存',
    articles: fresh.length ? `已生成 ${fresh.length} 篇平台草稿（只出草稿，不代发）` : '草稿已生成',
    report: '月度报告已生成',
  };

  let next: GeoData | null = null;
  if (isRecord(result.overview)) {
    next = normalize(result.overview);
  } else if (result.data || result.config || result.status) {
    next = normalize(result);
  } else if (action === 'articles' && fresh.length) {
    next = { ...current, articles: [...fresh, ...current.articles] };
  } else if (action === 'report' && fresh.length) {
    next = { ...current, reports: [...fresh, ...current.reports] };
  }

  return { next, completion: { message: messages[action], saved } };
}

async function copyArticleText(text: string, active: () => boolean): Promise<void> {
  try {
    if (typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // 剪贴板权限不可用时，继续尝试浏览器兼容复制方式。
  }

  if (!active()) return;
  const previous = document.activeElement;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.tabIndex = -1;
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    if (!document.execCommand('copy')) throw new Error('复制失败');
  } finally {
    textarea.remove();
    if (previous instanceof HTMLElement && previous.isConnected && active()) {
      previous.focus({ preventScroll: true });
    }
  }
}

function GeoPanel({ projectId }: { projectId: string }) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/geo`;
  const versionRef = useRef(0);
  const projectRef = useRef<string | null>(null);
  const pendingRef = useRef(false);
  const topicFormRef = useRef<HTMLFormElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [geo, setGeo] = useState<GeoData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<{ id: string; refreshing: boolean } | null>(null);
  const [topic, setTopic] = useState('');
  const [month, setMonth] = useState('');
  const [fields, setFields] = useState<ConfigFields>({
    brandName: '', keywords: '', questions: '', competitors: '', platforms: [],
  });

  const active = useCallback((version: number) => (
    versionRef.current === version && projectRef.current === projectId
  ), [projectId]);

  useEffect(() => {
    const version = ++versionRef.current;
    projectRef.current = projectId;

    async function initialLoad() {
      try {
        const next = await readGeo(base);
        if (!active(version)) return;
        setFields(fieldsFromConfig(next.config));
        setMonth(currentMonth());
        setGeo(next);
      } catch (error: unknown) {
        if (active(version)) setLoadError(errMsg(error));
      }
    }

    void initialLoad();
    return () => {
      ++versionRef.current;
      projectRef.current = null;
    };
  }, [active, attempt, base, projectId]);

  const monitoring = useMemo(() => geo ? <Monitoring geo={geo} /> : null, [geo]);

  async function run(task: Task, refresh: Completion | null = null) {
    if (!geo || pendingRef.current) return;
    const version = versionRef.current;
    const stillActive = () => active(version);
    if (!stillActive()) return;
    const id = taskId(task);
    const trimmedTopic = topic.trim();

    if (!refresh && task === 'articles' && !trimmedTopic) {
      setNotice({ id, error: true, text: '请先输入文章选题' });
      topicFormRef.current?.querySelector('input')?.focus();
      return;
    }
    if (!refresh && task === 'report' && !/^\d{4}-\d{2}$/.test(month)) {
      setNotice({ id, error: true, text: '请选择报告月份' });
      return;
    }

    pendingRef.current = true;
    setBusy({ id, refreshing: refresh !== null });
    setNotice(null);
    let followUp = refresh;

    try {
      if (typeof task !== 'string') {
        const article = geo.articles[task.copyIndex];
        if (!article) throw new Error('复制失败');
        const text = [valueText(article.title), valueText(article.body || article.content)]
          .filter(Boolean).join('\n\n');
        await copyArticleText(text, stillActive);
        if (stillActive()) setNotice({ id, text: '草稿已复制，请到对应平台粘贴发布' });
        return;
      }

      const result = refresh
        ? { next: null, completion: refresh }
        : await requestChange(base, geo, task, { fields, topic: trimmedTopic, month });
      if (!stillActive()) return;

      let next = result.next;
      if (next === null) {
        // 写操作已成功；后续读取失败时仅重试 GET，避免重复生成或扣减积分。
        followUp = result.completion;
        setBusy({ id, refreshing: true });
        next = await readGeo(base);
        if (!stillActive()) return;
      }

      setGeo(next);
      const { saved, message } = result.completion;
      if (saved) {
        const updated = fieldsFromConfig(next.hasConfig ? next.config : saved.payload);
        // 保存期间发生的继续编辑优先于返回的配置初值。
        setFields((current) => current === saved.fields ? updated : current);
      }
      setNotice({ id, text: message });
    } catch (error: unknown) {
      if (stillActive()) {
        setNotice({
          id,
          error: true,
          text: typeof task === 'string' ? errMsg(error) : '复制失败，请手动选中文本复制',
          refresh: followUp,
        });
      }
    } finally {
      if (stillActive()) {
        pendingRef.current = false;
        setBusy(null);
      }
    }
  }

  function feedback(task: Task) {
    if (!notice || notice.id !== taskId(task)) return null;
    if (!notice.error) {
      return (
        <p role='status' className='min-w-0 whitespace-pre-wrap break-words rounded-2xl bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-800'>
          {notice.text}
        </p>
      );
    }
    return (
      <div role='alert' className='flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm leading-6 text-red-700'>
        <p className='min-w-0 flex-1 basis-40 whitespace-pre-wrap break-words [overflow-wrap:anywhere]'>
          {notice.refresh ? `${notice.refresh.message}。刷新数据失败：` : ''}{notice.text}
        </p>
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={busy !== null}
          onClick={() => void run(task, notice.refresh)}
        >
          {notice.refresh ? '重新加载' : '重试'}
        </Button>
      </div>
    );
  }

  function buttonContent(task: Task, label: string, pendingLabel: string) {
    if (busy?.id === taskId(task)) {
      return <Spinner text={busy.refreshing ? '读取中…' : pendingLabel} />;
    }
    return (
      <>
        {task === 'sync' && <RefreshCw className='h-4 w-4 shrink-0' aria-hidden='true' />}
        {typeof task !== 'string' && <Copy className='h-4 w-4 shrink-0' aria-hidden='true' />}
        {label}
      </>
    );
  }

  function editFields(patch: Partial<ConfigFields>) {
    setFields((current) => ({ ...current, ...patch }));
  }

  function togglePlatform(id: string, checked: boolean) {
    setFields((current) => ({
      ...current,
      platforms: checked
        ? Array.from(new Set([...current.platforms, id]))
        : current.platforms.filter((item) => item !== id),
    }));
  }

  if (loadError !== null) {
    return (
      <section className={`${CARD} space-y-6`}>
        <h2 className={TITLE}>GEO 监测与报告</h2>
        <div className='space-y-3 rounded-2xl border border-border bg-muted/40 p-6 text-center'>
          <h3 className={HEADING}>GEO 数据加载失败</h3>
          <p role='alert' className='whitespace-pre-wrap break-words text-sm leading-6 text-red-600 [overflow-wrap:anywhere]'>
            {loadError}
          </p>
          <p className={MUTED}>请检查网络后重试；若持续失败，可能是服务尚未配置。</p>
          <Button
            type='button'
            onClick={() => {
              setLoadError(null);
              setAttempt((current) => current + 1);
            }}
          >
            <RefreshCw className='h-4 w-4' aria-hidden='true' />
            重新加载
          </Button>
        </div>
      </section>
    );
  }

  if (!geo) return <LoadingCard />;

  return (
    <div className='min-w-0 space-y-6 break-words text-sm leading-6 text-foreground [overflow-wrap:anywhere]'>
      <section className={`${CARD} space-y-5`}>
        <div className='flex min-w-0 flex-wrap items-start justify-between gap-4'>
          <div className='min-w-0 flex-1 basis-72 space-y-2'>
            <h2 className={TITLE}>GEO 监测与报告</h2>
            <p className={MUTED}>
              监测品牌在 AI 搜索回答中的提及与引用 · 数据源：{geo.provider}
              {geo.source ? `（${geo.source}）` : ''}
              {geo.syncedAt ? ` · 最近同步 ${dateText(geo.syncedAt)}` : ''}
            </p>
          </div>
          <div className='flex flex-wrap items-center gap-3'>
            <Badge variant={geo.status === 'connected' && !geo.partial ? 'success' : 'warning'}>
              {geo.demo
                ? '演示模式'
                : geo.status === 'scope_mismatch'
                  ? '工作区映射已变更'
                  : geo.status === 'awaiting_sync'
                    ? '待首次同步'
                    : geo.partial
                      ? '部分数据未更新'
                      : '已接通'}
            </Badge>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='gap-2'
              disabled={busy !== null}
              onClick={() => void run('sync')}
            >
              {buttonContent('sync', '立即同步', '同步中…')}
            </Button>
          </div>
        </div>
        {!geo.demo && geo.bannerText && (
          <div role='note' className='flex min-w-0 items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900'>
            <AlertTriangle className='mt-0.5 h-5 w-5 shrink-0 text-amber-600' aria-hidden='true' />
            <p className='min-w-0'>{geo.bannerText}{geo.awaiting ? ` ${geo.awaiting}。` : ''}</p>
          </div>
        )}
        {geo.demo && (
          <div role='note' className='flex min-w-0 items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900'>
            <AlertTriangle className='mt-0.5 h-5 w-5 shrink-0 text-amber-600' aria-hidden='true' />
            <div className='min-w-0 space-y-1'>
              <p><strong className='font-semibold'>演示数据</strong> · 未接通独角兽GEO，配置 API key 后自动切换真实数据。下方数字仅用于预览界面效果，请勿用于经营决策。</p>
              <p className='font-medium'>演示数据/接口预留，开通前不收费、不承诺排名。</p>
            </div>
          </div>
        )}
        {feedback('sync')}
      </section>

      {monitoring}

      <section className={`${CARD} space-y-5`}>
        <div className='space-y-1'>
          <h3 className={HEADING}>监测配置</h3>
          <p className={MUTED}>每行填写一项。保存后下一次同步按新配置监测。</p>
        </div>
        <form
          id='geo-config-form'
          className='grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2'
          onSubmit={(event) => {
            event.preventDefault();
            void run('config');
          }}
        >
          <label className={FIELD}>
            <span>品牌名</span>
            <Input
              id='geo-brand'
              type='text'
              className='min-w-0 w-full font-normal'
              value={fields.brandName}
              onChange={(event) => editFields({ brandName: event.currentTarget.value })}
              placeholder='例如：蓝枫家居'
              autoComplete='off'
            />
          </label>
          <label className={FIELD}>
            <span>关键词（每行一个）</span>
            <textarea
              id='geo-keywords'
              className={TEXTAREA}
              rows={3}
              value={fields.keywords}
              onChange={(event) => editFields({ keywords: event.currentTarget.value })}
              placeholder={'品牌词\n产品词'}
            />
          </label>
          <label className={`${FIELD} sm:col-span-2`}>
            <span>监测问题（每行一个）</span>
            <textarea
              id='geo-questions'
              className={TEXTAREA}
              rows={4}
              value={fields.questions}
              onChange={(event) => editFields({ questions: event.currentTarget.value })}
              placeholder='苏州哪家全屋定制比较好？'
            />
          </label>
          <label className={`${FIELD} sm:col-span-2`}>
            <span>竞品（每行一个）</span>
            <textarea
              id='geo-competitors'
              className={`${TEXTAREA} scroll-mt-56`}
              rows={3}
              value={fields.competitors}
              onChange={(event) => editFields({ competitors: event.currentTarget.value })}
              placeholder='竞品品牌名'
            />
          </label>
          <fieldset className='min-w-0 sm:col-span-2'>
            <legend className='text-sm font-medium'>监测平台</legend>
            <div className='mt-3 flex min-w-0 flex-wrap gap-2.5'>
              {GEO_PLATFORMS.map(([id, name]) => {
                const checked = fields.platforms.includes(id);
                return (
                  <label
                    key={id}
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-sm transition-colors ${checked ? 'border-primary/25 bg-primary/5 text-primary' : 'border-border bg-white text-foreground'}`}
                  >
                    <input
                      type='checkbox'
                      name='geo-platform'
                      value={id}
                      checked={checked}
                      onChange={(event) => togglePlatform(id, event.currentTarget.checked)}
                      className='h-4 w-4 shrink-0 cursor-pointer accent-primary'
                    />
                    <span>{name}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className='flex min-w-0 flex-wrap items-center gap-3 sm:col-span-2'>
            <Button type='submit' disabled={busy !== null}>
              {buttonContent('config', '保存配置', '保存中…')}
            </Button>
          </div>
        </form>
        {feedback('config')}
      </section>

      <section className={`${CARD} space-y-5`}>
        <div className='space-y-1'>
          <h3 className={HEADING}>文章草稿</h3>
          <p className={MUTED}>
            输入选题，一次生成豆包 / Kimi / DeepSeek / 文心一言 / 千问 / 元宝等平台适配的草稿。我们只出草稿不代发，请审核后自行发布到各平台。
          </p>
        </div>
        <form
          ref={topicFormRef}
          className='flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center'
          onSubmit={(event) => {
            event.preventDefault();
            void run('articles');
          }}
        >
          <Input
            id='geo-topic'
            type='text'
            value={topic}
            onChange={(event) => setTopic(event.currentTarget.value)}
            placeholder='选题，例如：全屋定制避坑指南'
            aria-label='文章选题'
            className='w-full min-w-0 sm:flex-1'
          />
          <Button type='submit' disabled={busy !== null} className='shrink-0'>
            {buttonContent('articles', '生成草稿', '生成中…')}
          </Button>
        </form>
        {feedback('articles')}
        <div id='geo-articles' className='min-w-0 space-y-3'>
          {geo.articles.length ? geo.articles.map((article, index) => {
            const copyTask = { copyIndex: index };
            const title = valueText(article.title) || '未命名草稿';
            return (
              <details
                key={`${valueText(article.id)}-${valueText(article.createdAt)}-${title}-${index}`}
                className={DETAILS}
                open={index === 0}
              >
                <summary className={SUMMARY}>
                  <TextChip text={platformName(article)} />
                  <strong className='min-w-0 flex-1 basis-40 break-words font-semibold [overflow-wrap:anywhere]'>{title}</strong>
                  <span className='text-xs leading-5 text-muted-foreground'>
                    {statusLabel(article.status)}{article.createdAt ? ` · ${dateText(article.createdAt)}` : ''}
                  </span>
                  <ChevronDown className='ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180' aria-hidden='true' />
                </summary>
                <div className={DETAIL_BODY}>
                  <p className='whitespace-pre-wrap break-words text-sm leading-7 [overflow-wrap:anywhere]'>
                    {valueText(article.body || article.content) || '（草稿内容为空）'}
                  </p>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='gap-2'
                    disabled={busy !== null}
                    onClick={() => void run(copyTask)}
                  >
                    {buttonContent(copyTask, '复制全文', '复制中…')}
                  </Button>
                  {feedback(copyTask)}
                </div>
              </details>
            );
          }) : <Empty text='还没有草稿，输入选题后点击「生成草稿」。' />}
        </div>
      </section>

      <div className={COLUMNS}>
        <section className={`${CARD} space-y-5`}>
          <h3 className={HEADING}>月度报告</h3>
          <form
            noValidate
            className='flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center'
            onSubmit={(event) => {
              event.preventDefault();
              void run('report');
            }}
          >
            <Input
              id='geo-month'
              type='month'
              value={month}
              onChange={(event) => setMonth(event.currentTarget.value)}
              aria-label='报告月份'
              className='w-full min-w-0 max-w-full sm:flex-1'
            />
            <Button type='submit' disabled={busy !== null} className='shrink-0'>
              {buttonContent('report', '生成报告', '生成中…')}
            </Button>
          </form>
          {feedback('report')}
          <div id='geo-reports' className='min-w-0 space-y-3'>
            {geo.reports.length ? geo.reports.map((report, index) => (
              <details
                key={`${valueText(report.id)}-${valueText(report.month)}-${valueText(report.generatedAt || report.createdAt)}-${index}`}
                className={DETAILS}
                open={index === 0}
              >
                <summary className={SUMMARY}>
                  <strong className='min-w-0 break-words font-semibold'>{valueText(report.month) || '月度报告'}</strong>
                  {Boolean(report.demo) && <Badge variant='warning'>演示</Badge>}
                  {Boolean(report.generatedAt || report.createdAt) && (
                    <span className='text-xs leading-5 text-muted-foreground'>{dateText(report.generatedAt || report.createdAt)}</span>
                  )}
                  <ChevronDown className='ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180' aria-hidden='true' />
                </summary>
                <div className={DETAIL_BODY}>
                  {(() => {
                    const summary = asRecord(report.summary);
                    const lines = [
                      ...asArray(report.highlights).map(valueText).filter(Boolean),
                      ...asArray(report.risks).map((r) => `风险：${valueText(r)}`).filter((r) => r.length > 3),
                      ...asArray(report.actions).map((r) => `行动：${valueText(r)}`).filter((r) => r.length > 3),
                    ];
                    const metrics = [
                      ['品牌提及', summary.brandMentions],
                      ['被引用', summary.citations],
                      ['平均可见度', summary.avgVisibility == null ? null : `${summary.avgVisibility}%`],
                      ['提及趋势', summary.trendPct == null ? null : `${summary.trendPct}%`],
                      ['口碑健康分', summary.sentimentScore],
                      ['自有信源引用占比', summary.ownCitationShare == null ? null : `${summary.ownCitationShare}%`],
                    ] as const;
                    return (
                      <>
                        {valueText(report.label) && (
                          <p className='text-xs leading-5 text-muted-foreground'>{valueText(report.label)}</p>
                        )}
                        <dl className='grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3'>
                          {metrics.map(([label, value]) => (
                            <div key={label} className='min-w-0'>
                              <dt className='text-xs text-muted-foreground'>{label}</dt>
                              <dd className='break-words font-medium'>{value == null ? '暂无数据' : valueText(value)}</dd>
                            </div>
                          ))}
                        </dl>
                        {lines.length ? (
                          <ul className='min-w-0 list-disc space-y-1 pl-5 text-sm leading-6'>
                            {lines.map((line, i) => (
                              <li key={i} className='break-words [overflow-wrap:anywhere]'>{line}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className='text-sm leading-6 text-muted-foreground'>
                            {valueText(report.content) || '（报告内容为空）'}
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
              </details>
            )) : <Empty text='还没有月度报告，选择月份后点击「生成报告」。' />}
          </div>
        </section>

        <Ledger geo={geo} />
      </div>
    </div>
  );
}

export function GeoTab({ project }: { project: Project }) {
  return <GeoPanel key={project.id} projectId={project.id} />;
}
