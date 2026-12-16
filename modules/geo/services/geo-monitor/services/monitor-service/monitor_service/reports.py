"""Freeze observations without submitting jobs or changing rotation plans."""
import copy
import hashlib
import json
import math
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4
from fastapi import HTTPException

from .answer_archive import ALIASES, PLATFORMS, archive_observations, normalize, valid_rank, mention_status
from .owned_sources import QUALIFICATION_VERSION, confirmed_keys, qualify_answer

TZ = timezone(timedelta(hours=8))
META_FIELDS = ('id', 'title', 'days', 'created_at', 'report_type', 'period')
MIN_SENTIMENT_SCORE_SAMPLES = 10
ENTITY_ALIASES = {
    '苏州长光华芯': '长光华芯',
    '长光华芯科技': '长光华芯',
    'broadcom': '博通',
    '博通broadcom': '博通',
    '博通 broadcom': '博通',
}


def canonical_entity_name(value, *, is_our_brand=False, our_brand_name=''):
    if not isinstance(value, str):
        return ''
    normalized = ' '.join(value.strip().split())
    if is_our_brand and our_brand_name:
        return our_brand_name
    return ENTITY_ALIASES.get(normalized.casefold(), normalized)


def report_metadata(row):
    summary = dict(row.get('summary') or report_summary(row))
    sentiment = (row.get('bundle') or {}).get('sentiment') or {}
    total = (sentiment.get('total') or {}).get('total', 0)
    if isinstance(total, (int, float)) and not isinstance(total, bool) and 0 <= total < MIN_SENTIMENT_SCORE_SAMPLES:
        summary['health_score'] = None
        summary['health_label'] = '样本不足' if total else ''
        summary['sentiment_sample_count'] = int(total)
    return {**{key: row[key] for key in META_FIELDS if key in row}, 'summary': summary}


def report_summary(row):
    """Freeze one denominator-aware summary for list, preview, and PNG consumers."""
    def finite(value):
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)

    legacy = 'schema_version' not in row and 'replay' in row and 'observations' not in row

    bundle = row.get('bundle') or {}
    window = row.get('period') or {}
    observations = [r for r in (row.get('observations') or [])
                    if normalize(r.get('platform')) in PLATFORMS
                    and (not window or window['from'] <= r.get('date', '') <= window['to'])]
    observations_complete=row.get('observations_complete',bool(observations))
    trends = [r for r in bundle.get('trend', [])
              if normalize(r.get('platform')) in PLATFORMS
              and finite(r.get('snapshot_count')) and r['snapshot_count'] > 0
              and (not window or window['from'] <= r.get('date', '') <= window['to'])]

    def answer_key(r):
        return (r.get('date', ''), r.get('question_id', ''), normalize(r.get('platform')),
                r.get('round_id') or r.get('upstream_topic_id'), r.get('snapshot_id') or r.get('question_id', ''))

    unique_observations = {}
    for observation in observations:
        key = answer_key(observation)
        unique_observations[key] = observation
    observations = list(unique_observations.values())
    archived_by_partition = defaultdict(list)
    for observation in observations:
        archived_by_partition[(observation.get('date', ''), normalize(observation.get('platform')))].append(observation)
    trends_by_partition = defaultdict(list)
    for trend in trends:
        trends_by_partition[(trend.get('date', ''), normalize(trend.get('platform')))].append(trend)

    def observation_metrics(items):
        known, ranked = [], []
        for item in items:
            mentioned = mention_status(item)
            if mentioned is None:
                continue
            known.append(mentioned)
            positions = [e['rank_position'] for e in item['mentioned_brands'] if isinstance(e, dict)
                         and e.get('is_our_brand') is True and valid_rank(e.get('rank_position'))]
            if not mentioned or positions:
                ranked.append(min(positions) if positions else None)
        return {'snapshot_count':len(items),'classified_count':len(known),'mentioned_count':sum(known),
                'ranked_count':len(ranked),'first_sample_count':len(ranked),'top3_sample_count':len(ranked),
                'first_count':ranked.count(1),'top3_count':sum(v is not None and v<=3 for v in ranked)}

    def aggregate_metrics(items):
        result={'snapshot_count':0,'classified_count':0,'mentioned_value':0.0,
                'ranked_count':0,'first_sample_count':0,'top3_sample_count':0,
                'first_value':0.0,'top3_value':0.0}
        for trend in items:
            count=int(trend.get('snapshot_count') or 0)
            result['snapshot_count']+=count
            def denominator(key, fallback=None):
                value = trend.get(key, fallback if fallback is not None else (count if legacy else None))
                return int(value) if finite(value) and 0 <= value <= count and value % 1 == 0 else None

            mention_den = denominator('mention_sample_count')
            position_den = denominator('position_sample_count')
            first_den = denominator('first_sample_count', position_den)
            top3_den = denominator('top3_sample_count', position_den)
            for field, rate, base, value in (
                ('classified_count', 'mention_rate_pct', mention_den, 'mentioned_value'),
                ('first_sample_count', 'first_place_rate_pct', first_den, 'first_value'),
                ('top3_sample_count', 'top3_rate_pct', top3_den, 'top3_value')):
                pct = trend.get(rate)
                if base is None or base and not (finite(pct) and 0 <= pct <= 100):
                    result[field + '_unknown'] = True
                elif base:
                    result[field] += base
                    result[value] += pct * base / 100
            if position_den is None:
                result['ranked_count_unknown'] = True
            result['ranked_count'] += position_den or 0
        return result

    products=set(archived_by_partition)|set(trends_by_partition)
    partition_metrics=[]
    archive_partitions=[];aggregate_partitions=[]
    for key in sorted(products):
        archived=archived_by_partition.get(key,[])
        aggregate_rows=trends_by_partition.get(key,[])
        expected=sum(int(item.get('snapshot_count') or 0) for item in aggregate_rows)
        # Replace an aggregate partition only when saved raw snapshots cover all
        # its expected answers. Partial raw data remains available in the detail.
        if archived and (expected>0 and len(archived)>=expected or not aggregate_rows and observations_complete):
            values=observation_metrics(archived)
            archive_partitions.append(key)
            source='archive'
        elif aggregate_rows:
            values=aggregate_metrics(aggregate_rows)
            aggregate_partitions.append(key)
            source='aggregate'
        elif archived and observations_complete:
            values=observation_metrics(archived)
            archive_partitions.append(key)
            source='archive'
        else:
            continue
        partition_metrics.append((key[1].split('-',1)[0],values,source))

    by_product=defaultdict(lambda:{'snapshot_count':0,'classified_count':0,'mentioned_value':0.0,
                                   'ranked_count':0,'first_sample_count':0,'top3_sample_count':0,
                                   'first_value':0.0,'top3_value':0.0})
    for product_id,values,source in partition_metrics:
        target=by_product[product_id]
        for field in ('snapshot_count','classified_count','ranked_count','first_sample_count','top3_sample_count'):
            target[field]+=values.get(field,0)
            if values.get(field + '_unknown'): target[field + '_unknown'] = True
        if source=='archive':
            target['mentioned_value']+=values['mentioned_count']
            target['first_value']+=values['first_count']
            target['top3_value']+=values['top3_count']
        else:
            target['mentioned_value']+=values['mentioned_value']
            target['first_value']+=values['first_value']
            target['top3_value']+=values['top3_value']

    platform_metrics=[]
    for platform_id,values in sorted(by_product.items()):
        classified=values['classified_count'];ranked=values['ranked_count']
        platform_metrics.append({'platform':platform_id,'snapshot_count':values['snapshot_count'],
            'classified_count':classified,'mentioned_count':round(values['mentioned_value']),
            'ranked_count':ranked,'first_sample_count':values['first_sample_count'],
            'top3_sample_count':values['top3_sample_count'],
            'mention_rate':values['mentioned_value']*100/classified if classified else None,
            'first_rate':values['first_value']*100/values['first_sample_count'] if values['first_sample_count'] else None,
            'top3_rate':values['top3_value']*100/values['top3_sample_count'] if values['top3_sample_count'] else None})

    def unknown_metrics(metrics, values):
        if values.get('ranked_count_unknown'):
            metrics['rank_sample_count' if 'rank_sample_count' in metrics else 'ranked_count'] = None
        for field, rate in (('classified_count','mention_rate'), ('first_sample_count','first_rate'),
                            ('top3_sample_count','top3_rate')):
            if values.get(field + '_unknown'):
                metrics[field] = metrics[rate] = None
                if field == 'classified_count':
                    metrics['mentioned_count'] = metrics['pending_count'] = None
        return metrics

    for item in platform_metrics:
        item['pending_count'] = item['snapshot_count'] - item['classified_count']
        unknown_metrics(item, by_product[item['platform']])

    totals={key:sum(row.get(key,0) for row in by_product.values())
            for key in ('snapshot_count','classified_count','mentioned_value','ranked_count','first_sample_count','top3_sample_count','first_value','top3_value')}
    total=totals['snapshot_count'];classified=totals['classified_count'];ranked=totals['ranked_count']
    archived_only=bool(partition_metrics) and not aggregate_partitions
    mixed=bool(archive_partitions and aggregate_partitions)

    competitors = Counter();our_entities=set()
    if archived_only:
        for observation in observations:
            entities=observation.get('mentioned_brands')
            if mention_status(observation) is None:continue
            row_entities={}
            for entity in entities:
                if not isinstance(entity,dict):continue
                name=canonical_entity_name(entity.get('entity_name'),
                    is_our_brand=entity.get('is_our_brand') is True,
                    our_brand_name=(row.get('brand') or {}).get('name',''))
                if name:row_entities[name]=row_entities.get(name,False) or entity.get('is_our_brand') is True
            competitors.update(row_entities.keys())
            our_entities.update(name for name,is_own in row_entities.items() if is_own)
        total_mentions=sum(competitors.values())
        sov=sum(competitors[name] for name in our_entities)/total_mentions*100 if total_mentions else None
    else:
        total_mentions=(bundle.get('competitor_summary') or {}).get('total_mentions')
        own=sum(item.get('mention_count',0) for item in bundle.get('competitors',[]) if item.get('is_our_brand'))
        sov=own/total_mentions*100 if finite(total_mentions) and total_mentions>0 else None

    questions={item.get('question_id') for item in observations if item.get('question_id')}
    if not archived_only:
        questions.update(item.get('topic_id') for item in (bundle.get('overview') or {}).get('topics',[])
                         if item.get('topic_id') and item.get('snapshot_count',0)>0)
    sentiment=bundle.get('sentiment') or {};health=sentiment.get('health_score')
    sentiment_total=(sentiment.get('total') or {}).get('total',0)
    enough=finite(sentiment_total) and sentiment_total>=MIN_SENTIMENT_SCORE_SAMPLES
    qualified = [r for r in observations if r.get('qualification') == 'qualified']
    rounds = {(r.get('date'),r.get('question_id'),r.get('round_id') or r.get('upstream_topic_id')) for r in qualified}
    missing = {key: True for values in by_product.values() for key in values if key.endswith('_unknown')}
    return unknown_metrics({'snapshot_count':total,'classified_count':classified,
        'qualified_count':len(qualified),'qualified_round_count':len(rounds),
        'qualification_pending_count':sum(r.get('qualification')=='pending' for r in observations),
        'mentioned_count':round(totals['mentioned_value']),'pending_count':max(0,total-classified),
        'rank_sample_count':ranked,'first_sample_count':totals['first_sample_count'],
        'top3_sample_count':totals['top3_sample_count'],
        'mention_rate':totals['mentioned_value']*100/classified if classified else None,
        'first_rate':totals['first_value']*100/totals['first_sample_count'] if totals['first_sample_count'] else None,
        'top3_rate':totals['top3_value']*100/totals['top3_sample_count'] if totals['top3_sample_count'] else None,
        'sov':sov,'question_count':len(questions) if questions or (observations and archived_only) else None,
        'platforms':sorted(by_product),'platform_metrics':platform_metrics,
        'health_score':health if finite(health) and enough else None,
        'health_label':(sentiment.get('health_label') or '') if enough else '样本不足' if sentiment_total else '',
        'sentiment_sample_count':int(sentiment_total) if finite(sentiment_total) and sentiment_total>=0 else 0,
        'data_source':'mixed' if mixed else 'archived' if archived_only else 'aggregate'}, missing)


def period_end(value, today):
    if not value:
        return today
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value or parsed > today:
            raise ValueError()
        return parsed
    except (ValueError, TypeError):
        raise HTTPException(422, '报告日期无效，不能选择未来日期') from None


def period(start, end):
    return {'from': start.isoformat(), 'to': end.isoformat()}


def interval_periods(start, end):
    """Partition evenly; never introduce a daily or <15-day trend bucket."""
    days = (end - start).days + 1
    count = max(1, days // 15)
    return [period(start + timedelta(days=i * days // count),
                   start + timedelta(days=(i + 1) * days // count - 1)) for i in range(count)]


def last_year(day):
    try:
        return day.replace(year=day.year - 1)
    except ValueError:
        return day.replace(year=day.year - 1, day=28)


def window_bundle(upstream, tenant, brand, start, end, views=('visibility', 'sentiment', 'competitors', 'citations')):
    combined = {'errors': {}}
    for view in views:
        try:
            bundle = upstream.bundle(tenant, brand, (end-start).days+1, ','.join(sorted(PLATFORMS)), '', view, start.isoformat(), end.isoformat())
            combined.update({k: v for k, v in bundle.items() if k not in ('errors', 'synced_at', 'filter')})
            combined['errors'].update(bundle.get('errors', {}))
        except HTTPException as exc:
            combined['errors'][view] = str(exc.detail)
    for key in ('trend', 'ranks', 'citations'):
        if key in combined:
            rows = combined[key]
            combined[key] = []
            for raw in rows:
                row = copy.deepcopy(raw)
                p = ALIASES.get(row.get('platform'), row.get('platform'))
                if (key != 'citations' or row.get('platform')) and p not in PLATFORMS:
                    continue
                if row.get('date') and not start.isoformat() <= row['date'] <= end.isoformat():
                    continue
                row['platform'] = p
                combined[key].append(row)
    combined['filter'] = period(start, end)
    return combined


def complete_archive_keys(observations, trends):
    """Return date/platform partitions whose raw snapshots cover the aggregate count."""
    archived = Counter((row.get('date'), ALIASES.get(row.get('platform'), row.get('platform')))
                       for row in observations if row.get('date') and row.get('platform'))
    expected = Counter()
    for row in trends:
        count = row.get('snapshot_count')
        key = (row.get('date'), ALIASES.get(row.get('platform'), row.get('platform')))
        if row.get('date') and row.get('platform') and isinstance(count, (int, float)) and not isinstance(count, bool) and count > 0:
            expected[key] += int(count)
    complete = {key for key, count in archived.items() if count >= expected.get(key, count)}
    return complete, expected


def workspace_article_list(upstream, tenant, brand):
    """None denotes a legacy workspace. An empty list is an explicit removal."""
    with closing(upstream.connect()) as conn:
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='brand_workspaces'").fetchone():
            return None
        row = conn.execute('SELECT value FROM brand_workspaces WHERE scope=? AND tenant=? AND brand=?',
                           (upstream.scope, tenant, brand)).fetchone()
    if not row or row[0] is None:
        return None
    try:
        state = json.loads(row[0])
    except (TypeError, ValueError):
        raise HTTPException(503, '工作区文章清单读取失败，请检查本地数据') from None
    brand_state = state.get('brand') if isinstance(state, dict) else None
    if not isinstance(brand_state, dict) or 'websites' not in brand_state:
        return None
    if not isinstance(brand_state['websites'], list):
        raise HTTPException(503, '工作区文章清单格式异常，请检查本地数据')
    return brand_state


def workspace_owned_sources(upstream, tenant, brand, registered):
    """Workspace URLs are authoritative. Use the registry only for legacy data and metadata."""
    from .owned_sources import article_key

    merged = [{**source, 'confirmed': True} for source in registered if isinstance(source, dict)
              and source.get('confirmed', source.get('origin') != 'owned-domain') is True
              and article_key(source.get('url'))]
    brand_state = workspace_article_list(upstream, tenant, brand)
    if brand_state is None:
        return merged
    urls = brand_state['websites']
    titles = brand_state.get('articleTitles')
    workspace_keys={article_key(url) for url in urls if isinstance(url,str) and article_key(url)}
    merged=[source for source in merged
            if source.get('confirmed',source.get('origin')!='owned-domain')
            and article_key(source.get('url','')) in workspace_keys]
    by_key={article_key(source.get('url','')):index for index,source in enumerate(merged)
            if article_key(source.get('url',''))}
    title_by_key = {}
    if isinstance(titles, dict):
        title_by_key = {key: value.strip() for url, value in titles.items()
                        if isinstance(value, str) and value.strip()
                        for key in [article_key(url)] if key}

    for url in urls:
        key = article_key(url)
        if not key:
            continue
        title = title_by_key.get(key)
        existing_index = by_key.get(key)
        if existing_index is not None:
            if title: merged[existing_index]['title'] = title
            merged[existing_index]['confirmed'] = True
            continue
        merged.append({'id': 'workspace-' + hashlib.sha256(key.encode()).hexdigest()[:24], 'title': title or url, 'url': url, 'confirmed': True})
        by_key[key] = len(merged) - 1
    return merged


def freeze_report(upstream, tenant, brand, payload, today=None):
    today = today or datetime.now(TZ).date()
    end = period_end(payload.end_date, today)
    start = end - timedelta(days=payload.days - 1)
    combined = window_bundle(upstream, tenant, brand, start, end)
    warnings = []
    sentiment_start = start
    if payload.report_type == 'snapshot':
        # A one-day visibility snapshot otherwise makes AI reputation look empty.
        # Match the reputation dashboard's default seven-day range while keeping
        # the selected-day visibility, ranking, competitor and citation metrics.
        sentiment_start = end - timedelta(days=6)
        recent = window_bundle(upstream, tenant, brand, sentiment_start, end, views=('sentiment',))
        if 'sentiment' in recent:
            combined['sentiment'] = recent['sentiment']
            combined['errors'].pop('sentiment', None)
        else:
            sentiment_start = start
            warnings.append('近7天 AI 口碑统计暂不可用，本报告暂以所选日期的口碑数据展示。')
    sentiment_period = period(sentiment_start, end)
    try:
        upstream.replay(tenant, brand, end.isoformat())
    except HTTPException:
        warnings.append('截止日期的回答同步暂不可用，使用已归档证据。')
    state = upstream.get(tenant, '', 'rotation:v1')[0] or {}
    earliest = min(last_year(start), start - timedelta(days=payload.days)) if payload.report_type == 'trend' else start
    archived, questions = archive_observations(upstream, tenant, brand, state, earliest.isoformat(), end.isoformat())

    def select(a, b):
        return [r for r in archived if a.isoformat() <= r['date'] <= b.isoformat()]

    observations = select(start, end)
    sources = workspace_owned_sources(upstream, tenant, brand, upstream.get(tenant, brand, 'sources')[0] or [])
    keys = confirmed_keys(sources)
    rules = upstream.get(tenant, brand, 'owned-domains')[0] or []
    for answer in observations:
        qualify_answer(answer, keys, rules)
    trend_rows = [r for r in combined.get('trend', []) if start.isoformat() <= r.get('date', '') <= end.isoformat()]
    complete_keys, expected = complete_archive_keys(observations, trend_rows)
    expected_keys = {key for key, count in expected.items() if count > 0}
    observations_complete = bool(observations) and expected_keys.issubset(complete_keys)
    observed = any(r.get('snapshot_count', 0) > 0 for r in combined.get('trend', []))
    if not observations and not observed:
        raise HTTPException(422, '所选日期范围没有有效检测样本，请选择已有数据的日期后再生成')
    if combined['errors']:
        warnings.append('部分统计未能读取，相应栏目显示暂无数据，不以0替代。')
    if observations and not observations_complete:
        warnings.append('逐题回答只覆盖部分样本；汇总指标使用上游区间统计，问题明细仅展示已归档回答。')
    comparisons = {}
    if payload.report_type == 'trend':
        previous_end = start - timedelta(days=1)
        for key, a, b in [('previous', previous_end-timedelta(days=payload.days-1), previous_end),
                          ('year_over_year', last_year(start), last_year(end))]:
            comparisons[key] = {'period': period(a, b), 'observations': select(a, b)}
        methodology = '趋势型最短15天，按不短于15天的区间汇总；环比为紧邻的等长上期，同比为去年同期日期。效果变化只比较两期都有结构化提及结果的同一本地问题ID和同一平台，每个问题平台组合先计算均值，再对共同组合等权比较。无共同样本则不计算涨跌，不用不同日抽题差异代替趋势。'
    else:
        methodology = '快照型仅展示所选北京时间日期已采集的回答，反映当日截至生成时的数据，不代表全部问题或所有平台均已完成。'
    methodology += ' 未采集、失败或缺少结构化提及标记的回答不计为未提及。报告生成只读取数据，不启动监测、不改变轮询预算或题库。'
    if observations:
        if payload.report_type == 'snapshot':
            warnings.append('可见度、排名、竞品和引用按所选日期统计；AI口碑按报告截止日向前7天统计，与品牌口碑页默认范围一致。')
        else:
            warnings.append('核心指标、排名、竞品和 AI 口碑基于报告区间；口碑使用独立结构化记录，样本量可能不同。')
    else:
        warnings.append('本期只有区间统计，缺少逐题归档；同题对比及问题明细留空。')
    row = {'id': str(uuid4()), 'title': payload.title, 'days': payload.days,
           'created_at': datetime.now(timezone.utc).isoformat(), 'report_type': payload.report_type,
           'period': period(start, end), 'sentiment_period': sentiment_period,
           'intervals': interval_periods(start, end),
           'brand': next(r for r in upstream.brands(tenant) if r['id'] == brand),
           'bundle': combined, 'sources': sources, 'qualification_version': QUALIFICATION_VERSION,
           'observations': observations, 'observations_complete': observations_complete,
           'questions': questions, 'comparisons': comparisons,
           'warnings': warnings, 'methodology': methodology, 'schema_version': 3,
           'replay': {'brand_id': brand, 'date': end.isoformat(), 'status': 'archived', 'topics': []}}
    row['summary'] = report_summary(row)
    upstream.put(tenant, brand, 'report:' + row['id'], row)
    return row
