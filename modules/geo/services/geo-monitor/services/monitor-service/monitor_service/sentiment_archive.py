"""Durable provider annotations. Empty upstream results never delete local history."""
from __future__ import annotations

import json
import time
from contextlib import closing
from datetime import date

from fastapi import HTTPException

ALIASES = {"deepseek": "deepseek-web", "doubao": "doubao-app", "yuanbao": "yuanbao-app",
           "wenxin": "wenxin-web", "qianwen": "qianwen-web"}


def install_mention_index(conn):
    conn.execute('''CREATE TABLE IF NOT EXISTS mention_records(
        scope TEXT NOT NULL,tenant TEXT NOT NULL,brand TEXT NOT NULL,record_id TEXT NOT NULL,
        day TEXT NOT NULL,platform TEXT NOT NULL,topic_id TEXT NOT NULL DEFAULT '',
        local_question_id TEXT NOT NULL DEFAULT '',sentiment TEXT NOT NULL DEFAULT '',value TEXT NOT NULL,
        PRIMARY KEY(scope,tenant,brand,record_id)) WITHOUT ROWID''')
    conn.execute('''CREATE INDEX IF NOT EXISTS idx_mentions_window
        ON mention_records(scope,tenant,brand,day,platform)''')
    conn.execute('''CREATE INDEX IF NOT EXISTS idx_mentions_topic
        ON mention_records(scope,tenant,brand,local_question_id,day,platform)''')
    conn.execute('''CREATE TABLE IF NOT EXISTS mention_index_state(
        scope TEXT NOT NULL,tenant TEXT NOT NULL,brand TEXT NOT NULL,complete INTEGER NOT NULL DEFAULT 0,
        updated REAL NOT NULL,PRIMARY KEY(scope,tenant,brand)) WITHOUT ROWID''')
    conn.execute('''CREATE TRIGGER IF NOT EXISTS mention_index_delete AFTER DELETE ON unicorn_state
        WHEN OLD.key='mirror:mentions' BEGIN
          DELETE FROM mention_records WHERE scope=OLD.scope AND tenant=OLD.tenant AND brand=OLD.brand;
          DELETE FROM mention_index_state WHERE scope=OLD.scope AND tenant=OLD.tenant AND brand=OLD.brand;
        END''')


def _index_mention(row):
    from .answer_archive import normalize
    if not isinstance(row, dict):
        return None
    try:
        day = date.fromisoformat(str(row.get('snapshot_date') or '')[:10]).isoformat()
    except ValueError:
        return None
    identity = json.dumps(record_key(row), ensure_ascii=False, separators=(',', ':'))
    return (identity, day, normalize(row.get('platform') or ''), str(row.get('topic_id') or ''),
            str(row.get('local_question_id') or ''), str(row.get('sentiment') or ''),
            json.dumps(row, ensure_ascii=False))


def _write_mention_rows(conn, scope, tenant, brand, records, *, replace=False):
    if replace:
        conn.execute('DELETE FROM mention_records WHERE scope=? AND tenant=? AND brand=?',
                     (scope, tenant, brand))
    rows = [(scope, tenant, brand, *item) for record in records
            if (item := _index_mention(record)) is not None]
    if rows:
        conn.executemany('''INSERT INTO mention_records VALUES(?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(scope,tenant,brand,record_id) DO UPDATE SET
              day=excluded.day,platform=excluded.platform,topic_id=excluded.topic_id,
              local_question_id=excluded.local_question_id,sentiment=excluded.sentiment,value=excluded.value''', rows)


def ensure_mention_index(upstream, tenant, brand):
    scope = upstream.scope
    with closing(upstream.connect()) as conn, conn:
        conn.execute('BEGIN IMMEDIATE')
        state = conn.execute('SELECT complete FROM mention_index_state WHERE scope=? AND tenant=? AND brand=?',
                             (scope, tenant, brand)).fetchone()
        if state and state[0]:
            return
        saved = conn.execute("SELECT value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key='mirror:mentions'",
                             (scope, tenant, brand)).fetchone()
        try:
            records = json.loads(saved[0]) if saved else []
        except (TypeError, ValueError):
            raise HTTPException(503, '本地口碑索引无法重建，请检查归档数据') from None
        if not isinstance(records, list):
            raise HTTPException(503, '本地口碑归档格式异常，暂不能建立查询索引')
        _write_mention_rows(conn, scope, tenant, brand, records, replace=True)
        conn.execute('''INSERT INTO mention_index_state VALUES(?,?,?,1,?)
            ON CONFLICT(scope,tenant,brand) DO UPDATE SET complete=1,updated=excluded.updated''',
            (scope, tenant, brand, time.time()))


def query_mention_records(upstream, tenant, brand, start, end, *, platforms=None, topic_id='', sentiment=''):
    ensure_mention_index(upstream, tenant, brand)
    from .answer_archive import normalize
    clauses = ['scope=?', 'tenant=?', 'brand=?', 'day BETWEEN ? AND ?']
    args = [upstream.scope, tenant, brand, start, end]
    selected = sorted({normalize(p) for p in (platforms or set()) if normalize(p)})
    if selected:
        clauses.append('platform IN (' + ','.join('?' for _ in selected) + ')')
        args.extend(selected)
    if topic_id:
        state = upstream.get(tenant, '', 'rotation:v1')[0] or {}
        remote_ids = sorted({str(row.get('upstream_id')) for row in state.get('jobs', [])
                             if row.get('question_id') == topic_id and row.get('upstream_id')})
        topics = sorted({topic_id, *remote_ids})
        clauses.append('(local_question_id=? OR topic_id IN (' + ','.join('?' for _ in topics) + '))')
        args.extend([topic_id, *topics])
    if sentiment:
        clauses.append('sentiment=?')
        args.append(sentiment)
    sql = 'SELECT value FROM mention_records WHERE ' + ' AND '.join(clauses) + ' ORDER BY day DESC,record_id'
    with closing(upstream.connect()) as conn:
        rows = conn.execute(sql, args).fetchall()
    records = [json.loads(row[0]) for row in rows]
    from .sentiment_archive import localize_mentions
    return localize_mentions(upstream, tenant, brand, records)


def record_key(row):
    # Keep multiple labelled passages, channels and snapshots distinct. A provider
    # correction to the label of the same passage replaces the earlier label.
    identifier = row.get("id") or row.get("mention_id")
    if identifier:
        return ("id", str(identifier))
    return ("passage", row.get("snapshot_id") or "", row.get("topic_id") or "",
            ALIASES.get(row.get("platform"), row.get("platform")) or "",
            row.get("snapshot_date") or "", row.get("entity_name") or "",
            row.get("context_snippet") or "")


def fetch_mentions(upstream, brand, start, end, topic_id=""):
    """Fetch and validate a complete page set before publishing any new records."""
    records, seen, expected = [], set(), None
    query = {"from": start, "to": end}
    if topic_id:
        query["topic_id"] = topic_id
    for page in range(1, 201):
        response = upstream.request("GET", f"/brands/{brand}/sentiment-mentions",
                                    params={**query, "page": page, "page_size": 100})
        items = response.get("items") if isinstance(response, dict) else None
        total = response.get("total") if isinstance(response, dict) else None
        if (not isinstance(items, list) or type(total) is not int or not 0 <= total <= 20000
                or expected is not None and total != expected):
            raise HTTPException(502, "口碑分页变化或超限，已保留本地历史等待重试")
        expected = total
        for row in items:
            if (not isinstance(row, dict) or row.get("sentiment") not in ("positive", "neutral", "negative")
                    or not isinstance(row.get("snapshot_date"), str)):
                raise HTTPException(502, "口碑记录格式异常，未覆盖本地历史")
            try:
                day = date.fromisoformat(row["snapshot_date"][:10]).isoformat()
            except ValueError:
                raise HTTPException(502, "口碑记录日期异常，未覆盖本地历史")
            if not start <= day <= end:
                raise HTTPException(502, "口碑记录超出请求日期，未覆盖本地历史")
            key = record_key(row)
            if key in seen:
                raise HTTPException(502, "口碑分页重复，已保留本地历史等待重试")
            seen.add(key)
            records.append(row)
        if len(records) == total:
            # Some providers ignore topic_id; still paginate the whole response
            # and only archive the managed question during rotation.
            return [r for r in records if not topic_id or r.get("topic_id") == topic_id]
        if not items or len(records) > total:
            break
    raise HTTPException(502, "口碑分页不完整，已保留本地历史等待重试")


def merge_mentions(upstream, tenant, brand, records, *, archive_key="", archive=None, checkpoint=None, overwrite=True):
    """Serialize read/merge/write across processes, including rotation and sync.

    A date overlap is a refresh window, never permission to remove records for
    deleted upstream topics. Account scope and tenant are pinned for this commit.
    """
    upstream.reload_config()
    scope = upstream.scope
    with closing(upstream.connect()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        saved = conn.execute("SELECT value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key=?",
                             (scope, tenant, brand, "mirror:mentions")).fetchone()
        combined = {record_key(r): r for r in (json.loads(saved[0]) if saved else [])}
        for row in records:
            key = record_key(row)
            if overwrite or key not in combined:
                combined[key] = {**combined.get(key, {}), **row}
        writes = {"mirror:mentions": list(combined.values())}
        if archive_key:
            writes[archive_key] = archive
        if checkpoint is not None:
            writes["mirror:mentions-range"] = checkpoint
        for key, value in writes.items():
            conn.execute('''INSERT INTO unicorn_state VALUES (?,?,?,?,?,?)
                            ON CONFLICT(scope,tenant,brand,key) DO UPDATE SET value=excluded.value,updated=excluded.updated''',
                         (scope, tenant, brand, key, json.dumps(value, ensure_ascii=False), time.time()))
        current_index = conn.execute('SELECT complete FROM mention_index_state WHERE scope=? AND tenant=? AND brand=?',
                                     (scope, tenant, brand)).fetchone()
        if current_index and current_index[0]:
            _write_mention_rows(conn, scope, tenant, brand, records)
        else:
            _write_mention_rows(conn, scope, tenant, brand, list(combined.values()), replace=True)
            conn.execute('''INSERT INTO mention_index_state VALUES(?,?,?,1,?)
                ON CONFLICT(scope,tenant,brand) DO UPDATE SET complete=1,updated=excluded.updated''',
                (scope, tenant, brand, time.time()))


def localize_mentions(upstream, tenant, brand, records, *, state=None):
    """Join rotating upstream IDs back to the exact, stable local question."""
    if state is None:
        state = upstream.get(tenant, "", "rotation:v1")[0] or {}
    questions = {q["id"]: q["question"] for q in state.get("questions", []) if q.get("brand_id") == brand}
    jobs = {j.get("upstream_id"): j for j in state.get("jobs", []) if j.get("brand_id") == brand and j.get("upstream_id")}
    result = []
    for row in records:
        job = jobs.get(row.get("topic_id")) or {}
        local_id = row.get("local_question_id") or job.get("question_id")
        if local_id:
            row = {**row, "upstream_topic_id": row.get("upstream_topic_id") or row.get("topic_id"),
                   "topic_id": local_id,
                   "topic_keyword": questions.get(local_id) or row.get("local_question") or job.get("question") or row.get("topic_keyword", "")}
        result.append(row)
    return result
