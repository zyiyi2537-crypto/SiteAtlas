"""One local view of the daily replay and immutable rotation evidence."""
import json
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timezone

from .snapshot_merge import merge_snapshot

PRODUCTS = ('deepseek', 'doubao', 'yuanbao', 'wenxin', 'qianwen')
PLATFORMS = {p + '-' + channel for p in PRODUCTS for channel in ('app', 'web')}
ALIASES = dict(zip(PRODUCTS, ('deepseek-web','doubao-app','yuanbao-app','wenxin-web','qianwen-web')))
ALIASES.update({'qwen': 'qianwen-web', 'qwen-web': 'qianwen-web', 'qwen-app': 'qianwen-app'})


def install_answer_index(conn):
    """Create a local, rebuildable date index over immutable answer evidence."""
    conn.execute('''CREATE TABLE IF NOT EXISTS answer_topics(
        scope TEXT NOT NULL, tenant TEXT NOT NULL, brand TEXT NOT NULL, day TEXT NOT NULL,
        source_key TEXT NOT NULL, source TEXT NOT NULL, remote_id TEXT NOT NULL,
        local_question_id TEXT NOT NULL DEFAULT '', updated REAL NOT NULL, value TEXT NOT NULL,
        PRIMARY KEY(scope,tenant,brand,day,source_key,remote_id)) WITHOUT ROWID''')
    conn.execute('''CREATE INDEX IF NOT EXISTS idx_answer_topics_window
        ON answer_topics(scope,tenant,brand,day,remote_id)''')
    conn.execute('''CREATE INDEX IF NOT EXISTS idx_answer_topics_question
        ON answer_topics(scope,tenant,brand,day,local_question_id,source)''')
    conn.execute('''CREATE TABLE IF NOT EXISTS answer_index_state(
        scope TEXT NOT NULL, tenant TEXT NOT NULL, brand TEXT NOT NULL,
        complete INTEGER NOT NULL DEFAULT 0, updated REAL NOT NULL,
        PRIMARY KEY(scope,tenant,brand)) WITHOUT ROWID''')
    conn.execute('''CREATE TRIGGER IF NOT EXISTS answer_index_delete AFTER DELETE ON unicorn_state
        WHEN OLD.key LIKE 'replay:%' OR OLD.key LIKE 'rotation-evidence:%' BEGIN
          DELETE FROM answer_topics WHERE scope=OLD.scope AND tenant=OLD.tenant
            AND brand=OLD.brand AND source_key=OLD.key;
        END''')


def _index_entries(key, value):
    if key.startswith('replay:'):
        day = (value.get('date') if isinstance(value, dict) else None) or key[7:]
        for topic in (value.get('topics') or []) if isinstance(value, dict) else []:
            remote = str(topic.get('topic_id') or '') if isinstance(topic, dict) else ''
            if day and remote:
                yield day, remote, '', {'source': 'replay', 'topic': topic}
    elif key.startswith('rotation-evidence:') and isinstance(value, dict):
        topic = value.get('topic') or {}
        if not isinstance(topic, dict):
            topic = {}
        day, remote = value.get('day'), value.get('upstream_id') or topic.get('topic_id') or key.split(':', 1)[1]
        if day and remote:
            yield day, str(remote), str(value.get('question_id') or ''), {'source': 'rotation', 'topic': topic, 'archive': value}


def save_answer_index(conn, scope, tenant, brand, key, value, updated):
    """Keep the derived index in the same SQLite transaction as an archive write."""
    if not key.startswith(('replay:', 'rotation-evidence:')):
        return
    conn.execute('DELETE FROM answer_topics WHERE scope=? AND tenant=? AND brand=? AND source_key=?',
                 (scope, tenant, brand, key))
    rows = [(scope, tenant, brand, day, key, item['source'], remote, local, updated,
             json.dumps(item, ensure_ascii=False))
            for day, remote, local, item in _index_entries(key, value)]
    if rows:
        conn.executemany('INSERT OR REPLACE INTO answer_topics VALUES(?,?,?,?,?,?,?,?,?,?)', rows)


def ensure_answer_index(upstream, tenant, brand):
    """One-time legacy backfill, serialized with source updates and deletes."""
    scope = upstream.scope
    with closing(upstream.connect()) as conn, conn:
        conn.execute('BEGIN IMMEDIATE')
        state = conn.execute('SELECT complete FROM answer_index_state WHERE scope=? AND tenant=? AND brand=?',
                             (scope, tenant, brand)).fetchone()
        if state and state[0]:
            return True
        rows = conn.execute("""SELECT key,value,updated FROM unicorn_state
            WHERE scope=? AND tenant=? AND brand=?
              AND (key LIKE 'replay:%' OR key LIKE 'rotation-evidence:%')""",
            (scope, tenant, brand)).fetchall()
        prepared = []
        for key, raw, updated in rows:
            try:
                value = json.loads(raw)
            except (TypeError, ValueError):
                continue
            for day, remote, local, item in _index_entries(key, value):
                prepared.append((scope, tenant, brand, day, key, item['source'], remote, local, updated,
                                 json.dumps(item, ensure_ascii=False)))
        for key, _, updated in rows:
            conn.execute('DELETE FROM answer_topics WHERE scope=? AND tenant=? AND brand=? AND source_key=? AND updated<=?',
                         (scope, tenant, brand, key, updated))
        if prepared:
            conn.executemany('''INSERT INTO answer_topics VALUES(?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(scope,tenant,brand,day,source_key,remote_id) DO UPDATE SET
                    source=excluded.source,local_question_id=excluded.local_question_id,
                    updated=excluded.updated,value=excluded.value
                WHERE answer_topics.updated<=excluded.updated''', prepared)
        conn.execute('''INSERT INTO answer_index_state VALUES(?,?,?,1,?)
            ON CONFLICT(scope,tenant,brand) DO UPDATE SET complete=1,updated=excluded.updated''',
            (scope, tenant, brand, time.time()))
    return True


def normalize(value):
    key = value.strip().lower() if isinstance(value,str) else ''
    return ALIASES.get(key, key)


def valid_rank(value):
    return type(value) in (int, float) and 0 < value <= 2**53 - 1 and value % 1 == 0


def mention_status(snapshot):
    entities = snapshot.get('mentioned_brands')
    if not isinstance(entities, list):
        return None
    if any(isinstance(e, dict) and e.get('is_our_brand') is True for e in entities):
        return True
    if all(isinstance(e, dict) and e.get('is_our_brand') is False for e in entities):
        return False
    return None


def archived_topics(upstream, tenant, brand, state, start='0000-00-00', end='9999-12-31', question_id=''):
    """Group by upstream round before attaching local IDs. Never join by wording."""
    questions = {q['id']: q for q in state.get('questions', []) if q.get('brand_id') == brand}
    jobs = {(j.get('day'),j['upstream_id']): j for j in state.get('jobs', [])
            if j.get('brand_id') == brand and j.get('upstream_id')}
    scope = (upstream.scope, tenant, brand)
    ensure_answer_index(upstream, tenant, brand)
    remote_ids = {j.get('upstream_id') for j in state.get('jobs', [])
                  if j.get('brand_id') == brand and j.get('question_id') == question_id and j.get('upstream_id')}
    with closing(upstream.connect()) as conn:
        if question_id and remote_ids:
            slots = ','.join('?' for _ in remote_ids)
            rows = conn.execute(f'''SELECT day,remote_id,local_question_id,updated,value
                FROM answer_topics WHERE scope=? AND tenant=? AND brand=? AND day BETWEEN ? AND ?
                  AND (local_question_id=? OR remote_id=? OR remote_id IN ({slots}))
                ORDER BY day,remote_id,source_key''',
                (*scope, start, end, question_id, question_id, *sorted(remote_ids))).fetchall()
        elif question_id:
            # Include sibling copies of the same round (e.g. the replay row
            # whose local_question_id is only known via the rotation-evidence
            # row); filtering them out loses their citations/evidence.
            rows = conn.execute('''SELECT day,remote_id,local_question_id,updated,value
                FROM answer_topics WHERE scope=? AND tenant=? AND brand=? AND day BETWEEN ? AND ?
                  AND (local_question_id=? OR remote_id=? OR remote_id IN
                    (SELECT remote_id FROM answer_topics
                     WHERE scope=? AND tenant=? AND brand=? AND local_question_id=?))
                ORDER BY day,remote_id,source_key''',
                (*scope, start, end, question_id, question_id, *scope, question_id)).fetchall()
        else:
            rows = conn.execute('''SELECT day,remote_id,local_question_id,updated,value
                FROM answer_topics WHERE scope=? AND tenant=? AND brand=? AND day BETWEEN ? AND ?
                ORDER BY day,remote_id,source_key''', (*scope, start, end)).fetchall()

    groups = {}
    def add(day, remote, topic, updated, source, archive=None):
        if not remote or not day or not start <= day <= end:
            return
        group = groups.setdefault((day,remote), {'snapshots':{}, 'topic':{}, 'archive':{}})
        if archive:
            group['archive'] = archive
        group['topic'].update({k:v for k,v in topic.items() if k != 'snapshots' and v is not None})
        for snap in topic.get('snapshots') or []:
            if not isinstance(snap, dict):
                continue
            channel = normalize(snap.get('platform'))
            if channel not in PLATFORMS:
                continue
            key = (channel, snap.get('snapshot_id') or '')
            previous = group['snapshots'].get(key)
            group['snapshots'][key] = merge_snapshot(previous, {**snap,'platform':channel},
                source=source, saved_at=datetime.fromtimestamp(updated, timezone.utc).isoformat())

    for day, remote, _, updated, raw in rows:
        data = json.loads(raw)
        topic = data.get('topic') or {}
        add(day, remote, topic, updated, data.get('source', 'replay'), data.get('archive'))

    for (day, remote), job in jobs.items():
        if day and start <= day <= end and job.get('status') not in ('cancelled','failed'):
            groups.setdefault((day, remote), {'snapshots': {}, 'topic': {}, 'archive': {}})
    for (day,remote), group in groups.items():
        job = jobs.get((day,remote)) or jobs.get((None,remote), {})
        archive = group['archive']
        local = archive.get('question_id') or job.get('question_id') or remote
        if question_id and question_id not in (local,remote):
            continue
        topic = group['topic']
        question = questions.get(local, {})
        snapshots = list(group['snapshots'].values())
        if not snapshots and not job:
            continue
        prompt = archive.get('question') or job.get('question') or topic.get('search_prompt') or question.get('question') or topic.get('topic_keyword') or ''
        yield {**topic, 'topic_id':remote, 'date':day, 'question_id':local,
               'round_id':archive.get('id') or job.get('id') or remote,
               'search_prompt':prompt, 'topic_keyword':topic.get('topic_keyword') or prompt,
               'topic_type':job.get('topic_type') or question.get('topic_type') or topic.get('topic_type'),
               'group':job.get('group') or question.get('group') or '',
               'monitoring_platforms': [normalize(p) for p in (job.get('platforms') or topic.get('monitoring_platforms') or [])
                                        if normalize(p) in PLATFORMS] or list(dict.fromkeys(s['platform'] for s in snapshots)),
               'status':topic.get('status') or 'archived', 'snapshots':snapshots}


def archive_observations(upstream, tenant, brand, state, start='0000-00-00', end='9999-12-31', question_id=''):
    questions = [q for q in state.get('questions', []) if q.get('brand_id') == brand]
    rows = []
    for topic in archived_topics(upstream,tenant,brand,state,start,end,question_id):
        for snap in topic['snapshots']:
            if not isinstance(snap.get('raw_response'),str) or not snap['raw_response'].strip():
                continue
            row = {k: snap[k] for k in ('snapshot_id', 'mentioned_brands', 'citations', 'products', 'platform',
                                       'raw_response','evidence_fields','video_archive_status') if k in snap}
            row.update({k: topic[k] for k in ('date','question_id','round_id','topic_type','group')})
            row.update(question=topic['search_prompt'] or '未命名问题', upstream_topic_id=topic['topic_id'])
            rows.append(row)
    return sorted(rows, key=lambda r: (r['date'], r['question_id'], r['round_id'], r['platform'])), questions
